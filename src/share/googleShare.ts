// Sharing as a Google Docs link (step 11, plan Task 10; preflight C, F8, F18, F19, F20). The Word
// copy is uploaded to the writer's own Google Drive, converted to a Google Doc, in
// Inkcomplete › Shared copies, and made readable by anyone who has the link (view or comment).
// Everything here needs only the `drive.file` permission the app already has: the copy is a file
// the app itself made.
//
// Rules this file keeps:
// - Requests go to https://www.googleapis.com only, through src/share/http.ts: the sign-in in the
//   Authorization header, never in an address. Nothing is logged. No error holds a token, a link,
//   an id or Google's words.
// - Nothing runs by itself: every function here is called from the writer's click on that action.
// - A share record is input, not truth (F8). Before `update`, `setAccess`, `stop` and
//   `deleteCopy` the file is read and must be this record's copy (its `inkcompleteShare` mark is
//   the record's id); otherwise nothing is changed. Every id is checked against the pattern and
//   encoded before it goes into an address. A link is passed on only as https on a Google Docs host.
// - The link is the "anyone" permission of the copy, whatever id Google gave it: it is found by
//   asking Google for the copy's permissions, not trusted from the record.
// - `stop` resolves only when Google has answered that the copy has no such permission. A copy the
//   signed-in account cannot see is "cannot find", never "stopped": it may be in another account.
// - Stop first, then trash (F20): `deleteCopy` refuses a copy whose link still works; a copy in
//   the Drive trash can still be opened by its link, so `stop` works on a trashed copy too.
// - Never two permission requests on one copy at once (Google applies only the last): all are
//   awaited one after the other.
// - A record's copy may not be its only one (T5 review I2): `update` can make a new copy with the
//   same mark, and the record may never have learned of it (the tab died). So `stop` removes the
//   link of every file marked with the record's id, and `deleteCopy` trashes nothing while any of
//   them has a link. `update` tells its caller of the new copy before that copy gets its link.
// - No link is made that the writer did not ask for: `update`'s new copy (D16) gets a link only
//   when the old copy had one, and the old one's is removed first.
import { isAppId } from '../project/ids';
import { AuthRequiredError, OfflineError } from '../storage/types';
import { OFFLINE_TEXT, ShareHttpError, createShareHttp, type ShareRequest } from './http';
import { linkOf } from './shareRecord';
import { ShareError, linkStillWorks, type LeftCopy, type LinkAccess, type LinkTarget } from './targets';
import type { ShareRecord } from './types';

const HOST = 'www.googleapis.com';
const API = `https://${HOST}/drive/v3`;
const UPLOAD = `https://${HOST}/upload/drive/v3/files`;
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const DOC_MIME = 'application/vnd.google-apps.document';
const WORD_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const JSON_TYPE = 'application/json; charset=UTF-8';
/** The folder the Drive storage keeps books in; sharing uses the same one. */
const ROOT_NAME = 'Inkcomplete';
const COPIES_NAME = 'Shared copies';
/** Marks the copies folder, so a book titled "Shared copies" is never taken for it (D13). */
const COPIES_PROPERTY = 'inkcompleteShared';
/** On a copy: the id of the share record it belongs to (F8), and of its book. */
const SHARE_PROPERTY = 'inkcompleteShare';
const BOOK_PROPERTY = 'inkcompleteBook';
/** One multipart request up to this many bytes, a resumable upload above (F18). */
const MULTIPART_LIMIT = 5_000_000;
/** F8: an id as Google writes them. Anything else is not put in a request. */
const ID_RE = /^[A-Za-z0-9!_.-]{1,200}$/;
/** A book's id as a mark on its copies; one of another shape (a very old book) is left out. */
const BOOK_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const COPY_FIELDS = 'id,name,mimeType,webViewLink';
const OWNED_FIELDS = 'id,trashed,appProperties,webViewLink';
const PERMISSION_FIELDS = 'nextPageToken,permissions(id,type,role)';

const refusalName = (status: number, reason: string) => (reason !== '' ? reason : String(status));

