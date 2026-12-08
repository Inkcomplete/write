// Sharing as a OneDrive link, inside the permission the app already has (step 11 T6; plan Task 11
// as cut down by preflight F1, with C, F8, F18, F20, F21, F22). The Word copy is uploaded to the
// app's own folder in the writer's OneDrive, in Shared copies. Then Microsoft is asked once, with
// the sign-in the app has, for a view link that anyone who has it can open. Whether Microsoft
// allows that for an app that may only use its own folder is not known (preflight C). If it does,
// the link is returned. If it refuses, nothing more is asked for: the copy stays where it is,
// private, and the writer is handed over to OneDrive to share it there themselves (F1.3).
//
// Rules this file keeps:
// - No permission is asked for here, and no sign-in address is named: the token is whatever the
//   app's Microsoft sign-in gives (its own folder only). Nothing remembers a refusal.
// - Requests with the sign-in go to https://graph.microsoft.com only, through src/share/http.ts:
//   the sign-in in the Authorization header, never in an address. The upload address Graph names
//   for a copy over 4 MiB is sent the bytes without the sign-in (it carries its own). Nothing is
//   logged. No error holds a token, a link, an id or Microsoft's words.
// - Nothing runs by itself: every function here is called from the writer's click on that action.
// - The app folder is looked up and then addressed by its id, never written under its special
//   path, and the copies folder is made explicitly (F21). It is the first of "Shared copies",
//   "Shared copies (2)", … that is not a book (holds no project.json).
// - Each copy is in a folder of its own, named by its record's id:
//   Shared copies/<record id>/<name>.docx. That folder is the mark that ties a copy to its record.
// - A share record is input, not truth (F8). Before `update`, `stop` and `deleteCopy` the item is
//   read and must be a Word file directly in the folder named exactly as this record's id, which
//   is directly in the copies folder of the app folder; otherwise nothing is changed. So a record
//   that arrives by sync or from a backup cannot reach another record's copy, or a book's file.
//   Every id is checked against the pattern and encoded before it goes into an address. A link is
//   passed on only as https on a OneDrive host.
// - `stop` fails towards "not stopped". A permission with a link counts as a link that works
//   unless Microsoft clearly says it comes from a parent folder (which cannot be removed on the
//   copy, F22) or names a scope known to be narrower (the organisation, named people). `stop`
//   resolves only when Microsoft lists no such link and no longer lists the permission the record
//   names. A copy the signed-in account cannot see is "cannot find", never "stopped" or "deleted".
// - Stop first, then delete (F20): `deleteCopy` refuses a copy whose link works. The one
//   exception is a copy that was handed over: the app made no link for it and cannot be relied on
//   to see one the writer made in OneDrive; deleting the copy ends any such link.
import { isAppId } from '../project/ids';
import { MAX_COPIES_FOLDER_NAMES, copiesFolderName, isCopiesFolderName } from './copiesFolder';
import { AuthRequiredError, OfflineError } from '../storage/types';
import { OFFLINE_TEXT, ShareHttpError, createShareHttp, type ShareRequest } from './http';
import { linkOf } from './shareRecord';
import { ShareError, linkStillWorks, type LeftCopy, type LinkTarget } from './targets';
import type { ShareRecord } from './types';

const HOST = 'graph.microsoft.com';
const GRAPH = `https://${HOST}/v1.0`;
const DRIVE = `${GRAPH}/me/drive`;
const WORD_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const JSON_TYPE = 'application/json';
/** What marks a folder of that name as a book, not the copies folder. */
const BOOK_FILE = 'project.json';
/** One request up to this many bytes, an upload session above (F18). */
const SIMPLE_UPLOAD_LIMIT = 4 * 1024 * 1024;
/** The parts of an upload session: a multiple of 320 KiB, as Microsoft requires. */
const CHUNK_BYTES = 10 * 320 * 1024;
/** The largest file OneDrive takes (F18). */
const MAX_BYTES = 250 * 1024 * 1024;
/** F8: an id as Microsoft writes them. Anything else is not put in a request. */
const ID_RE = /^[A-Za-z0-9!_.-]{1,200}$/;
/** Where "Open in OneDrive" leads when the copy's own address cannot be used. */
const ONEDRIVE_HOME = 'https://onedrive.live.com/';
const CONFLICT = encodeURIComponent('@microsoft.graph.conflictBehavior');
// eslint-disable-next-line no-control-regex
const REFUSED_IN_NAME = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;

