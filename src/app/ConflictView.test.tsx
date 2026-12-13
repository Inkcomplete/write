import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp, findEditor, typeAtEnd } from './testing';
import { parseHash } from './router';
import { useProject } from './useProject';
import { scheduleSave } from './autosave';
import { serializeSceneFile, parseSceneFile } from '../project/sceneFile';
import { parseBibleFile, serializeBibleFile } from '../project/bibleFile';
import { parseNoteFile, serializeNoteFile } from '../notes/noteFile';
import { linkProject } from '../sync/syncEngine';
import { requestSync, startSync, useSyncStatus, whenSyncIdle } from '../sync/syncScheduler';
import { setProviders } from '../storage/providers';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import type { ProjectRef } from '../storage/types';
import type { ProjectStore } from '../store/projectStore';
import { useWorld } from './useWorld';
import { cardTextPath } from '../project/paths';
import { serializeCardFile } from '../world/cardFile';

let store: ProjectStore;
let pid: string;
let sceneId: string;
let stop: (() => void) | null = null;

const scenePath = (id: string) => `manuscript/${id}.md`;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  sceneId = await addScene(store, pid, null, 'Low water', 'The river dropped.\n\nShe waited.\n\nNight came.');
});

afterEach(async () => {
  stop?.();
  stop = null;
  await whenSyncIdle();
  cleanup();
});

/** The scene's file text as another device would have saved it. */
async function otherDeviceText(body: string, path = scenePath(sceneId)): Promise<string> {
  const local = (await store.syncSnapshot(pid)).files.find((f) => f.path === path)!;
  const { meta } = parseSceneFile(local.text);
  return serializeSceneFile({ ...meta, updated: '2026-03-02T12:00:00.000Z' }, body);
}

async function conflict(body: string): Promise<void> {
  await store.recordConflict(pid, scenePath(sceneId), await otherDeviceText(body), 'rev-1');
}


describe('conflict route', () => {
  it('parses #/p/<id>/conflicts', () => {
    expect(parseHash('#/p/abc123/conflicts')).toEqual({ name: 'conflicts', projectId: 'abc123' });
  });
});

