// Sharing as a OneDrive link, inside today's permission, against the strict fake Graph (step 11
// T6; plan Task 11 as cut down by preflight F1, with C, F8, F18, F20, F21, F22). No real request
// is made anywhere here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ONEDRIVE_SHARE_TEXT, isHandedOver, onedriveShareTarget } from './onedriveShare';
import { ShareError, type LinkTarget, type MadeCopy } from './targets';
import type { ShareRecord } from './types';
import { GRAPH, fakeGraph, type FakeGraph, type FakeGraphItem } from '../storage/testing/fakeGraph';
import { MicrosoftAuthRequiredError } from '../storage/microsoftAuth';

const WORD = new Uint8Array([0x50, 0x4b, 3, 4, 0, 255, 13, 10, 45, 45, 0x80, 0xfe, 0, 1]);
const WORD_2 = new Uint8Array([0x50, 0x4b, 3, 4, 9, 9, 9]);
const SHARE = 'share0000001';
const BOOK = 'book00000001';
const CHUNK = 10 * 320 * 1024;
const NAME = 'The Salt Road - The Crossing';

interface Setup {
  graph: FakeGraph;
  target: LinkTarget;
  auth: ReturnType<FakeGraph['auth']>;
  sleeps: number[];
  /** Every request the target made, in order: "METHOD path?query". */
  sent(): string[];
}

function setup(wrap?: (graph: FakeGraph) => typeof fetch, graph: FakeGraph = fakeGraph()): Setup {
  const auth = graph.auth();
  const sleeps: number[] = [];
  const target = onedriveShareTarget(
    { getToken: auth.getToken, invalidate: auth.invalidate, isConfigured: () => true },
    { fetchImpl: wrap ? wrap(graph) : (i, init) => graph.fetch(i, init), sleep: async (ms) => void sleeps.push(ms) },
  );
  return { graph, target, auth, sleeps, sent: () => graph.requests.map((r) => `${r.method} ${decodeURIComponent(r.url.replace(GRAPH, ''))}`) };
}

/** A fake in which Microsoft lets the app-folder sign-in make a link. */
function linking(wrap?: (graph: FakeGraph) => typeof fetch): Setup {
  const graph = fakeGraph();
  graph.appFolderMayCreateLinks = true;
  return setup(wrap, graph);
}

const input = (over: Partial<Parameters<LinkTarget['create']>[0]> = {}) => ({ shareId: SHARE, bookId: BOOK, name: NAME, docx: WORD, access: 'view' as const, ...over });

/**
 * The record as the Share dialog leaves it: written as shared when the copy was up, then with the
 * link Microsoft made, or, when it made none (the hand-over), stamped as not shared with no access.
 */
function recordOf(made: { remoteId: string; permissionId: string | null; link: string | null }, over: Partial<ShareRecord> = {}): ShareRecord {
  const at = '2026-12-08T10:00:00.000Z';
  const linked = made.link !== null;
  return {
    id: SHARE,
    what: { kind: 'book' },
    title: 'The Salt Road',
    where: 'onedrive',
    access: linked ? 'view' : null,
    link: made.link,
    remoteId: made.remoteId,
    permissionId: made.permissionId,
    fileName: `${NAME}.docx`,
    options: { sceneTitles: false, notes: false, paper: 'a4', cover: false },
    sharedAt: at,
    updatedAt: at,
    linkCreatedAt: at,
    accessChangedAt: at,
    stoppedAt: linked ? null : '2026-12-08T10:00:01.000Z',
    copyDeletedAt: null,
    removedAt: null,
    ...over,
  };
}

/** A copy behind a link the app made. */
async function shared(s: Setup) {
  const made = await s.target.create(input(), () => {});
  if (made.link === null) throw new Error('no link');
  return { made, record: recordOf(made) };
}

/** A copy Microsoft would not link: handed over to the writer. */
async function handedOver(s: Setup) {
  const made = await s.target.create(input(), () => {});
  if (made.link !== null) throw new Error('a link');
  return { made, record: recordOf(made) };
}

const caught = async (p: Promise<unknown>): Promise<ShareError> => {
  const e = await p.then(
    () => null,
    (error: unknown) => error,
  );
  if (!(e instanceof ShareError)) throw new Error(`Expected a ShareError, got ${String(e)}`);
  return e;
};
const child = (graph: FakeGraph, parentId: string, name: string): FakeGraphItem | undefined => graph.children(parentId).find((i) => i.name === name);
const copiesFolder = (graph: FakeGraph, name = 'Shared copies') => child(graph, graph.approotId(), name);
/** The folder of one record's copy: named by the record's id, in the copies folder. */
const recordFolder = (graph: FakeGraph, id = SHARE, name = 'Shared copies') => child(graph, copiesFolder(graph, name)!.id, id);
/** Every copy: each is in the folder of its record. */
const copies = (graph: FakeGraph, name = 'Shared copies') => graph.children(copiesFolder(graph, name)!.id).flatMap((f) => graph.children(f.id));
const urlOf = (input: RequestInfo | URL) => (input instanceof Request ? input.url : String(input));
const methodOf = (input: RequestInfo | URL, init?: RequestInit) => init?.method ?? (input instanceof Request ? input.method : 'GET');

/** The request reaches OneDrive, but the answer never comes back (once). */
function loseAnswer(method: string, urlPart: string) {
  return (graph: FakeGraph): typeof fetch => {
    let armed = true;
    return async (i, init) => {
      const response = await graph.fetch(i, init);
      if (armed && methodOf(i, init) === method && urlOf(i).includes(urlPart)) {
        armed = false;
        throw new TypeError('Failed to fetch');
      }
      return response;
    };
  };
}

/** Answers a matching request in place of the fake. */
function answerInstead(match: (method: string, url: string) => boolean, answer: (real: () => Promise<Response>) => Promise<Response>) {
  return (graph: FakeGraph): typeof fetch =>
    async (i, init) =>
      match(methodOf(i, init), urlOf(i)) ? answer(() => graph.fetch(i, init)) : graph.fetch(i, init);
}