const refusalName = (status: number, reason: string) => (reason !== '' ? reason : String(status));

export const ONEDRIVE_SHARE_TEXT = {
  notAllowed:
    'Microsoft did not allow a link that anyone can open. If this is a work or school account, your organisation may have turned such links off. The copy is in your OneDrive, not shared.',
  full: 'Your OneDrive is full.',
  tooLarge: 'This copy is too large for OneDrive. Share one chapter at a time, or share by email.',
  gone: 'Inkcomplete cannot find this shared copy in the OneDrive you are signed in to. It may have been deleted there, or shared from another account.',
  stopFailed: 'The link could not be removed, so it still works. Try again.',
  /** deleteCopy on a copy whose link works (F20). */
  stillShared: 'The link to this copy still works, so the copy was not deleted. Stop sharing it first.',
  /** Microsoft made a link and its address cannot be used: it is not shown, and the copy is listed as shared. */
  linkUnreadable: 'OneDrive made a link to this copy, but Inkcomplete could not read it. Open the copy in OneDrive to see the link or to remove it.',
  signIn: 'Microsoft sign-in did not finish. Try again.',
  signInAgain: 'Microsoft needs you to sign in again.',
  notAnswering: 'OneDrive is not answering. Try again later.',
  refused: (status: number, reason: string) => `OneDrive refused the request (${refusalName(status, reason)}). Try again.`,
  unreadable: 'OneDrive sent an answer that could not be read. Try again.',
  cancelled: 'Sharing was cancelled.',
} as const;

/** The part of MicrosoftAuth sharing uses (a MicrosoftAuth fits). */
export interface OneDriveShareAuth {
  getToken(interactive: boolean): Promise<string>;
  invalidate(): void;
  isConfigured(): boolean;
  preload?(): Promise<void> | void;
}

export interface OneDriveShareOptions {
  fetchImpl?: typeof fetch;
  sleep?(ms: number): Promise<void>;
  /** The sentence for a sign-in that failed (the app passes the storage screen's `explainError`). */
  explainSignIn?(error: unknown): string;
}

/**
 * Whether this record is of a OneDrive copy that Microsoft would not make a link for (F1.3): the
 * copy is in the writer's OneDrive, private unless they shared it there themselves, which the app
 * cannot see. Such an entry has no "Stop sharing"; its copy can be updated and deleted.
 */
export function isHandedOver(r: ShareRecord): boolean {
  return r.where === 'onedrive' && r.link === null && r.permissionId === null && r.stoppedAt !== null;
}

interface DriveItem {
  id: string;
  /** https on a OneDrive host, or null. */
  webUrl: string | null;
}

/** A copy and the folder of its record that it is in. */
interface Copy extends DriveItem {
  folderId: string;
}

/** A permission of a copy that has a link, as Microsoft lists it. */
interface LinkPermission {
  id: string;
  /** https on a OneDrive host, or null. */
  link: string | null;
  /**
   * Whether it must be taken as a link of the copy's own that anyone can open. Only two things
   * make it not so: Microsoft says which parent it comes from, or names a narrower scope.
   */
  open: boolean;
}

/** Scopes of a link that not everyone who has it can open. Any other scope, or none, is taken as open. */
const NARROWER_SCOPES = ['organization', 'users', 'existingAccess'];
/** `error.code` of a 403 to the link request that means an organisation forbids such links. Any other is the app's own access. */
const ORGANISATION_CODES = ['invalidRequest', 'notAllowed'];
const nonEmpty = (v: unknown): boolean => typeof v === 'string' && v !== '';

const isMapping = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const gone = () => new ShareError('gone', ONEDRIVE_SHARE_TEXT.gone);

/** A file name OneDrive takes: what it refuses becomes "-", and the dots and spaces it drops from the ends are dropped. */
function safeName(name: string): string {
  const safe = name
    .replace(REFUSED_IN_NAME, '-')
    .trim()
    .replace(/[. ]+$/, '')
    .replace(/^[. ]+/, '');
  return `${safe || 'Shared copy'}.docx`;
}