describe('conflict screen', () => {
  it('never lists a word record (stats/<device id>.json): it is counts, merged by rule, not the writer’s text', async () => {
    const record = 'stats/k3j4h5g6f7d8.json';
    const text = '{\n  "formatVersion": 1,\n  "device": "k3j4h5g6f7d8",\n  "days": {}\n}\n';
    await store.writeRawFile(pid, record, text);
    await store.recordConflict(pid, record, text.replace('{}', '{ "2026-12-08": { "added": 5, "removed": 0 } }'), 'rev-9');
    // Even a row put in the table by something other than the app is not shown.
    await store.db.conflicts.put({ projectId: pid, path: record, remoteText: 'x', remoteRev: 'rev-9', detectedAt: '2026-12-08T10:00:00.000Z' });
    await conflict('The river rose.\n\nShe waited.\n\nNight came.');
    openApp(`#/p/${pid}/conflicts`);
    await screen.findByRole('article', { name: 'Low water' });
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(document.body.textContent).not.toContain('k3j4h5g6f7d8');
    expect(document.body.textContent).not.toContain('stats');
  });

  it('never lists a share record (shares/<id>.md): it is merged by rule, not the writer’s text, and its link is shown here nowhere', async () => {
    const record = 'shares/k3j4h5g6f7d8.md';
    const text = '---\nid: k3j4h5g6f7d8\nwhere: gdocs\nlink: https://docs.google.com/document/d/fake-doc-1/edit\n---\nShared copy of “The Salt Road” on Google Docs, made on 5 December 2026.\n';
    await store.writeRawFile(pid, record, text);
    await store.recordConflict(pid, record, text.replace('fake-doc-1', 'fake-doc-2'), 'rev-9');
    // Even a row put in the table by something other than the app is not shown.
    await store.db.conflicts.put({ projectId: pid, path: record, remoteText: text.replace('fake-doc-1', 'fake-doc-3'), remoteRev: 'rev-9', detectedAt: '2026-12-08T10:00:00.000Z' });
    await conflict('The river rose.\n\nShe waited.\n\nNight came.');
    openApp(`#/p/${pid}/conflicts`);
    await screen.findByRole('article', { name: 'Low water' });
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(document.body.textContent).not.toContain('k3j4h5g6f7d8');
    expect(document.body.textContent).not.toContain('fake-doc');
    expect(document.body.textContent).not.toContain('Shared copy');
  });

  it('lists each conflicting scene by title with both versions side by side, labelled "This device" and "Other device"', async () => {
    await conflict('The river rose.\n\nShe waited.\n\nNight came.');
    openApp(`#/p/${pid}/conflicts`);
    const scene = await screen.findByRole('article', { name: 'Low water' });
    expect(within(scene).getByRole('heading', { level: 2, name: 'Low water' })).toBeVisible();
    expect(within(scene).getByText('This device')).toBeVisible();
    expect(within(scene).getByText('Other device')).toBeVisible();
    expect(within(scene).getByText('The river dropped.')).toBeVisible();
    expect(within(scene).getByText('The river rose.')).toBeVisible();
    expect(within(scene).queryByText(/^id:|synopsis:/)).toBeNull();
    expect(within(scene).getAllByText(/^7 words/)).toHaveLength(2);
    expect(within(scene).getByText(/Last changed .*Mar 2, 2026/)).toBeVisible();
  });

  it('moves focus to the heading on arrival', async () => {
    await conflict('Other words.');
    openApp(`#/p/${pid}/conflicts`);
    const heading = await screen.findByRole('heading', { level: 1, name: 'Needs your attention' });
    await waitFor(() => expect(heading).toHaveFocus());
  });

  it('keeps the indent of a nested item', async () => {
    await conflict('<!-- list -->\n\n- alpha **beta**\n\n    1. gamma\n\n<!-- end list -->\n\n- delta ~~eps~~  \n\n  Night came.');
    openApp(`#/p/${pid}/conflicts`);
    const scene = await screen.findByRole('article', { name: 'Low water' });
    const other = within(scene).getByRole('region', { name: 'Other device' });
    const paragraphs = [...other.querySelectorAll('.conflict-text p')].map((p) => p.lastChild?.textContent);
    expect(paragraphs).toEqual(['<!-- list -->', '- alpha **beta**', '    1. gamma', '<!-- end list -->', '- delta ~~eps~~', '  Night came.']);
  });

  it('marks the paragraphs that differ', async () => {
    await conflict('The river rose.\n\nShe waited.\n\nNight came.');
    openApp(`#/p/${pid}/conflicts`);
    const scene = await screen.findByRole('article', { name: 'Low water' });
    const changed = within(scene).getAllByText('Changed', { selector: '.sr-only' });
    expect(changed).toHaveLength(2); // one per side
    expect(changed[0]!.closest('p')).toHaveTextContent('The river dropped.');
    expect(changed[1]!.closest('p')).toHaveTextContent('The river rose.');
    for (const same of within(scene).getAllByText('She waited.')) {
      expect(same).not.toHaveClass('changed');
      expect(same).not.toHaveTextContent('Changed');
    }
  });

  it('"Keep this device" resolves as local; the conflict leaves the list', async () => {
    await conflict('Other words.');
    openApp(`#/p/${pid}/conflicts`);
    await userEvent.click(await screen.findByRole('button', { name: 'Keep this device' }));
    expect(await screen.findByText('Nothing needs your attention.')).toBeVisible();
    expect(await store.listConflicts(pid)).toEqual([]);
    expect((await store.readScene(pid, sceneId)).body).toBe('The river dropped.\n\nShe waited.\n\nNight came.');
    expect(screen.getByText('Kept this device’s version of “Low water”. The other device’s version is kept in the trash.')).toBeVisible();
  });

  it('a choice is refused while the scene’s last typing could not be saved, and nothing changes', async () => {
    await conflict('Other words.');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const write = vi.spyOn(store, 'writeScene').mockRejectedValue(new Error('disk full'));
    const { meta } = await store.readScene(pid, sceneId);
    scheduleSave({ projectId: pid, meta, body: 'The river dropped.\n\nShe waited.\n\nNight came. Typed just now.' });
    openApp(`#/p/${pid}/conflicts`);
    const card = await screen.findByRole('article', { name: 'Low water' });
    await userEvent.click(within(card).getByRole('button', { name: 'Keep other device' }));
    expect(
      await screen.findByText('Nothing was changed for “Low water”: its last changes could not be saved on this device yet. Try again once they are saved.'),
    ).toBeVisible();
    expect(await store.listConflicts(pid)).toHaveLength(1);
    expect((await store.readScene(pid, sceneId)).body).toBe('The river dropped.\n\nShe waited.\n\nNight came.');
    expect((await store.listFiles(pid)).filter((f) => f.path.startsWith('trash/'))).toEqual([]);
    // Once the typing is saved, the card shows it, and the choice keeps it in the trash.
    write.mockRestore();
    await userEvent.click(within(card).getByRole('button', { name: 'Keep other device' }));
    expect(await screen.findByText('This scene changed while you were looking. Check it again.')).toBeVisible();
    expect(screen.queryByText(/Nothing was changed for/)).toBeNull();
    const again = await screen.findByRole('article', { name: 'Low water' });
    expect(within(again).getByText(/Typed just now\./)).toBeVisible();
    await userEvent.click(within(again).getByRole('button', { name: 'Keep other device' }));
    await screen.findByText('Nothing needs your attention.');
    expect((await store.readScene(pid, sceneId)).body).toBe('Other words.');
    const trash = (await store.listFiles(pid)).filter((f) => f.path.startsWith('trash/'));
    expect(trash.map((f) => parseSceneFile(f.text).body)).toEqual(['The river dropped.\n\nShe waited.\n\nNight came. Typed just now.']);
    vi.restoreAllMocks();
  });

  it('"Keep other device" resolves as remote; opening the scene shows that text', async () => {
    await conflict('Other words.');
    openApp(`#/p/${pid}/conflicts`);
    await userEvent.click(await screen.findByRole('button', { name: 'Keep other device' }));
    await screen.findByText('Nothing needs your attention.');
    await userEvent.click(screen.getByRole('link', { name: 'Back to the book' }));
    await userEvent.click(await screen.findByRole('link', { name: /Low water/ }));
    const { box } = await findEditor();
    expect(box).toHaveTextContent('Other words.');
    expect(box).not.toHaveTextContent('The river dropped.');
  });

  it('"Keep both" adds "<title> (other device)" after the scene', async () => {
    await conflict('Other words.');
    openApp(`#/p/${pid}/conflicts`);
    await userEvent.click(await screen.findByRole('button', { name: 'Keep both' }));
    await screen.findByText('Nothing needs your attention.');
    const titles = (await store.sceneIndex(pid)).map((s) => s.title).sort();
    expect(titles).toEqual(['Low water', 'Low water (other device)']);
    expect(screen.getByText('Added “Low water (other device)” after the scene.')).toBeVisible();
  });

  it('focus moves to the next conflict heading, then to the page heading when none are left', async () => {
    const second = await addScene(store, pid, null, 'High tide', 'Water everywhere.');
    await conflict('Other words.');
    await store.recordConflict(pid, scenePath(second), await otherDeviceText('Other tide.', scenePath(second)), 'rev-2');
    openApp(`#/p/${pid}/conflicts`);
    const first = (await screen.findAllByRole('article'))[0]!;
    const firstTitle = within(first).getByRole('heading', { level: 2 }).textContent;
    await userEvent.click(within(first).getByRole('button', { name: 'Keep this device' }));
    const remaining = await screen.findByRole('article');
    expect(within(remaining).getByRole('heading', { level: 2 })).not.toHaveTextContent(firstTitle!);
    await waitFor(() => expect(within(remaining).getByRole('heading', { level: 2 })).toHaveFocus());
    await userEvent.click(within(remaining).getByRole('button', { name: 'Keep this device' }));
    await screen.findByText('Nothing needs your attention.');
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Needs your attention' })).toHaveFocus());
  });

  it('shows a record whose local file is gone, and lets the writer settle it', async () => {
    const path = scenePath(sceneId);
    const text = await otherDeviceText('Only copy of the other words.');
    await store.recordConflict(pid, path, text, 'rev-1');
    await store.trash(pid, sceneId);
    openApp(`#/p/${pid}/conflicts`);
    const scene = await screen.findByRole('article', { name: 'Low water' });
    expect(within(scene).getByText('Only copy of the other words.')).toBeVisible();
    expect(within(scene).getByText(/^This scene was removed on this device\./)).toBeVisible();
    expect(within(scene).queryByRole('button', { name: 'Keep both' })).toBeNull();
    await userEvent.click(within(scene).getByRole('button', { name: 'Restore other device’s version' }));
    await screen.findByText('Nothing needs your attention.');
    expect((await store.readScene(pid, sceneId)).body).toBe('Only copy of the other words.');
  });

  it('"Keep it removed" says the other device\'s version is kept in the trash, and keeps it there', async () => {
    const path = scenePath(sceneId);
    await store.recordConflict(pid, path, await otherDeviceText('Only copy of the other words.'), 'rev-1');
    await store.trash(pid, sceneId);
    openApp(`#/p/${pid}/conflicts`);
    const scene = await screen.findByRole('article', { name: 'Low water' });
    expect(within(scene).getByText(/“Keep it removed” keeps the other device’s version in the trash\./)).toBeVisible();
    await userEvent.click(within(scene).getByRole('button', { name: 'Keep it removed' }));
    expect(
      await screen.findByText('Kept “Low water” removed. The other device’s version is kept in the trash, titled “Low water (other device)”.'),
    ).toBeVisible();
    const trashed = (await store.syncSnapshot(pid)).files.filter((f) => f.path.startsWith('trash/'));
    expect(trashed.map((f) => parseSceneFile(f.text).meta.title)).toContain('Low water (other device)');
  });

  it('a conflict settled meanwhile (by a pass) is announced as such', async () => {
    await conflict('Other words.');
    openApp(`#/p/${pid}/conflicts`);
    const button = await screen.findByRole('button', { name: 'Keep this device' });
    await store.clearConflict(pid, scenePath(sceneId));
    await userEvent.click(button);
    expect(await screen.findByText('This was settled meanwhile.')).toBeVisible();
  });

  it('for a trashed scene, says both versions stay in the trash and offers two choices', async () => {
    await store.trash(pid, sceneId);
    const path = `trash/${sceneId}.md`;
    const local = (await store.syncSnapshot(pid)).files.find((f) => f.path === path)!;
    const { meta } = parseSceneFile(local.text);
    await store.recordConflict(pid, path, serializeSceneFile(meta, 'Trashed elsewhere with more.'), 'rev-9');
    openApp(`#/p/${pid}/conflicts`);
    const scene = await screen.findByRole('article', { name: 'Low water' });
    expect(within(scene).getByText(/Both versions stay in the trash/)).toBeVisible();
    expect(within(scene).queryByRole('button', { name: 'Keep both' })).toBeNull();
    await userEvent.click(within(scene).getByRole('button', { name: 'Keep other device' }));
    await screen.findByText('Nothing needs your attention.');
    const trashed = (await store.syncSnapshot(pid)).files.filter((f) => f.path.startsWith('trash/'));
    expect(trashed.map((f) => parseSceneFile(f.text).meta.title).sort()).toEqual(['Low water', 'Low water (this device)']);
  });

  it('with nothing to resolve it says "Nothing needs your attention." and links back to the book', async () => {
    openApp(`#/p/${pid}/conflicts`);
    expect(await screen.findByText('Nothing needs your attention.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Back to the book' })).toHaveAttribute('href', `#/p/${pid}`);
  });

  it('manifest clashes from the last sync are listed as sentences with a Dismiss button', async () => {
    useSyncStatus.setState({
      state: 'attention',
      waiting: 0,
      provider: 'gdrive',
      clashes: ['The title was changed on both devices; this device’s title was kept.'],
    });
    openApp(`#/p/${pid}/conflicts`);
    expect(await screen.findByText('The title was changed on both devices; this device’s title was kept.')).toBeVisible();
    expect(screen.queryByText('Nothing needs your attention.')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(await screen.findByText('Nothing needs your attention.')).toBeVisible();
    expect(useSyncStatus.getState().clashes).toEqual([]);
  });

  it('shows words typed just before opening the screen, and a choice that replaces them keeps them in the trash', async () => {
    await conflict('Other words.');
    openApp(`#/p/${pid}/s/${sceneId}`);
    const { editor } = await findEditor();
    typeAtEnd(editor, ' Typed just now.');
    location.hash = `#/p/${pid}/conflicts`;
    const scene = await screen.findByRole('article', { name: 'Low water' });
    expect(within(scene).getByText(/Typed just now\./)).toBeVisible();
    await userEvent.click(within(scene).getByRole('button', { name: 'Keep other device' }));
    await screen.findByText('Nothing needs your attention.');
    await new Promise((r) => setTimeout(r, 700));
    expect((await store.readScene(pid, sceneId)).body).toBe('Other words.');
    const trash = (await store.listFiles(pid)).filter((f) => f.path.startsWith('trash/'));
    expect(trash.map((f) => parseSceneFile(f.text).body.includes('Typed just now.'))).toEqual([true]);
    expect(screen.getByText(/This device’s version is kept in the trash\./)).toBeVisible();
  });

  it('refuses a choice when the scene changed after it was shown, refreshes the card and says so', async () => {
    await conflict('Other words.');
    openApp(`#/p/${pid}/conflicts`);
    const scene = await screen.findByRole('article', { name: 'Low water' });
    // Words reach the store after the card was built.
    const meta = (await store.readScene(pid, sceneId)).meta;
    await store.writeScene(pid, meta, 'Words nobody has seen yet.');
    await userEvent.click(within(scene).getByRole('button', { name: 'Keep other device' }));
    expect(await screen.findByText('This scene changed while you were looking. Check it again.')).toBeVisible();
    const fresh = await screen.findByRole('article', { name: 'Low water' });
    expect(within(fresh).getByText('Words nobody has seen yet.')).toBeVisible();
    expect(within(fresh).getByRole('heading', { level: 2 })).toHaveFocus();
    expect((await store.readScene(pid, sceneId)).body).toBe('Words nobody has seen yet.');
    expect(await store.listConflicts(pid)).toHaveLength(1);
  });

  it('refuses a choice when a newer remote text replaced the record after it was shown', async () => {
    await conflict('Other words.');
    openApp(`#/p/${pid}/conflicts`);
    const scene = await screen.findByRole('article', { name: 'Low water' });
    await store.recordConflict(pid, scenePath(sceneId), await otherDeviceText('Newer other words.'), 'rev-2');
    await userEvent.click(within(scene).getByRole('button', { name: 'Keep this device' }));
    expect(await screen.findByText('This scene changed while you were looking. Check it again.')).toBeVisible();
    expect(await screen.findByText('Newer other words.')).toBeVisible();
    expect(await store.listConflicts(pid)).toHaveLength(1);
  });

  it('shows a record that arrives while the screen is open, and drops one settled elsewhere', async () => {
    openApp(`#/p/${pid}/conflicts`);
    await screen.findByText('Nothing needs your attention.');
    await conflict('Other words.');
    act(() => useSyncStatus.setState({ state: 'attention', waiting: 0, provider: 'gdrive', clashes: [] }));
    expect(await screen.findByRole('article', { name: 'Low water' })).toBeVisible();
    expect(screen.queryByText('Nothing needs your attention.')).toBeNull();
    await store.clearConflict(pid, scenePath(sceneId));
    act(() => useSyncStatus.setState({ state: 'saved', waiting: 0 }));
    expect(await screen.findByText('Nothing needs your attention.')).toBeVisible();
  });

  it('lists the card fields that differ with both values', async () => {
    const local = (await store.syncSnapshot(pid)).files.find((f) => f.path === scenePath(sceneId))!;
    const { meta, body } = parseSceneFile(local.text);
    await store.recordConflict(pid, scenePath(sceneId), serializeSceneFile({ ...meta, title: 'Low tide', status: 'final' }, body), 'rev-1');
    openApp(`#/p/${pid}/conflicts`);
    const scene = await screen.findByRole('article', { name: 'Low water' });
    const list = within(scene).getByRole('list', { name: 'Details that differ' });
    expect(list).toHaveTextContent('Title: “Low water” on this device, “Low tide” on the other device.');
    expect(list).toHaveTextContent('Status: “to-write” on this device, “final” on the other device.');
    expect(within(list).queryByText(/Synopsis/)).toBeNull();
  });

  it('lists labels and the complete mark when they differ, by label name', async () => {
    const local = (await store.syncSnapshot(pid)).files.find((f) => f.path === scenePath(sceneId))!;
    const { meta, body } = parseSceneFile(local.text);
    await store.recordConflict(pid, scenePath(sceneId), serializeSceneFile({ ...meta, labels: ['rework', 'needs-review', 'unknown-id'], done: true }, body), 'rev-1');
    openApp(`#/p/${pid}/conflicts`);
    const scene = await screen.findByRole('article', { name: 'Low water' });
    const list = within(scene).getByRole('list', { name: 'Details that differ' });
    expect(list).toHaveTextContent('Labels: (empty) on this device, “Rework, Needs review” on the other device.');
    expect(list).toHaveTextContent('Complete: “No” on this device, “Yes” on the other device.');
  });

  it('lists the page kind when one device made the scene a note page', async () => {
    const local = (await store.syncSnapshot(pid)).files.find((f) => f.path === scenePath(sceneId))!;
    const { meta, body } = parseSceneFile(local.text);
    await store.recordConflict(pid, scenePath(sceneId), serializeSceneFile({ ...meta, page: 'note' }, body), 'rev-1');
    openApp(`#/p/${pid}/conflicts`);
    const scene = await screen.findByRole('article', { name: 'Low water' });
    const list = within(scene).getByRole('list', { name: 'Details that differ' });
    expect(list).toHaveTextContent('Page: “Scene” on this device, “Sketchpad” on the other device.');
  });

  describe('a scene against a note page', () => {
    /** This device has the scene (or the note page, with `localNote`); the other device has the other kind and other words. */
    async function kindConflict(localNote: boolean) {
      if (localNote) await store.setPageKind(pid, sceneId, 'note');
      const local = (await store.syncSnapshot(pid)).files.find((f) => f.path === scenePath(sceneId))!;
      const { meta } = parseSceneFile(local.text);
      const remote = serializeSceneFile({ ...meta, page: localNote ? undefined : 'note', updated: '2026-03-02T12:00:00.000Z' }, 'Other words.');
      await store.recordConflict(pid, scenePath(sceneId), remote, 'rev-1');
      openApp(`#/p/${pid}/conflicts`);
      return await screen.findByRole('article', { name: 'Low water' });
    }
    const trashCopies = async () =>
      (await store.listFiles(pid)).filter((f) => f.path.startsWith('trash/')).map((f) => parseSceneFile(f.text));

    it('Keep other device makes the scene a note page, and the replaced scene goes to the trash as a scene', async () => {
      const scene = await kindConflict(false);
      await userEvent.click(within(scene).getByRole('button', { name: 'Keep other device' }));
      await screen.findByText('Nothing needs your attention.');
      const kept = await store.readScene(pid, sceneId);
      expect(kept.meta.page).toBe('note');
      expect(kept.body).toBe('Other words.');
      const copies = await trashCopies();
      expect(copies.map((c) => [c.body, c.meta.page])).toContainEqual(['The river dropped.\n\nShe waited.\n\nNight came.', undefined]);
    });

    it('Keep this device keeps the note page, and the other device’s scene goes to the trash as a scene', async () => {
      const scene = await kindConflict(true);
      await userEvent.click(within(scene).getByRole('button', { name: 'Keep this device' }));
      await screen.findByText('Nothing needs your attention.');
      expect((await store.readScene(pid, sceneId)).meta.page).toBe('note');
      expect((await store.readScene(pid, sceneId)).body).toBe('The river dropped.\n\nShe waited.\n\nNight came.');
      expect((await trashCopies()).map((c) => [c.body, c.meta.page])).toContainEqual(['Other words.', undefined]);
    });

    it('Keep both adds the other device’s copy with its own kind, and keeps this one', async () => {
      const scene = await kindConflict(false);
      await userEvent.click(within(scene).getByRole('button', { name: 'Keep both' }));
      await screen.findByText('Nothing needs your attention.');
      const rows = await store.sceneIndex(pid);
      expect(rows.map((r) => [r.title, r.page]).sort()).toEqual([['Low water (other device)', 'note'], ['Low water', 'text']]);
    });
  });

  it('does not claim a trash copy for a trashed scene whose two texts are identical', async () => {
    await store.trash(pid, sceneId);
    const path = `trash/${sceneId}.md`;
    const local = (await store.syncSnapshot(pid)).files.find((f) => f.path === path)!;
    await store.recordConflict(pid, path, local.text, 'rev-9');
    openApp(`#/p/${pid}/conflicts`);
    await userEvent.click(await screen.findByRole('button', { name: 'Keep other device' }));
    expect(await screen.findByText('Kept the other device’s version of “Low water”.')).toBeVisible();
  });

  it('Dismiss without a running sync leaves the status "Saved", not stuck on "Needs your attention"', async () => {
    useSyncStatus.setState({ state: 'attention', waiting: 0, provider: 'gdrive', clashes: ['A clash.'] });
    openApp(`#/p/${pid}/conflicts`);
    await userEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(useSyncStatus.getState().state).toBe('saved'));
  });
});