export const GOOGLE_SHARE_TEXT = {
  notAllowed:
    'Google did not allow a link that anyone can open. If this is a work or school account, your organisation may have turned such links off. The copy is in your Drive, not shared.',
  full: 'Your Google Drive is full.',
  tooLarge: 'This copy is too large for Google Docs. Share one chapter at a time, or share by email.',
  notImported: 'Google could not turn this copy into a Google Doc. This copy is too large for Google Docs. Share one chapter at a time, or share by email.',
  gone: 'Inkcomplete cannot find this shared copy in the Google Drive you are signed in to. It may have been deleted there, or shared from another account.',
  stopFailed: 'The link could not be removed, so it still works. Try again.',
  /** deleteCopy on a copy whose link works (F20). */
  stillShared: 'The link to this copy still works, so the copy was not deleted. Stop sharing it first.',
  /** setAccess, or update's new copy, for a copy that has no link: none is made. */
  notShared: 'This copy is not shared by a link any more, so nothing was changed.',
  /** update's new copy, for a copy whose link is of a kind the app does not make (final review M4). */
  linkChanged: 'This copy’s link was changed in Google Docs, so Inkcomplete did not update it. Check its sharing there.',
  signIn: 'Google sign-in did not finish. Try again.',
  signInAgain: 'Google needs you to sign in again.',
  notAnswering: 'Google Drive is not answering. Try again later.',
  refused: (status: number, reason: string) => `Google Drive refused the request (${refusalName(status, reason)}). Try again.`,
  unreadable: 'Google Drive sent an answer that could not be read. Try again.',
  cancelled: 'Sharing was cancelled.',
  /** update's new copy (D16) could not be recorded by the caller: it gets no link. */
  notRecorded: 'The new copy could not be added to the list of what you have shared from this book, so no link was made for it.',
} as const;

/** The part of GoogleAuth sharing uses (a GoogleAuth fits). */
export interface GoogleShareAuth {
  getToken(interactive: boolean): Promise<string>;
  invalidate(): void;
  isConfigured(): boolean;
  preload?(): Promise<void> | void;
}

export interface GoogleShareOptions {
  fetchImpl?: typeof fetch;
  sleep?(ms: number): Promise<void>;
  /** The sentence for a sign-in that failed (the app passes the storage screen's `explainError`). */
  explainSignIn?(error: unknown): string;
}

interface DriveCopy {
  id: string;
  /** https on a Google Docs host, always. */
  link: string;
}

interface AnyonePermission {
  id: string;
  role: string;
}

const query = (params: Record<string, string>): string =>
  Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
const quote = (value: string): string => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const isMapping = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const roleOf = (access: LinkAccess): 'reader' | 'commenter' => (access === 'comment' ? 'commenter' : 'reader');
const gone = () => new ShareError('gone', GOOGLE_SHARE_TEXT.gone);