let logged: ReturnType<typeof vi.spyOn>[];
beforeEach(() => {
  logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
});
afterEach(() => {
  // Nothing is ever logged: a line could hold the copy's name, a link or an id.
  for (const spy of logged) expect(spy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe('create, when Microsoft will not make a link with the access the app has (F1.3)', () => {
  it('uploads the copy to Shared copies in the app folder, asks for the link once, and hands over: no link, the address to open it in OneDrive', async () => {
    const s = setup();
    const steps: string[] = [];
    const made = await s.target.create(input(), (step) => steps.push(step));
    expect(steps).toEqual(['upload', 'link']);
    const [copy] = copies(s.graph);
    expect(copy!.name).toBe(`${NAME}.docx`);
    expect(s.graph.bytesOf(copy!.id)).toEqual(WORD);
    expect(copiesFolder(s.graph)!.parentId).toBe(s.graph.approotId());
    expect(made).toEqual({ remoteId: copy!.id, permissionId: null, link: null, openUrl: `https://onedrive.live.com/?id=${copy!.id}` });
    expect(s.graph.linksOf(copy!.id)).toEqual([]);
    expect(s.sent().filter((r) => r.includes('/createLink'))).toHaveLength(1);
    // No wider permission is asked for, no sign-in window, and the sign-in is not thrown away.
    expect(s.auth.interactiveCalls).toBe(0);
    expect(s.auth.invalidations).toBe(0);
    expect(s.graph.tokenRequests).toEqual([]);
  });

  it('the requests of a first share, exactly', async () => {
    const s = setup();
    await s.target.create(input(), () => {});
    const root = s.graph.approotId();
    const folder = copiesFolder(s.graph)!.id;
    const [copy] = copies(s.graph);
    expect(s.sent()).toEqual([
      'GET /me/drive/special/approot',
      `GET /me/drive/items/${root}:/Shared copies?$select=id,folder`,
      `POST /me/drive/items/${root}/children`,
      `GET /me/drive/items/${folder}:/${SHARE}?$select=id,folder`,
      `POST /me/drive/items/${folder}/children`,
      `PUT /me/drive/items/${recordFolder(s.graph)!.id}:/${NAME}.docx:/content?@microsoft.graph.conflictBehavior=rename`,
      `POST /me/drive/items/${copy!.id}/createLink`,
    ]);
  });

  it('`uploaded` is told of the copy when it is up and before the link is asked for; OneDrive names no link yet', async () => {
    const s = linking();
    const seen: Array<{ copy: { remoteId: string; link: string | null }; linkAsked: boolean }> = [];
    const made = await s.target.create(input({ uploaded: async (copy) => void seen.push({ copy, linkAsked: s.sent().some((r) => r.includes('/createLink')) }) }), () => {});
    expect(seen).toEqual([{ copy: { remoteId: made.remoteId, link: null }, linkAsked: false }]);
    expect(made.link).not.toBeNull();
  });

  it('when `uploaded` rejects (the copy could not be recorded) no link is asked for, the copy goes to the recycle bin, and its error is passed on', async () => {
    const s = linking();
    const refusal = new ShareError('refused', 'Not recorded.');
    const steps: string[] = [];
    expect(await caught(s.target.create(input({ uploaded: () => Promise.reject(refusal) }), (step) => steps.push(step)))).toBe(refusal);
    expect(steps).toEqual(['upload']);
    expect(copies(s.graph)).toEqual([]);
    expect(s.sent().some((r) => r.includes('/createLink'))).toBe(false);
  });

  it('a 401 to the link request is the same refusal: handed over, asked once, the sign-in kept', async () => {
    const s = setup();
    s.graph.afterRequest('PUT', '/content', () => s.graph.failWith(401, 1, undefined, 'unauthenticated'));
    const made = await s.target.create(input(), () => {});
    expect(made.link).toBeNull();
    expect(made.permissionId).toBeNull();
    expect(s.sent().filter((r) => r.includes('/createLink'))).toHaveLength(1);
    expect(s.auth.invalidations).toBe(0);
  });

  it('a 403 with a code the app does not know is the same refusal: the copy is private either way, so it is handed over (T6 review M4)', async () => {
    const s = linking(
      answerInstead(
        (m, url) => m === 'POST' && url.endsWith('/createLink'),
        async () => Response.json({ error: { code: 'somethingNew', message: 'x' } }, { status: 403 }),
      ),
    );
    const made = await s.target.create(input(), () => {});
    expect(made.link).toBeNull();
    expect('openUrl' in made && made.openUrl).toBe(`https://onedrive.live.com/?id=${made.remoteId}`);
    expect(s.graph.linksOf(made.remoteId)).toEqual([]);
  });

  it('when the copy could not be recorded, or sharing was cancelled, the folder made for it goes with it', async () => {
    const s = setup();
    await expect(s.target.create(input({ uploaded: () => Promise.reject(new Error('not saved')) }), () => {})).rejects.toThrow('not saved');
    expect(copies(s.graph)).toEqual([]);
    expect(recordFolder(s.graph)).toBeUndefined();
  });

  it('an address of the copy that is not https on a Microsoft host is not passed on: OneDrive’s own front page is', async () => {
    const s = setup(
      answerInstead(
        (m, url) => m === 'PUT' && url.includes('/content'),
        async (real) => {
          const body = (await (await real()).json()) as Record<string, unknown>;
          return new Response(JSON.stringify({ ...body, webUrl: 'https://evil.example.com/x' }), { status: 201, headers: { 'Content-Type': 'application/json' } });
        },
      ),
    );
    const made = (await s.target.create(input(), () => {})) as Extract<MadeCopy, { link: null }>;
    expect(made.openUrl).toBe('https://onedrive.live.com/');
  });
});

describe('create, when Microsoft makes the link', () => {
  it('returns the link and its permission id; the link is a view link anyone can open', async () => {
    const s = linking();
    const steps: string[] = [];
    const made = await s.target.create(input(), (step) => steps.push(step));
    const [copy] = copies(s.graph);
    const [link] = s.graph.linksOf(copy!.id);
    expect(steps).toEqual(['upload', 'link']);
    expect(made).toEqual({ remoteId: copy!.id, permissionId: expect.stringMatching(/^PERM\d+$/), link });
    expect(new URL(link!).hostname).toBe('1drv.ms');
    expect(s.sent().filter((r) => r.includes('/createLink'))).toHaveLength(1);
  });

  it('every request goes to graph.microsoft.com with the token in the header, and no address holds it', async () => {
    const s = linking();
    await s.target.create(input(), () => {});
    expect(s.graph.requests.length).toBeGreaterThan(3);
    for (const r of s.graph.requests) {
      expect(new URL(r.url).origin).toBe('https://graph.microsoft.com');
      expect(r.authorization).toMatch(/^Bearer EwB-fake-access-\d+$/);
      expect(r.url).not.toMatch(/EwB-fake-access|access_token/);
    }
    expect(s.auth.interactiveCalls).toBe(0);
  });

  it('never writes under the special/approot path: the app folder is looked up and then addressed by its id (F21)', async () => {
    const s = linking();
    await s.target.create(input(), () => {});
    expect(s.sent().filter((r) => r.includes('/special/approot'))).toEqual(['GET /me/drive/special/approot']);
  });

  it('an organisation forbids links anyone can open: not-allowed, and the copy is left in OneDrive, private', async () => {
    const s = linking();
    s.graph.blockAnonymousLinks = true;
    const error = await caught(s.target.create(input(), () => {}));
    expect(error.code).toBe('not-allowed');
    expect(error.message).toBe(
      'Microsoft did not allow a link that anyone can open. If this is a work or school account, your organisation may have turned such links off. The copy is in your OneDrive, not shared.',
    );
    const [copy] = copies(s.graph);
    expect(error.left).toEqual({ remoteId: copy!.id, link: null, linkState: 'none' });
    expect(s.graph.linksOf(copy!.id)).toEqual([]);
    expect(s.sent().filter((r) => r.includes('/createLink'))).toHaveLength(1);
  });

  it('the link request is not tried again when OneDrive is not answering: it asks what links the copy has, and none means none', async () => {
    const s = linking();
    s.graph.afterRequest('PUT', '/content', () => s.graph.failWith(503, 1));
    const error = await caught(s.target.create(input(), () => {}));
    expect(error.code).toBe('offline');
    const [copy] = copies(s.graph);
    expect(error.left).toEqual({ remoteId: copy!.id, link: null, linkState: 'none' });
    expect(s.sent().filter((r) => r.includes('/createLink'))).toHaveLength(1);
    expect(s.sent().at(-1)).toBe(`GET /me/drive/items/${copy!.id}/permissions`);
    expect(s.sleeps).toEqual([]);
  });

  it('the answer to the link request is lost, but Microsoft made the link: found by asking, and returned as made', async () => {
    const s = linking(loseAnswer('POST', '/createLink'));
    const made = await s.target.create(input(), () => {});
    const [copy] = copies(s.graph);
    expect(made).toEqual({ remoteId: copy!.id, permissionId: expect.stringMatching(/^PERM/), link: s.graph.linksOf(copy!.id)[0] });
  });

  it('the connection is lost for good after the link request was sent: the link’s state is unknown, and the error says so', async () => {
    const s = linking((graph) => {
      let dead = false;
      return async (i, init) => {
        if (dead) throw new TypeError('Failed to fetch');
        const response = await graph.fetch(i, init);
        if (urlOf(i).includes('/createLink')) {
          dead = true;
          throw new TypeError('Failed to fetch');
        }
        return response;
      };
    });
    const error = await caught(s.target.create(input(), () => {}));
    expect(error.code).toBe('offline');
    const [copy] = copies(s.graph);
    expect(error.left).toEqual({ remoteId: copy!.id, link: null, linkState: 'unknown' });
  });

  it('a link Microsoft returns that is not https on a OneDrive host is never passed on; the copy is reported as perhaps shared', async () => {
    const s = linking(
      answerInstead(
        (m, url) => m === 'POST' && url.includes('/createLink'),
        async (real) => {
          const body = (await (await real()).json()) as { id: string };
          return new Response(JSON.stringify({ id: body.id, roles: ['read'], link: { type: 'view', scope: 'anonymous', webUrl: 'javascript:alert(1)' } }), { status: 201 });
        },
      ),
    );
    const error = await caught(s.target.create(input(), () => {}));
    expect(error.code).toBe('refused');
    expect(error.message).toBe(ONEDRIVE_SHARE_TEXT.linkUnreadable);
    expect(error.left).toEqual({ remoteId: copies(s.graph)[0]!.id, link: null, linkState: 'unknown' });
  });
});

describe('create: the copies folder (F21)', () => {
  it('is made once, explicitly, and reused', async () => {
    const s = setup();
    await s.target.create(input(), () => {});
    await s.target.create(input({ shareId: 'share0000002', name: 'Other' }), () => {});
    expect(s.graph.children(s.graph.approotId()).map((i) => i.name)).toEqual(['Shared copies']);
    expect(copies(s.graph).map((i) => i.name)).toEqual([`${NAME}.docx`, 'Other.docx']);
    // Each copy is in a folder of its own, named by its record's id.
    expect(s.graph.children(copiesFolder(s.graph)!.id).map((i) => i.name)).toEqual([SHARE, 'share0000002']);
    expect(copies(s.graph).map((i) => s.graph.items.get(i.parentId!)!.name)).toEqual([SHARE, 'share0000002']);
    expect(s.sent().filter((r) => r.startsWith('POST') && r.endsWith(`${s.graph.approotId()}/children`))).toHaveLength(1);
  });

  it('a book called “Shared copies” is not the copies folder: the copies go to “Shared copies (2)”, and the book is untouched', async () => {
    const s = setup();
    const book = s.graph.addItem('Shared copies', s.graph.approotId());
    s.graph.addItem('project.json', book.id, '{}');
    await s.target.create(input(), () => {});
    expect(s.graph.children(book.id).map((i) => i.name)).toEqual(['project.json']);
    expect(copies(s.graph, 'Shared copies (2)').map((i) => i.name)).toEqual([`${NAME}.docx`]);
    // And the next share finds it again.
    await s.target.create(input({ shareId: 'share0000002', name: 'Other' }), () => {});
    expect(copies(s.graph, 'Shared copies (2)')).toHaveLength(2);
    expect(s.graph.children(s.graph.approotId()).map((i) => i.name)).toEqual(['Shared copies', 'Shared copies (2)']);
  });

  it('two books of that name: the third name is used', async () => {
    const s = setup();
    for (const name of ['Shared copies', 'Shared copies (2)']) s.graph.addItem('project.json', s.graph.addItem(name, s.graph.approotId()).id, '{}');
    await s.target.create(input(), () => {});
    expect(copies(s.graph, 'Shared copies (3)')).toHaveLength(1);
  });

  it('made by another device in the same moment (409): found and used', async () => {
    const s = setup((graph) => {
      let first = true;
      return async (i, init) => {
        if (first && methodOf(i, init) === 'POST' && urlOf(i).endsWith('/children')) {
          first = false;
          graph.addItem('Shared copies', graph.approotId());
        }
        return graph.fetch(i, init);
      };
    });
    await s.target.create(input(), () => {});
    expect(s.graph.children(s.graph.approotId()).map((i) => i.name)).toEqual(['Shared copies']);
    expect(copies(s.graph)).toHaveLength(1);
  });

  it('a second copy of the same name does not replace the first', async () => {
    const s = setup();
    const a = await s.target.create(input(), () => {});
    const b = await s.target.create(input({ docx: WORD_2 }), () => {});
    expect(b.remoteId).not.toBe(a.remoteId);
    expect(s.graph.bytesOf(a.remoteId)).toEqual(WORD);
    expect(s.graph.bytesOf(b.remoteId)).toEqual(WORD_2);
    expect(copies(s.graph).map((i) => i.name)).toEqual([`${NAME}.docx`, `${NAME} 1.docx`]);
  });

  it('a name OneDrive would refuse is made safe', async () => {
    const s = setup();
    await s.target.create(input({ name: ' A/B: "C"?. ' }), () => {});
    expect(copies(s.graph).map((i) => i.name)).toEqual(['A-B- -C--.docx']);
  });
});

describe('create: upload', () => {
  const big = new Uint8Array(2 * CHUNK + 12_345).map((_, i) => (i * 31 + 7) % 251);

  it('a copy over 4 MiB goes up through an upload session in three parts, the last shorter, bytes intact, and the upload address is never sent the sign-in', async () => {
    const s = linking();
    const made = await s.target.create(input({ docx: big }), () => {});
    expect(s.graph.bytesOf(made.remoteId)).toEqual(big);
    const parts = s.graph.requests.filter((r) => r.url.includes('/__upload/'));
    expect(parts.map((r) => r.contentRange)).toEqual([`bytes 0-${CHUNK - 1}/${big.length}`, `bytes ${CHUNK}-${2 * CHUNK - 1}/${big.length}`, `bytes ${2 * CHUNK}-${big.length - 1}/${big.length}`]);
    for (const r of parts) expect(r.authorization).toBeNull();
    const folder = recordFolder(s.graph)!.id;
    expect(s.sent()).toContain(`POST /me/drive/items/${folder}:/${NAME}.docx:/createUploadSession`);
    expect(s.sent().some((r) => r.startsWith('PUT') && r.includes('/content'))).toBe(false);
    expect(made.link).not.toBeNull();
  });

  it('exactly 4 MiB is one simple upload', async () => {
    const s = setup();
    const made = await s.target.create(input({ docx: new Uint8Array(4 * 1024 * 1024).fill(7) }), () => {});
    expect(s.graph.bytesOf(made.remoteId)).toHaveLength(4 * 1024 * 1024);
    expect(s.graph.requests.some((r) => r.url.includes('/__upload/'))).toBe(false);
  });

  it('an upload address that is not https is never sent the copy', async () => {
    const s = setup(
      answerInstead(
        (m, url) => m === 'POST' && url.includes('createUploadSession'),
        async () => new Response(JSON.stringify({ uploadUrl: 'http://upload.example.com/session-1' }), { status: 200 }),
      ),
    );
    const error = await caught(s.target.create(input({ docx: big }), () => {}));
    expect(error.code).toBe('refused');
    expect(s.graph.requests.some((r) => r.url.includes('upload.example.com'))).toBe(false);
    expect(copies(s.graph)).toEqual([]);
  });

  it('larger than OneDrive takes (250 MB): too-large before anything is sent', async () => {
    const s = setup();
    const huge = { byteLength: 250 * 1024 * 1024 + 1 } as Uint8Array;
    const error = await caught(s.target.create(input({ docx: huge }), () => {}));
    expect(error.code).toBe('too-large');
    expect(error.message).toBe('This copy is too large for OneDrive. Share one chapter at a time, or share by email.');
    expect(s.graph.requests).toEqual([]);
  });

  it('a full OneDrive', async () => {
    for (const [status, code] of [
      [507, 'insufficientStorage'],
      [403, 'quotaLimitReached'],
    ] as const) {
      const s = setup();
      s.graph.afterRequest('POST', '/children', () => s.graph.failWith(status, 10, undefined, code));
      const error = await caught(s.target.create(input(), () => {}));
      expect(error.code).toBe('full');
      expect(error.message).toBe('Your OneDrive is full.');
      expect(copies(s.graph)).toEqual([]);
    }
  });

  it('a 401, then success with a fresh token; 503 three times, then success', async () => {
    const s = setup();
    await s.target.create(input(), () => {});
    s.graph.expireTokens();
    await s.target.create(input({ shareId: 'share0000002', name: 'Second' }), () => {});
    expect(s.auth.invalidations).toBe(1);
    s.graph.failWith(503, 3);
    await s.target.create(input({ shareId: 'share0000003', name: 'Third' }), () => {});
    expect(s.sleeps).toEqual([1000, 2000, 4000]);
    expect(copies(s.graph)).toHaveLength(3);
  });

  it('OneDrive not answering (503 again and again) says so, and nothing is uploaded; offline is said plainly', async () => {
    const s = setup();
    s.graph.failWith(503, 10);
    const error = await caught(s.target.create(input(), () => {}));
    expect(error.code).toBe('offline');
    expect(error.message).toBe('OneDrive is not answering. Try again later.');
    expect(s.graph.items.size).toBe(0);

    const off = setup();
    off.graph.failNetwork(1);
    const offline = await caught(off.target.create(input(), () => {}));
    expect(offline.code).toBe('offline');
    expect(offline.message).toBe('You seem to be offline. Try again when you are back online.');
    expect(offline.left).toBeUndefined();
  });

  it('cancelled before the upload: nothing is sent; cancelled before the link: no link is asked for, and the copy goes to the recycle bin', async () => {
    const s = linking();
    const before = await caught(s.target.create(input({ cancelled: () => true }), () => {}));
    expect(before.code).toBe('refused');
    expect(s.graph.requests).toEqual([]);

    let uploaded = false;
    s.graph.afterRequest('PUT', '/content', () => (uploaded = true));
    await caught(s.target.create(input({ cancelled: () => uploaded }), () => {}));
    expect(s.sent().some((r) => r.includes('/createLink'))).toBe(false);
    expect(copies(s.graph)).toEqual([]);
  });

  it('a share id the app could not have made, or an empty name, is refused before any request', async () => {
    const s = setup();
    await expect(s.target.create(input({ shareId: "x' or 1" }), () => {})).rejects.toThrow();
    await expect(s.target.create(input({ name: '  ' }), () => {})).rejects.toThrow();
    expect(s.graph.requests).toEqual([]);
  });
});

describe('signing in', () => {
  it('a sign-in window that was closed: signin, in the words of the storage screen, and nothing is sent', async () => {
    const graph = fakeGraph();
    const target = onedriveShareTarget(
      { getToken: async () => Promise.reject(new MicrosoftAuthRequiredError('closed', 'popup_closed')), invalidate: () => {}, isConfigured: () => true },
      { fetchImpl: (i, init) => graph.fetch(i, init), explainSignIn: () => 'The sign-in window was closed.' },
    );
    const error = await caught(target.signIn!());
    expect(error.code).toBe('signin');
    expect(error.message).toBe('The sign-in window was closed.');
    const second = await caught(target.create(input(), () => {}));
    expect(second.code).toBe('signin');
    expect(graph.requests).toEqual([]);
  });

  it('signIn asks interactively, once, inside the call; preload is passed on and asks nothing; isConfigured is the sign-in’s', async () => {
    const graph = fakeGraph();
    const auth = graph.auth();
    const preload = vi.fn();
    let configured = false;
    const target = onedriveShareTarget({ getToken: auth.getToken, invalidate: auth.invalidate, isConfigured: () => configured, preload }, { fetchImpl: (i, init) => graph.fetch(i, init) });
    expect(target.where).toBe('onedrive');
    expect(target.setAccess).toBeUndefined();
    expect(target.isConfigured()).toBe(false);
    configured = true;
    expect(target.isConfigured()).toBe(true);
    target.preload!();
    expect(preload).toHaveBeenCalledTimes(1);
    expect(auth.interactiveCalls).toBe(0);
    await target.signIn!();
    expect(auth.interactiveCalls).toBe(1);
    expect(graph.requests).toEqual([]);
  });
});

describe('the ownership check (F8): nothing remote is changed unless the item is a copy in the copies folder', () => {
  const actions: Array<[string, (t: LinkTarget, r: ShareRecord) => Promise<unknown>]> = [
    ['update', (t, r) => t.update(r, WORD_2)],
    ['stop', (t, r) => t.stop(r)],
    ['deleteCopy', (t, r) => t.deleteCopy(r)],
  ];
  const changes = (s: Setup) => s.graph.requests.filter((r) => r.method !== 'GET');

  for (const [name, act] of actions) {
    it(`${name}: a record that points at a book’s own file changes nothing there`, async () => {
      const s = linking();
      await shared(s);
      const book = s.graph.addItem('My Book', s.graph.approotId());
      const manifest = s.graph.addItem('project.json', book.id, '{"title":"My Book"}');
      const scene = s.graph.addItem('scene.docx', s.graph.addItem('manuscript', book.id).id, 'The text.');
      const before = changes(s).length;
      for (const item of [manifest, scene, book]) {
        const error = await caught(act(s.target, recordOf({ remoteId: item.id, permissionId: 'PERM000001', link: 'https://1drv.ms/w/s!x' })));
        expect(error.code).toBe('gone');
        expect(error.message).toBe('Inkcomplete cannot find this shared copy in the OneDrive you are signed in to. It may have been deleted there, or shared from another account.');
      }
      expect(changes(s)).toHaveLength(before);
      expect(s.graph.textOf(manifest.id)).toBe('{"title":"My Book"}');
      expect(s.graph.textOf(scene.id)).toBe('The text.');
    });

    it(`${name}: a Word file in a book that is called “Shared copies” is not a copy`, async () => {
      const s = linking();
      const book = s.graph.addItem('Shared copies', s.graph.approotId());
      s.graph.addItem('project.json', book.id, '{}');
      const file = s.graph.addItem('Mine.docx', book.id, 'Mine.');
      const error = await caught(act(s.target, recordOf({ remoteId: file.id, permissionId: null, link: null })));
      expect(error.code).toBe('gone');
      expect(changes(s)).toEqual([]);
      expect(s.graph.textOf(file.id)).toBe('Mine.');
    });

    it(`${name}: a copy this account cannot see is “cannot find”, never done`, async () => {
      const s = linking();
      const { record } = await shared(s);
      s.graph.remove(record.remoteId!);
      const before = changes(s).length;
      expect((await caught(act(s.target, record))).code).toBe('gone');
      expect(changes(s)).toHaveLength(before);
    });

    it(`${name}: an id that is not an id, or a record of another place, makes no request at all`, async () => {
      const s = linking();
      for (const record of [
        recordOf({ remoteId: '../../special/approot', permissionId: null, link: null }),
        recordOf({ remoteId: 'ITEM000001?x=1', permissionId: null, link: null }),
        recordOf({ remoteId: 'ITEM000001', permissionId: null, link: null }, { where: 'gdocs' }),
        recordOf({ remoteId: 'ITEM000001', permissionId: null, link: null }, { id: 'not an id' }),
        { ...recordOf({ remoteId: 'ITEM000001', permissionId: null, link: null }), remoteId: null },
      ]) {
        expect((await caught(act(s.target, record))).code).toBe('gone');
      }
      expect(s.graph.requests).toEqual([]);
    });
  }

  for (const [name, act] of actions) {
    it(`${name}: a record cannot reach another record’s copy (T6 review I1)`, async () => {
      const s = linking();
      const a = await shared(s);
      const before = changes(s).length;
      // Record B, by sync or from an imported backup, names record A's item.
      const b = recordOf(a.made, { id: 'share0000002', title: 'The whole book' });
      const error = await caught(act(s.target, b));
      expect(error.code).toBe('gone');
      expect(changes(s)).toHaveLength(before);
      expect(s.graph.bytesOf(a.made.remoteId)).toEqual(WORD);
      expect(s.graph.linksOf(a.made.remoteId)).toEqual([a.made.link]);
    });

    it(`${name}: a Word file straight in the copies folder, or in a folder of the record’s name outside it, is not this record’s copy`, async () => {
      const s = linking();
      await shared(s);
      const flat = s.graph.addItem('Flat.docx', copiesFolder(s.graph)!.id, 'Flat.');
      const outside = s.graph.addItem('Out.docx', s.graph.addItem(SHARE, s.graph.approotId()).id, 'Out.');
      const deeper = s.graph.addItem('Deep.docx', s.graph.addItem(SHARE, recordFolder(s.graph)!.id).id, 'Deep.');
      const before = changes(s).length;
      for (const item of [flat, outside, deeper]) {
        expect((await caught(act(s.target, recordOf({ remoteId: item.id, permissionId: null, link: null })))).code).toBe('gone');
        expect(s.graph.textOf(item.id)).toBe(item === flat ? 'Flat.' : item === outside ? 'Out.' : 'Deep.');
      }
      expect(changes(s)).toHaveLength(before);
    });
  }

  it('what it asks, exactly: the app folder, the item, its record’s folder, the copies folder, and whether that is a book; then the emptied folder goes too', async () => {
    const s = setup();
    const { record } = await handedOver(s);
    const from = s.graph.requests.length;
    const root = s.graph.approotId();
    const folder = copiesFolder(s.graph)!.id;
    const own = recordFolder(s.graph)!.id;
    await s.target.deleteCopy(record);
    expect(s.sent().slice(from)).toEqual([
      'GET /me/drive/special/approot',
      `GET /me/drive/items/${record.remoteId}?$select=id,name,parentReference,webUrl,file`,
      `GET /me/drive/items/${own}?$select=id,name,parentReference,folder`,
      `GET /me/drive/items/${folder}?$select=id,name,parentReference,folder`,
      `GET /me/drive/items/${folder}:/project.json?$select=id`,
      `DELETE /me/drive/items/${record.remoteId}`,
      `GET /me/drive/items/${own}?$select=id,folder`,
      `DELETE /me/drive/items/${own}`,
    ]);
    expect(root).not.toBe(folder);
  });
});

describe('update', () => {
  it('replaces the copy in place: the same id, the same link, the permission untouched', async () => {
    const s = linking();
    const { made, record } = await shared(s);
    const result = await s.target.update(record, WORD_2);
    expect(result).toEqual({ remoteId: made.remoteId, permissionId: made.permissionId, link: made.link, linkChanged: false });
    expect(s.graph.bytesOf(made.remoteId)).toEqual(WORD_2);
    expect(s.graph.linksOf(made.remoteId)).toEqual([made.link]);
    expect(copies(s.graph)).toHaveLength(1);
    expect(s.sent().at(-1)).toBe(`PUT /me/drive/items/${made.remoteId}/content`);
  });

  it('a copy handed over (no link of the app’s) is updated the same way, and no link is asked for', async () => {
    const s = setup();
    const { made, record } = await handedOver(s);
    const from = s.graph.requests.length;
    expect(await s.target.update(record, WORD_2)).toEqual({ remoteId: made.remoteId, permissionId: null, link: null, linkChanged: false });
    expect(s.graph.bytesOf(made.remoteId)).toEqual(WORD_2);
    expect(s.sent().slice(from).some((r) => r.includes('createLink'))).toBe(false);
  });

  it('a copy over 4 MiB is replaced through an upload session, without the sign-in on the upload address', async () => {
    const s = linking();
    const { made, record } = await shared(s);
    const big = new Uint8Array(2 * CHUNK + 5).fill(9);
    await s.target.update(record, big);
    expect(s.graph.bytesOf(made.remoteId)).toEqual(big);
    expect(copies(s.graph)).toHaveLength(1);
    const parts = s.graph.requests.filter((r) => r.url.includes('/__upload/'));
    expect(parts).toHaveLength(3);
    for (const r of parts) expect(r.authorization).toBeNull();
    expect(s.sent()).toContain(`POST /me/drive/items/${made.remoteId}/createUploadSession`);
  });

  it('too large for OneDrive: refused before anything is changed', async () => {
    const s = linking();
    const { made, record } = await shared(s);
    const error = await caught(s.target.update(record, { byteLength: 250 * 1024 * 1024 + 1 } as Uint8Array));
    expect(error.code).toBe('too-large');
    expect(s.graph.bytesOf(made.remoteId)).toEqual(WORD);
  });

  it('a link in the record that is not a OneDrive link is not handed back', async () => {
    const s = linking();
    const { record } = await shared(s);
    const result = await s.target.update({ ...record, link: 'https://evil.example.com/' }, WORD_2);
    expect(result.link).toBeNull();
  });
});

describe('stop', () => {
  it('removes the link and asks Microsoft again before it is done', async () => {
    const s = linking();
    const { made, record } = await shared(s);
    const from = s.graph.requests.length;
    await s.target.stop(record);
    expect(s.graph.linksOf(made.remoteId)).toEqual([]);
    expect(s.graph.items.has(made.remoteId)).toBe(true);
    expect(s.sent().slice(from + 5)).toEqual([
      `GET /me/drive/items/${made.remoteId}/permissions`,
      `DELETE /me/drive/items/${made.remoteId}/permissions/${made.permissionId}`,
      `GET /me/drive/items/${made.remoteId}/permissions`,
    ]);
  });

  it('a link already gone counts as done, and nothing is deleted', async () => {
    const s = linking();
    const { record } = await shared(s);
    await s.target.stop(record);
    const from = s.graph.requests.length;
    await s.target.stop(record);
    expect(s.graph.requests.slice(from).some((r) => r.method === 'DELETE')).toBe(false);
  });

  it('does not depend on the permission id in the record', async () => {
    const s = linking();
    const { made, record } = await shared(s);
    await s.target.stop({ ...record, permissionId: null });
    expect(s.graph.linksOf(made.remoteId)).toEqual([]);
    const again = await shared(s);
    await s.target.stop({ ...again.record, permissionId: 'PERM999999' });
    expect(s.graph.linksOf(again.made.remoteId)).toEqual([]);
  });

  it('removes every link of the copy’s own that anyone can open, also one made in OneDrive; one that comes from the folder is left (it cannot be removed here, F22)', async () => {
    const s = linking();
    const { made, record } = await shared(s);
    s.graph.addLink(made.remoteId);
    const inherited = s.graph.addLink(made.remoteId, { inherited: true });
    await s.target.stop(record);
    expect(s.graph.linksOf(made.remoteId)).toEqual([inherited.webUrl]);
    expect(s.sent().some((r) => r.startsWith('DELETE') && r.endsWith(inherited.id))).toBe(false);
  });

  it('a link of the copy’s own that is listed with an empty inheritedFrom, or with no scope, is a working link: removed before stop is done (T6 review I2)', async () => {
    const s = linking();
    const { made, record } = await shared(s);
    const empty = s.graph.addLink(made.remoteId, { emptyInheritedFrom: true });
    const bare = s.graph.addLink(made.remoteId, { scope: null });
    const unknown = s.graph.addLink(made.remoteId, { scope: 'somethingNew' });
    await s.target.stop(record);
    expect(s.graph.linksOf(made.remoteId)).toEqual([]);
    for (const link of [empty, bare, unknown]) expect(s.sent()).toContain(`DELETE /me/drive/items/${made.remoteId}/permissions/${link.id}`);
  });

  it('the only link is listed in such a shape: still not “stopped” until it is gone', async () => {
    for (const options of [{ emptyInheritedFrom: true }, { scope: null }]) {
      const s = setup();
      const { made, record } = await handedOver(s);
      s.graph.addLink(made.remoteId, options);
      s.graph.deleteLeavesPermissions = true;
      expect((await caught(s.target.stop(record))).message).toBe('The link could not be removed, so it still works. Try again.');
      s.graph.deleteLeavesPermissions = false;
      await s.target.stop(record);
      expect(s.graph.linksOf(made.remoteId)).toEqual([]);
    }
  });

  it('a link for the organisation or for named people is not a link anyone can open: left, and stop is done', async () => {
    const s = linking();
    const { made, record } = await shared(s);
    const org = s.graph.addLink(made.remoteId, { scope: 'organization' });
    const users = s.graph.addLink(made.remoteId, { scope: 'users' });
    await s.target.stop(record);
    expect(s.sent().filter((r) => r.startsWith('DELETE'))).toEqual([`DELETE /me/drive/items/${made.remoteId}/permissions/${made.permissionId}`]);
    expect(org.id).not.toBe(users.id);
  });

  it('a delete that answers 204 and leaves the permission: not reported as stopped', async () => {
    const s = linking();
    const { made, record } = await shared(s);
    s.graph.deleteLeavesPermissions = true;
    const error = await caught(s.target.stop(record));
    expect(error.code).toBe('refused');
    expect(error.message).toBe('The link could not be removed, so it still works. Try again.');
    expect(s.graph.linksOf(made.remoteId)).toEqual([made.link]);
  });

  it('the permission the record names must be gone, whatever its fields say', async () => {
    const s = setup();
    const { made, record } = await handedOver(s);
    // Listed in a way that does not read as a link anyone can open.
    const odd = s.graph.addLink(made.remoteId, { scope: 'organization' });
    const named = { ...record, permissionId: odd.id, link: odd.webUrl, stoppedAt: null };
    s.graph.deleteLeavesPermissions = true;
    expect((await caught(s.target.stop(named))).message).toBe('The link could not be removed, so it still works. Try again.');
    s.graph.deleteLeavesPermissions = false;
    await s.target.stop(named);
    expect(s.sent()).toContain(`DELETE /me/drive/items/${made.remoteId}/permissions/${odd.id}`);
    // And deleteCopy refuses while it is listed.
    const again = s.graph.addLink(made.remoteId, { scope: 'organization' });
    expect((await caught(s.target.deleteCopy({ ...named, permissionId: again.id }))).message).toBe(ONEDRIVE_SHARE_TEXT.stillShared);
    expect(s.graph.items.has(made.remoteId)).toBe(true);
  });

  it('a link on a later page of the answer is found and removed', async () => {
    const graph = fakeGraph();
    graph.appFolderMayCreateLinks = true;
    // Page one holds nothing but the address of page two; the fake knows no paging here, so page two is its plain listing.
    const paged = setup(
      (g) => async (i, init) => {
        const url = urlOf(i);
        if (url.endsWith('/permissions?page=2')) return g.fetch(url.replace('?page=2', ''), init);
        const response = await g.fetch(i, init);
        if (methodOf(i, init) === 'GET' && url.endsWith('/permissions') && response.ok) return Response.json({ value: [], '@odata.nextLink': `${url}?page=2` });
        return response;
      },
      graph,
    );
    const { made, record } = await shared(paged);
    await paged.target.stop(record);
    expect(graph.linksOf(made.remoteId)).toEqual([]);
    expect(paged.sent().filter((r) => r.startsWith('DELETE'))).toHaveLength(1);
  });

  it('a next page on another host is never asked (the sign-in goes to Graph only)', async () => {
    const s = linking(
      answerInstead(
        (m, url) => m === 'GET' && url.endsWith('/permissions'),
        async () => Response.json({ value: [], '@odata.nextLink': 'https://evil.example.com/v1.0/next' }),
      ),
    );
    const { made, record } = await shared(s);
    await expect(s.target.stop(record)).rejects.toThrow();
    expect(s.graph.linksOf(made.remoteId)).toHaveLength(1);
  });

  it('Microsoft will not show the copy’s links: not reported as stopped, nothing deleted', async () => {
    const s = linking();
    const { made, record } = await shared(s);
    s.graph.afterRequest('GET', ':/project.json', () => s.graph.failWith(403, 1, undefined, 'accessDenied'));
    const error = await caught(s.target.stop(record));
    expect(error.code).toBe('refused');
    expect(error.message).toBe('The link could not be removed, so it still works. Try again.');
    expect(s.graph.linksOf(made.remoteId)).toEqual([made.link]);
  });

  it('Microsoft will not remove it (403): not reported as stopped', async () => {
    const s = linking();
    const { made, record } = await shared(s);
    s.graph.afterRequest('GET', '/permissions', () => s.graph.failWith(403, 1, undefined, 'accessDenied'));
    const error = await caught(s.target.stop(record));
    expect(error.message).toBe('The link could not be removed, so it still works. Try again.');
    expect(s.graph.linksOf(made.remoteId)).toEqual([made.link]);
  });

  it('Microsoft says “deleted” but the link is still listed: not reported as stopped', async () => {
    const s = linking(
      answerInstead(
        (m, url) => m === 'DELETE' && url.includes('/permissions/'),
        async () => new Response(null, { status: 204 }),
      ),
    );
    const { made, record } = await shared(s);
    const error = await caught(s.target.stop(record));
    expect(error.code).toBe('refused');
    expect(error.message).toBe('The link could not be removed, so it still works. Try again.');
    expect(s.graph.linksOf(made.remoteId)).toEqual([made.link]);
  });

  it('the answer to the removal is lost, but it was removed: confirmed by asking, done', async () => {
    const s = linking(loseAnswer('DELETE', '/permissions/'));
    const { made, record } = await shared(s);
    await s.target.stop(record);
    expect(s.graph.linksOf(made.remoteId)).toEqual([]);
  });

  it('offline on the way is thrown as offline, and the link still works', async () => {
    const s = linking();
    const { made, record } = await shared(s);
    s.graph.afterRequest('GET', '/permissions', () => s.graph.failNetwork(5));
    const error = await caught(s.target.stop(record));
    expect(error.code).toBe('offline');
    expect(s.graph.linksOf(made.remoteId)).toEqual([made.link]);
  });
});

describe('deleteCopy', () => {
  it('after stop: the copy goes to the OneDrive recycle bin', async () => {
    const s = linking();
    const { made, record } = await shared(s);
    await s.target.stop(record);
    await s.target.deleteCopy(record);
    expect(s.graph.items.has(made.remoteId)).toBe(false);
    expect(s.sent()).toContain(`DELETE /me/drive/items/${made.remoteId}`);
    // Gone now: asked again, it is “cannot find”, not “deleted”.
    expect((await caught(s.target.deleteCopy(record))).code).toBe('gone');
  });

  it('never deletes a copy whose link works (F20)', async () => {
    const s = linking();
    const { made, record } = await shared(s);
    const error = await caught(s.target.deleteCopy(record));
    expect(error.code).toBe('refused');
    expect(error.message).toBe(ONEDRIVE_SHARE_TEXT.stillShared);
    expect(error.linkWorks).toBe(true);
    expect(s.graph.items.has(made.remoteId)).toBe(true);
    expect(s.graph.linksOf(made.remoteId)).toEqual([made.link]);
  });

  it('a linked copy whose links Microsoft will not show is not deleted', async () => {
    const s = linking();
    const { made, record } = await shared(s);
    s.graph.afterRequest('GET', ':/project.json', () => s.graph.failWith(403, 1, undefined, 'accessDenied'));
    expect((await caught(s.target.deleteCopy(record))).code).toBe('refused');
    expect(s.graph.items.has(made.remoteId)).toBe(true);
  });

  it('a copy with a link listed without a scope is not deleted (T6 review I2)', async () => {
    const s = linking();
    const { made, record } = await shared(s);
    await s.target.stop(record);
    s.graph.addLink(made.remoteId, { scope: null });
    expect((await caught(s.target.deleteCopy(record))).message).toBe(ONEDRIVE_SHARE_TEXT.stillShared);
    expect(s.graph.items.has(made.remoteId)).toBe(true);
  });

  it('the record’s folder goes with its copy when that leaves it empty; a folder that holds anything else is left', async () => {
    const s = setup();
    const a = await handedOver(s);
    await s.target.deleteCopy(a.record);
    expect(recordFolder(s.graph)).toBeUndefined();
    expect(copiesFolder(s.graph)).toBeDefined();

    const b = await handedOver(s);
    const other = s.graph.addItem('Kept.docx', recordFolder(s.graph)!.id, 'Kept.');
    await s.target.deleteCopy(b.record);
    expect(s.graph.items.has(b.made.remoteId)).toBe(false);
    expect(s.graph.items.has(other.id)).toBe(true);
    expect(recordFolder(s.graph)).toBeDefined();
  });

  it('the copy is deleted even when its folder cannot be: that is said as done', async () => {
    const s = setup();
    const { made, record } = await handedOver(s);
    s.graph.afterRequest('DELETE', `/items/${made.remoteId}`, () => s.graph.failWith(403, 1, undefined, 'accessDenied'));
    await s.target.deleteCopy(record);
    expect(s.graph.items.has(made.remoteId)).toBe(false);
  });

  it('isHandedOver: a OneDrive copy with no link and no permission of the app’s, stamped as not shared; nothing else', async () => {
    const copy = { remoteId: 'ITEM000003', permissionId: null, link: null };
    expect(isHandedOver(recordOf(copy))).toBe(true);
    expect(isHandedOver(recordOf(copy, { stoppedAt: null }))).toBe(false);
    expect(isHandedOver(recordOf({ ...copy, link: 'https://1drv.ms/w/s!x' }, { stoppedAt: '2026-12-08T10:00:01.000Z' }))).toBe(false);
    expect(isHandedOver(recordOf({ ...copy, permissionId: 'PERM000001' }, { stoppedAt: '2026-12-08T10:00:01.000Z' }))).toBe(false);
    expect(isHandedOver(recordOf(copy, { where: 'gdocs' }))).toBe(false);
  });

  it('a copy that was handed over is deleted without asking about links (F20): the app made none, and cannot see the writer’s', async () => {
    const s = setup();
    const { made, record } = await handedOver(s);
    expect(isHandedOver(record)).toBe(true);
    s.graph.addLink(made.remoteId);
    await s.target.deleteCopy(record);
    expect(s.graph.items.has(made.remoteId)).toBe(false);
    expect(s.sent().some((r) => r.endsWith('/permissions'))).toBe(false);
  });
});

describe('what is said', () => {
  it('holds the plan’s and the pre-flight’s sentences', () => {
    expect(ONEDRIVE_SHARE_TEXT.notAllowed).toBe(
      'Microsoft did not allow a link that anyone can open. If this is a work or school account, your organisation may have turned such links off. The copy is in your OneDrive, not shared.',
    );
    expect(ONEDRIVE_SHARE_TEXT.tooLarge).toBe('This copy is too large for OneDrive. Share one chapter at a time, or share by email.');
    expect(ONEDRIVE_SHARE_TEXT.gone).toBe('Inkcomplete cannot find this shared copy in the OneDrive you are signed in to. It may have been deleted there, or shared from another account.');
    expect(ONEDRIVE_SHARE_TEXT.stopFailed).toBe('The link could not be removed, so it still works. Try again.');
    expect(ONEDRIVE_SHARE_TEXT.full).toBe('Your OneDrive is full.');
  });

  it('no error holds a token, a link, an id or Microsoft’s words', async () => {
    const s = linking();
    const { made, record } = await shared(s);
    const errors: ShareError[] = [];
    errors.push(await caught(s.target.deleteCopy(record)));
    s.graph.failWith(400, 1, undefined, 'invalidRequest');
    errors.push(await caught(s.target.stop(record)));
    s.graph.failWith(503, 10);
    errors.push(await caught(s.target.update(record, WORD_2)));
    s.graph.failWith(0, 0);
    s.graph.blockAnonymousLinks = true;
    errors.push(await caught(s.target.create(input({ shareId: 'share0000002' }), () => {})));
    for (const e of errors) {
      const text = `${e.message} ${e.stack ?? ''}`;
      expect(text).not.toMatch(/EwB-fake|1drv\.ms|ITEM\d|PERM\d|Fake failure|fake-request/);
      expect(text).not.toContain(made.remoteId);
    }
    expect(errors[1]!.message).toBe('OneDrive refused the request (invalidRequest). Try again.');
  });

  it('the permission Files.ReadWrite (all files) is named nowhere in the target', async () => {
    const source = await import('./onedriveShare?raw').then((m: { default: string }) => m.default);
    expect(source).not.toMatch(/Files\.ReadWrite(?!\.AppFolder)/);
    expect(source).not.toMatch(/login\.microsoftonline|oauth2|scope=/);
  });
});