describe('with a linked book', () => {
  it('when the last conflict is resolved, a sync is requested and status returns to saved', async () => {
    const backing: MemoryBacking = new Map();
    const provider = new MemoryProvider(backing, 'gdrive');
    setProviders({ gdrive: provider });
    await linkProject(store, provider, pid);
    stop = startSync(pid, provider);
    await whenSyncIdle();
    // Another device changes the scene while this one does too.
    const ref = (await store.getBinding(pid))!.ref as ProjectRef;
    const { revision } = await provider.read(ref, scenePath(sceneId));
    await provider.write(ref, scenePath(sceneId), await otherDeviceText('Other words.'), revision);
    await store.writeScene(pid, (await store.readScene(pid, sceneId)).meta, 'My words.');
    requestSync('now');
    await whenSyncIdle();
    expect(useSyncStatus.getState().state).toBe('attention');

    openApp(`#/p/${pid}/conflicts`);
    await userEvent.click(await screen.findByRole('button', { name: 'Keep this device' }));
    await screen.findByText('Nothing needs your attention.');
    await whenSyncIdle();
    expect(useSyncStatus.getState().state).toBe('saved');
    expect((await provider.read(ref, scenePath(sceneId))).text).toContain('My words.');
  });
});

describe('conflict screen for story bible entries', () => {
  /** An entry here with an edit from the other device recorded against it; the scene has no conflict. */
  async function entryConflict(title = 'Mara') {
    const entry = await store.createBibleEntry(pid, 'character', title);
    await store.writeBibleEntry(pid, { ...entry, aliases: ['Mar'] }, 'Keeps the lighthouse.\n\nTall.');
    const path = `bible/${entry.id}.md`;
    const remote = serializeBibleFile({ ...entry, type: 'place', aliases: ['Mar', 'The Ferrywoman'], updated: '2026-03-02T12:00:00.000Z' }, 'Keeps the ferry.\n\nTall.');
    await store.recordConflict(pid, path, remote, 'rev-1');
    return { entry, path, remote };
  }

  it('shows the entry’s title, its fields that differ, and no “Keep both”', async () => {
    await entryConflict();
    openApp(`#/p/${pid}/conflicts`);
    const card = await screen.findByRole('article', { name: 'Mara' });
    expect(screen.getByText('These story bible entries were changed on this device and on another. Nothing has been lost: choose which text to keep.')).toBeVisible();
    expect(within(card).getByText('Keeps the lighthouse.')).toBeVisible();
    expect(within(card).getByText('Keeps the ferry.')).toBeVisible();
    expect(within(card).queryByText(/^id:|type:|aliases:/)).toBeNull();
    const list = within(card).getByRole('list', { name: 'Details that differ' });
    expect(list).toHaveTextContent('Type: “Character” on this device, “Place” on the other device.');
    expect(list).toHaveTextContent('Also called: “Mar” on this device, “Mar, The Ferrywoman” on the other device.');
    expect(within(list).queryByText(/Title|Status/)).toBeNull();
    expect(within(card).getByText('“Keep this device” and “Keep other device” keep the version you do not choose in the trash.')).toBeVisible();
    expect(within(card).queryByRole('button', { name: 'Keep both' })).toBeNull();
    expect(within(card).getByRole('button', { name: 'Keep this device' })).toBeVisible();
  });

  it('“Keep other device” takes the other text and keeps this device’s in the trash as an entry', async () => {
    const { entry, remote, path } = await entryConflict();
    const local = (await store.syncSnapshot(pid)).files.find((f) => f.path === path)!.text;
    openApp(`#/p/${pid}/conflicts`);
    const card = await screen.findByRole('article', { name: 'Mara' });
    await userEvent.click(within(card).getByRole('button', { name: 'Keep other device' }));
    expect(await screen.findByText('Kept the other device’s version of “Mara”. This device’s version is kept in the trash.')).toBeVisible();
    expect((await store.syncSnapshot(pid)).files.find((f) => f.path === path)!.text).toBe(remote);
    const copy = (await store.syncSnapshot(pid)).files.find((f) => f.path.startsWith('trash/'))!;
    expect(parseBibleFile(copy.text)).toMatchObject({ meta: { title: 'Mara (this device)', type: 'character' }, body: parseBibleFile(local).body });
    expect((await store.bibleIndex(pid)).map((e) => e.id)).toEqual([entry.id]);
  });

  it('after “Keep other device” the open entry shows the chosen text, so no stale text is written back', async () => {
    const { entry } = await entryConflict();
    openApp(`#/p/${pid}/conflicts`);
    const card = await screen.findByRole('article', { name: 'Mara' });
    await act(() => useProject.getState().openBibleEntry(entry.id));
    expect(useProject.getState().bibleEntry?.body).toBe('Keeps the lighthouse.\n\nTall.');
    await userEvent.click(within(card).getByRole('button', { name: 'Keep other device' }));
    await screen.findByText('Nothing needs your attention.');
    expect(useProject.getState().bibleEntry).toMatchObject({ meta: { id: entry.id, type: 'place' }, body: 'Keeps the ferry.\n\nTall.' });
  });

  it('words typed into an entry just before are shown, and “Keep other device” keeps them in the trash, never over the choice', async () => {
    const { entry, path, remote } = await entryConflict();
    const stored = await store.readBibleEntry(pid, entry.id);
    scheduleSave({ kind: 'bible', projectId: pid, meta: stored.meta, body: 'Keeps the lighthouse.\n\nTall. Typed just now.' });
    openApp(`#/p/${pid}/conflicts`);
    const card = await screen.findByRole('article', { name: 'Mara' });
    expect(within(card).getByText(/Typed just now\./)).toBeVisible();
    await userEvent.click(within(card).getByRole('button', { name: 'Keep other device' }));
    await screen.findByText('Nothing needs your attention.');
    await new Promise((r) => setTimeout(r, 700)); // past the autosave delay: nothing late lands
    expect((await store.syncSnapshot(pid)).files.find((f) => f.path === path)!.text).toBe(remote);
    const trash = (await store.listFiles(pid)).filter((f) => f.path.startsWith('trash/'));
    expect(trash.map((f) => parseBibleFile(f.text).body.includes('Typed just now.'))).toEqual([true]);
  });

  it('an entry with no title is called “Untitled entry”', async () => {
    await entryConflict('');
    openApp(`#/p/${pid}/conflicts`);
    expect(await screen.findByRole('article', { name: 'Untitled entry' })).toBeVisible();
  });

  it('an entry removed on this device says so; “Keep it removed” keeps the other version in the trash', async () => {
    const { entry } = await entryConflict();
    await store.trashBibleEntry(pid, entry.id);
    openApp(`#/p/${pid}/conflicts`);
    const card = await screen.findByRole('article', { name: 'Mara' });
    expect(within(card).getByText('This entry was removed on this device. “Keep it removed” keeps the other device’s version in the trash.')).toBeVisible();
    await userEvent.click(within(card).getByRole('button', { name: 'Keep it removed' }));
    expect(await screen.findByText('Kept “Mara” removed. The other device’s version is kept in the trash, titled “Mara (other device)”.')).toBeVisible();
    const titles = (await store.syncSnapshot(pid)).files.filter((f) => f.path.startsWith('trash/')).map((f) => parseBibleFile(f.text).meta);
    expect(titles).toEqual(expect.arrayContaining([expect.objectContaining({ title: 'Mara (other device)', type: 'place' })]));
  });

  it('an entry in the trash says so, and offers two choices', async () => {
    const { entry, path } = await entryConflict();
    await store.clearConflict(pid, path);
    await store.trashBibleEntry(pid, entry.id);
    const trashPath = `trash/${entry.id}.md`;
    await store.recordConflict(pid, trashPath, serializeBibleFile({ ...entry, title: 'Mara' }, 'Trashed elsewhere with more.'), 'rev-9');
    openApp(`#/p/${pid}/conflicts`);
    const card = await screen.findByRole('article', { name: 'Mara' });
    expect(within(card).getByText(/^This entry is in the trash\. Both versions stay in the trash/)).toBeVisible();
    expect(within(card).queryByRole('button', { name: 'Keep both' })).toBeNull();
  });

  it('with a scene and an entry, the lead names both', async () => {
    await entryConflict();
    await conflict('Other words.');
    openApp(`#/p/${pid}/conflicts`);
    expect(
      await screen.findByText('These scenes and story bible entries were changed on this device and on another. Nothing has been lost: choose which text to keep.'),
    ).toBeVisible();
    expect(within(screen.getByRole('article', { name: 'Low water' })).getByRole('button', { name: 'Keep both' })).toBeVisible();
  });
});

