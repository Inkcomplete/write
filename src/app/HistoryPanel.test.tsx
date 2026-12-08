// Step 8, T6 (plan Task 4; preflight F14, F16, F28, F29, F33, F36): the Inspector's History tab.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, findEditor, freshStore, openApp, typeAtEnd } from './testing';
import { flushPendingSave } from './autosave';
import { bookHref } from './router';
import { VersionList, VERSIONS_PAGE } from './HistoryPanel';
import { serializeSceneFile, parseSceneFile } from '../project/sceneFile';
import { makeAnchor } from '../notes/anchor';
import type { Version } from '../history/historyDb';
import type { ProjectStore } from '../store/projectStore';
import * as restoring from './restoreVersion';

// The real restore, wrapped so one test can make it answer `typed`.
vi.mock('./restoreVersion', async (importOriginal) => {
  const real = await importOriginal<typeof import('./restoreVersion')>();
  return { ...real, restoreVersion: vi.fn(real.restoreVersion) };
});

let store: ProjectStore;
let pid: string;
let sceneId: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  sceneId = await addScene(store, pid, null, 'High tide', 'The tide rose.');
  await store.history.clearHistory(pid);
  localStorage.clear();
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  vi.restoreAllMocks();
});

const inspector = () => within(screen.getByRole('complementary', { name: 'Inspector' }));
const keepText = async (body: string, reason: Version['reason'] = 'writing', at = new Date()) => {
  const meta = (await store.readScene(pid, sceneId)).meta;
  return (await store.history.keep(pid, `manuscript/${sceneId}.md`, serializeSceneFile(meta, body), reason, 'High tide', at))!;
};
async function openHistory() {
  const user = userEvent.setup();
  openApp(bookHref(pid, sceneId));
  await findEditor();
  await user.click(inspector().getByRole('tab', { name: 'History' }));
  return user;
}
const panel = () => within(screen.getByRole('tabpanel', { name: 'History' }));

