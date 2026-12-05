import { describe, expect, it, vi } from 'vitest';
import { GDriveProvider, type DuplicateReport } from './gdriveProvider';
import { providerContract } from './providerContract';
import { FOLDER_MIME, MY_DRIVE_ID, fakeDrive, type FakeDrive } from './testing/fakeDrive';
import {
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
  const provider = new GDriveProvider(auth, drive.fetch, {
    sleep: async (ms) => void sleeps.push(ms),
    onDuplicate: (report) => void duplicates.push(report),
  });
  return { drive, auth, provider, sleeps, duplicates };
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
    deleteProject: async (ref) => {
      for (const [id, file] of drive.files) {
        if (id === ref.id || file.parents.includes(ref.id)) drive.files.delete(id);
      }
    },
  };
});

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
    expect(fileIn(drive, project, 'manuscript/b.md')).toBeUndefined();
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
      { project, path: 'manuscript/a.md', keptId: newer.id, ignoredIds: [older.id] },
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
    const metadataUrl = `/files/${folder.id}?fields`;
    // The folder is checked once to look the name up and once more just before the create.
    drive.afterRequest('GET', metadataUrl, () =>
      drive.afterRequest('GET', metadataUrl, () => {
        for (const [id, f] of drive.files) {
          if (id === folder.id || f.parents.includes(folder.id)) drive.files.delete(id);
        }
      }),
    );
    await provider.write(project, 'manuscript/b.md', 'b', null);
    expect(sleeps).toHaveLength(1);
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
    await expect(provider.write(project, 'manuscript/a.md', 'text', null)).rejects.toBeInstanceOf(
      ConflictError,
    );
    const copies = [...drive.files.values()].filter((f) => f.name === 'a.md');
    expect(copies).toHaveLength(1);
    expect(await provider.read(project, 'manuscript/a.md')).toMatchObject({ text: 'text' });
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