describe('conflict screen for a note (Procrastinote)', () => {
  const NOTE_ID = 'notenoteaaaa';
  const notePathOf = (id: string) => `notes/${id}.md`;
  const noteFile = serializeNoteFile({ id: NOTE_ID, kind: 'note', note: NOTE_ID, target: null, on: '', source: 'writer', at: '2026-12-06T14:32:00.000Z', text: 'Is this the same night?' });
  const junk = 'Is this the same night?\nTyped in another app.';

  async function noteConflict(): Promise<void> {
    await store.writeRawFile(pid, notePathOf(NOTE_ID), noteFile);
    await store.recordConflict(pid, notePathOf(NOTE_ID), junk, 'rev-n');
  }
  const looseTexts = async () =>
    (await store.listNoteFiles(pid)).filter((f) => f.path !== notePathOf(NOTE_ID)).map((f) => parseNoteFile(f.path, f.text));

  it('shows the title with the note’s first words, help and both texts as plain text, with only two choices and no fields', async () => {
    await noteConflict();
    openApp(`#/p/${pid}/conflicts`);
    // Each note card is named by its note's first words (Task 3 M5).
    const card = await screen.findByRole('article', { name: 'A note in Procrastinote: “Is this the same night?”' });
    expect(within(card).getByRole('heading', { level: 2, name: 'A note in Procrastinote: “Is this the same night?”' })).toBeVisible();
    expect(within(card).getByText('The version you do not keep is saved as a loose note, so nothing is lost.')).toBeVisible();
    const here = within(card).getByRole('region', { name: 'This device' });
    const there = within(card).getByRole('region', { name: 'Other device' });
    // A version that reads as a note file shows the note's text, not its front matter (Task 3 M4).
    expect(within(here).getByText((_, el) => el?.tagName === 'P' && el.textContent === 'Is this the same night?')).toBeVisible();
    expect(within(here).queryByText(/kind: note/)).toBeNull();
    expect(within(there).getByText((_, el) => el?.tagName === 'P' && el.textContent === junk)).toBeVisible();
    expect(within(card).getAllByRole('button').map((b) => b.textContent)).toEqual(['Keep this device', 'Keep other device']);
    expect(within(card).queryByRole('button', { name: 'Keep both' })).toBeNull();
    expect(within(card).queryByRole('list', { name: 'Details that differ' })).toBeNull();
    expect(screen.getByText('These notes were changed on this device and on another. Nothing has been lost: choose which text to keep.')).toBeVisible();
  });

  it('“Keep this device” keeps the note and saves the other version as a loose note, nothing in the trash', async () => {
    await noteConflict();
    openApp(`#/p/${pid}/conflicts`);
    await userEvent.click(await screen.findByRole('button', { name: 'Keep this device' }));
    expect(await screen.findByText('Kept the version from this device. The other version is now a loose note in Procrastinote.')).toBeVisible();
    expect(await store.listConflicts(pid)).toEqual([]);
    expect((await store.listFiles(pid)).find((f) => f.path === notePathOf(NOTE_ID))!.text).toBe(noteFile);
    expect((await looseTexts()).map((e) => [e?.kind, e?.target, e?.text])).toEqual([['note', null, junk]]);
    expect((await store.listFiles(pid)).filter((f) => f.path.startsWith('trash/'))).toEqual([]);
  });

  it('“Keep other device” keeps that text and saves this device’s version as a loose note', async () => {
    await noteConflict();
    openApp(`#/p/${pid}/conflicts`);
    await userEvent.click(await screen.findByRole('button', { name: 'Keep other device' }));
    expect(
      await screen.findByText('Kept the version from the other device. The other version is now a loose note in Procrastinote.'),
    ).toBeVisible();
    expect((await store.listFiles(pid)).find((f) => f.path === notePathOf(NOTE_ID))!.text).toBe(junk);
    // The loose note holds the note's text, not the file's front matter (Task 3 M4).
    expect((await looseTexts()).map((e) => [e?.target, e?.text])).toEqual([[null, 'Is this the same night?']]);
    expect((await store.listFiles(pid)).filter((f) => f.path.startsWith('trash/'))).toEqual([]);
  });

  it('with a scene and a note, the lead names both, and the scene still offers “Keep both”', async () => {
    await noteConflict();
    await conflict('Other words.');
    openApp(`#/p/${pid}/conflicts`);
    expect(await screen.findByText('These scenes and notes were changed on this device and on another. Nothing has been lost: choose which text to keep.')).toBeVisible();
    expect(within(screen.getByRole('article', { name: 'Low water' })).getByRole('button', { name: 'Keep both' })).toBeVisible();
    expect(within(screen.getByRole('article', { name: /^A note in Procrastinote/ })).queryByRole('button', { name: 'Keep both' })).toBeNull();
  });
});