export function onedriveShareTarget(auth: OneDriveShareAuth, options: OneDriveShareOptions = {}): LinkTarget {
  const http = createShareHttp(
    (interactive) => auth.getToken(interactive),
    () => auth.invalidate(),
    { hosts: [HOST], fetchImpl: options.fetchImpl, sleep: options.sleep },
  );

  /** Every failure as a ShareError with a sentence for the screen; anything unexpected is thrown as it is. */
  function failure(error: unknown): unknown {
    if (error instanceof ShareError) return error;
    if (error instanceof ShareHttpError) {
      const { status, reason } = error;
      if (status === 401) return new ShareError('signin', ONEDRIVE_SHARE_TEXT.signInAgain);
      if (status === 507 || reason === 'quotaLimitReached') return new ShareError('full', ONEDRIVE_SHARE_TEXT.full);
      if (status === 413) return new ShareError('too-large', ONEDRIVE_SHARE_TEXT.tooLarge);
      if (status === 429 || status >= 500) return new ShareError('offline', ONEDRIVE_SHARE_TEXT.notAnswering);
      return new ShareError('refused', ONEDRIVE_SHARE_TEXT.refused(status, reason));
    }
    if (error instanceof OfflineError) return new ShareError('offline', OFFLINE_TEXT);
    if (error instanceof AuthRequiredError) return new ShareError('signin', options.explainSignIn?.(error) ?? ONEDRIVE_SHARE_TEXT.signIn);
    return error;
  }

  async function send(request: ShareRequest): Promise<Response> {
    try {
      return await http.send(request);
    } catch (error) {
      throw failure(error);
    }
  }

  async function jsonOf(response: Response): Promise<Record<string, unknown>> {
    try {
      const body: unknown = await response.json();
      if (isMapping(body)) return body;
    } catch {
      // Not JSON: garbled on the way.
    }
    throw new ShareError('offline', ONEDRIVE_SHARE_TEXT.unreadable);
  }

  /** An id for an address: checked, then encoded. */
  function inUrl(id: string): string {
    if (!ID_RE.test(id)) throw gone();
    return encodeURIComponent(id);
  }
  const itemUrl = (id: string): string => `${DRIVE}/items/${inUrl(id)}`;

  /** An id Microsoft returned; one outside the pattern is not used. */
  function idFrom(body: Record<string, unknown>): string {
    if (typeof body.id !== 'string' || !ID_RE.test(body.id)) throw new ShareError('offline', ONEDRIVE_SHARE_TEXT.unreadable);
    return body.id;
  }

  const itemFrom = (body: Record<string, unknown>): DriveItem => ({ id: idFrom(body), webUrl: linkOf('onedrive', body.webUrl) });
  const parentOf = (body: Record<string, unknown>): string | null => {
    const parent = isMapping(body.parentReference) ? body.parentReference.id : null;
    return typeof parent === 'string' && ID_RE.test(parent) ? parent : null;
  };

  /** The app's own folder, by a plain GET of its special address (which also makes it); everything else goes by its id. */
  async function appFolder(): Promise<string> {
    return idFrom(await jsonOf(await send({ method: 'GET', url: `${DRIVE}/special/approot` })));
  }

  /** Whether this folder is a book: it holds project.json. */
  async function isBook(folderId: string): Promise<boolean> {
    const response = await send({ method: 'GET', url: `${itemUrl(folderId)}:/${BOOK_FILE}?$select=id`, allow: [404] });
    return response.status !== 404;
  }

  /**
   * The copies folder in the app folder, found or made (F21): the first of "Shared copies",
   * "Shared copies (2)", … that is a folder and not a book. Made with conflictBehavior=fail, so a
   * folder another device made in the same moment is found, not doubled.
   */
  async function ensureCopiesFolder(): Promise<string> {
    const root = await appFolder();
    for (let n = 1; n <= MAX_COPIES_FOLDER_NAMES; n++) {
      const name = copiesFolderName(n);
      const at = `${itemUrl(root)}:/${encodeURIComponent(name)}?$select=id,folder`;
      let found = await send({ method: 'GET', url: at, allow: [404] });
      if (found.status === 404) {
        const made = await send({
          method: 'POST',
          url: `${itemUrl(root)}/children`,
          headers: { 'Content-Type': JSON_TYPE },
          body: JSON.stringify({ name, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }),
          allow: [409],
        });
        if (made.status !== 409) return idFrom(await jsonOf(made));
        found = await send({ method: 'GET', url: at, allow: [404] });
        if (found.status === 404) throw new ShareError('offline', ONEDRIVE_SHARE_TEXT.unreadable);
      }
      const item = await jsonOf(found);
      if (isMapping(item.folder) && !(await isBook(idFrom(item)))) return idFrom(item);
    }
    throw new ShareError('refused', ONEDRIVE_SHARE_TEXT.refused(409, 'nameAlreadyExists'));
  }

  /** The folder of one record's copy, in the copies folder: named by the record's id, found or made. */
  async function ensureRecordFolder(shareId: string): Promise<string> {
    const copiesId = await ensureCopiesFolder();
    const at = `${itemUrl(copiesId)}:/${encodeURIComponent(shareId)}?$select=id,folder`;
    let found = await send({ method: 'GET', url: at, allow: [404] });
    if (found.status === 404) {
      const made = await send({
        method: 'POST',
        url: `${itemUrl(copiesId)}/children`,
        headers: { 'Content-Type': JSON_TYPE },
        body: JSON.stringify({ name: shareId, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }),
        allow: [409],
      });
      if (made.status !== 409) return idFrom(await jsonOf(made));
      found = await send({ method: 'GET', url: at, allow: [404] });
      if (found.status === 404) throw new ShareError('offline', ONEDRIVE_SHARE_TEXT.unreadable);
    }
    const item = await jsonOf(found);
    if (!isMapping(item.folder)) throw new ShareError('refused', ONEDRIVE_SHARE_TEXT.refused(409, 'nameAlreadyExists'));
    return idFrom(item);
  }

  /** F18: nothing is sent for a copy larger than OneDrive takes. */
  function checkSize(docx: Uint8Array): void {
    if (docx.byteLength > MAX_BYTES) throw new ShareError('too-large', ONEDRIVE_SHARE_TEXT.tooLarge);
  }

  /** The address an upload session's parts go to: Microsoft names it, and it must be plain https. It is never sent the sign-in. */
  function uploadUrlOf(body: Record<string, unknown>): string {
    try {
      const url = new URL(typeof body.uploadUrl === 'string' ? body.uploadUrl : '');
      if (url.protocol === 'https:' && url.username === '' && url.password === '') return url.href;
    } catch {
      // Not an address.
    }
    throw new ShareError('refused', ONEDRIVE_SHARE_TEXT.unreadable);
  }

  /**
   * The Word bytes to OneDrive. Up to 4 MiB in the one request `simple`; above, an upload session
   * is opened on Graph (`session`) and the bytes go in parts to the address it names, without the
   * sign-in. Resolves with the item, or null when Graph answered 404.
   */
  async function sendBytes(docx: Uint8Array, simple: string, session: { url: string; behaviour: 'rename' | 'replace' }): Promise<Record<string, unknown> | null> {
    if (docx.byteLength <= SIMPLE_UPLOAD_LIMIT) {
      const response = await send({ method: 'PUT', url: simple, headers: { 'Content-Type': WORD_MIME }, body: docx, upload: true, allow: [404] });
      return response.status === 404 ? null : jsonOf(response);
    }
    const opened = await send({
      method: 'POST',
      url: session.url,
      headers: { 'Content-Type': JSON_TYPE },
      body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': session.behaviour } }),
      allow: [404],
    });
    if (opened.status === 404) return null;
    const uploadUrl = uploadUrlOf(await jsonOf(opened));
    for (let from = 0; from < docx.byteLength; from += CHUNK_BYTES) {
      const to = Math.min(from + CHUNK_BYTES, docx.byteLength);
      const response = await send({
        method: 'PUT',
        url: uploadUrl,
        headers: { 'Content-Range': `bytes ${from}-${to - 1}/${docx.byteLength}` },
        body: docx.slice(from, to),
        upload: true,
        anonymous: true,
      });
      if (response.status !== 202) return jsonOf(response);
    }
    // Every part was taken and no item came back.
    throw new ShareError('offline', ONEDRIVE_SHARE_TEXT.unreadable);
  }

  /** Uploads the Word file as a new file in its record's folder; a taken name gets a number, never replaced. It has no link: it is private. */
  async function upload(shareId: string, name: string, docx: Uint8Array): Promise<Copy> {
    const folder = await ensureRecordFolder(shareId);
    const at = `${itemUrl(folder)}:/${encodeURIComponent(safeName(name))}:`;
    const body = await sendBytes(docx, `${at}/content?${CONFLICT}=rename`, { url: `${at}/createUploadSession`, behaviour: 'rename' });
    if (body === null) throw new ShareError('offline', ONEDRIVE_SHARE_TEXT.unreadable);
    return { ...itemFrom(body), folderId: folder };
  }

  /**
   * Every permission of the copy that has a link, as Microsoft lists them now. What is not known
   * is taken as a link that works: only a permission Microsoft says comes from a parent (an
   * `inheritedFrom` that names it; an empty one does not) or whose scope is a narrower one is not
   * `open`. One that comes from a parent cannot be removed on the copy (F22).
   */
  async function linkPermissionsOf(itemId: string): Promise<LinkPermission[]> {
    const found: LinkPermission[] = [];
    let next: string | null = `${itemUrl(itemId)}/permissions`;
    for (let pages = 0; next !== null; pages++) {
      // A next page is asked of Graph only (http.ts refuses any other host), and not for ever.
      if (pages >= 50 || !next.startsWith(`${GRAPH}/`)) throw new ShareError('offline', ONEDRIVE_SHARE_TEXT.unreadable);
      const response = await send({ method: 'GET', url: next, allow: [404] });
      if (response.status === 404) throw gone();
      const page = await jsonOf(response);
      if (!Array.isArray(page.value)) throw new ShareError('offline', ONEDRIVE_SHARE_TEXT.unreadable);
      for (const p of page.value) {
        if (!isMapping(p) || !isMapping(p.link)) continue;
        const inherited = isMapping(p.inheritedFrom) && (nonEmpty(p.inheritedFrom.id) || nonEmpty(p.inheritedFrom.driveId));
        const narrower = typeof p.link.scope === 'string' && NARROWER_SCOPES.includes(p.link.scope);
        found.push({ id: typeof p.id === 'string' ? p.id : '', link: linkOf('onedrive', p.link.webUrl), open: !inherited && !narrower });
      }
      const more: unknown = page['@odata.nextLink'];
      next = typeof more === 'string' && more !== '' ? more : null;
    }
    return found;
  }

  /** Whether the copy must be taken as shared: a link that may be open, or the permission the record names, is listed. */
  const stillLinked = (held: LinkPermission[], recorded: string | null): boolean => held.some((p) => p.open || (recorded !== null && p.id === recorded));

  /**
   * Asks Microsoft, once, for a view link that anyone who has it can open. Resolves with the link,
   * or with null when Microsoft refuses it to the access the app has (F1.3: 401, or 403): no more
   * is asked for. Only a 403 with a code known to mean that an organisation forbids such links is
   * said as that; with a code the app does not know the copy is handed over, since it is private
   * either way. A failure carries what became of the copy (`left`).
   */
  async function makeLink(copy: DriveItem): Promise<{ permissionId: string; link: string } | null> {
    const left = (linkState: LeftCopy['linkState']): LeftCopy => ({ remoteId: copy.id, link: null, linkState });
    const usable = (id: unknown, link: string | null) => (typeof id === 'string' && ID_RE.test(id) && link !== null ? { permissionId: id, link } : null);
    let mapped: unknown;
    try {
      const response = await http.send({
        method: 'POST',
        url: `${itemUrl(copy.id)}/createLink`,
        headers: { 'Content-Type': JSON_TYPE },
        body: JSON.stringify({ type: 'view', scope: 'anonymous' }),
        once: true,
      });
      const body = await jsonOf(response);
      const made = usable(body.id, linkOf('onedrive', isMapping(body.link) ? body.link.webUrl : null));
      if (made) return made;
      // Microsoft made a link, and its address is not one that can be shown or kept.
      mapped = new ShareError('refused', ONEDRIVE_SHARE_TEXT.linkUnreadable);
      (mapped as ShareError).left = left('unknown');
      throw mapped;
    } catch (error) {
      if (error === mapped) throw error;
      // The access the app has does not reach this: handed over. Only a 403 with a code known to mean the organisation is said as that.
      if (error instanceof ShareHttpError && (error.status === 401 || (error.status === 403 && !ORGANISATION_CODES.includes(error.reason)))) return null;
      mapped = error instanceof ShareHttpError && error.status === 403 ? new ShareError('not-allowed', ONEDRIVE_SHARE_TEXT.notAllowed) : failure(error);
    }
    if (!(mapped instanceof ShareError)) throw mapped;
    if (mapped.code !== 'offline') {
      // Microsoft answered no: there is no link.
      mapped.left = left('none');
      throw mapped;
    }
    // No answer (or OneDrive not answering): the link may have been made all the same. Ask; the link request is not sent again.
    let now: LinkPermission[];
    try {
      now = (await linkPermissionsOf(copy.id)).filter((p) => p.open);
    } catch {
      mapped.left = left('unknown');
      throw mapped;
    }
    for (const held of now) {
      const made = usable(held.id, held.link);
      if (made) return made;
    }
    mapped.left = left(now.length > 0 ? 'unknown' : 'none');
    throw mapped;
  }

  /**
   * Removes every link of the copy's own that may be open to anyone, and the permission the record
   * names, and returns only when Microsoft lists neither.
   */
  async function removeLinks(itemId: string, recorded: string | null): Promise<void> {
    const stopFailed = () => new ShareError('refused', ONEDRIVE_SHARE_TEXT.stopFailed);
    /** Offline and a lapsed sign-in are said as they are; any other failure is "could not be removed". */
    const asStopFailure = (error: unknown): unknown => (error instanceof ShareError && error.code === 'refused' ? stopFailed() : error);
    let held: LinkPermission[];
    try {
      held = await linkPermissionsOf(itemId);
    } catch (error) {
      throw asStopFailure(error);
    }
    if (!stillLinked(held, recorded)) return;
    let failed: unknown = null;
    for (const permission of held) {
      if (!(permission.open || permission.id === recorded) || !ID_RE.test(permission.id)) continue;
      try {
        await send({ method: 'DELETE', url: `${itemUrl(itemId)}/permissions/${inUrl(permission.id)}`, allow: [404] });
      } catch (error) {
        // The answer may have been lost after Microsoft removed it: what Microsoft lists next decides.
        failed = error;
      }
    }
    let after: LinkPermission[];
    try {
      after = await linkPermissionsOf(itemId);
    } catch (error) {
      throw asStopFailure(failed ?? error);
    }
    if (stillLinked(after, recorded)) throw failed === null ? stopFailed() : asStopFailure(failed);
  }

  /** A record's folder, when its copy is gone and Microsoft says it holds nothing: removed. Never one that holds anything; a failure leaves an empty folder. */
  async function removeFolderIfEmpty(folderId: string): Promise<void> {
    try {
      const response = await send({ method: 'GET', url: `${itemUrl(folderId)}?$select=id,folder`, allow: [404] });
      if (response.status === 404) return;
      const folder = await jsonOf(response);
      if (!isMapping(folder.folder) || folder.folder.childCount !== 0) return;
      await send({ method: 'DELETE', url: itemUrl(folderId), allow: [404] });
    } catch {
      // Left where it is.
    }
  }

  /** For a copy that has no link: to the recycle bin if possible, and its folder with it. A failure leaves a private copy behind, nothing more. */
  async function deleteQuietly(copy: Copy): Promise<void> {
    try {
      await send({ method: 'DELETE', url: itemUrl(copy.id), allow: [404] });
    } catch {
      return; // Left where it is.
    }
    await removeFolderIfEmpty(copy.folderId);
  }

  /**
   * F8: the record's item, read, and only if it is this record's copy: a Word file directly in a
   * folder named exactly as the record's id, which is directly in a folder named as the copies
   * folder is, which is directly in the app folder and is not a book. Anything else (another
   * record's copy, another place, an id that is not one, an item this account cannot see, a
   * book's file) is "cannot find", and the caller changes nothing.
   */
  async function owned(r: ShareRecord): Promise<Copy> {
    if (r.where !== 'onedrive' || typeof r.remoteId !== 'string' || !ID_RE.test(r.remoteId) || !isAppId(r.id)) throw gone();
    const root = await appFolder();
    const read = async (id: string, select: string): Promise<Record<string, unknown>> => {
      const response = await send({ method: 'GET', url: `${itemUrl(id)}?$select=${select}`, allow: [404] });
      if (response.status === 404) throw gone();
      return jsonOf(response);
    };
    const item = await read(r.remoteId, 'id,name,parentReference,webUrl,file');
    const ownId = parentOf(item);
    if (item.id !== r.remoteId || !isMapping(item.file) || typeof item.name !== 'string' || !/\.docx$/i.test(item.name) || ownId === null) throw gone();
    const own = await read(ownId, 'id,name,parentReference,folder');
    const copiesId = parentOf(own);
    if (own.id !== ownId || !isMapping(own.folder) || own.name !== r.id || copiesId === null) throw gone();
    const folder = await read(copiesId, 'id,name,parentReference,folder');
    if (folder.id !== copiesId || !isMapping(folder.folder) || typeof folder.name !== 'string' || !isCopiesFolderName(folder.name) || parentOf(folder) !== root) throw gone();
    if (await isBook(copiesId)) throw gone();
    return { id: r.remoteId, webUrl: linkOf('onedrive', item.webUrl), folderId: ownId };
  }

  /** The permission the record names, when it is one that can be asked about. */
  const recordedPermission = (r: ShareRecord): string | null => (typeof r.permissionId === 'string' && ID_RE.test(r.permissionId) ? r.permissionId : null);

  return {
    where: 'onedrive',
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
      if (!isAppId(input.shareId) || input.name.trim() === '') throw new Error('Not a copy sharing can make');
      const cancelled = () => new ShareError('refused', ONEDRIVE_SHARE_TEXT.cancelled);
      if (input.cancelled?.()) throw cancelled();
      checkSize(input.docx);
      step('upload');
      const copy = await upload(input.shareId, input.name, input.docx);
      if (input.cancelled?.()) {
        await deleteQuietly(copy);
        throw cancelled();
      }
      // The caller records the copy before it can be public; a copy that cannot be recorded gets no link.
      try {
        await input.uploaded?.({ remoteId: copy.id, link: null });
      } catch (error) {
        await deleteQuietly(copy);
        throw error;
      }
      step('link');
      const made = await makeLink(copy);
      // F1.3: Microsoft would not make the link. The copy is the writer's to share in OneDrive.
      if (made === null) return { remoteId: copy.id, permissionId: null, link: null, openUrl: copy.webUrl ?? ONEDRIVE_HOME };
      return { remoteId: copy.id, ...made };
    },

    async update(r, docx) {
      const file = await owned(r);
      checkSize(docx);
      // The same item, so the same links: Microsoft is asked for none here.
      const body = await sendBytes(docx, `${itemUrl(file.id)}/content`, { url: `${itemUrl(file.id)}/createUploadSession`, behaviour: 'replace' });
      if (body === null) throw gone();
      return { remoteId: file.id, permissionId: recordedPermission(r), link: linkOf('onedrive', r.link), linkChanged: false };
    },

    async stop(r) {
      const file = await owned(r);
      await removeLinks(file.id, recordedPermission(r));
    },

    async deleteCopy(r) {
      const file = await owned(r);
      if (!isHandedOver(r) && stillLinked(await linkPermissionsOf(file.id), recordedPermission(r))) throw linkStillWorks(ONEDRIVE_SHARE_TEXT.stillShared);
      const response = await send({ method: 'DELETE', url: itemUrl(file.id), allow: [404] });
      if (response.status === 404) throw gone();
      // The copy is deleted; its folder goes with it when that left it empty.
      await removeFolderIfEmpty(file.folderId);
    },
  };
}
