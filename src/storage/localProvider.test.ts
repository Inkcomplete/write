import { describe, expect, it, vi } from 'vitest';
import {
  LocalProvider,
  isFolderStorageSupported,
  type DirectoryHandleLike,
  type HandleStore,
} from './localProvider';
import { providerContract } from './providerContract';
import { createFakeDirectory } from './testing/fakeDirectory';
import { AuthRequiredError, ConflictError, FileMissingError, RemoteGoneError } from './types';

function memoryHandles(initial: DirectoryHandleLike | null = null): HandleStore & {
  saved: DirectoryHandleLike | null;
} {
  const store = {
    saved: initial,
    load: async () => store.saved,
    save: async (handle: DirectoryHandleLike) => void (store.saved = handle),
  };
  return store;
}

function setup() {
  const { root, fs } = createFakeDirectory();
  const pick = vi.fn(async () => root);
  const provider = new LocalProvider({ pick, handles: memoryHandles() });
  return { root, fs, pick, provider };
}

async function connected() {
  const s = setup();
  await s.provider.connect();
  const project = await s.provider.createProject('My Book');
  return { ...s, project };
}

providerContract('local', async () => {
  const { root } = createFakeDirectory();
  const make = () => new LocalProvider({ pick: async () => root, handles: memoryHandles() });
  return {
    a: make(),
    b: make(),
    deleteProject: async (ref) => root.removeEntry(ref.id, { recursive: true }),
  };
});