describe('conflict screen for cards of Rule the World', () => {
  /** A card here with an edit from the other device recorded against it; the scene has no conflict. */
  async function cardConflict() {
    const board = await store.createBoard(pid, 'Creatures');
    const id = await store.createCard(pid, { boardId: board, title: 'Devourers', body: 'They eat salt.\n\nThey sleep.', x: 80, y: 80 });
    const { meta } = await store.readCard(pid, id);
    const path = cardTextPath(id);
    const remote = serializeCardFile({ ...meta, title: 'The Devourers', updated: '2026-03-02T12:00:00.000Z' }, 'They eat iron.\n\nThey sleep.');
    await store.recordConflict(pid, path, remote, 'rev-1');
    return { id, path, remote, board };
  }

  it('names it a card, shows its title as the detail that differs, and offers “Keep both”', async () => {
    await cardConflict();
    openApp(`#/p/${pid}/conflicts`);
    const card = await screen.findByRole('article', { name: 'Devourers' });
    expect(screen.getByText('These cards were changed on this device and on another. Nothing has been lost: choose which text to keep.')).toBeVisible();
    expect(within(card).getByText('They eat salt.')).toBeVisible();
    expect(within(card).getByText('They eat iron.')).toBeVisible();
    expect(within(card).queryByText(/^id:|title:/)).toBeNull();
    const list = within(card).getByRole('list', { name: 'Details that differ' });
    expect(list).toHaveTextContent('Title: “Devourers” on this device, “The Devourers” on the other device.');
    expect(within(list).queryByText(/Status|POV/)).toBeNull();
    expect(within(card).getByText('“Keep this device” and “Keep other device” keep the version you do not choose as a card in the trash. “Keep both” adds the other device’s version as a new card beside it.')).toBeVisible();
    expect(within(card).getByRole('button', { name: 'Keep both' })).toBeVisible();
  });

  it('“Keep other device” takes the other text, keeps this device’s as a card in the trash, and the open card shows the chosen text', async () => {
    const { id, path, remote } = await cardConflict();
    openApp(`#/p/${pid}/conflicts`);
    const card = await screen.findByRole('article', { name: 'Devourers' });
    await act(() => useWorld.getState().openCard(id));
    expect(useWorld.getState().card?.body).toBe('They eat salt.\n\nThey sleep.');
    await userEvent.click(within(card).getByRole('button', { name: 'Keep other device' }));
    expect(await screen.findByText('Kept the other device’s version of “Devourers”. This device’s version is kept in the trash as “Devourers (this device)”.')).toBeVisible();
    expect((await store.db.files.get([pid, path]))!.text).toBe(remote);
    await waitFor(() => expect(useWorld.getState().card).toMatchObject({ meta: { id, title: 'The Devourers' }, body: 'They eat iron.\n\nThey sleep.' }));
    const kept = [...useWorld.getState().world.cards.values()].filter((c) => c.id !== id);
    expect(kept.map((c) => [c.title, c.bin])).toEqual([['Devourers (this device)', 'trash']]);
  });

  it('“Keep both” says where the copy went', async () => {
    await cardConflict();
    openApp(`#/p/${pid}/conflicts`);
    const card = await screen.findByRole('article', { name: 'Devourers' });
    await userEvent.click(within(card).getByRole('button', { name: 'Keep both' }));
    // The copy is the other device's text, titled from it (the store's addCardCopy).
    expect(await screen.findByText('Added “The Devourers (other device)” beside the card.')).toBeVisible();
    await waitFor(() => expect([...useWorld.getState().world.cards.values()].map((c) => c.title)).toContain('The Devourers (other device)'));
  });

  it('“Keep this device” names the copy in the trash by the other device’s title', async () => {
    await cardConflict();
    openApp(`#/p/${pid}/conflicts`);
    const card = await screen.findByRole('article', { name: 'Devourers' });
    await userEvent.click(within(card).getByRole('button', { name: 'Keep this device' }));
    expect(await screen.findByText('Kept this device’s version of “Devourers”. The other device’s version is kept in the trash as “The Devourers (other device)”.')).toBeVisible();
    await waitFor(() => expect([...useWorld.getState().world.cards.values()].map((c) => [c.title, c.bin])).toContainEqual(['The Devourers (other device)', 'trash']));
  });

  it('a card changed while looking: “This card changed while you were looking. Check it again.”', async () => {
    const { id } = await cardConflict();
    openApp(`#/p/${pid}/conflicts`);
    const card = await screen.findByRole('article', { name: 'Devourers' });
    await store.writeCard(pid, (await store.readCard(pid, id)).meta, 'Changed meanwhile.');
    await userEvent.click(within(card).getByRole('button', { name: 'Keep this device' }));
    expect(await screen.findByText('This card changed while you were looking. Check it again.')).toBeVisible();
  });
});
