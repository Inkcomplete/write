import { describe, expect, it, vi } from 'vitest';
import { GDriveProvider, safeFolderName, type DuplicateReport } from './gdriveProvider';
import { pictureBytes, providerContract } from './providerContract';
import { SYNCED_FOLDERS, picturePath, pictureTrashPath } from '../project/paths';
import { APP_DATA_ID, FOLDER_MIME, MY_DRIVE_ID, fakeDrive, type FakeDrive } from './testing/fakeDrive';
import {
  AppDataUnavailableError,
  AuthRequiredError,
  ConflictError,
  FileMissingError,
  OfflineError,
  RemoteGoneError,
  type ProjectRef,
} from './types';

function setup(drive: FakeDrive = fakeDrive()) {
  const auth = drive.auth();
  const sleeps: number[] = [];
  const duplicates: DuplicateReport[] = [];
  const diagnostics: string[] = [];
  const clock = { now: 1_000_000 };
  const provider = new GDriveProvider(auth, drive.fetch, {
    sleep: async (ms) => void sleeps.push(ms),
    onDuplicate: (report) => void duplicates.push(report),
    onDiagnostic: (code) => void diagnostics.push(code),
    now: () => clock.now,
  });
  return { drive, auth, provider, sleeps, duplicates, diagnostics, clock };
}

function loseNextResponse(drive: FakeDrive, method: string, urlPart: string) {
  drive.afterRequest(method, urlPart, () => {
    throw new TypeError('Failed to fetch');
  });
}

/** Deletes a folder and everything in it, as Drive does when something is deleted for good. */
function deleteTree(drive: FakeDrive, id: string) {
  for (const [childId, f] of drive.files) if (f.parents.includes(id)) deleteTree(drive, childId);
  drive.files.delete(id);
}

function count(drive: FakeDrive, test: (url: URL, method: string) => boolean): number {
  return drive.requests.filter((r) => test(new URL(r.url), r.method)).length;
}

async function connected() {
  const s = setup();
  await s.provider.connect();
  const project = await s.provider.createProject('My Book');
  return { ...s, project };
}

function childFolder(drive: FakeDrive, parent: string, name: string) {
  return [...drive.files.values()].find(
    (f) => f.name === name && f.mimeType === FOLDER_MIME && f.parents.includes(parent),
  );
}

function fileIn(drive: FakeDrive, project: ProjectRef, path: string) {
  const [dir, name] = path.includes('/') ? path.split('/') : [null, path];
  const parent = dir ? childFolder(drive, project.id, dir)?.id : project.id;
  return [...drive.files.values()].find(
    (f) => f.name === name && parent && f.parents.includes(parent),
  );
}

function uploads(drive: FakeDrive) {
  return drive.requests.filter((r) => r.url.startsWith('https://www.googleapis.com/upload/'));
}

providerContract('gdrive', async () => {
  const drive = fakeDrive();
  const make = () => new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {} });
  return {
    a: make(),
    b: make(),
    // Deleted for good, with everything in it (a file in a sub-folder, such as a picture, too).
    deleteProject: async (ref) => deleteTree(drive, ref.id),
    putRaw: async (ref, path, bytes) => {
      const [dir, name] = path.split('/') as [string, string];
      const folder = childFolder(drive, ref.id, dir) ?? drive.addFile({ name: dir, mimeType: FOLDER_MIME, parents: [ref.id] });
      drive.addFile({ name, mimeType: 'image/png', parents: [folder.id] }, bytes);
    },
  };
}, { appData: true });