export function googleShareTarget(auth: GoogleShareAuth, options: GoogleShareOptions = {}): LinkTarget {
  const http = createShareHttp(
    (interactive) => auth.getToken(interactive),
    () => auth.invalidate(),
    { hosts: [HOST], fetchImpl: options.fetchImpl, sleep: options.sleep },
  );
  /** The copies folder this tab made or found, checked before each use: Drive's search can lag behind its writes. */
  let copiesFolder: string | null = null;

  /** Every failure as a ShareError with a sentence for the screen; anything unexpected is thrown as it is. */
  function failure(error: unknown): unknown {
    if (error instanceof ShareError) return error;
    if (error instanceof ShareHttpError) {
      const { status, reason } = error;
      if (status === 401 || (status === 403 && (reason === 'insufficientPermissions' || reason === 'authError'))) {
        return new ShareError('signin', GOOGLE_SHARE_TEXT.signInAgain);
      }
      if (status === 403 && reason === 'storageQuotaExceeded') return new ShareError('full', GOOGLE_SHARE_TEXT.full);
      if (status === 429 || status >= 500 || (status === 403 && /rateLimitExceeded$/i.test(reason))) return new ShareError('offline', GOOGLE_SHARE_TEXT.notAnswering);
      return new ShareError('refused', GOOGLE_SHARE_TEXT.refused(status, reason));
    }
    if (error instanceof OfflineError) return new ShareError('offline', OFFLINE_TEXT);
    if (error instanceof AuthRequiredError) return new ShareError('signin', options.explainSignIn?.(error) ?? GOOGLE_SHARE_TEXT.signIn);
    return error;
  }

  /** Whether a refusal is Google saying no to this very request (not a sign-in, a full Drive or a wait). */
  const isPlainRefusal = (error: unknown, statuses: number[]): error is ShareHttpError => {
    if (!(error instanceof ShareHttpError) || !statuses.includes(error.status)) return false;
    const mapped = failure(error);
    return mapped instanceof ShareError && mapped.code === 'refused';
  };

  async function send(request: ShareRequest): Promise<Response> {
    try {
      return await http.send(request);
    } catch (error) {
      throw failure(error);
    }
  }

  /** As `send`, but a refusal comes back as ShareHttpError, for a caller that reads its status. */
  const sendRaw = (request: ShareRequest): Promise<Response> => http.send(request);

  async function jsonOf(response: Response): Promise<Record<string, unknown>> {
    try {
      const body: unknown = await response.json();
      if (isMapping(body)) return body;
    } catch {
      // Not JSON: garbled on the way.
    }
    throw new ShareError('offline', GOOGLE_SHARE_TEXT.unreadable);
  }

  /** An id for an address: checked, then encoded. */
  function inUrl(id: string): string {
    if (!ID_RE.test(id)) throw gone();
    return encodeURIComponent(id);
  }

  /** An id Google returned; one outside the pattern is not used. */
  function idFrom(body: Record<string, unknown>): string {
    if (typeof body.id !== 'string' || !ID_RE.test(body.id)) throw new ShareError('offline', GOOGLE_SHARE_TEXT.unreadable);
    return body.id;
  }

  /** The link to show for a copy: Google's own when it is https on a Google Docs host, else the Docs address of the id. */
  const linkFor = (id: string, webViewLink: unknown): string => linkOf('gdocs', webViewLink) ?? `https://docs.google.com/document/d/${encodeURIComponent(id)}/edit`;

  async function search(q: string): Promise<string[]> {
    const ids: string[] = [];
    let pageToken: string | undefined;
    do {
      const params: Record<string, string> = { q, fields: 'nextPageToken,files(id)', pageSize: '1000' };
      if (pageToken) params.pageToken = pageToken;
      const page = await jsonOf(await send({ method: 'GET', url: `${API}/files?${query(params)}` }));
      for (const file of Array.isArray(page.files) ? page.files : []) {
        if (isMapping(file) && typeof file.id === 'string' && ID_RE.test(file.id)) ids.push(file.id);
      }
      pageToken = typeof page.nextPageToken === 'string' && page.nextPageToken !== '' ? page.nextPageToken : undefined;
    } while (pageToken);
    // The lowest id when there are several, so every device picks the same one (as the Drive storage does).
    return ids.sort();
  }

  async function makeFolder(metadata: Record<string, unknown>): Promise<string> {
    const response = await send({
      method: 'POST',
      url: `${API}/files?${query({ fields: 'id' })}`,
      headers: { 'Content-Type': JSON_TYPE },
      body: JSON.stringify({ ...metadata, mimeType: FOLDER_MIME }),
    });
    return idFrom(await jsonOf(response));
  }

  /** Inkcomplete › Shared copies: found (by its mark, not its name) or made. */
  async function ensureCopiesFolder(): Promise<string> {
    if (copiesFolder !== null) {
      const response = await send({ method: 'GET', url: `${API}/files/${inUrl(copiesFolder)}?${query({ fields: 'id,trashed' })}`, allow: [404] });
      if (response.status !== 404 && (await jsonOf(response)).trashed !== true) return copiesFolder;
      copiesFolder = null;
    }
    // The same query the Drive storage finds its folder with.
    const [root = null] = await search(`name = ${quote(ROOT_NAME)} and mimeType = ${quote(FOLDER_MIME)} and 'root' in parents and trashed = false`);
    const rootId = root ?? (await makeFolder({ name: ROOT_NAME }));
    const [found = null] = await search(
      `${quote(rootId)} in parents and mimeType = ${quote(FOLDER_MIME)} and appProperties has { key=${quote(COPIES_PROPERTY)} and value='1' } and trashed = false`,
    );
    copiesFolder = found ?? (await makeFolder({ name: COPIES_NAME, parents: [rootId], appProperties: { [COPIES_PROPERTY]: '1' } }));
    return copiesFolder;
  }

  /**
   * F18: asks Google what it imports and how large, and stops before any upload when a Word file
   * is not on its list or this one is larger than its stated maximum. When Google's answer names
   * neither, the upload is tried and its own refusal says so.
   */
  async function checkSize(docx: Uint8Array): Promise<void> {
    const about = await jsonOf(await send({ method: 'GET', url: `${API}/about?${query({ fields: 'importFormats,maxImportSizes' })}` }));
    const formats = about.importFormats;
    if (isMapping(formats) && Object.keys(formats).length > 0) {
      const targets = formats[WORD_MIME];
      if (!Array.isArray(targets) || !targets.includes(DOC_MIME)) throw new ShareError('too-large', GOOGLE_SHARE_TEXT.tooLarge);
    }
    const sizes = about.maxImportSizes;
    if (isMapping(sizes)) {
      const max = Number(sizes[DOC_MIME] ?? sizes[WORD_MIME] ?? NaN);
      if (Number.isFinite(max) && max > 0 && docx.byteLength > max) throw new ShareError('too-large', GOOGLE_SHARE_TEXT.tooLarge);
    }
  }

  /** The second request of a resumable upload goes only to Google's own upload address. */
  function sessionUrl(response: Response): string {
    const location = response.headers.get('Location') ?? '';
    try {
      const url = new URL(location);
      const path = url.pathname;
      if (url.protocol === 'https:' && url.hostname === HOST && (path.startsWith('/upload/drive/v3/files') || path.startsWith('/resumable/upload/drive/v3/files'))) return url.href;
    } catch {
      // Not an address.
    }
    throw new ShareError('refused', GOOGLE_SHARE_TEXT.unreadable);
  }

  /** The Word bytes to Google: `start` is the one request (multipart or media), or the first of a resumable upload. A 400 or 413 is thrown as ShareHttpError. */
  async function sendBytes(docx: Uint8Array, small: () => ShareRequest, resumable: () => ShareRequest): Promise<Record<string, unknown>> {
    if (docx.byteLength <= MULTIPART_LIMIT) return jsonOf(await sendRaw(small()));
    const start = resumable();
    const started = await sendRaw({ ...start, headers: { ...start.headers, 'X-Upload-Content-Type': WORD_MIME, 'X-Upload-Content-Length': String(docx.byteLength) } });
    return jsonOf(await sendRaw({ method: 'PUT', url: sessionUrl(started), headers: { 'Content-Type': WORD_MIME }, body: docx, upload: true }));
  }

  /** Uploads the Word file as a new Google Doc in the copies folder. It has no link yet: it is private. */
  async function upload(copy: { shareId: string; bookId: string | null; name: string }, docx: Uint8Array): Promise<DriveCopy> {
    const folder = await ensureCopiesFolder();
    const appProperties: Record<string, string> = { [SHARE_PROPERTY]: copy.shareId };
    if (copy.bookId !== null) appProperties[BOOK_PROPERTY] = copy.bookId;
    const metadata = JSON.stringify({ name: copy.name, mimeType: DOC_MIME, parents: [folder], appProperties });
    let body: Record<string, unknown>;
    try {
      body = await sendBytes(
        docx,
        () => ({ method: 'POST', url: `${UPLOAD}?${query({ uploadType: 'multipart', fields: COPY_FIELDS })}`, ...multipart(metadata, docx), upload: true }),
        () => ({ method: 'POST', url: `${UPLOAD}?${query({ uploadType: 'resumable', fields: COPY_FIELDS })}`, headers: { 'Content-Type': JSON_TYPE }, body: metadata }),
      );
    } catch (error) {
      // F18: the upload's own 400 or 413 is Google not making a Google Doc of this file.
      if (isPlainRefusal(error, [400, 413])) throw new ShareError('too-large', GOOGLE_SHARE_TEXT.notImported);
      throw failure(error);
    }
    const id = idFrom(body);
    return { id, link: linkFor(id, body.webViewLink) };
  }

  /** The copy's "anyone" permissions (in practice none or one), as Google lists them now. */
  async function anyoneOf(fileId: string): Promise<AnyonePermission[]> {
    const found: AnyonePermission[] = [];
    let pageToken: string | undefined;
    do {
      const params: Record<string, string> = { fields: PERMISSION_FIELDS };
      if (pageToken) params.pageToken = pageToken;
      const response = await send({ method: 'GET', url: `${API}/files/${inUrl(fileId)}/permissions?${query(params)}`, allow: [404] });
      if (response.status === 404) throw gone();
      const page = await jsonOf(response);
      for (const p of Array.isArray(page.permissions) ? page.permissions : []) {
        if (isMapping(p) && p.type === 'anyone') found.push({ id: typeof p.id === 'string' ? p.id : '', role: typeof p.role === 'string' ? p.role : '' });
      }
      pageToken = typeof page.nextPageToken === 'string' && page.nextPageToken !== '' ? page.nextPageToken : undefined;
    } while (pageToken);
    return found;
  }

  /**
   * Makes the copy readable by anyone who has the link. A failure carries what became of the
   * copy (`left`): no link, or, when the request was sent and no answer came and Google cannot
   * be asked, unknown.
   */
  async function makeLink(copy: DriveCopy, access: LinkAccess): Promise<string> {
    const role = roleOf(access);
    const left = (linkState: LeftCopy['linkState']): LeftCopy => ({ remoteId: copy.id, link: copy.link, linkState });
    try {
      const response = await sendRaw({
        method: 'POST',
        url: `${API}/files/${inUrl(copy.id)}/permissions?${query({ fields: 'id' })}`,
        headers: { 'Content-Type': JSON_TYPE },
        body: JSON.stringify({ type: 'anyone', role, allowFileDiscovery: false }),
      });
      const id = (await jsonOf(response)).id;
      return typeof id === 'string' && ID_RE.test(id) ? id : 'anyoneWithLink';
    } catch (error) {
      // Any 403 that is not a sign-in, a full Drive or a wait: a domain that forbids such links (the real reason code is not certain).
      const mapped = isPlainRefusal(error, [403]) ? new ShareError('not-allowed', GOOGLE_SHARE_TEXT.notAllowed) : failure(error);
      if (!(mapped instanceof ShareError)) throw mapped;
      if (mapped.code !== 'offline') {
        // Google answered no: there is no link.
        mapped.left = left('none');
        throw mapped;
      }
      // No answer (or Google not answering): the link may have been made all the same. Ask.
      let now: AnyonePermission[];
      try {
        now = await anyoneOf(copy.id);
      } catch {
        mapped.left = left('unknown');
        throw mapped;
      }
      const made = now.find((p) => p.role === role && ID_RE.test(p.id));
      if (made) return made.id;
      mapped.left = left(now.length > 0 ? 'unknown' : 'none');
      throw mapped;
    }
  }

  /**
   * Removes every "anyone" permission of the copy and returns only when Google lists none.
   * Resolves whether there was one to remove.
   */
  async function removeLink(fileId: string): Promise<boolean> {
    const held = await anyoneOf(fileId);
    if (held.length === 0) return false;
    let failed: unknown = null;
    for (const permission of held) {
      if (!ID_RE.test(permission.id)) continue;
      try {
        await send({ method: 'DELETE', url: `${API}/files/${inUrl(fileId)}/permissions/${inUrl(permission.id)}`, allow: [404] });
      } catch (error) {
        // The answer may have been lost after Google removed it: what Google lists next decides.
        failed = error;
      }
    }
    let after: AnyonePermission[];
    try {
      after = await anyoneOf(fileId);
    } catch (error) {
      throw failed ?? error;
    }
    if (after.length > 0) throw failed ?? new ShareError('refused', GOOGLE_SHARE_TEXT.stopFailed);
    return true;
  }

  async function trash(fileId: string): Promise<void> {
    const response = await send({
      method: 'PATCH',
      url: `${API}/files/${inUrl(fileId)}?${query({ fields: 'id,trashed' })}`,
      headers: { 'Content-Type': JSON_TYPE },
      body: JSON.stringify({ trashed: true }),
      allow: [404],
    });
    if (response.status === 404) throw gone();
  }

  /** For a copy that has no link: to the trash if possible. A failure leaves a private copy behind, nothing more. */
  async function trashQuietly(fileId: string): Promise<boolean> {
    try {
      await trash(fileId);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * F8: the record's file, read, and only if it is this record's copy. Anything else (another
   * place, an id that is not one, a file this account cannot see, a file without this record's
   * mark) is "cannot find", and the caller changes nothing.
   */
  async function owned(r: ShareRecord): Promise<{ id: string; trashed: boolean; link: string; bookId: string | null }> {
    if (r.where !== 'gdocs' || typeof r.remoteId !== 'string' || !ID_RE.test(r.remoteId) || !isAppId(r.id)) throw gone();
    const response = await send({ method: 'GET', url: `${API}/files/${inUrl(r.remoteId)}?${query({ fields: OWNED_FIELDS })}`, allow: [404] });
    if (response.status === 404) throw gone();
    const file = await jsonOf(response);
    const marks = isMapping(file.appProperties) ? file.appProperties : {};
    if (file.id !== r.remoteId || marks[SHARE_PROPERTY] !== r.id) throw gone();
    const book = marks[BOOK_PROPERTY];
    return { id: r.remoteId, trashed: file.trashed === true, link: linkFor(r.remoteId, file.webViewLink), bookId: typeof book === 'string' && BOOK_ID_RE.test(book) ? book : null };
  }

  /**
   * Every file that carries this record's mark, the record's own copy first: a newer copy made by
   * `update` whose id never reached the record, or a second one left by an upload sent twice. In
   * the trash or not: a trashed copy's link still works.
   */
  async function copiesOf(r: ShareRecord, own: string): Promise<string[]> {
    const marked = await search(`appProperties has { key=${quote(SHARE_PROPERTY)} and value=${quote(r.id)} }`);
    return [own, ...marked.filter((id) => id !== own)];
  }

  return {
    where: 'gdocs',
    isConfigured: () => auth.isConfigured(),
    preload() {
      void auth.preload?.();
    },
    async signIn() {
      try {
        await auth.getToken(true);
      } catch (error) {
        throw failure(error);
      }
    },

    async create(input, step) {
      // What goes into a query and into the copy's marks is the app's own, or nothing is sent.
      if (!isAppId(input.shareId) || input.name.trim() === '') throw new Error('Not a copy sharing can make');
      const bookId = BOOK_ID_RE.test(input.bookId) ? input.bookId : null;
      const cancelled = () => new ShareError('refused', GOOGLE_SHARE_TEXT.cancelled);
      if (input.cancelled?.()) throw cancelled();
      step('upload');
      await checkSize(input.docx);
      const copy = await upload({ shareId: input.shareId, bookId, name: input.name }, input.docx);
      if (input.cancelled?.()) {
        await trashQuietly(copy.id);
        throw cancelled();
      }
      // The caller records the copy before it can be public; a copy that cannot be recorded gets no link.
      try {
        await input.uploaded?.({ remoteId: copy.id, link: copy.link });
      } catch (error) {
        await trashQuietly(copy.id);
        throw error;
      }
      step('link');
      const permissionId = await makeLink(copy, input.access);
      return { remoteId: copy.id, permissionId, link: copy.link };
    },

    async update(r, docx, moved) {
      const file = await owned(r);
      // A copy in the Drive trash is one the writer deleted there.
      if (file.trashed) throw gone();
      await checkSize(docx);
      try {
        const at = `${UPLOAD}/${inUrl(file.id)}`;
        await sendBytes(
          docx,
          () => ({ method: 'PATCH', url: `${at}?${query({ uploadType: 'media', fields: 'id,webViewLink' })}`, headers: { 'Content-Type': WORD_MIME }, body: docx, upload: true }),
          () => ({ method: 'PATCH', url: `${at}?${query({ uploadType: 'resumable', fields: 'id,webViewLink' })}` }),
        );
        return { remoteId: file.id, permissionId: r.permissionId, link: r.link ?? file.link, linkChanged: false };
      } catch (error) {
        if (error instanceof ShareHttpError && error.status === 404) throw gone();
        // D16, F19: Google would not replace the Google Doc from a Word file. A new copy, then.
        if (!isPlainRefusal(error, [400, 403])) throw failure(error);
      }
      const held = await anyoneOf(file.id);
      // The old copy has no link (stopped elsewhere, or in Google Docs): none is made for a new one.
      if (held.length === 0) throw new ShareError('refused', GOOGLE_SHARE_TEXT.notShared);
      const role = held.find((p) => p.role === 'commenter' || p.role === 'reader')?.role;
      // A link of another kind (made "Editor" in Google Docs, T5 review M1): not the app's to follow or remove.
      if (role === undefined) throw new ShareError('refused', GOOGLE_SHARE_TEXT.linkChanged);
      // Only now, when a new copy will be kept, is one uploaded.
      const name = r.fileName.replace(/\.docx$/i, '').trim() || r.title.trim() || COPIES_NAME;
      const fresh = await upload({ shareId: r.id, bookId: file.bookId, name }, docx);
      try {
        await removeLink(file.id);
      } catch (error) {
        // The old link still works and is still the record's: the new copy, which has none, is not kept.
        await trashQuietly(fresh.id);
        throw error;
      }
      const copyDeleted = await trashQuietly(file.id);
      try {
        // The caller records the new copy before it can be public; one that cannot be recorded gets no link.
        try {
          await moved?.({ remoteId: fresh.id, link: fresh.link });
        } catch {
          const error = new ShareError('refused', GOOGLE_SHARE_TEXT.notRecorded);
          error.left = { remoteId: fresh.id, link: fresh.link, linkState: 'none' };
          throw error;
        }
        const permissionId = await makeLink(fresh, role === 'commenter' ? 'comment' : 'view');
        return { remoteId: fresh.id, permissionId, link: fresh.link, linkChanged: true };
      } catch (error) {
        if (error instanceof ShareError) error.stopped = { copyDeleted };
        throw error;
      }
    },

    async setAccess(r, access) {
      const file = await owned(r);
      if (file.trashed) throw gone();
      const [permission] = await anyoneOf(file.id);
      // No link is made here: changing who can do what is not sharing anew.
      if (!permission || !ID_RE.test(permission.id)) throw new ShareError('refused', GOOGLE_SHARE_TEXT.notShared);
      const role = roleOf(access);
      if (permission.role === role) return;
      const response = await send({
        method: 'PATCH',
        url: `${API}/files/${inUrl(file.id)}/permissions/${inUrl(permission.id)}?${query({ fields: 'id,role' })}`,
        headers: { 'Content-Type': JSON_TYPE },
        body: JSON.stringify({ role }),
        allow: [404],
      });
      if (response.status === 404) throw new ShareError('refused', GOOGLE_SHARE_TEXT.notShared);
      const answered = (await jsonOf(response)).role;
      if (typeof answered === 'string' && answered !== role) throw new ShareError('refused', GOOGLE_SHARE_TEXT.refused(200, ''));
    },

    async stop(r) {
      const file = await owned(r);
      for (const id of await copiesOf(r, file.id)) await removeLink(id);
    },

    async deleteCopy(r) {
      const file = await owned(r);
      // Before anything else, also for a copy already in the trash: its link works there too.
      for (const id of await copiesOf(r, file.id)) {
        if ((await anyoneOf(id)).length > 0) throw linkStillWorks(GOOGLE_SHARE_TEXT.stillShared);
      }
      if (file.trashed) return;
      await trash(file.id);
    },
  };
}

const encoder = new TextEncoder();

function containsBytes(haystack: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

/** multipart/related, built as bytes so the Word file goes whole: the JSON metadata, then the file. */
function multipart(metadata: string, docx: Uint8Array): { headers: Record<string, string>; body: Uint8Array } {
  let boundary = '';
  do {
    boundary = `inkcomplete_${crypto.randomUUID().replace(/-/g, '')}`;
  } while (containsBytes(docx, encoder.encode(boundary)));
  const head = encoder.encode(`--${boundary}\r\nContent-Type: ${JSON_TYPE}\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${WORD_MIME}\r\n\r\n`);
  const tail = encoder.encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(head.byteLength + docx.byteLength + tail.byteLength);
  body.set(head, 0);
  body.set(docx, head.byteLength);
  body.set(tail, head.byteLength + docx.byteLength);
  return { headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body };
}
