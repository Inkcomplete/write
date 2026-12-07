// In-memory stand-in for the File System Access API, just enough for LocalProvider.
// It mimics the behaviours the provider relies on: createWritable() buffers and
// swaps the content in on close() (abort() throws it away), getFileHandle with
// create:true makes an empty file at once, and lastModified moves forward by at
// least 1 ms on every write so revisions always change.
import type { DirectoryHandleLike, FileHandleLike, FileLike, WritableLike } from '../localProvider';

type PermissionState = 'granted' | 'prompt' | 'denied';

function domError(name: string, message: string): Error {
  return new DOMException(message, name);
}

/** State and test hooks shared by every node of one fake file system. */
export class FakeFs {
  clock = 1_700_000_000_000;
  permission: PermissionState = 'granted';
  /** What requestPermission() answers while permission is not granted. */
  requestAnswer: 'granted' | 'denied' = 'granted';
  requestCalls = 0;
  /** The next createWritable().write() buffers half the data, then throws. */
  failMidWrite = false;
  /** The next writable close() throws before swapping the content in. */
  failOnClose = false;
  /** Runs once, at the end of the next writable write() (simulates an outside edit mid-write). */
  duringWrite: (() => Promise<void> | void) | null = null;

  tick(): number {
    this.clock = Math.max(this.clock + 1, Date.now());
    return this.clock;
  }
}

interface FileNode {
  bytes: Uint8Array;
  lastModified: number;
}

class FakeFile implements FileLike {
  readonly size: number;
  constructor(
    private readonly bytes: Uint8Array,
    readonly lastModified: number,
  ) {
    this.size = bytes.byteLength;
  }
  async arrayBuffer(): Promise<ArrayBuffer> {
    return this.bytes.slice().buffer;
  }
}

class FakeFileHandle implements FileHandleLike {
  readonly kind = 'file';
  constructor(
    private readonly parent: FakeDirectory,
    readonly name: string,
    private readonly fs: FakeFs,
  ) {}

  private node(): FileNode {
    this.parent.assertLive();
    const node = this.parent.entries.get(this.name);
    if (!node || node instanceof FakeDirectory) throw domError('NotFoundError', this.name);
    return node;
  }

  async getFile(): Promise<FileLike> {
    const node = this.node();
    return new FakeFile(node.bytes, node.lastModified);
  }

  async createWritable(): Promise<WritableLike> {
    this.node();
    const fs = this.fs;
    // Kept as bytes, as the real stream does: a string is written as its UTF-8 encoding, bytes as they are.
    let chunks = new Uint8Array();
    const append = (data: Uint8Array) => {
      const joined = new Uint8Array(chunks.byteLength + data.byteLength);
      joined.set(chunks);
      joined.set(data, chunks.byteLength);
      chunks = joined;
    };
    let done = false;
    return {
      write: async (data) => {
        if (done) throw domError('InvalidStateError', 'closed');
        const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data.slice();
        if (fs.failMidWrite) {
          fs.failMidWrite = false;
          append(bytes.slice(0, Math.floor(bytes.byteLength / 2)));
          throw new Error('disk full');
        }
        append(bytes);
        const hook = fs.duringWrite;
        fs.duringWrite = null;
        await hook?.();
      },
      close: async () => {
        if (done) throw domError('InvalidStateError', 'closed');
        if (fs.failOnClose) {
          fs.failOnClose = false;
          done = true;
          throw new Error('close failed');
        }
        done = true;
        const node = this.node();
        node.bytes = chunks;
        node.lastModified = fs.tick();
      },
      abort: async () => {
        done = true;
      },
    };
  }
}

export class FakeDirectory implements DirectoryHandleLike {
  readonly kind = 'directory';
  readonly entries = new Map<string, FakeDirectory | FileNode>();
  private detached = false;

  constructor(
    readonly name: string,
    private readonly fs: FakeFs,
  ) {}

  assertLive(): void {
    if (this.detached) throw domError('NotFoundError', `${this.name} was removed`);
  }

  /** Test hook: the folder was moved or deleted outside the app. */
  detach(): void {
    this.detached = true;
    for (const child of this.entries.values()) if (child instanceof FakeDirectory) child.detach();
  }

  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FakeDirectory> {
    this.assertLive();
    const found = this.entries.get(name);
    if (found instanceof FakeDirectory) return found;
    if (found) throw domError('TypeMismatchError', name);
    if (!options?.create) throw domError('NotFoundError', name);
    const dir = new FakeDirectory(name, this.fs);
    this.entries.set(name, dir);
    return dir;
  }

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike> {
    this.assertLive();
    const found = this.entries.get(name);
    if (found instanceof FakeDirectory) throw domError('TypeMismatchError', name);
    if (!found) {
      if (!options?.create) throw domError('NotFoundError', name);
      this.entries.set(name, {
        bytes: new Uint8Array(),
        lastModified: this.fs.tick(),
      });
    }
    return new FakeFileHandle(this, name, this.fs);
  }

  async removeEntry(name: string, options?: { recursive?: boolean }): Promise<void> {
    this.assertLive();
    const found = this.entries.get(name);
    if (!found) throw domError('NotFoundError', name);
    if (found instanceof FakeDirectory) {
      if (found.entries.size > 0 && !options?.recursive) {
        throw domError('InvalidModificationError', `${name} is not empty`);
      }
      found.detach();
    }
    this.entries.delete(name);
  }

  async *values(): AsyncIterable<FileHandleLike | DirectoryHandleLike> {
    this.assertLive();
    for (const [name, child] of [...this.entries]) {
      yield child instanceof FakeDirectory ? child : new FakeFileHandle(this, name, this.fs);
    }
  }

  async queryPermission(): Promise<PermissionState> {
    return this.fs.permission;
  }

  async requestPermission(): Promise<PermissionState> {
    this.fs.requestCalls++;
    if (this.fs.permission !== 'granted') {
      this.fs.permission = this.fs.requestAnswer === 'granted' ? 'granted' : 'denied';
    }
    return this.fs.permission;
  }

  /** Test hook: put a file (text, or bytes as they are) at a slash path, creating folders, as an outside editor would. */
  async put(path: string, content: string | Uint8Array): Promise<void> {
    const parts = path.split('/');
    const name = parts.pop() as string;
    let dir: FakeDirectory = this;
    for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
    dir.entries.set(name, {
      bytes: typeof content === 'string' ? new TextEncoder().encode(content) : content.slice(),
      lastModified: this.fs.tick(),
    });
  }

  /** Test hook: every slash path of every file under this folder. */
  paths(prefix = ''): string[] {
    return [...this.entries].flatMap(([name, child]) =>
      child instanceof FakeDirectory ? child.paths(`${prefix}${name}/`) : [`${prefix}${name}`],
    );
  }
}

/** A fresh fake folder, plus the shared state to flip test hooks on. */
export function createFakeDirectory(name = 'Inkcomplete Books'): {
  root: FakeDirectory;
  fs: FakeFs;
} {
  const fs = new FakeFs();
  return { root: new FakeDirectory(name, fs), fs };
}