describe('GDriveProvider', () => {
  it('has the gdrive id and is connected only after connect()', async () => {
    const { provider, auth } = setup();
    expect(provider.id).toBe('gdrive');
    expect(provider.isConnected()).toBe(false);
    await provider.connect();
    expect(provider.isConnected()).toBe(true);
    expect(auth.interactiveCalls).toBe(1);
  });

  it('asks for a token interactively only in connect()', async () => {
    const { provider, auth, project } = await connected();
    await provider.write(project, 'project.json', '{}', null);
    await provider.list(project);
    await provider.read(project, 'project.json');
    expect(auth.interactiveCalls).toBe(1);
  });

  it('creates the "Inkcomplete" folder once and reuses it', async () => {
    const drive = fakeDrive();
    const one = setup(drive);
    const two = setup(drive);
    await one.provider.connect();
    await two.provider.connect();
    const first = await one.provider.createProject('First');
    await one.provider.createProject('Second');
    const third = await two.provider.createProject('Third');
    const roots = [...drive.files.values()].filter(
      (f) => f.name === 'Inkcomplete' && f.mimeType === FOLDER_MIME,
    );
    expect(roots).toHaveLength(1);
    expect(roots[0]!.parents).toEqual([MY_DRIVE_ID]);
    for (const ref of [first, third]) {
      const folder = drive.files.get(ref.id)!;
      expect(folder.parents).toEqual([roots[0]!.id]);
      expect(folder.mimeType).toBe(FOLDER_MIME);
      expect(folder.appProperties).toEqual({ inkcompleteBook: '1' });
    }
    expect((await two.provider.listProjects()).map((p) => p.title).sort()).toEqual([
      'First',
      'Second',
      'Third',
    ]);
  });

  it('lists no projects before the "Inkcomplete" folder exists, and creates nothing', async () => {
    const { provider, drive } = setup();
    await provider.connect();
    expect(await provider.listProjects()).toEqual([]);
    expect(drive.files.size).toBe(0);
  });

  it('ignores folders in "Inkcomplete" that are not marked as books', async () => {
    const { provider, drive, project } = await connected();
    const root = drive.files.get(project.id)!.parents[0]!;
    drive.addFile({ name: 'Stray', mimeType: FOLDER_MIME, parents: [root] });
    expect(await provider.listProjects()).toEqual([project]);
  });

  it('makes the folder name safe but never shares a folder between books with one title', async () => {
    const { provider, drive } = await connected();
    const odd = await provider.createProject('  Tom\'s "Big" Book: a/b\\c?\u0007 ');
    expect(odd.title).toBe("Tom's Big Book abc");
    expect(drive.files.get(odd.id)!.name).toBe("Tom's Big Book abc");
    const blank = await provider.createProject(' ... ');
    expect(blank.title).toBe('Untitled');
  });

  it('lists more than 100 files by following nextPageToken', async () => {
    const { provider, drive, project } = await connected();
    await provider.write(project, 'manuscript/first.md', 'x', null);
    const folder = childFolder(drive, project.id, 'manuscript')!;
    for (let i = 0; i < 249; i++)
      drive.addFile({ name: `s${i}.md`, parents: [folder.id] }, `t${i}`);
    drive.requests.length = 0;
    const files = await provider.list(project);
    expect(files).toHaveLength(250);
    expect(new Set(files.map((f) => f.path)).size).toBe(250);
    const paged = drive.requests.filter((r) => new URL(r.url).searchParams.has('pageToken'));
    expect(paged.length).toBeGreaterThanOrEqual(2);
    for (const r of drive.requests.filter((r) => new URL(r.url).pathname === '/drive/v3/files')) {
      expect(new URL(r.url).searchParams.get('pageSize')).toBe('1000');
    }
  });

  it('lists only project.json and markdown files in manuscript, bible and trash', async () => {
    const { provider, drive, project } = await connected();
    await provider.write(project, 'project.json', '{}', null);
    await provider.write(project, 'bible/b.md', 'b', null);
    const bible = childFolder(drive, project.id, 'bible')!;
    drive.addFile({ name: 'notes.txt', parents: [bible.id] }, 'n');
    drive.addFile({ name: '.hidden.md', parents: [bible.id] }, 'h');
    drive.addFile({
      name: 'Doc.md',
      mimeType: 'application/vnd.google-apps.document',
      parents: [bible.id],
    });
    drive.addFile({ name: 'other.md', parents: [project.id] }, 'o');
    const extra = drive.addFile({ name: 'extra', mimeType: FOLDER_MIME, parents: [project.id] });
    drive.addFile({ name: 'x.md', parents: [extra.id] }, 'x');
    expect((await provider.list(project)).map((f) => f.path).sort()).toEqual([
      'bible/b.md',
      'project.json',
    ]);
  });

  it('refuses paths outside the book format', async () => {
    const { provider, project } = await connected();
    for (const path of [
      '../x.md',
      'manuscript/../x.md',
      'other/x.md',
      'manuscript/a/b.md',
      'x.md',
      '',
    ]) {
      await expect(provider.write(project, path, 'x', null)).rejects.toThrow('Invalid path');
    }
  });

  it('a 401 invalidates the token and retries once; a second 401 throws AuthRequiredError', async () => {
    const { provider, drive, auth, project } = await connected();
    await provider.write(project, 'project.json', 'v1', null);
    drive.expireTokens();
    expect((await provider.read(project, 'project.json')).text).toBe('v1');
    expect(auth.invalidations).toBe(1);

    drive.failWith(401, 1);
    await expect(provider.list(project)).resolves.toHaveLength(1);
    expect(auth.invalidations).toBe(2);

    drive.failWith(401, 2);
    await expect(provider.list(project)).rejects.toBeInstanceOf(AuthRequiredError);
    expect(auth.invalidations).toBe(4);
  });

  it('passes on AuthRequiredError and OfflineError from the token source', async () => {
    const { provider, auth, project } = await connected();
    auth.getToken = async () => {
      throw new AuthRequiredError('Sign in to keep saving.');
    };
    await expect(provider.list(project)).rejects.toBeInstanceOf(AuthRequiredError);
    auth.getToken = async () => {
      throw new OfflineError('offline');
    };
    await expect(provider.list(project)).rejects.toBeInstanceOf(OfflineError);
  });

  it('429 and 5xx are retried with backoff up to 4 times, then throw OfflineError', async () => {
    const { provider, drive, sleeps, project } = await connected();
    await provider.write(project, 'project.json', 'v1', null);

    drive.failWith(429, 4);
    expect((await provider.read(project, 'project.json')).text).toBe('v1');
    expect(sleeps).toHaveLength(4);
    for (let i = 1; i < sleeps.length; i++) expect(sleeps[i]!).toBeGreaterThan(sleeps[i - 1]!);

    for (const status of [500, 502, 503, 504]) {
      sleeps.length = 0;
      drive.failWith(status, 5);
      await expect(provider.list(project)).rejects.toBeInstanceOf(OfflineError);
      expect(sleeps).toHaveLength(4);
    }
  });

  it.each(['userRateLimitExceeded', 'rateLimitExceeded'])(
    'retries a 403 %s like a 429',
    async (reason) => {
      const { provider, drive, sleeps, project } = await connected();
      drive.failWith(403, 2, reason);
      await expect(provider.list(project)).resolves.toEqual([]);
      expect(sleeps).toHaveLength(2);
    },
  );

  it('does not retry other 403s and does not leak the response body', async () => {
    const { provider, drive, sleeps, project } = await connected();
    drive.failWith(403, 1, 'storageQuotaExceeded');
    const error = await provider.write(project, 'project.json', 'x', null).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(OfflineError);
    expect(error).not.toBeInstanceOf(AuthRequiredError);
    expect((error as Error).message).toBe(
      'Google Drive refused the request (403 storageQuotaExceeded).',
    );
    expect(sleeps).toEqual([]);
  });

  it('a failed fetch (TypeError) throws OfflineError', async () => {
    const { provider, drive, project } = await connected();
    drive.failNetwork(1);
    await expect(provider.list(project)).rejects.toBeInstanceOf(OfflineError);
    await expect(provider.list(project)).resolves.toEqual([]);
  });

  describe('a response body cut off or stalled on the way', () => {
    /** One fake Drive behind a fetch whose answers, once armed, have a body that fails or never ends. */
    async function cutting(mode: 'error' | 'stall') {
      const drive = fakeDrive();
      let armed = false;
      const cut: typeof fetch = async (input, init) => {
        const response = await drive.fetch(input, init);
        if (!armed) return response;
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            if (mode === 'error') controller.error(new TypeError('network error'));
          },
        });
        return new Response(body, { status: response.status, headers: response.headers });
      };
      const provider = new GDriveProvider(drive.auth(), cut, { sleep: async () => {}, timeoutMs: 50 });
      await provider.connect();
      const project = await provider.createProject('My Book');
      await provider.write(project, 'manuscript/a.md', 'text', null);
      const fresh = new GDriveProvider(drive.auth(), cut, { sleep: async () => {}, timeoutMs: 50 });
      await fresh.connect();
      armed = true;
      return { provider: fresh, project };
    }

    it.each(['error', 'stall'] as const)('read, list and write reject with OfflineError (%s)', async (mode) => {
      const { provider, project } = await cutting(mode);
      await expect(provider.read(project, 'manuscript/a.md')).rejects.toBeInstanceOf(OfflineError);
      await expect(provider.list(project)).rejects.toBeInstanceOf(OfflineError);
      await expect(provider.write(project, 'manuscript/b.md', 'more', null)).rejects.toBeInstanceOf(OfflineError);
    });

    it('unreadable JSON in an OK answer is OfflineError', async () => {
      const drive = fakeDrive();
      let armed = false;
      const garbled: typeof fetch = async (input, init) => {
        const response = await drive.fetch(input, init);
        return armed && response.ok ? new Response('{"files": [', { status: 200 }) : response;
      };
      const provider = new GDriveProvider(drive.auth(), garbled, { sleep: async () => {} });
      await provider.connect();
      const project = await provider.createProject('My Book');
      armed = true;
      await expect(provider.list(project)).rejects.toBeInstanceOf(OfflineError);
    });
  });

  it('a trashed or missing book folder throws RemoteGoneError', async () => {
    const { provider, drive, project } = await connected();
    await provider.write(project, 'manuscript/a.md', 'a', null);
    const book = drive.files.get(project.id)!;

    book.trashed = true;
    await expect(provider.list(project)).rejects.toBeInstanceOf(RemoteGoneError);
    await expect(provider.read(project, 'manuscript/a.md')).rejects.toBeInstanceOf(RemoteGoneError);
    await expect(provider.write(project, 'manuscript/b.md', 'b', null)).rejects.toBeInstanceOf(
      RemoteGoneError,
    );
    // Inside the 30 s cache window the create may land in the trashed folder before the trash
    // is noticed; it is reported as RemoteGone, so the text stays unsynced on the device.
    expect(drive.isTrashed(fileIn(drive, project, 'manuscript/b.md') ?? book)).toBe(true);
    book.trashed = false;

    drive.files.get(book.parents[0]!)!.trashed = true; // the whole "Inkcomplete" folder
    await expect(provider.list(project)).rejects.toBeInstanceOf(RemoteGoneError);
    expect(await provider.listProjects()).toEqual([]);
    drive.files.get(book.parents[0]!)!.trashed = false;

    drive.files.delete(project.id);
    await expect(provider.list(project)).rejects.toBeInstanceOf(RemoteGoneError);
  });

  it('files trashed in Drive by hand are treated as absent', async () => {
    const { provider, drive, project } = await connected();
    const { revision } = await provider.write(project, 'manuscript/a.md', 'old', null);
    await provider.list(project);
    fileIn(drive, project, 'manuscript/a.md')!.trashed = true;
    // read first: the file id is still cached from the list above.
    await expect(provider.read(project, 'manuscript/a.md')).rejects.toBeInstanceOf(
      FileMissingError,
    );
    expect(await provider.list(project)).toEqual([]);
    await expect(provider.write(project, 'manuscript/a.md', 'x', revision)).rejects.toBeInstanceOf(
      ConflictError,
    );
    await expect(provider.remove(project, 'manuscript/a.md', revision)).resolves.toBeUndefined();
    await provider.write(project, 'manuscript/a.md', 'new', null);
    expect((await provider.read(project, 'manuscript/a.md')).text).toBe('new');

    // A trashed sub-folder hides everything in it.
    childFolder(drive, project.id, 'manuscript')!.trashed = true;
    expect(await provider.list(project)).toEqual([]);
    await expect(provider.read(project, 'manuscript/a.md')).rejects.toBeInstanceOf(
      FileMissingError,
    );
  });

  it('two files with the same name in one folder: the most recently modified is used and the other is reported once', async () => {
    const { provider, drive, duplicates, project } = await connected();
    await provider.write(project, 'manuscript/a.md', 'older', null);
    const older = fileIn(drive, project, 'manuscript/a.md')!;
    const folder = childFolder(drive, project.id, 'manuscript')!;
    const newer = drive.addFile({ name: 'a.md', parents: [folder.id] }, 'newer');

    const listed = await provider.list(project);
    expect(listed).toEqual([
      { path: 'manuscript/a.md', revision: newer.headRevisionId, modified: newer.modifiedTime },
    ]);
    expect(await provider.read(project, 'manuscript/a.md')).toEqual({
      text: 'newer',
      revision: newer.headRevisionId,
    });
    await provider.list(project);
    await provider.read(project, 'manuscript/a.md');
    expect(duplicates).toEqual([
      { project, path: 'manuscript/a.md', keptId: newer.id, ignoredIds: [older.id], differingTexts: ['older'] },
    ]);

    await expect(provider.write(project, 'manuscript/a.md', 'x', null)).rejects.toBeInstanceOf(
      ConflictError,
    );
    await provider.write(project, 'manuscript/a.md', 'edited', newer.headRevisionId!);
    expect(drive.textOf(newer.id)).toBe('edited');
    expect(drive.textOf(older.id)).toBe('older');
  });

  it('reads files from duplicate sub-folders of the same name', async () => {
    const { provider, drive, project } = await connected();
    await provider.write(project, 'manuscript/a.md', 'a', null);
    const twin = drive.addFile({
      name: 'manuscript',
      mimeType: FOLDER_MIME,
      parents: [project.id],
    });
    drive.addFile({ name: 'b.md', parents: [twin.id] }, 'b');
    expect((await provider.list(project)).map((f) => f.path).sort()).toEqual([
      'manuscript/a.md',
      'manuscript/b.md',
    ]);
    const fresh = setup(drive).provider;
    expect((await fresh.read(project, 'manuscript/b.md')).text).toBe('b');
  });

  it('revision is headRevisionId; a write whose current headRevisionId differs from ifRevision throws ConflictError without uploading', async () => {
    const { provider, drive, project } = await connected();
    const { revision } = await provider.write(project, 'manuscript/a.md', 'mine', null);
    const file = fileIn(drive, project, 'manuscript/a.md')!;
    expect(revision).toBe(file.headRevisionId);
    expect((await provider.list(project))[0]!.revision).toBe(file.headRevisionId);

    drive.setContent(file.id, 'edited elsewhere');
    const before = uploads(drive).length;
    await expect(
      provider.write(project, 'manuscript/a.md', 'mine 2', revision),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(uploads(drive).length).toBe(before);
    expect(drive.textOf(file.id)).toBe('edited elsewhere');
  });

  it('checks the revision right before uploading, not the one from the last list', async () => {
    const { provider, drive, project } = await connected();
    const { revision } = await provider.write(project, 'manuscript/a.md', 'one', null);
    await provider.list(project);
    const file = fileIn(drive, project, 'manuscript/a.md')!;
    drive.setContent(file.id, 'two');
    await expect(
      provider.write(project, 'manuscript/a.md', 'three', revision),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(provider.remove(project, 'manuscript/a.md', revision)).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(drive.textOf(file.id)).toBe('two');
    expect(drive.isTrashed(file)).toBe(false);
  });

  it('a file deleted for good between the check and the upload is a conflict', async () => {
    const { provider, drive, project } = await connected();
    const { revision } = await provider.write(project, 'manuscript/a.md', 'one', null);
    const file = fileIn(drive, project, 'manuscript/a.md')!;
    drive.afterRequest('GET', `/files/${file.id}?fields`, () => drive.files.delete(file.id));
    await expect(
      provider.write(project, 'manuscript/a.md', 'two', revision),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('a sub-folder deleted between the lookup and a create is made again', async () => {
    const { provider, drive, sleeps, project } = await connected();
    await provider.write(project, 'manuscript/a.md', 'a', null);
    const folder = childFolder(drive, project.id, 'manuscript')!;
    // The name lookup is the last request before the create.
    drive.afterRequest('GET', `name%20%3D%20%27b.md%27`, () => {
      for (const [id, f] of drive.files) {
        if (id === folder.id || f.parents.includes(folder.id)) drive.files.delete(id);
      }
    });
    await provider.write(project, 'manuscript/b.md', 'b', null);
    expect(sleeps).toHaveLength(0); // a cached folder found missing is re-verified at once
    expect((await provider.list(project)).map((f) => f.path)).toEqual(['manuscript/b.md']);
  });

  it('remove moves the file to the Drive trash instead of deleting it', async () => {
    const { provider, drive, project } = await connected();
    const { revision } = await provider.write(project, 'trash/x.md', 'x', null);
    const file = fileIn(drive, project, 'trash/x.md')!;
    await provider.remove(project, 'trash/x.md', revision);
    expect(drive.files.get(file.id)?.trashed).toBe(true);
    expect(drive.requests.some((r) => r.method === 'DELETE')).toBe(false);
  });

  it('a create whose response was lost is not duplicated on retry', async () => {
    const { provider, drive, project } = await connected();
    await provider.write(project, 'manuscript/seed.md', 'seed', null); // the folder exists
    drive.afterRequest('POST', '/upload/drive/v3/files', () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(provider.write(project, 'manuscript/a.md', 'text', null)).rejects.toBeInstanceOf(
      OfflineError,
    );
    const { revision } = await provider.write(project, 'manuscript/a.md', 'text', null);
    const copies = [...drive.files.values()].filter((f) => f.name === 'a.md');
    expect(copies).toHaveLength(1);
    expect(revision).toBe(copies[0]!.headRevisionId);
    expect(await provider.read(project, 'manuscript/a.md')).toEqual({ text: 'text', revision });
  });

  describe('client-chosen ids for creates', () => {
    it('a lost create is not made twice even when Drive search has not caught up', async () => {
      const { provider, drive, project } = await connected();
      await provider.write(project, 'manuscript/seed.md', 'seed', null);
      drive.hideNewFilesFromSearch = true;
      loseNextResponse(drive, 'POST', '/upload/drive/v3/files');
      await expect(provider.write(project, 'manuscript/a.md', 'text', null)).rejects.toBeInstanceOf(
        OfflineError,
      );
      const before = uploads(drive).length;
      const { revision } = await provider.write(project, 'manuscript/a.md', 'text', null);
      const copies = [...drive.files.values()].filter((f) => f.name === 'a.md');
      expect(copies).toHaveLength(1);
      expect(revision).toBe(copies[0]!.headRevisionId);
      expect(uploads(drive).length).toBe(before + 1); // the create that answered 409; no re-upload
      drive.catchUpSearch();
      expect(
        (await provider.list(project)).find((f) => f.path === 'manuscript/a.md')?.revision,
      ).toBe(revision);
    });

    it('sends the generated id with the create and fetches ids in batches', async () => {
      const { provider, drive, project } = await connected();
      for (let i = 0; i < 5; i++) await provider.write(project, `manuscript/s${i}.md`, 'x', null);
      const generated = count(drive, (u) => u.pathname === '/drive/v3/files/generateIds');
      expect(generated).toBe(1);
      for (let i = 0; i < 5; i++)
        expect(fileIn(drive, project, `manuscript/s${i}.md`)!.id).toMatch(/^g/);
      expect(drive.files.get(project.id)!.id).toMatch(/^g/);
    });

    it('a lost create retried with newer text updates the file it made', async () => {
      const { provider, drive, project } = await connected();
      await provider.write(project, 'manuscript/seed.md', 'seed', null);
      drive.hideNewFilesFromSearch = true;
      loseNextResponse(drive, 'POST', '/upload/drive/v3/files');
      await expect(provider.write(project, 'manuscript/a.md', 'one', null)).rejects.toBeInstanceOf(
        OfflineError,
      );
      const { revision } = await provider.write(project, 'manuscript/a.md', 'one two', null);
      const copies = [...drive.files.values()].filter((f) => f.name === 'a.md');
      expect(copies).toHaveLength(1);
      expect(drive.textOf(copies[0]!.id)).toBe('one two');
      expect(revision).toBe(copies[0]!.headRevisionId);
    });

    it('a lost create whose file was changed meanwhile by someone else is a conflict', async () => {
      const { provider, drive, project } = await connected();
      await provider.write(project, 'manuscript/seed.md', 'seed', null);
      drive.hideNewFilesFromSearch = true;
      loseNextResponse(drive, 'POST', '/upload/drive/v3/files');
      await expect(provider.write(project, 'manuscript/a.md', 'mine', null)).rejects.toBeInstanceOf(
        OfflineError,
      );
      const made = [...drive.files.values()].find((f) => f.name === 'a.md')!;
      drive.setContent(made.id, 'theirs');
      await expect(provider.write(project, 'manuscript/a.md', 'mine', null)).rejects.toBeInstanceOf(
        ConflictError,
      );
      expect(drive.textOf(made.id)).toBe('theirs');
      expect([...drive.files.values()].filter((f) => f.name === 'a.md')).toHaveLength(1);
    });

    it('a lost createProject retried with the same title gives the same folder', async () => {
      const { provider, drive } = await connected();
      drive.hideNewFilesFromSearch = true;
      loseNextResponse(drive, 'POST', '/drive/v3/files?');
      await expect(provider.createProject('Lost')).rejects.toBeInstanceOf(OfflineError);
      const ref = await provider.createProject('Lost');
      const books = [...drive.files.values()].filter((f) => f.name === 'Lost');
      expect(books.map((b) => b.id)).toEqual([ref.id]);
      // A later book with the same title is a new book.
      const twin = await provider.createProject('Lost');
      expect(twin.id).not.toBe(ref.id);
    });

    it('falls back to name lookups when generateIds is unavailable, and says so once', async () => {
      const drive = fakeDrive();
      drive.generateIdsStatus = 404;
      const { provider, diagnostics } = setup(drive);
      await provider.connect();
      const project = await provider.createProject('Book');
      for (let i = 0; i < 3; i++) await provider.write(project, `manuscript/n${i}.md`, 'x', null);
      await provider.createProject('Another');
      expect(diagnostics).toEqual(['generateIds-unavailable']);
      expect((await provider.list(project)).map((f) => f.path).sort()).toEqual([
        'manuscript/n0.md',
        'manuscript/n1.md',
        'manuscript/n2.md',
      ]);
    });

    it('falls back when Drive refuses a create that carries an id', async () => {
      const { provider, drive, diagnostics } = setup();
      await provider.connect();
      drive.rejectClientIds = true;
      const project = await provider.createProject('Book');
      await provider.write(project, 'project.json', '{}', null);
      expect(diagnostics).toEqual(['generateIds-unavailable']);
      expect((await provider.read(project, 'project.json')).text).toBe('{}');
    });

    it('does not fall back on rate limits from generateIds', async () => {
      const { provider: first, drive, project } = await connected();
      await first.write(project, 'manuscript/seed.md', 'seed', null);
      const { provider, diagnostics, sleeps } = setup(drive); // an empty id pool
      // The name lookup just before the create is the last files.list call; then come the ids.
      drive.afterRequest('GET', `name%20%3D%20%27after.md%27`, () => drive.failWith(429, 1));
      await provider.write(project, 'manuscript/after.md', 'x', null);
      expect(diagnostics).toEqual([]);
      expect(sleeps).toHaveLength(1);
      expect(fileIn(drive, project, 'manuscript/after.md')!.id).toMatch(/^g/);
    });
  });

  describe('verified-folder cache', () => {
    it('the first upload of 250 scenes takes about two requests per scene', async () => {
      const { provider, drive, project } = await connected();
      drive.requests.length = 0;
      await provider.list(project);
      await provider.write(project, 'project.json', '{}', null);
      for (let i = 0; i < 250; i++)
        await provider.write(project, `manuscript/s${i}.md`, `t${i}`, null);
      expect(drive.requests.length).toBeLessThanOrEqual(510);
    });

    it('verifies the book folder again after 30 seconds', async () => {
      const { provider, drive, clock, project } = await connected();
      const bookGets = () =>
        count(drive, (u, m) => m === 'GET' && u.pathname === `/drive/v3/files/${project.id}`);
      const { revision } = await provider.write(project, 'project.json', 'a', null);
      const before = bookGets();
      await provider.read(project, 'project.json');
      expect(bookGets()).toBe(before);
      clock.now += 30_001;
      await provider.write(project, 'project.json', 'b', revision);
      expect(bookGets()).toBe(before + 1);
    });

    it('list always verifies the book folder', async () => {
      const { provider, drive, project } = await connected();
      await provider.write(project, 'project.json', 'a', null);
      drive.files.get(project.id)!.trashed = true;
      await expect(provider.list(project)).rejects.toBeInstanceOf(RemoteGoneError);
    });

    it('a book deleted for good inside the cache window is still reported gone', async () => {
      const { provider, drive, project } = await connected();
      const { revision } = await provider.write(project, 'manuscript/a.md', 'a', null);
      deleteTree(drive, project.id);
      await expect(provider.read(project, 'manuscript/a.md')).rejects.toBeInstanceOf(
        RemoteGoneError,
      );
      await expect(
        provider.write(project, 'manuscript/a.md', 'b', revision),
      ).rejects.toBeInstanceOf(RemoteGoneError);
      await expect(provider.write(project, 'manuscript/new.md', 'n', null)).rejects.toBeInstanceOf(
        RemoteGoneError,
      );
      await expect(provider.remove(project, 'manuscript/a.md', revision)).rejects.toBeInstanceOf(
        RemoteGoneError,
      );
    });

    it('a create into a book trashed inside the cache window is reported gone', async () => {
      const { provider, drive, project } = await connected();
      await provider.write(project, 'manuscript/a.md', 'a', null);
      drive.files.get(project.id)!.trashed = true;
      await expect(provider.write(project, 'manuscript/b.md', 'b', null)).rejects.toBeInstanceOf(
        RemoteGoneError,
      );
    });
  });

  describe('timeouts and Retry-After', () => {
    it('a request that does not answer in time is OfflineError, and is aborted', async () => {
      const drive = fakeDrive();
      let signal: AbortSignal | undefined;
      const hanging = ((_input: RequestInfo | URL, init?: RequestInit) => {
        signal = init?.signal ?? undefined;
        return new Promise<Response>(() => {});
      }) as typeof fetch;
      const provider = new GDriveProvider(drive.auth(), hanging, { timeoutMs: 20 });
      await expect(provider.listProjects()).rejects.toBeInstanceOf(OfflineError);
      expect(signal?.aborted).toBe(true);
    });

    it('defaults to a 30 second timeout', async () => {
      vi.useFakeTimers();
      try {
        const drive = fakeDrive();
        const hanging = (() => new Promise<Response>(() => {})) as typeof fetch;
        const provider = new GDriveProvider(drive.auth(), hanging);
        const result = provider.listProjects().catch((e: unknown) => e);
        await vi.advanceTimersByTimeAsync(29_999);
        let settled = false;
        void result.then(() => (settled = true));
        await Promise.resolve();
        expect(settled).toBe(false);
        await vi.advanceTimersByTimeAsync(2);
        expect(await result).toBeInstanceOf(OfflineError);
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([
      [429, undefined, 7, 7000],
      [503, undefined, 2, 2000],
      [403, 'rateLimitExceeded', 3, 3000],
      [429, undefined, 600, 60_000],
    ])('honours Retry-After on %i (%s): %i s', async (status, reason, seconds, expected) => {
      const { provider, drive, sleeps, project } = await connected();
      drive.failWith(status, 1, reason, seconds);
      await provider.list(project);
      expect(sleeps).toEqual([expected]);
    });
  });

  it('an update whose response was lost is reported truthfully on the next read', async () => {
    const { provider, drive, project } = await connected();
    const { revision } = await provider.write(project, 'project.json', 'v1', null);
    drive.afterRequest('PATCH', '/upload/drive/v3/files', () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(provider.write(project, 'project.json', 'v2', revision)).rejects.toBeInstanceOf(
      OfflineError,
    );
    await expect(provider.write(project, 'project.json', 'v2', revision)).rejects.toBeInstanceOf(
      ConflictError,
    );
    const now = await provider.read(project, 'project.json');
    expect(now.text).toBe('v2');
    expect(now.revision).not.toBe(revision);
  });

  it('asks Drive for the revision when an upload response leaves it out', async () => {
    const { provider, drive, project } = await connected();
    drive.omitRevisionInUploadResponses = true;
    const w1 = await provider.write(project, 'project.json', 'v1', null);
    const w2 = await provider.write(project, 'project.json', 'v2', w1.revision);
    const file = fileIn(drive, project, 'project.json')!;
    expect(w2.revision).toBe(file.headRevisionId);
    expect(w1.revision).not.toBe(w2.revision);
  });

  it('derives a revision from modifiedTime, size and checksum when a file has no headRevisionId', async () => {
    const { provider, drive, project } = await connected();
    await provider.write(project, 'project.json', 'v1', null);
    const file = fileIn(drive, project, 'project.json')!;
    file.headRevisionId = null;
    const [listed] = await provider.list(project);
    expect(listed!.revision).toMatch(/^~/);
    expect(listed!.revision).toContain(file.modifiedTime);
    const read = await provider.read(project, 'project.json');
    expect(read.revision).toBe(listed!.revision);
    await expect(
      provider.write(project, 'project.json', 'v2', read.revision),
    ).resolves.toBeDefined();
  });

  it('round-trips names with quotes and backslashes through Drive queries', async () => {
    const { provider, drive, project } = await connected();
    const path = "manuscript/it's a \\ test.md";
    const { revision } = await provider.write(project, path, 'q', null);
    // A second instance has no cached file id, so it must find the file by name.
    expect(await setup(drive).provider.read(project, path)).toEqual({ text: 'q', revision });
    await expect(setup(drive).provider.write(project, path, 'again', null)).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect((await provider.list(project)).map((f) => f.path)).toEqual([path]);
  });

  it('keeps a leading byte order mark', async () => {
    const { provider, project } = await connected();
    await provider.write(project, 'manuscript/bom.md', '﻿text', null);
    expect((await provider.read(project, 'manuscript/bom.md')).text).toBe('﻿text');
  });

  it('sends Authorization on every call and never puts the token in a URL', async () => {
    const { provider, drive, project } = await connected();
    const { revision } = await provider.write(project, 'manuscript/a.md', 'a', null);
    await provider.write(project, 'manuscript/a.md', 'b', revision);
    await provider.list(project);
    const read = await provider.read(project, 'manuscript/a.md');
    await provider.remove(project, 'manuscript/a.md', read.revision);
    await provider.listProjects();
    drive.failWith(400, 1, 'badRequest');
    const error = (await provider.list(project).catch((e: unknown) => e)) as Error;
    expect(drive.requests.length).toBeGreaterThan(10);
    for (const r of drive.requests) {
      expect(r.authorization).toMatch(/^Bearer ya29\.fake-token-\d+$/);
      const token = r.authorization!.slice('Bearer '.length);
      expect(r.url).not.toContain(token);
      expect(r.url).not.toContain('access_token');
      expect(r.url.startsWith('https://www.googleapis.com/')).toBe(true);
      expect(error.message).not.toContain(token);
    }
    expect(error.message).toBe('Google Drive refused the request (400 badRequest).');
  });

  it('never calls a host other than www.googleapis.com', async () => {
    const seen: string[] = [];
    const drive = fakeDrive();
    const spy = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(new Request(input, init).url);
      return drive.fetch(input, init);
    });
    const provider = new GDriveProvider(drive.auth(), spy as typeof fetch, {
      sleep: async () => {},
    });
    await provider.connect();
    const project = await provider.createProject('B');
    await provider.write(project, 'project.json', '{}', null);
    expect(seen.every((u) => new URL(u).origin === 'https://www.googleapis.com')).toBe(true);
  });
});

describe('Drive search lagging behind writes', () => {
  function named(drive: FakeDrive, name: string) {
    return [...drive.files.values()].filter((f) => f.name === name && !drive.isTrashed(f));
  }

  it('files it made while search lags are listed, and the next pass updates them instead of creating new ones', async () => {
    const { provider, drive, project } = await connected();
    drive.hideNewFilesFromSearch = true;
    const manifest = await provider.write(project, 'project.json', '{"v":1}', null);
    const scene = await provider.write(project, 'manuscript/a.md', 'one', null);

    const listed = await provider.list(project);
    expect(listed.map((f) => [f.path, f.revision]).sort()).toEqual([
      ['manuscript/a.md', scene.revision],
      ['project.json', manifest.revision],
    ]);
    await provider.write(project, 'manuscript/a.md', 'one two', scene.revision);
    await provider.list(project);
    expect(named(drive, 'a.md')).toHaveLength(1);
    expect(named(drive, 'project.json')).toHaveLength(1);
    expect(named(drive, 'manuscript')).toHaveLength(1);
    expect(drive.textOf(named(drive, 'a.md')[0]!.id)).toBe('one two');
  });

  it('a fresh provider pass (cache dropped) still finds the folder it made: no second sub-folder', async () => {
    const { provider, drive, project, clock } = await connected();
    drive.hideNewFilesFromSearch = true;
    await provider.write(project, 'manuscript/a.md', 'a', null);
    clock.now += 60_000; // the per-pass folder verification has lapsed
    await provider.list(project);
    await provider.write(project, 'manuscript/b.md', 'b', null);
    clock.now += 60_000;
    await provider.write(project, 'trash/c.md', 'c', null);
    await provider.write(project, 'trash/d.md', 'd', null);
    expect(named(drive, 'manuscript')).toHaveLength(1);
    expect(named(drive, 'trash')).toHaveLength(1);
    expect((await provider.list(project)).map((f) => f.path).sort()).toEqual([
      'manuscript/a.md',
      'manuscript/b.md',
      'trash/c.md',
      'trash/d.md',
    ]);
  });

  it('a remembered file deleted or trashed for real counts as gone', async () => {
    const { provider, drive, project } = await connected();
    drive.hideNewFilesFromSearch = true;
    await provider.write(project, 'manuscript/a.md', 'a', null);
    await provider.write(project, 'manuscript/b.md', 'b', null);
    drive.files.delete(named(drive, 'a.md')[0]!.id);
    named(drive, 'b.md')[0]!.trashed = true;
    expect(await provider.list(project)).toEqual([]);
    await expect(provider.read(project, 'manuscript/a.md')).rejects.toBeInstanceOf(FileMissingError);
    // Gone for real: writing it again makes a new file.
    await provider.write(project, 'manuscript/a.md', 'again', null);
    expect(named(drive, 'a.md')).toHaveLength(1);
  });

  it('a remembered file moved out of the book counts as gone', async () => {
    const { provider, drive, project } = await connected();
    drive.hideNewFilesFromSearch = true;
    await provider.write(project, 'manuscript/a.md', 'a', null);
    named(drive, 'a.md')[0]!.parents = [MY_DRIVE_ID];
    expect(await provider.list(project)).toEqual([]);
  });

  it('a create for a path whose remembered file is live makes no new file', async () => {
    const { provider, drive, project } = await connected();
    drive.hideNewFilesFromSearch = true;
    await provider.write(project, 'manuscript/a.md', 'a', null);
    drive.setContent(named(drive, 'a.md')[0]!.id, 'theirs');
    await expect(provider.write(project, 'manuscript/a.md', 'mine', null)).rejects.toBeInstanceOf(ConflictError);
    expect(named(drive, 'a.md')).toHaveLength(1);
    expect(drive.textOf(named(drive, 'a.md')[0]!.id)).toBe('theirs');
  });

  it('a duplicate with other text is reported with that text; an identical one with none', async () => {
    const { provider, drive, duplicates, project } = await connected();
    await provider.write(project, 'manuscript/a.md', 'mine', null);
    await provider.write(project, 'manuscript/b.md', 'same', null);
    const folder = childFolder(drive, project.id, 'manuscript')!;
    drive.addFile({ name: 'a.md', parents: [folder.id] }, 'other device');
    drive.addFile({ name: 'b.md', parents: [folder.id] }, 'same');
    await provider.list(project);
    const byPath = Object.fromEntries(duplicates.map((d) => [d.path, d.differingTexts]));
    expect(byPath).toEqual({ 'manuscript/a.md': ['mine'], 'manuscript/b.md': [] });
  });
});

describe('GDriveProvider picture files', () => {
  const JPG = picturePath('k3v9q2m8x1ab', 'jpg');
  const PNG = picturePath('p4w8r2n6y0cd', 'png');
  const TRASHED = pictureTrashPath('t7v3n9q2w4ex', 'jpg');
  /** The folder list of the build before pictures (SYNCED_FOLDERS before step 7). */
  const OLD_FOLDERS = ['manuscript', 'bible', 'trash', 'notes'];

  it('creates a picture in one multipart upload with its image type, and updates it with a simple media upload', async () => {
    const { provider, drive, project } = await connected();
    const bytes = pictureBytes(70_000);
    const { revision } = await provider.writeBytes(project, JPG, bytes, 'image/jpeg', null);
    const file = fileIn(drive, project, JPG)!;
    expect(file.mimeType).toBe('image/jpeg');
    expect(drive.bytesOf(file.id)).toEqual(bytes);
    expect(revision).toBe(file.headRevisionId);
    const [create] = uploads(drive);
    expect(create!.method).toBe('POST');
    expect(new URL(create!.url).searchParams.get('uploadType')).toBe('multipart');
    expect(uploads(drive).length).toBe(1);

    const next = pictureBytes(5000, 2);
    await provider.writeBytes(project, JPG, next, 'image/jpeg', revision);
    const update = uploads(drive)[1]!;
    expect(update.method).toBe('PATCH');
    expect(new URL(update.url).searchParams.get('uploadType')).toBe('media');
    expect(update.contentType).toBe('image/jpeg');
    expect(drive.bytesOf(file.id)).toEqual(next);
    // Never the resumable form: a picture is at most 4,000,000 bytes (preflight F5).
    expect(drive.requests.some((r) => r.url.includes('resumable'))).toBe(false);
  });

  it('reads a picture’s bytes as stored, never through a text decode', async () => {
    const { provider, drive, project } = await connected();
    // Not valid UTF-8: a lone continuation byte, an overlong form, a cut-off sequence, a BOM.
    const bytes = new Uint8Array([0x80, 0xc0, 0xaf, 0xe2, 0x82, 0xff, 0xfe, 0xef, 0xbb, 0xbf, 0x00]);
    await provider.writeBytes(project, PNG, bytes, 'image/png', null);
    const other = drive.addFile({ name: 'q1w2e3r4t5y6.png', mimeType: 'image/png', parents: [childFolder(drive, project.id, 'images')!.id] }, bytes);
    expect((await provider.readBytes(project, PNG)).bytes).toEqual(bytes);
    expect((await setup(drive).provider.readBytes(project, picturePath('q1w2e3r4t5y6', 'png'))).bytes).toEqual(drive.bytesOf(other.id));
  });

  it('refuses a picture too large, of the wrong type or at a text path before any request', async () => {
    const { provider, drive, project } = await connected();
    const before = drive.requests.length;
    await expect(provider.writeBytes(project, JPG, new Uint8Array(4_000_001), 'image/jpeg', null)).rejects.toThrow('at most 4,000,000 bytes');
    await expect(provider.writeBytes(project, JPG, pictureBytes(10), 'image/png', null)).rejects.toThrow('stored as image/jpeg');
    await expect(provider.writeBytes(project, 'manuscript/a.md', pictureBytes(10), 'image/jpeg', null)).rejects.toThrow('Not a picture file');
    await expect(provider.readBytes(project, 'project.json')).rejects.toThrow('Not a picture file');
    await expect(provider.read(project, JPG)).rejects.toThrow('Not a text file');
    await expect(provider.write(project, TRASHED, 'text', null)).rejects.toThrow('Not a text file');
    expect(drive.requests.length).toBe(before);
  });

  it('a picture file over 4,000,000 bytes is refused by the size Drive gives, without downloading it, and left there', async () => {
    const { provider, drive, project } = await connected();
    await provider.writeBytes(project, JPG, pictureBytes(10), 'image/jpeg', null);
    const big = drive.addFile({ name: 'p4w8r2n6y0cd.png', mimeType: 'image/png', parents: [childFolder(drive, project.id, 'images')!.id] }, new Uint8Array(4_000_001));
    const downloads = () => count(drive, (u) => u.searchParams.get('alt') === 'media');
    const before = downloads();
    await expect(provider.readBytes(project, PNG)).rejects.toMatchObject({ name: 'PictureTooLargeError', path: PNG, size: 4_000_001 });
    expect(downloads()).toBe(before);
    expect(drive.isTrashed(big)).toBe(false);
    expect((await provider.list(project)).map((f) => f.path).sort()).toEqual([JPG, PNG].sort());
  });

  it('lists picture files in images/ and the trash, and nothing else there', async () => {
    const { provider, drive, project } = await connected();
    await provider.writeBytes(project, JPG, pictureBytes(10), 'image/jpeg', null);
    await provider.writeBytes(project, TRASHED, pictureBytes(10), 'image/jpeg', null);
    await provider.write(project, 'manuscript/a.md', 'a', null);
    const images = childFolder(drive, project.id, 'images')!;
    const manuscript = childFolder(drive, project.id, 'manuscript')!;
    for (const name of ['.hidden.jpg', '~lock.png', 'a.webp', 'a.jpeg', 'a.JPG', 'a.md', 'a.gif', 'IMG_2041.jpg', 'ABCDEFGHIJKL.png']) {
      drive.addFile({ name, mimeType: 'image/jpeg', parents: [images.id] }, pictureBytes(3));
    }
    drive.addFile({ name: 'doc.png', mimeType: 'application/vnd.google-apps.drawing', parents: [images.id] });
    const sub = drive.addFile({ name: 'sub', mimeType: FOLDER_MIME, parents: [images.id] });
    drive.addFile({ name: 'x1x1x1x1x1x1.jpg', mimeType: 'image/jpeg', parents: [sub.id] }, pictureBytes(3));
    drive.addFile({ name: 'y1y1y1y1y1y1.jpg', mimeType: 'image/jpeg', parents: [manuscript.id] }, pictureBytes(3));
    drive.addFile({ name: 'z1z1z1z1z1z1.png', mimeType: 'image/png', parents: [project.id] }, pictureBytes(3));
    expect((await setup(drive).provider.list(project)).map((f) => f.path).sort()).toEqual([TRASHED, JPG, 'manuscript/a.md'].sort());
  });

  it('a create whose answer was lost is not made twice: the same bytes are adopted, other bytes there are a conflict', async () => {
    const { provider, drive, project } = await connected();
    loseNextResponse(drive, 'POST', 'uploadType=multipart');
    await expect(provider.writeBytes(project, JPG, pictureBytes(100), 'image/jpeg', null)).rejects.toBeInstanceOf(OfflineError);
    const { revision } = await provider.writeBytes(project, JPG, pictureBytes(100), 'image/jpeg', null);
    expect(revision).toBe(fileIn(drive, project, JPG)!.headRevisionId);

    loseNextResponse(drive, 'POST', 'uploadType=multipart');
    await expect(provider.writeBytes(project, PNG, pictureBytes(100), 'image/png', null)).rejects.toBeInstanceOf(OfflineError);
    drive.setContent(fileIn(drive, project, PNG)!.id, 'changed elsewhere');
    await expect(provider.writeBytes(project, PNG, pictureBytes(100), 'image/png', null)).rejects.toBeInstanceOf(ConflictError);
    expect(drive.textOf(fileIn(drive, project, PNG)!.id)).toBe('changed elsewhere');
    const names = [...drive.files.values()].filter((f) => !drive.isTrashed(f) && f.mimeType !== FOLDER_MIME).map((f) => f.name);
    expect(names.sort()).toEqual(['k3v9q2m8x1ab.jpg', 'p4w8r2n6y0cd.png']);
  });

  it('two copies of one picture: the newer is used, the other is reported and left in Drive, and neither is read as text', async () => {
    const { provider, drive, duplicates, project } = await connected();
    await provider.writeBytes(project, JPG, pictureBytes(50), 'image/jpeg', null);
    const images = childFolder(drive, project.id, 'images')!;
    const newer = drive.addFile({ name: 'k3v9q2m8x1ab.jpg', mimeType: 'image/jpeg', parents: [images.id] }, pictureBytes(60, 7));
    const downloadsBefore = count(drive, (u) => u.searchParams.get('alt') === 'media');
    const listed = await provider.list(project);
    expect(listed.find((f) => f.path === JPG)!.revision).toBe(newer.headRevisionId);
    expect(count(drive, (u) => u.searchParams.get('alt') === 'media')).toBe(downloadsBefore);
    expect(duplicates).toEqual([expect.objectContaining({ path: JPG, keptId: newer.id, differingTexts: [] })]);
    expect((await provider.readBytes(project, JPG)).bytes).toEqual(pictureBytes(60, 7));
    expect([...drive.files.values()].filter((f) => f.name === 'k3v9q2m8x1ab.jpg' && !drive.isTrashed(f))).toHaveLength(2);
  });

  it('sends the token only to www.googleapis.com, in the Authorization header', async () => {
    const seen: Request[] = [];
    const drive = fakeDrive();
    const provider = new GDriveProvider(drive.auth(), ((input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(new Request(input, init));
      return drive.fetch(input, init);
    }) as typeof fetch, { sleep: async () => {} });
    await provider.connect();
    const project = await provider.createProject('B');
    const { revision } = await provider.writeBytes(project, JPG, pictureBytes(30), 'image/jpeg', null);
    await provider.readBytes(project, JPG);
    await provider.writeBytes(project, JPG, pictureBytes(31), 'image/jpeg', revision);
    await provider.remove(project, JPG, (await provider.list(project))[0]!.revision);
    for (const r of seen) {
      expect(new URL(r.url).origin).toBe('https://www.googleapis.com');
      expect(r.headers.get('authorization')).toMatch(/^Bearer ya29\.fake-token-\d+$/);
      expect(r.url).not.toContain('fake-token');
    }
  });

  describe('the byte timeout (30 s plus 1 s per 20 kB, preflight F4)', () => {
    /** Answers every request matching `slow` after `ms`; the rest at once. */
    function slowDrive(slow: (url: URL, method: string) => boolean, ms: number) {
      const drive = fakeDrive();
      const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        if (slow(new URL(request.url), request.method)) await new Promise((r) => setTimeout(r, ms));
        return drive.fetch(input, init);
      }) as typeof fetch;
      return { drive, provider: new GDriveProvider(drive.auth(), fetchImpl, { sleep: async () => {}, timeoutMs: 30 }) };
    }
    const isUpload = (url: URL) => url.pathname.startsWith('/upload/');
    const isDownload = (url: URL) => url.searchParams.get('alt') === 'media';

    it('an upload or download of a picture gets its own allowance; text keeps the usual one', async () => {
      const up = slowDrive(isUpload, 300);
      await up.provider.connect();
      const project = await up.provider.createProject('B');
      await expect(up.provider.write(project, 'manuscript/a.md', 'a', null)).rejects.toBeInstanceOf(OfflineError);
      await expect(up.provider.writeBytes(project, JPG, pictureBytes(10), 'image/jpeg', null)).resolves.toBeDefined();

      const down = slowDrive(isDownload, 300);
      const ref = await down.provider.createProject('C');
      down.drive.addFile({ name: 'project.json', parents: [ref.id] }, '{}');
      const images = down.drive.addFile({ name: 'images', mimeType: FOLDER_MIME, parents: [ref.id] });
      down.drive.addFile({ name: 'k3v9q2m8x1ab.jpg', mimeType: 'image/jpeg', parents: [images.id] }, pictureBytes(10));
      await expect(down.provider.read(ref, 'project.json')).rejects.toBeInstanceOf(OfflineError);
      expect((await down.provider.readBytes(ref, JPG)).bytes).toEqual(pictureBytes(10));
    });

    it('a picture upload that takes longer than its allowance is OfflineError', async () => {
      const { provider } = slowDrive(isUpload, 1300); // 10 bytes: 30 ms + 1 s
      await provider.connect();
      const project = await provider.createProject('B');
      await expect(provider.writeBytes(project, JPG, pictureBytes(10), 'image/jpeg', null)).rejects.toBeInstanceOf(OfflineError);
    });
  });

  describe('a device on the build before pictures (its folders without images)', () => {
    it('neither lists nor touches a picture file; its text goes on as before; every picture is left as it was', async () => {
      const { provider: today, drive, project } = await connected();
      await today.write(project, 'project.json', '{}', null);
      await today.writeBytes(project, JPG, pictureBytes(500), 'image/jpeg', null);
      await today.writeBytes(project, TRASHED, pictureBytes(600), 'image/jpeg', null);
      const snapshot = () =>
        [...drive.files.values()]
          .filter((f) => /\.(jpg|png)$/.test(f.name))
          .map((f) => ({ id: f.id, rev: f.headRevisionId, trashed: drive.isTrashed(f), bytes: [...drive.bytesOf(f.id)] }));
      const before = snapshot();
      expect(before).toHaveLength(2);

      const old = new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {}, folders: OLD_FOLDERS });
      expect(SYNCED_FOLDERS).toContain('images');
      expect((await old.list(project)).map((f) => f.path)).toEqual(['project.json']);
      const requests = drive.requests.length;
      for (const call of [
        () => old.readBytes(project, JPG),
        () => old.writeBytes(project, JPG, pictureBytes(1), 'image/jpeg', null),
        () => old.remove(project, JPG, 'any'),
        () => old.remove(project, TRASHED, 'any'),
      ]) {
        await expect(call()).rejects.toThrow('Invalid path');
      }
      expect(drive.requests.length).toBe(requests);
      const scene = await old.write(project, 'manuscript/s.md', 'scene', null);
      await old.write(project, 'trash/s.md', 'scene', null);
      await old.remove(project, 'manuscript/s.md', scene.revision);
      expect((await old.list(project)).map((f) => f.path).sort()).toEqual(['project.json', 'trash/s.md']);
      expect(snapshot()).toEqual(before);
    });
  });
});

describe('safeFolderName', () => {
  it('cut at 100 characters, never leaves a trailing dot or space or half an emoji', () => {
    expect(safeFolderName(`${'a'.repeat(98)} .tail`)).toBe('a'.repeat(98));
    const name = safeFolderName(`${'b'.repeat(99)}😀😀`);
    expect(name).toBe(`${'b'.repeat(99)}😀`);
    expect(name.isWellFormed()).toBe(true);
  });
});

describe('GDriveProvider app files', () => {
  it('keeps them in the hidden app-data folder, searched with spaces=appDataFolder, never in My Drive', async () => {
    const { drive, provider, project } = await connected();
    await provider.appData.writeAppFile('settings.json', '{"version":1}', null);
    const [file] = [...drive.files.values()].filter((f) => f.name === 'settings.json');
    expect(file?.parents).toEqual([APP_DATA_ID]);
    expect(file?.mimeType).toBe('application/json');
    expect(drive.inAppData(file!)).toBe(true);
    const searches = drive.requests.filter((r) => r.method === 'GET' && new URL(r.url).searchParams.has('q'));
    const appSearches = searches.filter((r) => new URL(r.url).searchParams.get('q')!.includes("'appDataFolder' in parents"));
    expect(appSearches.length).toBeGreaterThan(0);
    for (const r of appSearches) expect(new URL(r.url).searchParams.get('spaces')).toBe('appDataFolder');
    expect(await provider.listProjects()).toEqual([project]);
    expect(await provider.list(project)).toEqual([]);
  });

  it('finds a file it just made even while Drive search lags behind', async () => {
    const { drive, provider } = await connected();
    drive.hideNewFilesFromSearch = true;
    const { revision } = await provider.appData.writeAppFile('vault.json', 'v1', null);
    expect(await provider.appData.readAppFile('vault.json')).toEqual({ text: 'v1', revision });
    await expect(provider.appData.writeAppFile('vault.json', 'again', null)).rejects.toBeInstanceOf(ConflictError);
  });

  it('sees a file another device made, by search', async () => {
    const drive = fakeDrive();
    const a = setup(drive).provider;
    const b = setup(drive).provider;
    await a.appData.writeAppFile('settings.json', 'from a', null);
    expect((await b.appData.readAppFile('settings.json'))?.text).toBe('from a');
  });

  it('a refused app-data folder (drive.appdata not allowed) is AppDataUnavailableError, and books still work', async () => {
    const { drive, provider, project } = await connected();
    drive.appDataAllowed = false;
    await expect(provider.appData.readAppFile('settings.json')).rejects.toBeInstanceOf(AppDataUnavailableError);
    await expect(provider.appData.writeAppFile('settings.json', 'x', null)).rejects.toBeInstanceOf(AppDataUnavailableError);
    await provider.write(project, 'project.json', '{}', null);
    expect((await provider.read(project, 'project.json')).text).toBe('{}');
  });

  it('a rate-limit 403 on an app file is retried, not taken as a refusal', async () => {
    const { drive, provider, sleeps } = await connected();
    drive.failWith(403, 1, 'userRateLimitExceeded');
    expect(await provider.appData.readAppFile('settings.json')).toBeNull();
    expect(sleeps).toHaveLength(1);
  });

  it('a 401 on an app file signs in again silently, as for books', async () => {
    const { drive, provider, auth } = await connected();
    drive.expireTokens();
    expect(await provider.appData.readAppFile('settings.json')).toBeNull();
    expect(auth.invalidations).toBe(1);
    expect(auth.interactiveCalls).toBe(1);
  });
});
