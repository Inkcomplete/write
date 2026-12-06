// A screenplay scene in the book view (preflight F6): its .fountain text never reaches the Markdown
// editor, which would rewrite it. Until the script editor comes, the view says plainly that it
// cannot edit it, and its card still works, journalled under the screenplay prefix.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { flushPendingSave } from './ProjectView';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { bookHref } from './router';
import { JOURNAL_PREFIX, SCRIPT_JOURNAL_PREFIX } from './unsavedJournal';
import { serializeSceneFile } from '../project/sceneFile';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
const SCRIPT = 'INT. DOCK - NIGHT\n\n**MARA**\n_Late_ again.\n\n> CUT TO:\n';

beforeEach(async () => {
  store = await freshStore();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const inspector = () => within(screen.getByRole('complementary', { name: 'Inspector' }));

describe('book view: a screenplay scene', () => {
  it('is not opened in the Markdown editor; the view says so; a card edit keeps the text byte for byte', async () => {
    const pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
    const id = await addScene(store, pid, null, 'Dock', SCRIPT);
    openApp(bookHref(pid, id));
    expect(await screen.findByRole('note')).toHaveTextContent(
      'This version of Inkcomplete cannot edit screenplay scenes yet. The scene’s text is kept exactly as it is.',
    );
    expect(document.querySelector('.ProseMirror')).toBeNull();

    const user = userEvent.setup();
    await user.type(inspector().getByLabelText('Synopsis'), 'Mara waits.');
    // The card's unsaved change is journalled under the screenplay prefix, never the scene prefix.
    expect(localStorage.getItem(`${SCRIPT_JOURNAL_PREFIX}${pid}/${id}`)).not.toBeNull();
    expect(localStorage.getItem(`${JOURNAL_PREFIX}${pid}/${id}`)).toBeNull();
    await act(() => flushPendingSave());
    const saved = await store.readScene(pid, id);
    expect(saved).toMatchObject({ body: SCRIPT, ext: 'fountain', meta: { synopsis: 'Mara waits.' } });
    expect((await store.filePaths(pid)).filter((p) => p.startsWith('manuscript/'))).toEqual([`manuscript/${id}.fountain`]);
  });

  it('a stray .fountain scene in a novel is not opened in the Markdown editor either', async () => {
    const pid = (await store.createProject('The Salt Road', 'novel')).id;
    const id = 'strayscript1';
    await store.writeRawFile(
      pid,
      `manuscript/${id}.fountain`,
      serializeSceneFile({ id, title: 'Stray', synopsis: '', status: 'to-write', pov: '', place: '', wordTarget: null, updated: '', facts: [], factsEdited: [] }, SCRIPT),
    );
    await store.updateBinder(pid, (b) => [...b, { id, type: 'scene' }]);
    openApp(bookHref(pid, id));
    expect(await screen.findByRole('note')).toHaveTextContent('cannot edit screenplay scenes yet');
    expect(document.querySelector('.ProseMirror')).toBeNull();
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, id)).body).toBe(SCRIPT);
  });

  it('a novel scene still opens in the editor', async () => {
    const pid = (await store.createProject('The Salt Road', 'novel')).id;
    const id = await addScene(store, pid, null, 'Low water', 'The river dropped.');
    openApp(bookHref(pid, id));
    expect((await findEditor()).box).toBeVisible();
    expect(screen.queryByText(/cannot edit screenplay scenes/)).toBeNull();
  });
});