describe('LocalProvider', () => {
  it('has the local id', () => {
    expect(new LocalProvider({}).id).toBe('local');
  });

  it('revision is "<lastModified>-<size>"', async () => {
    const { provider, project, root } = await connected();
    const { revision } = await provider.write(project, 'manuscript/abc.md', 'héllo', null);
    const book = await root.getDirectoryHandle('My Book');
    const dir = await book.getDirectoryHandle('manuscript');
    const file = await (await dir.getFileHandle('abc.md')).getFile();
    expect(revision).toBe(`${file.lastModified}-${file.size}`);
    expect(file.size).toBe(6);
  });

  it('keeps a leading byte order mark', async () => {
    const { provider, project } = await connected();
    await provider.write(project, 'manuscript/bom.md', '\uFEFFtext', null);
    expect((await provider.read(project, 'manuscript/bom.md')).text).toBe('\uFEFFtext');
  });

  describe('connecting', () => {
    it('picks a folder and remembers its handle', async () => {
      const { provider, pick, root } = setup();
      const handles = memoryHandles();
      const p = new LocalProvider({ pick, handles });
      await p.connect();
      expect(pick).toHaveBeenCalledOnce();
      expect(handles.saved).toBe(root);
      expect(p.isConnected()).toBe(true);
      expect(provider.isConnected()).toBe(false);
    });

    it('reuses a stored handle when permission is still granted', async () => {
      const { root, fs, pick } = setup();
      const p = new LocalProvider({ pick, handles: memoryHandles(root) });
      await p.connect();
      expect(pick).not.toHaveBeenCalled();
      expect(fs.requestCalls).toBe(0);
      expect(p.isConnected()).toBe(true);
    });

    it('asks again (requestPermission) when permission was dropped', async () => {
      const { root, fs, pick } = setup();
      fs.permission = 'prompt';
      const p = new LocalProvider({ pick, handles: memoryHandles(root) });
      await p.connect();
      expect(fs.requestCalls).toBe(1);
      expect(pick).not.toHaveBeenCalled();
      await expect(p.listProjects()).resolves.toEqual([]);
    });

    it('denial throws AuthRequiredError and leaves it disconnected', async () => {
      const { root, fs, pick } = setup();
      fs.permission = 'prompt';
      fs.requestAnswer = 'denied';
      const p = new LocalProvider({ pick, handles: memoryHandles(root) });
      await expect(p.connect()).rejects.toBeInstanceOf(AuthRequiredError);
      expect(p.isConnected()).toBe(false);
    });

    it('a cancelled folder picker throws AuthRequiredError', async () => {
      const p = new LocalProvider({
        pick: async () => {
          throw new DOMException('cancelled', 'AbortError');
        },
        handles: memoryHandles(),
      });
      await expect(p.connect()).rejects.toBeInstanceOf(AuthRequiredError);
    });

    it('a permission that lapses later makes operations throw AuthRequiredError', async () => {
      const { provider, project, fs } = await connected();
      fs.permission = 'prompt';
      await expect(provider.list(project)).rejects.toBeInstanceOf(AuthRequiredError);
      await expect(provider.write(project, 'project.json', '{}', null)).rejects.toBeInstanceOf(
        AuthRequiredError,
      );
      expect(fs.requestCalls).toBe(0);
    });

    it('operations before connect pick up a stored handle', async () => {
      const { root } = setup();
      await root.getDirectoryHandle('Old Book', { create: true });
      const p = new LocalProvider({ handles: memoryHandles(root) });
      expect(await p.listProjects()).toEqual([{ id: 'Old Book', title: 'Old Book' }]);
    });

    it('operations with no folder chosen throw AuthRequiredError', async () => {
      const p = new LocalProvider({ handles: memoryHandles() });
      await expect(p.listProjects()).rejects.toBeInstanceOf(AuthRequiredError);
    });
  });

  describe('books', () => {
    it('a missing book folder throws RemoteGoneError', async () => {
      const { provider, project, root } = await connected();
      await root.removeEntry(project.id, { recursive: true });
      await expect(provider.read(project, 'project.json')).rejects.toBeInstanceOf(RemoteGoneError);
    });

    it('a book folder removed while open throws RemoteGoneError', async () => {
      const { provider, project, root } = await connected();
      root.detach();
      await expect(provider.list(project)).rejects.toBeInstanceOf(RemoteGoneError);
      await expect(provider.listProjects()).rejects.toBeInstanceOf(RemoteGoneError);
    });

    it('makes the title file-system safe and numbers collisions', async () => {
      const { provider } = await connected();
      const a = await provider.createProject('Who: me? <1>/2');
      expect(a.id).toBe('Who me 12');
      const b = await provider.createProject('My Book');
      const c = await provider.createProject('my book');
      expect([b.id, c.id]).toEqual(['My Book (2)', 'my book (3)']);
      expect(b.title).toBe(b.id);
    });

    it('never makes an empty, hidden or reserved folder name', async () => {
      const { provider } = await connected();
      expect((await provider.createProject('???')).id).toBe('Untitled');
      expect((await provider.createProject('..hidden. ')).id).toBe('hidden');
      expect((await provider.createProject('CON')).id).toBe('CON_');
    });

    it('lists only folders, not loose files or hidden folders', async () => {
      const { provider, root } = await connected();
      await root.put('notes.txt', 'x');
      await root.getDirectoryHandle('.git', { create: true });
      expect((await provider.listProjects()).map((p) => p.id)).toEqual(['My Book']);
    });
  });

  describe('files', () => {
    it('ignores files it does not recognise', async () => {
      const { provider, project, root } = await connected();
      await provider.write(project, 'project.json', '{}', null);
      await provider.write(project, 'manuscript/one.md', 'one', null);
      for (const junk of [
        '.DS_Store',
        'Thumbs.db',
        'notes.txt',
        'manuscript/.DS_Store',
        'manuscript/.one.md.swp',
        'manuscript/.#one.md',
        'manuscript/one.md~',
        'manuscript/~$one.md',
        'manuscript/#one.md#',
        'drafts/two.md',
        'bible/Thumbs.db',
      ]) {
        await (await root.getDirectoryHandle(project.id)).put(junk, 'junk');
      }
      expect((await provider.list(project)).map((f) => f.path).sort()).toEqual([
        'manuscript/one.md',
        'project.json',
      ]);
    });

    it('a missing file, or a missing folder inside the book, is FileMissingError', async () => {
      const { provider, project } = await connected();
      await expect(provider.read(project, 'bible/x.md')).rejects.toBeInstanceOf(FileMissingError);
    });

    it('conflicts when the file changed outside the app after the last read', async () => {
      const { provider, project, root } = await connected();
      const { revision } = await provider.write(project, 'manuscript/a.md', 'mine', null);
      await (await root.getDirectoryHandle(project.id)).put('manuscript/a.md', 'edited elsewhere');
      await expect(
        provider.write(project, 'manuscript/a.md', 'newer', revision),
      ).rejects.toBeInstanceOf(ConflictError);
      expect((await provider.read(project, 'manuscript/a.md')).text).toBe('edited elsewhere');
    });

    it('re-checks the revision before closing and leaves an outside edit alone', async () => {
      const { provider, project, root, fs } = await connected();
      const { revision } = await provider.write(project, 'manuscript/a.md', 'mine', null);
      const book = await root.getDirectoryHandle(project.id);
      fs.duringWrite = () => book.put('manuscript/a.md', 'edited during the write');
      await expect(
        provider.write(project, 'manuscript/a.md', 'newer', revision),
      ).rejects.toBeInstanceOf(ConflictError);
      expect((await provider.read(project, 'manuscript/a.md')).text).toBe(
        'edited during the write',
      );
    });

    it('a failure mid-write keeps the previous content', async () => {
      const { provider, project, fs } = await connected();
      const { revision } = await provider.write(project, 'manuscript/a.md', 'previous', null);
      fs.failMidWrite = true;
      await expect(
        provider.write(project, 'manuscript/a.md', 'a much longer replacement', revision),
      ).rejects.toThrow('disk full');
      expect(await provider.read(project, 'manuscript/a.md')).toEqual({
        text: 'previous',
        revision,
      });
    });

    it('a failure on close keeps the previous content', async () => {
      const { provider, project, fs } = await connected();
      const { revision } = await provider.write(project, 'manuscript/a.md', 'previous', null);
      fs.failOnClose = true;
      await expect(provider.write(project, 'manuscript/a.md', 'new', revision)).rejects.toThrow(
        'close failed',
      );
      expect((await provider.read(project, 'manuscript/a.md')).text).toBe('previous');
    });

    it('a failed create leaves no empty file behind', async () => {
      const { provider, project, root, fs } = await connected();
      fs.failMidWrite = true;
      await expect(provider.write(project, 'manuscript/new.md', 'text', null)).rejects.toThrow(
        'disk full',
      );
      const book = await root.getDirectoryHandle(project.id);
      expect(book.paths()).toEqual([]);
      await expect(
        provider.write(project, 'manuscript/new.md', 'text', null),
      ).resolves.toBeDefined();
    });

    it('a failed create over a file made by someone else keeps their file', async () => {
      const { provider, project, root, fs } = await connected();
      const book = await root.getDirectoryHandle(project.id);
      fs.duringWrite = () => book.put('manuscript/new.md', 'theirs');
      await expect(
        provider.write(project, 'manuscript/new.md', 'mine', null),
      ).rejects.toBeInstanceOf(ConflictError);
      expect((await provider.read(project, 'manuscript/new.md')).text).toBe('theirs');
    });

    it('refuses to remove after an outside edit, keeping it', async () => {
      const { provider, project, root } = await connected();
      const { revision } = await provider.write(project, 'trash/x.md', 'x', null);
      const book = await root.getDirectoryHandle(project.id);
      await book.put('trash/x.md', 'edited');
      await expect(provider.remove(project, 'trash/x.md', revision)).rejects.toBeInstanceOf(
        ConflictError,
      );
      expect((await provider.read(project, 'trash/x.md')).text).toBe('edited');
    });

    it('removing inside a folder that does not exist is a no-op', async () => {
      const { provider, project } = await connected();
      await expect(provider.remove(project, 'bible/none.md', 'r')).resolves.toBeUndefined();
    });
  });

  describe('path validation', () => {
    it.each([
      ['an absolute path', '/manuscript/a.md'],
      ['a drive path', 'C:/manuscript/a.md'],
      ['a parent segment', '../outside.md'],
      ['an inner parent segment', 'manuscript/../../outside.md'],
      ['a dot segment', './project.json'],
      ['an empty segment', 'manuscript//a.md'],
      ['a trailing slash', 'manuscript/'],
      ['a backslash', 'manuscript\\a.md'],
      ['an empty path', ''],
    ])('refuses %s', async (_label, path) => {
      const { provider, project, root } = await connected();
      await expect(provider.read(project, path)).rejects.toThrow(/Invalid path/);
      await expect(provider.write(project, path, 'x', null)).rejects.toThrow(/Invalid path/);
      await expect(provider.remove(project, path, 'r')).rejects.toThrow(/Invalid path/);
      expect(root.paths()).toEqual([]);
    });

    it('refuses a project id that could leave the folder', async () => {
      const { provider } = await connected();
      for (const id of ['..', '.', 'a/b', '', 'a\\b']) {
        await expect(provider.list({ id, title: 'x' })).rejects.toThrow(/Invalid project/);
      }
    });
  });

  describe('support', () => {
    it('isSupported is false without showDirectoryPicker', () => {
      expect('showDirectoryPicker' in window).toBe(false);
      expect(isFolderStorageSupported()).toBe(false);
      expect(LocalProvider.isSupported()).toBe(false);
    });

    it('isSupported is true when the browser has showDirectoryPicker', () => {
      Object.defineProperty(window, 'showDirectoryPicker', {
        value: () => undefined,
        configurable: true,
      });
      try {
        expect(isFolderStorageSupported()).toBe(true);
      } finally {
        Reflect.deleteProperty(window, 'showDirectoryPicker');
      }
    });
  });
});