describe('the History tab', () => {
  it('is the third tab, says where versions live, and says when there are none yet', async () => {
    await openHistory();
    expect(inspector().getAllByRole('tab').map((t) => t.textContent)).toEqual(['Scene card', 'Assistant', 'History']);
    expect(panel().getByText('Earlier versions of this scene, kept on this device only.')).toBeVisible();
    expect(
      await panel().findByText('No earlier versions yet. Inkcomplete keeps one when you start changing a scene, and every ten minutes while you write.'),
    ).toBeVisible();
  });

  it('is not offered while nothing is open, and the scene card stands in for a remembered History tab', async () => {
    localStorage.setItem('inkcomplete:inspector-tab', 'history');
    openApp(bookHref(pid));
    expect(await screen.findByText('Open a scene to see its card.')).toBeVisible();
    expect(inspector().queryByRole('tab', { name: 'History' })).toBeNull();
  });

  it('lists versions newest first with when, why and how many words, and follows a new one without a reload', async () => {
    await keepText('The tide was low.', 'pull', new Date(Date.now() - 60_000));
    const user = await openHistory();
    expect(await panel().findByText(/Before changes arrived from another device · 4 words/)).toBeVisible();
    await act(async () => {
      await keepText('The tide was out.', 'assistant');
    });
    await waitFor(() => expect(panel().getAllByRole('listitem')).toHaveLength(2));
    const rows = panel().getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent(/^Today .*Before Claude’s change · 4 words/);
    expect(panel().getByText(/^2 versions · \d+ kB on this device$/)).toBeVisible();

    await user.click(within(rows[0]!).getByRole('button', { name: 'Keep this version' }));
    await waitFor(() => expect(within(panel().getAllByRole('listitem')[0]!).getByText('Kept')).toBeVisible());
    expect((await store.history.listVersions(pid, sceneId))[0]!.marked).toBe(true);
    await user.click(within(panel().getAllByRole('listitem')[0]!).getByRole('button', { name: 'Stop keeping' }));
    await waitFor(() => expect(within(panel().getAllByRole('listitem')[0]!).queryByText('Kept')).toBeNull());
  });

  it('shows a version read-only, and what changed since then marked by more than colour', async () => {
    await keepText('The tide was low.');
    const user = await openHistory();
    await user.click(await panel().findByRole('button', { name: 'View' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByText('The tide was low.')).toBeVisible();
    expect(dialog.queryByRole('textbox')).toBeNull();
    await user.click(dialog.getByRole('switch', { name: 'Show what changed since then' }));
    const box = screen.getByRole('dialog');
    expect([...box.querySelectorAll('ins')].map((e) => e.textContent).join('')).toContain('rose');
    expect([...box.querySelectorAll('del')].map((e) => e.textContent).join('')).toContain('low');
    expect(box.querySelector('.version-diff')).toHaveTextContent('The tide');
    expect(dialog.getByRole('button', { name: 'Copy the text' })).toBeEnabled();
    await user.click(dialog.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(panel().getByRole('button', { name: 'View' })).toHaveFocus());
  });

  it('restores after asking: the current text is kept first, the editor shows the version, focus goes back into it', async () => {
    const old = await keepText('The tide was low.');
    const user = await openHistory();
    const { editor } = await findEditor();
    typeAtEnd(editor, ' Mara ran.'); // not saved yet
    await user.click(await panel().findByRole('button', { name: 'View' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restore this version' }));
    const ask = within(await screen.findByRole('dialog'));
    expect(ask.getByText(/^Replace the current text with the version from today .+\? The current text is kept as a version first\.$/)).toBeVisible();
    expect(ask.queryByText(/Notes on words/)).toBeNull();
    await user.click(ask.getByRole('button', { name: 'Restore this version' }));
    expect(await panel().findByText(/^Restored the version from today .+\.$/)).toBeVisible();
    expect((await store.readScene(pid, sceneId)).body).toBe('The tide was low.');
    const kept = await store.history.listVersions(pid, sceneId);
    expect(kept[0]!.reason).toBe('restore');
    expect(parseSceneFile((await store.history.readVersion(kept[0]!.id))!.text).body).toBe('The tide rose. Mara ran.');
    expect(kept.map((v) => v.id)).toContain(old.id);
    const after = await findEditor();
    await waitFor(() => expect(after.box).toHaveFocus());
    expect(after.editor.getText()).toBe('The tide was low.');
  });

  it('says nothing was restored when the writer was typing in it at that instant', async () => {
    await keepText('The tide was low.');
    const user = await openHistory();
    vi.mocked(restoring.restoreVersion).mockResolvedValueOnce('typed');
    await user.click(await panel().findByRole('button', { name: 'View' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restore this version' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restore this version' }));
    expect(await panel().findByText('Nothing was restored, because you were typing in it. Stop typing and try again.')).toBeVisible();
    expect(panel().queryByText(/^Restored the version/)).toBeNull();
  });

  it('says so when the text is already that version (M5)', async () => {
    await keepText('The tide was low.');
    const user = await openHistory();
    vi.mocked(restoring.restoreVersion).mockResolvedValueOnce('same');
    await user.click(await panel().findByRole('button', { name: 'View' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restore this version' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restore this version' }));
    expect(await panel().findByText('The text is already this version.')).toBeVisible();
  });

  it('says so when clearing, keeping a version or copying its text fails (M3)', async () => {
    await keepText('The tide was low.');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const user = await openHistory();
    vi.spyOn(store.history, 'markVersion').mockRejectedValueOnce(new Error('out of reach'));
    await user.click(await panel().findByRole('button', { name: 'Keep this version' }));
    expect(await panel().findByText('Could not change this version. Try again.')).toBeVisible();
    vi.spyOn(store.history, 'clearHistory').mockRejectedValueOnce(new Error('out of reach'));
    await user.click(panel().getByRole('button', { name: 'Clear this scene’s history' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Clear history' }));
    expect(await panel().findByText('Could not clear this history. Try again.')).toBeVisible();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('refused')) }, configurable: true });
    await user.click(panel().getByRole('button', { name: 'View' }));
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText('The tide was low.');
    expect(dialog.getByRole('region', { name: /^Today / })).toHaveAttribute('tabindex', '0'); // M11
    await user.click(dialog.getByRole('button', { name: 'Copy the text' }));
    expect(await dialog.findByText('Could not copy the text. Try again.')).toBeVisible();
  });

  it('says that notes on words stay when the scene has notes on selected words', async () => {
    await keepText('The tide was low.');
    await store.addNoteEvent(pid, {
      v: 1,
      id: 'n0000000001',
      kind: 'note',
      at: new Date().toISOString(),
      device: 'd',
      note: 'n0000000001',
      target: { kind: 'scene', id: sceneId, anchor: makeAnchor('The tide rose.', 4, 8) },
      on: 'High tide',
      text: 'Which tide?',
      colour: 'yellow',
    } as never);
    const user = await openHistory();
    await user.click(await panel().findByRole('button', { name: 'View' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restore this version' }));
    expect(await screen.findByText('Notes on words that are not in that version stay in the book and say so.')).toBeVisible();
  });

  it('clears the scene’s history after asking, Cancel first', async () => {
    await keepText('The tide was low.');
    await keepText('The tide was out.', 'assistant');
    const user = await openHistory();
    await user.click(await panel().findByRole('button', { name: 'Clear this scene’s history' }));
    const ask = within(await screen.findByRole('dialog'));
    expect(ask.getByText('Delete all 2 earlier versions of “High tide”? Versions you chose to keep are deleted too.')).toBeVisible();
    expect(ask.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.click(ask.getByRole('button', { name: 'Clear history' }));
    expect(await panel().findByText(/^No earlier versions yet\./)).toBeVisible();
    expect(await store.history.historySize(pid, sceneId)).toEqual({ versions: 0, bytes: 0 });
    expect((await store.readScene(pid, sceneId)).body).toBe('The tide rose.');
  });

  it('works for a story bible entry', async () => {
    const entry = await store.createBibleEntry(pid, 'character', 'Mara');
    await store.writeBibleEntry(pid, entry, 'A sailor.');
    await store.writeBibleEntry(pid, entry, 'A sailor from the coast.');
    const user = userEvent.setup();
    openApp(bookHref(pid, { bibleId: entry.id }));
    await screen.findByRole('complementary', { name: 'Inspector' });
    await user.click(await inspector().findByRole('tab', { name: 'History' }));
    expect(panel().getByText('Earlier versions of this entry, kept on this device only.')).toBeVisible();
    expect(await panel().findByText(/While you were writing · 2 words/)).toBeVisible();
  });
});

describe('long lists (F29)', () => {
  const many = (n: number): Version[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `v${i}`,
      projectId: 'p',
      itemId: 's',
      path: 'manuscript/s.md',
      at: new Date(Date.UTC(2027, 0, 1) - i * 60_000).toISOString(),
      reason: 'writing',
      words: 10,
      bytes: 100,
      marked: false,
      title: 'S',
    }));

  it('1,000 versions open in under 100 ms: 50 rows, and Show older versions adds 50 more', async () => {
    const versions = many(1000);
    const user = userEvent.setup();
    const t0 = performance.now();
    render(<VersionList versions={versions} onView={() => {}} onMark={() => {}} />);
    const took = performance.now() - t0;
    expect(screen.getAllByRole('listitem')).toHaveLength(VERSIONS_PAGE);
    expect(took).toBeLessThan(100);
    await user.click(screen.getByRole('button', { name: 'Show older versions' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(2 * VERSIONS_PAGE);
  });

  it('the tab reads no version texts to list them', async () => {
    await keepText('The tide was low.');
    const reads = vi.spyOn(store.history.db.texts, 'get');
    await openHistory();
    expect(await panel().findByRole('button', { name: 'View' })).toBeVisible();
    expect(reads).not.toHaveBeenCalled();
  });
});
