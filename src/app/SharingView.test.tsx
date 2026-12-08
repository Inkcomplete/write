// The Sharing page (step 11, plan Task 12; preflight F1.3, F2, F6, F8, F15, F20, F22, F23, F24, F26,
// section F): everything shared from the book, newest first, and what can be done to each copy.
// The link targets are stand-ins (the real ones are tested in src/share); the page is the app's own,
// in the Write view's main pane, with the network refused throughout.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { bookHref, sharingHref } from './router';
import { ShareNotSavedError, type ProjectStore } from '../store/projectStore';
import { ShareError, type LinkTarget, type LinkWhere } from '../share/targets';
import { hasActiveLink, serializeShareRecord } from '../share/shareRecord';
import type { ShareRecord } from '../share/types';
import { sharePath } from '../project/paths';
import { OFFLINE_TEXT } from '../share/http';
import { GOOGLE_SHARE_TEXT } from '../share/googleShare';
import { ONEDRIVE_SHARE_TEXT } from '../share/onedriveShare';

const requestSync = vi.hoisted(() => vi.fn());
vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync }));

// The page's link targets: stand-ins, set per test.
const targets = vi.hoisted(() => ({ list: [] as Array<LinkTarget & { calls?: string[] }> }));
vi.mock('./shareTargets', () => ({
  get LINK_TARGETS() {
    return targets.list;
  },
}));

let store: ProjectStore;
let pid: string;
let fetchSpy: ReturnType<typeof vi.fn>;
let n = 0;

beforeEach(async () => {
  localStorage.clear();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  requestSync.mockReset();
  targets.list = [stubTarget('gdocs'), stubTarget('onedrive')];
  // Opening the page, reading the list and a sync pass never ask Google or Microsoft (F15).
  fetchSpy = vi.fn(() => Promise.reject(new TypeError('no network in this test')));
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => {
  cleanup();
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Stub = LinkTarget & {
  calls: string[];
  signIn: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  deleteCopy: ReturnType<typeof vi.fn>;
  setAccess?: ReturnType<typeof vi.fn>;
};

/** A link target whose every action works at once, and says in `calls` the order it was asked. */
function stubTarget(where: LinkWhere): Stub {
  const calls: string[] = [];
  const t: Stub = {
    where,
    calls,
    isConfigured: () => true,
    create: vi.fn(),
    signIn: vi.fn(async () => void calls.push('signIn')),
    update: vi.fn(async (r: ShareRecord) => {
      calls.push('update');
      return { remoteId: r.remoteId!, permissionId: r.permissionId, link: r.link, linkChanged: false };
    }),
    stop: vi.fn(async () => void calls.push('stop')),
    deleteCopy: vi.fn(async () => void calls.push('deleteCopy')),
  };
  if (where === 'gdocs') t.setAccess = vi.fn(async () => void calls.push('setAccess'));
  return t;
}
const target = (where: LinkWhere) => targets.list.find((t) => t.where === where) as Stub;

const docLink = (id: string) => `https://docs.google.com/document/d/${id}/edit`;
const at = (day: number, hour = 10) => new Date(Date.UTC(2026, 11, day, hour)).toISOString();

/** A Google Docs copy with a working link, made on 1 December. */
function rec(over: Partial<ShareRecord> = {}): ShareRecord {
  const when = over.sharedAt ?? at(1);
  n++;
  return {
    id: `rec${String(n).padStart(9, '0')}`,
    what: { kind: 'book' },
    title: 'The Salt Road',
    where: 'gdocs',
    access: 'view',
    link: docLink(`doc${n}`),
    remoteId: `doc${n}`,
    permissionId: 'anyoneWithLink',
    fileName: 'The Salt Road.docx',
    options: { sceneTitles: false, notes: false, paper: 'a4', cover: false },
    sharedAt: when,
    updatedAt: when,
    linkCreatedAt: when,
    accessChangedAt: when,
    stoppedAt: null,
    copyDeletedAt: null,
    removedAt: null,
    ...over,
  };
}
const emailRec = (over: Partial<ShareRecord> = {}) =>
  rec({ where: 'email', access: null, link: null, remoteId: null, permissionId: null, linkCreatedAt: null, accessChangedAt: null, ...over });
/** F1.3: a copy in the writer's OneDrive that Microsoft would not link; the record is of a copy that is not shared. */
const handedOver = (over: Partial<ShareRecord> = {}) =>
  rec({ where: 'onedrive', access: null, link: null, permissionId: null, remoteId: 'ONEDRIVEITEM1', stoppedAt: at(1, 11), ...over });

async function save(...records: ShareRecord[]) {
  for (const r of records) await store.saveShare(pid, r, { newLink: true });
}
const stored = async (id: string) => (await store.listShares(pid)).find((r) => r.id === id) ?? null;

async function openPage() {
  openApp(sharingHref(pid));
  return screen.findByRole('heading', { level: 1, name: 'Shared copies' });
}
const entries = () => screen.getAllByRole('listitem').filter((li) => li.classList.contains('sharing-entry'));
const entry = (index: number) => within(entries()[index]!);
const buttonNames = (index: number) => entry(index).queryAllByRole('button').map((b) => b.textContent);

describe('the page', () => {
  it('is the Sharing link at the foot of the Write left column, with its icon, under Export and Import and above Trash (F2)', async () => {
    openApp(bookHref(pid));
    const binder = within(await screen.findByRole('navigation', { name: 'Binder' }));
    const link = await binder.findByRole('link', { name: 'Sharing' });
    expect(link).toHaveAttribute('href', `#/p/${pid}/sharing`);
    const icon = link.querySelector('svg.foot-icon');
    expect(icon).toHaveAttribute('aria-hidden', 'true');
    expect(icon).toHaveAttribute('width', '14');
    const files = [...link.closest('.binder-files')!.children];
    const pos = (el: Element) => files.indexOf(el);
    expect(pos(link)).toBeGreaterThan(pos(binder.getByRole('button', { name: 'Export (save a copy)' }).closest('.export-menu')!));
    expect(pos(link)).toBeLessThan(pos(binder.getByRole('link', { name: /^Trash/ })));
    expect(link).not.toHaveAttribute('aria-current');
  });

  it('the Sharing link says it is the page showing', async () => {
    openApp(sharingHref(pid));
    const binder = within(await screen.findByRole('navigation', { name: 'Binder' }));
    expect(await binder.findByRole('link', { name: 'Sharing' })).toHaveAttribute('aria-current', 'page');
  });

  it('with nothing shared: the heading, the intro, Share… first, the snapshot sentence and the empty sentence; nothing asked of anyone', async () => {
    await openPage();
    const page = within(screen.getByRole('region', { name: 'Shared copies' }));
    expect(page.getByText('Everything you have shared from this book. This list is saved in the book, so it is the same on all your devices.')).toBeVisible();
    expect(page.getAllByRole('button')[0]).toHaveTextContent('Share…');
    expect(page.getByRole('button', { name: 'Share…' })).toHaveAccessibleDescription(
      'This shares a copy of the text as it is now. Changes you make later are not sent until you choose “Update the shared copy”.',
    );
    expect(await page.findByText('You have not shared anything from this book yet.')).toBeVisible();
    for (const t of targets.list) expect(t.calls ?? []).toEqual([]);
  });

  it('a screenplay has no Sharing link, and its sharing address shows the book (F6)', async () => {
    const sid = (await store.createProject('Harbour Lights', 'screenplay')).id;
    openApp(sharingHref(sid));
    const binder = within(await screen.findByRole('navigation', { name: 'Binder' }));
    expect(binder.queryByRole('link', { name: 'Sharing' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Shared copies' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Share… opens the Share dialog for the whole book; closing it puts focus back on Share…', async () => {
    const ch = await store.createFolder(pid, null, 'The Crossing', 'chapter');
    await addScene(store, pid, ch, 'Dawn', 'The river dropped.');
    await openPage();
    const user = userEvent.setup();
    const share = screen.getByRole('button', { name: 'Share…' });
    await user.click(share);
    const dialog = screen.getByRole('dialog', { name: 'Share “The Salt Road”' });
    expect(within(dialog).getByRole('combobox', { name: 'What to share' })).toHaveValue('book');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(share).toHaveFocus();
  });
});

describe('the entries', () => {
  it('newest first, each a list item with its heading; what, where, who can open it, when, the link and its state', async () => {
    const ch = await store.createFolder(pid, null, 'The Crossing', 'chapter');
    const older = rec({ sharedAt: at(1), linkCreatedAt: at(1), updatedAt: at(3), accessChangedAt: at(1) });
    const newer = rec({ sharedAt: at(2), linkCreatedAt: at(2), updatedAt: at(2), accessChangedAt: at(2), what: { kind: 'chapter', chapterId: ch }, title: 'The Salt Road - The Crossing', access: 'comment', options: { sceneTitles: false, notes: true, paper: 'a4', cover: false } });
    await save(older, newer);
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(2));
    expect(entry(0).getByRole('heading', { level: 2 })).toHaveTextContent('Chapter: The Crossing');
    expect(entry(1).getByRole('heading', { level: 2 })).toHaveTextContent('The whole book');

    const first = entries()[0]!;
    expect(first).toHaveTextContent('Where: Google Docs');
    expect(first).toHaveTextContent('Anyone with the link can: View and comment');
    expect(first).toHaveTextContent('Comments stay in the Google Doc. Inkcomplete does not bring them back.');
    expect(first).toHaveTextContent('Includes your open notes');
    expect(first).toHaveTextContent('Shared: 2 December 2026');
    expect(first).toHaveTextContent('Link active');
    expect(first).toHaveTextContent('It is kept in your Google Drive, in Inkcomplete › Shared copies.');
    expect(entry(0).getByRole('textbox', { name: 'Link' })).toHaveValue(newer.link);
    const open = entry(0).getByRole('link', { name: /^Open/ });
    expect(open).toHaveAttribute('href', newer.link);
    expect(open).toHaveAttribute('rel', 'noopener noreferrer');

    const second = entries()[1]!;
    expect(second).toHaveTextContent('Anyone with the link can: View');
    expect(second).not.toHaveTextContent('View and comment');
    expect(second).not.toHaveTextContent('Includes your open notes');
    expect(second).toHaveTextContent('Shared: 1 December 2026');
    expect(second).toHaveTextContent('Last updated: 3 December 2026');
  });

  it('a link entry that is active offers Copy link, Update, Change to Comment and Stop sharing; never Remove from this list or Delete the copy (F20, F26)', async () => {
    await save(rec());
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    expect(buttonNames(0)).toEqual(['Copy link', 'Update the shared copy', 'Change to Comment', 'Stop sharing']);
  });

  it('a OneDrive link: who can open it, where it is kept, no access change', async () => {
    await save(rec({ where: 'onedrive', link: 'https://1drv.ms/w/s!fake-link-1', remoteId: 'ONEDRIVEITEM2', permissionId: 'PERM000001' }));
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    expect(entries()[0]).toHaveTextContent('Where: OneDrive');
    expect(entries()[0]).toHaveTextContent('It is kept in your OneDrive, in Inkcomplete’s own folder in Apps, in Shared copies.');
    expect(buttonNames(0)).toEqual(['Copy link', 'Update the shared copy', 'Stop sharing']);
  });

  it('a link the record cannot show is “not available”, and the copy can still be stopped (F8)', async () => {
    await save(rec({ link: null }));
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    expect(entries()[0]).toHaveTextContent('Link: not available');
    expect(entry(0).queryByRole('link', { name: /^Open/ })).toBeNull();
    expect(buttonNames(0)).toEqual(['Update the shared copy', 'Change to Comment', 'Stop sharing']);
  });

  it('a stopped link: Link removed, with Delete the copy and Remove from this list; a deleted copy: only Remove', async () => {
    await save(rec({ sharedAt: at(2), linkCreatedAt: at(2), updatedAt: at(2), accessChangedAt: at(2), stoppedAt: at(4) }));
    await save(rec({ sharedAt: at(1), stoppedAt: at(4), copyDeletedAt: at(4, 11) }));
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(2));
    expect(entries()[0]).toHaveTextContent('Link removed');
    expect(entries()[0]).not.toHaveTextContent('Link removed · copy deleted');
    expect(entries()[0]).not.toHaveTextContent('Anyone with the link can');
    expect(entry(0).queryByRole('textbox', { name: 'Link' })).toBeNull();
    expect(buttonNames(0)).toEqual(['Delete the copy', 'Remove from this list']);
    expect(entries()[1]).toHaveTextContent('Link removed · copy deleted');
    expect(buttonNames(1)).toEqual(['Remove from this list']);
  });

  it('a OneDrive copy handed over to the writer is said to be one: open it in OneDrive, update or delete it, never Stop (F1.3)', async () => {
    await save(handedOver());
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    const e = entries()[0]!;
    expect(e).toHaveTextContent('Where: OneDrive');
    expect(e).toHaveTextContent('Copy in OneDrive · share it there');
    expect(e).toHaveTextContent('If you made a link in OneDrive, remove it there.');
    expect(e).not.toHaveTextContent('Link removed');
    expect(e).not.toHaveTextContent('Anyone with the link can');
    expect(entry(0).getByRole('link', { name: /^Open in OneDrive/ })).toHaveAttribute('target', '_blank');
    expect(buttonNames(0)).toEqual(['Update the shared copy', 'Delete the copy']);
  });

  it('email and share-menu entries: cannot be taken back, with Remove from this list only', async () => {
    await save(emailRec({ sharedAt: at(2) }), rec({ ...emailRec({ sharedAt: at(1) }), where: 'device' }));
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(2));
    expect(entries()[0]).toHaveTextContent('Where: Email');
    expect(entries()[1]).toHaveTextContent('Where: Your device’s share menu');
    for (const i of [0, 1]) {
      expect(entries()[i]).toHaveTextContent('A copy sent by email cannot be taken back.');
      expect(entries()[i]).not.toHaveTextContent('Link');
      expect(buttonNames(i)).toEqual(['Remove from this list']);
    }
  });

  it('a link target this copy of Inkcomplete has no client id for: its sentence, no action that would need it', async () => {
    targets.list = [{ ...stubTarget('gdocs'), isConfigured: () => false }];
    await save(rec());
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    expect(entries()[0]).toHaveTextContent('Google Docs links are not set up on this copy of Inkcomplete.');
    expect(buttonNames(0)).toEqual(['Copy link']);
  });

  it('Copy link puts the link on the clipboard and says so', async () => {
    const r = rec();
    await save(r);
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await userEvent.setup().click(entry(0).getByRole('button', { name: 'Copy link' }));
    expect(writeText).toHaveBeenCalledWith(r.link);
    expect(await entry(0).findByText('Copied.')).toBeVisible();
  });

  it('follows the book: a record that arrives by sync is listed, without taking the focus or closing an open confirmation (F15)', async () => {
    await save(rec());
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    const user = userEvent.setup();
    await user.click(entry(0).getByRole('button', { name: 'Stop sharing' }));
    const dialog = screen.getByRole('dialog');
    const focused = document.activeElement;
    const pulled = rec({ sharedAt: at(5), linkCreatedAt: at(5), updatedAt: at(5), accessChangedAt: at(5), title: 'Pulled' });
    await act(() => store.writeRawFile(pid, sharePath(pulled.id), serializeShareRecord(pulled)));
    await waitFor(() => expect(entries()).toHaveLength(2));
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(document.activeElement).toBe(focused);
    for (const t of targets.list) expect(t.calls ?? []).toEqual([]);
  });
});

describe('Update the shared copy', () => {
  async function book() {
    const ch = await store.createFolder(pid, null, 'The Crossing', 'chapter');
    await addScene(store, pid, ch, 'Dawn', 'The river dropped overnight.');
    return ch;
  }

  it('signs in inside the click, rebuilds the Word copy from what the record says, keeps the link, and says so; focus to the entry', async () => {
    await book();
    const r = rec();
    await save(r);
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    const g = target('gdocs');
    let release!: () => void;
    g.update.mockImplementationOnce(async (record: ShareRecord) => {
      g.calls.push('update');
      await new Promise<void>((resolve) => (release = resolve));
      return { remoteId: record.remoteId!, permissionId: record.permissionId, link: record.link, linkChanged: false };
    });
    const user = userEvent.setup();
    await user.click(entry(0).getByRole('button', { name: 'Update the shared copy' }));
    expect(g.signIn).toHaveBeenCalledTimes(1);
    // While it runs: the entry says so, and none of its buttons can be pressed.
    await waitFor(() => expect(g.update).toHaveBeenCalled());
    expect(entry(0).getByRole('status')).toHaveTextContent('Uploading to your Google Drive…');
    for (const b of entry(0).getAllByRole('button')) expect(b).toHaveAttribute('aria-disabled', 'true');
    await user.click(entry(0).getByRole('button', { name: 'Stop sharing' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    release();
    expect(await entry(0).findByText('Updated the shared copy of “The Salt Road”. The link is the same.')).toBeVisible();
    expect(g.calls).toEqual(['signIn', 'update']);
    const [given, docx] = g.update.mock.calls[0]!;
    expect((given as ShareRecord).id).toBe(r.id);
    expect((docx as Uint8Array).byteLength).toBeGreaterThan(0);
    const after = (await stored(r.id))!;
    expect(Date.parse(after.updatedAt)).toBeGreaterThan(Date.parse(r.updatedAt));
    expect(after.link).toBe(r.link);
    expect(after.linkCreatedAt).toBe(r.linkCreatedAt);
    expect(requestSync).toHaveBeenCalledWith('edit');
    await waitFor(() => expect(entry(0).getByRole('heading', { level: 2 })).toHaveFocus());
    for (const b of entry(0).getAllByRole('button')) expect(b).not.toHaveAttribute('aria-disabled');
  });

  it('a copy made with notes is updated with them, and says so (F24)', async () => {
    await book();
    await save(rec({ options: { sceneTitles: false, notes: true, paper: 'a4', cover: false } }));
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    await userEvent.setup().click(entry(0).getByRole('button', { name: 'Update the shared copy' }));
    expect(await entry(0).findByText('Updated the shared copy of “The Salt Road”, with your open notes as they are now. The link is the same.')).toBeVisible();
  });

  it('when Google had to make a new copy: the new copy is in the record before its link is made, then the new link, and the writer is told it changed (D16)', async () => {
    await book();
    const r = rec();
    await save(r);
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    const g = target('gdocs');
    let inRecord: ShareRecord | null = null;
    g.update.mockImplementationOnce(async (_record: ShareRecord, _docx: Uint8Array, moved: (copy: { remoteId: string; link: string | null }) => Promise<void>) => {
      await moved({ remoteId: 'newdoc1', link: docLink('newdoc1') });
      inRecord = await stored(r.id);
      return { remoteId: 'newdoc1', permissionId: 'anyoneWithLink', link: docLink('newdoc1'), linkChanged: true };
    });
    await userEvent.setup().click(entry(0).getByRole('button', { name: 'Update the shared copy' }));
    expect(
      await entry(0).findByText(
        'Updated “The Salt Road”, but Google had to make a new copy, so the link has changed. Send the new link to anyone who should still read it. The old link no longer works.',
      ),
    ).toBeVisible();
    // Before the new copy could be public, the record named it, as shared.
    expect(inRecord!.remoteId).toBe('newdoc1');
    expect(hasActiveLink(inRecord!)).toBe(true);
    const after = (await stored(r.id))!;
    expect(after.remoteId).toBe('newdoc1');
    expect(after.link).toBe(docLink('newdoc1'));
    expect(after.permissionId).toBe('anyoneWithLink');
    expect(Date.parse(after.linkCreatedAt!)).toBeGreaterThan(Date.parse(r.linkCreatedAt!));
    expect(hasActiveLink(after)).toBe(true);
    expect(entry(0).getByRole('textbox', { name: 'Link' })).toHaveValue(docLink('newdoc1'));
  });

  it('when the old link was removed and the new copy got none: the record says the link is removed, and the writer is told why', async () => {
    await book();
    const r = rec();
    await save(r);
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    const failure = new ShareError('refused', GOOGLE_SHARE_TEXT.notRecorded);
    failure.left = { remoteId: 'newdoc2', link: null, linkState: 'none' };
    failure.stopped = { copyDeleted: true };
    target('gdocs').update.mockRejectedValueOnce(failure);
    await userEvent.setup().click(entry(0).getByRole('button', { name: 'Update the shared copy' }));
    expect(await entry(0).findByText(GOOGLE_SHARE_TEXT.notRecorded)).toBeVisible();
    const after = (await stored(r.id))!;
    expect(hasActiveLink(after)).toBe(false);
    expect(after.stoppedAt).not.toBeNull();
    expect(after.copyDeletedAt).not.toBeNull();
    await waitFor(() => expect(entries()[0]).toHaveTextContent('Link removed · copy deleted'));
  });

  it('a target that says nothing was changed leaves the record as it is, and its sentence is shown, not “stopped” (T5 review M1)', async () => {
    await book();
    const r = rec();
    await save(r);
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    target('gdocs').update.mockRejectedValueOnce(new ShareError('refused', GOOGLE_SHARE_TEXT.notShared));
    await userEvent.setup().click(entry(0).getByRole('button', { name: 'Update the shared copy' }));
    expect(await entry(0).findByText(GOOGLE_SHARE_TEXT.notShared)).toBeVisible();
    expect(await stored(r.id)).toEqual(r);
    expect(entries()[0]).toHaveTextContent('Link active');
  });

  it('a chapter that is no longer in the book cannot be updated, and nothing is asked of anyone', async () => {
    await save(rec({ what: { kind: 'chapter', chapterId: 'gonechapter1' }, title: 'The Salt Road - Gone' }));
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    expect(entries()[0]).toHaveTextContent('This chapter is no longer in the book, so the shared copy cannot be updated.');
    expect(entry(0).getByRole('heading', { level: 2 })).toHaveTextContent('Chapter: Gone');
    expect(buttonNames(0)).toEqual(['Copy link', 'Change to Comment', 'Stop sharing']);
  });

  it('a OneDrive copy handed over is updated in place, and the words say nothing of a link', async () => {
    await book();
    const r = handedOver();
    await save(r);
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    await userEvent.setup().click(entry(0).getByRole('button', { name: 'Update the shared copy' }));
    expect(await entry(0).findByText('Updated the copy of “The Salt Road” in your OneDrive.')).toBeVisible();
    expect(target('onedrive').calls).toEqual(['signIn', 'update']);
  });

  it('a sign-in that did not finish: its sentence, nothing updated', async () => {
    await book();
    await save(rec());
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    const g = target('gdocs');
    g.signIn.mockRejectedValueOnce(new ShareError('signin', GOOGLE_SHARE_TEXT.signIn));
    await userEvent.setup().click(entry(0).getByRole('button', { name: 'Update the shared copy' }));
    expect(await entry(0).findByText(GOOGLE_SHARE_TEXT.signIn)).toBeVisible();
    expect(g.update).not.toHaveBeenCalled();
  });

  it('a refusal is said in plain words: no status number or code (brief)', async () => {
    await book();
    await save(rec());
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    target('gdocs').update.mockRejectedValueOnce(new ShareError('refused', GOOGLE_SHARE_TEXT.refused(403, 'appNotAuthorizedToFile')));
    await userEvent.setup().click(entry(0).getByRole('button', { name: 'Update the shared copy' }));
    expect(await entry(0).findByText('Google Drive refused the request. Try again.')).toBeVisible();
    expect(entries()[0]).not.toHaveTextContent('403');
    expect(entries()[0]).not.toHaveTextContent('appNotAuthorizedToFile');
  });
});

describe('Stop sharing', () => {
  async function stopDialog(r: ShareRecord) {
    await save(r);
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    const user = userEvent.setup();
    const button = entry(0).getByRole('button', { name: 'Stop sharing' });
    await user.click(button);
    return { user, button, dialog: within(screen.getByRole('dialog', { name: `Stop sharing “${r.title}”?` })) };
  }

  it('asks first, in the plan’s words; Cancel is where focus starts, the box is off; Cancel changes nothing and returns to the button', async () => {
    const r = rec();
    const { user, button, dialog } = await stopDialog(r);
    expect(dialog.getByText('The link will stop working for everyone. Anyone who has already opened or downloaded the copy may still have it.')).toBeVisible();
    const box = dialog.getByRole('checkbox', { name: 'Also delete the shared copy from your Google Drive' });
    expect(box).not.toBeChecked();
    expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(dialog.getAllByRole('button').map((b) => b.textContent)).toEqual(['Stop sharing', 'Cancel']);
    await user.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button).toHaveFocus();
    expect(target('gdocs').calls).toEqual([]);
    expect(await stored(r.id)).toEqual(r);
  });

  it('stops, and only after the target confirmed is the record stamped and the writer told; the copy is left unless asked', async () => {
    const r = rec();
    const { user, dialog } = await stopDialog(r);
    const g = target('gdocs');
    let release!: () => void;
    g.stop.mockImplementationOnce(async () => {
      g.calls.push('stop');
      await new Promise<void>((resolve) => (release = resolve));
    });
    await user.click(dialog.getByRole('button', { name: 'Stop sharing' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(g.stop).toHaveBeenCalled());
    expect(entry(0).getByRole('status')).toHaveTextContent('Removing the link…');
    expect(hasActiveLink((await stored(r.id))!)).toBe(true);
    release();
    expect(await entry(0).findByText('Stopped sharing “The Salt Road”. The link no longer works.')).toBeVisible();
    expect(g.calls).toEqual(['signIn', 'stop']);
    const after = (await stored(r.id))!;
    expect(after.stoppedAt).not.toBeNull();
    expect(after.copyDeletedAt).toBeNull();
    await waitFor(() => expect(entries()[0]).toHaveTextContent('Link removed'));
    await waitFor(() => expect(entry(0).getByRole('heading', { level: 2 })).toHaveFocus());
  });

  it('with the box ticked: stop first, then the copy to the trash, each said (F20)', async () => {
    const r = rec();
    const { user, dialog } = await stopDialog(r);
    await user.click(dialog.getByRole('checkbox', { name: 'Also delete the shared copy from your Google Drive' }));
    await user.click(dialog.getByRole('button', { name: 'Stop sharing' }));
    expect(await entry(0).findByText('The copy was moved to your Google Drive trash.')).toBeVisible();
    expect(entries()[0]).toHaveTextContent('Stopped sharing “The Salt Road”. The link no longer works.');
    expect(target('gdocs').calls).toEqual(['signIn', 'stop', 'deleteCopy']);
    const after = (await stored(r.id))!;
    expect(after.stoppedAt).not.toBeNull();
    expect(after.copyDeletedAt).not.toBeNull();
    await waitFor(() => expect(entries()[0]).toHaveTextContent('Link removed · copy deleted'));
  });

  it('a OneDrive copy: the box names OneDrive, and the copy goes to its recycle bin', async () => {
    const r = rec({ where: 'onedrive', link: 'https://1drv.ms/w/s!fake-link-2', remoteId: 'ONEDRIVEITEM3', permissionId: 'PERM000002' });
    const { user, dialog } = await stopDialog(r);
    await user.click(dialog.getByRole('checkbox', { name: 'Also delete the shared copy from your OneDrive' }));
    await user.click(dialog.getByRole('button', { name: 'Stop sharing' }));
    expect(await entry(0).findByText('The copy was moved to your OneDrive recycle bin.')).toBeVisible();
    expect(target('onedrive').calls).toEqual(['signIn', 'stop', 'deleteCopy']);
  });

  it('a stop that failed: the link still works, the record still says so, and nothing is deleted though the box was ticked', async () => {
    const r = rec();
    const { user, dialog } = await stopDialog(r);
    target('gdocs').stop.mockRejectedValueOnce(new ShareError('offline', OFFLINE_TEXT));
    await user.click(dialog.getByRole('checkbox', { name: 'Also delete the shared copy from your Google Drive' }));
    await user.click(dialog.getByRole('button', { name: 'Stop sharing' }));
    expect(await entry(0).findByText('The link could not be removed, so it still works. Try again.')).toBeVisible();
    expect(entry(0).getByText('The link could not be removed, so it still works. Try again.')).toHaveAttribute('role', 'alert');
    expect(target('gdocs').deleteCopy).not.toHaveBeenCalled();
    expect(await stored(r.id)).toEqual(r);
    expect(entries()[0]).toHaveTextContent('Link active');
    await waitFor(() => expect(entry(0).getByRole('heading', { level: 2 })).toHaveFocus());
  });

  it('a copy the account cannot find is “cannot find”, never “stopped”; the entry keeps its link, and Remove is offered only now, behind a question (F26, T7 ruling)', async () => {
    const r = rec();
    expect(hasActiveLink(r)).toBe(true);
    const { user, dialog } = await stopDialog(r);
    expect(buttonNames(0)).not.toContain('Remove from this list');
    target('gdocs').stop.mockRejectedValueOnce(new ShareError('gone', GOOGLE_SHARE_TEXT.gone));
    await user.click(dialog.getByRole('button', { name: 'Stop sharing' }));
    expect(await entry(0).findByText(GOOGLE_SHARE_TEXT.gone)).toBeVisible();
    expect(entries()[0]).not.toHaveTextContent('Stopped sharing');
    expect(entries()[0]).not.toHaveTextContent(/stopped/i);
    expect(entries()[0]).toHaveTextContent('Link active');
    expect(await stored(r.id)).toEqual(r);
    expect(buttonNames(0)).toContain('Remove from this list');
  });

  it('stopped, and the list could not be written twice over: said plainly', async () => {
    const r = rec();
    const { user, dialog } = await stopDialog(r);
    const saveShare = vi.spyOn(store, 'saveShare').mockRejectedValue(new ShareNotSavedError());
    await user.click(dialog.getByRole('button', { name: 'Stop sharing' }));
    expect(await entry(0).findByText('Stopped sharing “The Salt Road”. The link no longer works. This list could not be updated to say so.')).toBeVisible();
    // Read again and tried once more.
    expect(saveShare).toHaveBeenCalledTimes(2);
  });

  it('the record changed meanwhile: it is read again and the stop saved on what is stored', async () => {
    const r = rec();
    const { user, dialog } = await stopDialog(r);
    const real = store.saveShare.bind(store);
    vi.spyOn(store, 'saveShare').mockRejectedValueOnce(new ShareNotSavedError()).mockImplementation(real);
    await user.click(dialog.getByRole('button', { name: 'Stop sharing' }));
    expect(await entry(0).findByText('Stopped sharing “The Salt Road”. The link no longer works.')).toBeVisible();
    expect((await stored(r.id))!.stoppedAt).not.toBeNull();
  });
});

describe('Change to View or Comment (Google Docs)', () => {
  it('changes who can open it with one click on that action, records the new access, and says so', async () => {
    const r = rec();
    await save(r);
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    const g = target('gdocs');
    await userEvent.setup().click(entry(0).getByRole('button', { name: 'Change to Comment' }));
    expect(await entry(0).findByText('Anyone who has this link can view and comment on this copy.')).toBeVisible();
    expect(g.calls).toEqual(['signIn', 'setAccess']);
    expect(g.setAccess!.mock.calls[0]![1]).toBe('comment');
    const after = (await stored(r.id))!;
    expect(after.access).toBe('comment');
    expect(Date.parse(after.accessChangedAt!)).toBeGreaterThan(Date.parse(r.accessChangedAt!));
    await waitFor(() => expect(entries()[0]).toHaveTextContent('Anyone with the link can: View and comment'));
    await waitFor(() => expect(buttonNames(0)).toContain('Change to View'));
    await waitFor(() => expect(entry(0).getByRole('heading', { level: 2 })).toHaveFocus());
  });

  it('when the answer was lost, the level is not claimed: the entry says it may have changed and offers both (T5 review M3)', async () => {
    const r = rec();
    await save(r);
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    target('gdocs').setAccess!.mockRejectedValueOnce(new ShareError('offline', OFFLINE_TEXT));
    await userEvent.setup().click(entry(0).getByRole('button', { name: 'Change to Comment' }));
    expect(
      await entry(0).findByText('Google did not answer, so Inkcomplete cannot tell whether anyone with the link can now comment. Choose “Change to View” or “Change to Comment” to be sure.'),
    ).toBeVisible();
    expect(entries()[0]).not.toHaveTextContent('Anyone with the link can: View');
    expect(buttonNames(0)).toEqual(['Copy link', 'Update the shared copy', 'Change to View', 'Change to Comment', 'Stop sharing']);
    expect(await stored(r.id)).toEqual(r);
  });
});

describe('Delete the copy', () => {
  it('a stopped copy: asks first, then to the Drive trash, and the record says so', async () => {
    const r = rec({ stoppedAt: at(2) });
    await save(r);
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    const user = userEvent.setup();
    await user.click(entry(0).getByRole('button', { name: 'Delete the copy' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Delete the shared copy of “The Salt Road”?' }));
    expect(dialog.getByText('The copy will be moved to your Google Drive trash.')).toBeVisible();
    expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.click(dialog.getByRole('button', { name: 'Delete the copy' }));
    expect(await entry(0).findByText('The copy was moved to your Google Drive trash.')).toBeVisible();
    expect(target('gdocs').calls).toEqual(['signIn', 'deleteCopy']);
    expect((await stored(r.id))!.copyDeletedAt).not.toBeNull();
    await waitFor(() => expect(buttonNames(0)).toEqual(['Remove from this list']));
  });

  it('a OneDrive copy handed over: the question says a link made in OneDrive stops working (F20)', async () => {
    const r = handedOver();
    await save(r);
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    const user = userEvent.setup();
    await user.click(entry(0).getByRole('button', { name: 'Delete the copy' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('The copy will be moved to your OneDrive recycle bin.')).toBeVisible();
    expect(dialog.getByText('If you made a link in OneDrive, it stops working when the copy is deleted.')).toBeVisible();
    await user.click(dialog.getByRole('button', { name: 'Delete the copy' }));
    expect(await entry(0).findByText('The copy was moved to your OneDrive recycle bin.')).toBeVisible();
    await waitFor(() => expect(entries()[0]).toHaveTextContent('Copy deleted'));
    await waitFor(() => expect(buttonNames(0)).toEqual(['Remove from this list']));
  });

  it('a refusal because the link still works is said, and nothing is recorded as deleted', async () => {
    const r = rec({ stoppedAt: at(2) });
    await save(r);
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    target('gdocs').deleteCopy.mockRejectedValueOnce(new ShareError('refused', ONEDRIVE_SHARE_TEXT.stillShared));
    const user = userEvent.setup();
    await user.click(entry(0).getByRole('button', { name: 'Delete the copy' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete the copy' }));
    expect(await entry(0).findByText(ONEDRIVE_SHARE_TEXT.stillShared)).toBeVisible();
    expect((await stored(r.id))!.copyDeletedAt).toBeNull();
  });

  it('after that refusal Stop sharing is offered on the entry, not Delete the copy or Remove; once stopped, Delete the copy is back (final review M2)', async () => {
    const r = rec({ stoppedAt: at(2) });
    await save(r);
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    const refusal = new ShareError('refused', GOOGLE_SHARE_TEXT.stillShared);
    refusal.linkWorks = true;
    target('gdocs').deleteCopy.mockRejectedValueOnce(refusal);
    const user = userEvent.setup();
    await user.click(entry(0).getByRole('button', { name: 'Delete the copy' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete the copy' }));
    expect(await entry(0).findByText(GOOGLE_SHARE_TEXT.stillShared)).toBeVisible();
    // The link works: neither deleting the copy nor removing the entry is offered until it is stopped.
    await waitFor(() => expect(buttonNames(0)).toEqual(['Stop sharing']));
    expect(entries()[0]).toHaveTextContent('Link active');
    expect(entries()[0]).not.toHaveTextContent('Link removed');
    await user.click(entry(0).getByRole('button', { name: 'Stop sharing' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Stop sharing “The Salt Road”?' })).getByRole('button', { name: 'Stop sharing' }));
    expect(await entry(0).findByText('Stopped sharing “The Salt Road”. The link no longer works.')).toBeVisible();
    expect(target('gdocs').deleteCopy).toHaveBeenCalledTimes(1);
    expect(target('gdocs').calls.at(-1)).toBe('stop');
    expect((await stored(r.id))!.copyDeletedAt).toBeNull();
    await waitFor(() => expect(buttonNames(0)).toEqual(['Delete the copy', 'Remove from this list']));
    expect(entries()[0]).toHaveTextContent('Link removed');
  });
});

describe('Remove from this list', () => {
  const ASK = 'Remove from this list?';
  const ASK_TEXT =
    'Inkcomplete could not find this copy, so it could not check whether the link still works. If it does, removing it here does not stop it.';

  /** An entry whose Stop sharing was answered “cannot find”. */
  async function cannotFind(r: ShareRecord) {
    await save(r);
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    const user = userEvent.setup();
    const t = target(r.where as LinkWhere);
    t.stop.mockRejectedValueOnce(new ShareError('gone', GOOGLE_SHARE_TEXT.gone));
    await user.click(entry(0).getByRole('button', { name: 'Stop sharing' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Stop sharing' }));
    expect(await entry(0).findByText(GOOGLE_SHARE_TEXT.gone)).toBeVisible();
    return { user, t };
  }

  it('after “cannot find”: asks first, in its own words; Cancel changes nothing and returns to the button', async () => {
    const r = rec();
    const { user, t } = await cannotFind(r);
    const button = entry(0).getByRole('button', { name: 'Remove from this list' });
    await user.click(button);
    const dialog = within(screen.getByRole('dialog', { name: ASK }));
    expect(dialog.getByText(ASK_TEXT)).toBeVisible();
    expect(dialog.getAllByRole('button').map((b) => b.textContent)).toEqual(['Remove from this list', 'Cancel']);
    expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button).toHaveFocus();
    expect(await stored(r.id)).toEqual(r);
    expect(t.calls).toEqual(['signIn']);
    expect(t.stop).toHaveBeenCalledTimes(1);
  });

  it('after “cannot find”: confirmed, the entry leaves the list (removedAt), is never said to be stopped, and no longer counts as a link that works', async () => {
    const r = rec();
    const { user, t } = await cannotFind(r);
    await user.click(entry(0).getByRole('button', { name: 'Remove from this list' }));
    await user.click(within(screen.getByRole('dialog', { name: ASK })).getByRole('button', { name: 'Remove from this list' }));
    await waitFor(() => expect(screen.queryAllByRole('listitem').filter((li) => li.classList.contains('sharing-entry'))).toHaveLength(0));
    expect(screen.getByText('You have not shared anything from this book yet.')).toHaveFocus();
    const text = (await store.listFiles(pid)).find((f) => f.path === sharePath(r.id))!.text;
    expect(text).toMatch(/removedAt: \S+Z/);
    expect(text).toMatch(/stoppedAt: null/);
    expect(await store.listShares(pid)).toEqual([]);
    expect(t.calls).toEqual(['signIn']);
    expect(t.stop).toHaveBeenCalledTimes(1);
  });

  it('after Delete the copy was answered “cannot find” on a OneDrive copy handed over: Remove is offered, behind the same question', async () => {
    const r = handedOver();
    await save(r);
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    expect(buttonNames(0)).not.toContain('Remove from this list');
    const user = userEvent.setup();
    target('onedrive').deleteCopy.mockRejectedValueOnce(new ShareError('gone', ONEDRIVE_SHARE_TEXT.gone));
    await user.click(entry(0).getByRole('button', { name: 'Delete the copy' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete the copy' }));
    expect(await entry(0).findByText(ONEDRIVE_SHARE_TEXT.gone)).toBeVisible();
    expect(entries()[0]).toHaveTextContent('Copy in OneDrive · share it there');
    await user.click(entry(0).getByRole('button', { name: 'Remove from this list' }));
    await user.click(within(screen.getByRole('dialog', { name: ASK })).getByRole('button', { name: 'Remove from this list' }));
    await waitFor(() => expect(screen.queryAllByRole('listitem').filter((li) => li.classList.contains('sharing-entry'))).toHaveLength(0));
    expect((await store.listFiles(pid)).find((f) => f.path === sharePath(r.id))!.text).toMatch(/removedAt: \S+Z/);
  });

  it('“cannot find” is not remembered: after a reload the entry has no Remove until Stop is pressed again', async () => {
    const r = rec();
    await cannotFind(r);
    expect(buttonNames(0)).toContain('Remove from this list');
    cleanup();
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(1));
    expect(buttonNames(0)).not.toContain('Remove from this list');
  });

  it('another device made a new link meanwhile: “cannot find” was about the old copy, so Remove goes; a removal asked before the pull is not written over the new link', async () => {
    const r = rec();
    const { user } = await cannotFind(r);
    // The question is open when a pull brings a new link for the same record (D16 on another device).
    await user.click(entry(0).getByRole('button', { name: 'Remove from this list' }));
    const later = at(5);
    await store.saveShare(pid, { ...r, remoteId: 'docnew', link: docLink('docnew'), linkCreatedAt: later, updatedAt: later, accessChangedAt: later }, { newLink: true });
    await user.click(within(screen.getByRole('dialog', { name: ASK })).getByRole('button', { name: 'Remove from this list' }));
    expect(await entry(0).findByText('This entry could not be removed from the list. Try again.')).toBeVisible();
    expect((await stored(r.id))!.removedAt).toBeNull();
    await waitFor(() => expect(entry(0).getByRole('textbox')).toHaveValue(docLink('docnew')));
    expect(buttonNames(0)).not.toContain('Remove from this list');
  });

  it('sets removedAt (the record stays in the book) and focus goes to the entry now in its place, then to the empty sentence', async () => {
    const a = emailRec({ sharedAt: at(3) });
    const b = rec({ sharedAt: at(2), linkCreatedAt: at(2), updatedAt: at(2), accessChangedAt: at(2), stoppedAt: at(4) });
    await save(a, b);
    await openPage();
    await waitFor(() => expect(entries()).toHaveLength(2));
    const user = userEvent.setup();
    await user.click(entry(0).getByRole('button', { name: 'Remove from this list' }));
    await waitFor(() => expect(entries()).toHaveLength(1));
    await waitFor(() => expect(entry(0).getByRole('heading', { level: 2 })).toHaveFocus());
    expect((await store.listFiles(pid)).find((f) => f.path === sharePath(a.id))!.text).toMatch(/removedAt: \S+Z/);
    await user.click(entry(0).getByRole('button', { name: 'Remove from this list' }));
    await waitFor(() => expect(screen.queryAllByRole('listitem').filter((li) => li.classList.contains('sharing-entry'))).toHaveLength(0));
    expect(screen.getByText('You have not shared anything from this book yet.')).toHaveFocus();
    for (const t of targets.list) expect(t.calls ?? []).toEqual([]);
  });
});
