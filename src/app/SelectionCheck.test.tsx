// Check the selection (Rule the World), with the fake provider: offered only while text is
// highlighted, and only with a key, the book's assistant on and "Check against the world’s rules"
// on; only the highlighted text goes, with the Settled cards; findings name their rule; one check at
// a time, Stop ends it; "What is sent" says what goes and opening it sends nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Editor } from '@tiptap/core';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { bookHref, worldHref } from './router';
import { resetWorld, useWorld } from './useWorld';
import type { ProjectStore } from '../store/projectStore';
import { FakeAssistant } from '../assistant/fakeProvider';
import { setAssistant } from '../assistant/claudeProvider';
import { STATUS_TEXT, resetAssistantStatusForTests } from '../assistant/status';
import { resetAssistantStoreForTests } from '../assistant/assistantStore';
import { NOTES_LIMITS } from '../assistant/defaults';
import { WORLD_SELECTION_TEXT } from '../assistant/prompts';
import { SELECTION_SCHEMA, selectionSentText } from '../assistant/worldSelection';
import { resetSettingsForTests, saveSettings } from '../settings/settings';
import { resetVaultForTests, setApiKey } from '../vault/vault';
import { fakePasskeys, TEST_API_KEY as KEY, TEST_PASSPHRASE as PASS } from '../vault/testing';
import { writePictureLine } from '../project/pictures';

vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));
vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

const FIRST = 'The river dropped at FIRSTWORD dawn.';
const SECOND = 'A ghost came home to the quay.';

let store: ProjectStore;
let pid: string;
let sid: string;
let souls: string;
let fake: FakeAssistant;

beforeEach(async () => {
  localStorage.clear();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  sid = await addScene(store, pid, null, 'SCENETITLE', `${FIRST}\n\n${SECOND}`);
  const board = await store.createBoard(pid, 'Magic');
  souls = await store.createCard(pid, { boardId: board, title: 'Souls', body: 'The dead never return.', x: 0, y: 0, state: 'settled' });
  await store.createCard(pid, { boardId: board, title: 'Hunger', body: 'IDEA TEXT', x: 300, y: 0, state: 'idea' });
  await resetSettingsForTests();
  await resetVaultForTests({ passkeys: fakePasskeys() });
  resetAssistantStatusForTests();
  resetAssistantStoreForTests();
  resetWorld();
  fake = new FakeAssistant();
  setAssistant(fake);
  await setApiKey(KEY, PASS);
  await saveSettings({ assistant: { fix: 'off', continue: 'off', notes: 'off', worldRules: 'on' } });
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  setAssistant(null);
  vi.restoreAllMocks();
  localStorage.clear();
});

const panel = () => within(screen.getByRole('tabpanel', { name: 'Assistant' }));
const region = () => within(panel().getByRole('region', { name: 'Selection check' }));
const button = () => panel().getByRole('button', { name: 'Check the selection' });

async function openAssistant(): Promise<Editor> {
  openApp(bookHref(pid, sid));
  const { editor } = await findEditor();
  await userEvent.click(screen.getByRole('tab', { name: 'Assistant' }));
  return editor;
}

/** Highlights `text` in the scene, as the writer would. */
function highlight(editor: Editor, text: string): void {
  let from = -1;
  editor.state.doc.descendants((node, pos) => {
    if (from < 0 && node.isText && node.text!.includes(text)) from = pos + node.text!.indexOf(text);
    return from < 0;
  });
  if (from < 0) throw new Error(`Not in the scene: ${text}`);
  act(() => {
    editor.commands.setTextSelection({ from, to: from + text.length });
  });
}

const answer = (findings: unknown[]) => ({ value: { findings } });
const held = () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  return { gate, release };
};

describe('Check the selection, when it can be used', () => {
  it('is disabled with the hint until text is highlighted, and again once it is not', async () => {
    const editor = await openAssistant();
    expect(await panel().findByRole('button', { name: 'Check the selection' })).toHaveAttribute('aria-disabled', 'true');
    expect(panel().getByText('Highlight some text in the scene first.')).toBeVisible();
    expect(button()).toHaveAccessibleDescription('Highlight some text in the scene first.');
    await userEvent.click(button());
    highlight(editor, 'ghost came');
    await waitFor(() => expect(button()).not.toHaveAttribute('aria-disabled'));
    expect(panel().queryByText('Highlight some text in the scene first.')).toBeNull();
    act(() => {
      editor.commands.setTextSelection(3);
    });
    await waitFor(() => expect(button()).toHaveAttribute('aria-disabled', 'true'));
    expect(fake.requests).toHaveLength(0);
  });

  it('with the switch off it says how to switch it on, and offers nothing to press', async () => {
    await saveSettings({ assistant: { worldRules: 'off' } });
    await openAssistant();
    expect(
      await panel().findByText('To check highlighted text against your world, switch on “Check against the world’s rules” in Settings.'),
    ).toBeVisible();
    expect(panel().queryByRole('button', { name: 'Check the selection' })).toBeNull();
    expect(fake.requests).toHaveLength(0);
  });

  it('with no key saved, or the book’s assistant off, it is not offered and the panel says why', async () => {
    await resetVaultForTests({ passkeys: fakePasskeys() });
    await openAssistant();
    expect(await panel().findByText(STATUS_TEXT['no-key'])).toBeVisible();
    expect(panel().queryByRole('button', { name: 'Check the selection' })).toBeNull();
    cleanup();
    await setApiKey(KEY, PASS);
    await saveSettings({ perBook: { [pid]: { assistantOff: true } } });
    await openAssistant();
    expect(await panel().findByText(STATUS_TEXT.off)).toBeVisible();
    expect(panel().queryByRole('button', { name: 'Check the selection' })).toBeNull();
    expect(panel().queryByText(/To check highlighted text/)).toBeNull();
    expect(fake.requests).toHaveLength(0);
  });

  it('with no card Settled it says so and sends nothing', async () => {
    await store.trashCards(pid, [souls]);
    const editor = await openAssistant();
    highlight(editor, SECOND);
    await userEvent.click(await panel().findByRole('button', { name: 'Check the selection' }));
    expect(await panel().findByText('No card is marked Settled yet, so there is nothing to check against.')).toBeVisible();
    expect(fake.requests).toHaveLength(0);
  });
});

describe('Check the selection, sending', () => {
  it('sends one request with the highlighted words and the Settled card, never the rest of the scene', async () => {
    fake.script(answer([{ rule: 1, quote: 'A ghost came home', note: 'The dead come back here.' }]));
    const editor = await openAssistant();
    highlight(editor, SECOND);
    await userEvent.click(button());
    expect(await region().findByText('The dead come back here.')).toBeVisible();
    expect(fake.requests).toHaveLength(1);
    const req = fake.requests[0]!;
    expect(req.model).toBe('deep');
    expect(req.instructions).toBe(WORLD_SELECTION_TEXT.instructions);
    expect(req.schema).toBe(SELECTION_SCHEMA);
    expect(req.maxTokens).toBe(NOTES_LIMITS.maxTokens);
    expect(req.maxRetries).toBe(0);
    expect(req.volatile).toBe(`# The passage the writer highlighted\n${SECOND}`);
    expect(req.stable).toHaveLength(1);
    expect(req.stable[0]).toContain('## [1] Souls (board: Magic)');
    const all = JSON.stringify(req);
    for (const never of ['FIRSTWORD', 'SCENETITLE', 'IDEA TEXT', 'river dropped']) expect(all).not.toContain(never);
    // The finding: its words, Claude's sentence, its rule and Show the rule.
    expect(region().getByText('“A ghost came home”')).toBeVisible();
    expect(region().getByText('Rule: Souls')).toBeVisible();
    expect(region().queryByText('This is for the text you highlighted earlier.')).toBeNull();
    expect(region().queryByText('Claude’s quote is not word for word in your text.')).toBeNull();
    // Nothing of it goes into the scene, and no margin note is made.
    expect(editor.getText()).toBe(`${FIRST}\n\n${SECOND}`);
    expect(document.querySelector('.note-marker')).toBeNull();
    await userEvent.click(region().getByRole('button', { name: 'Show the rule “Souls”' }));
    await waitFor(() => expect(location.hash).toBe(worldHref(pid, { card: souls })));
  });

  it('sends what is on screen, typed a moment ago and not yet saved', async () => {
    fake.script(answer([]));
    const editor = await openAssistant();
    act(() => {
      editor.chain().setTextSelection(editor.state.doc.content.size - 1).insertContent(' Then NEWWORD rose.').run();
    });
    highlight(editor, 'Then NEWWORD rose.');
    await userEvent.click(button());
    expect(await region().findByText('Nothing in the highlighted text breaks a settled rule.')).toBeVisible();
    expect(fake.requests[0]!.volatile).toBe('# The passage the writer highlighted\nThen NEWWORD rose.');
  });

  it('a rule number that was not sent is dropped; a second check replaces the first result', async () => {
    fake.script(
      answer([
        { rule: 2, quote: 'ghost', note: 'NO SUCH RULE.' },
        { rule: 1, quote: 'not in the passage', note: 'Shown all the same.' },
      ]),
      answer([]),
    );
    const editor = await openAssistant();
    highlight(editor, SECOND);
    await userEvent.click(button());
    expect(await region().findByText('Shown all the same.')).toBeVisible();
    expect(region().getByText('Claude’s quote is not word for word in your text.')).toBeVisible();
    expect(region().queryByText('NO SUCH RULE.')).toBeNull();
    highlight(editor, 'ghost');
    await userEvent.click(button());
    expect(await region().findByText('Nothing in the highlighted text breaks a settled rule.')).toBeVisible();
    expect(region().queryByText('Shown all the same.')).toBeNull();
  });

  it('refuses a passage over 3,000 words before sending', async () => {
    const long = Array.from({ length: 3001 }, (_, i) => `w${i}`).join(' ');
    sid = await addScene(store, pid, null, 'Long', long);
    const editor = await openAssistant();
    act(() => {
      editor.commands.selectAll();
    });
    await userEvent.click(await panel().findByRole('button', { name: 'Check the selection' }));
    expect(await panel().findByText('That is a long passage. Highlight up to 3,000 words, or use Check this scene.')).toBeVisible();
    expect(fake.requests).toHaveLength(0);
  });

  it('two quick presses send one request, and Stop ends it', async () => {
    const { gate } = held();
    fake.script({ value: { findings: [] }, gate });
    const editor = await openAssistant();
    highlight(editor, SECOND);
    const user = userEvent.setup();
    await user.dblClick(button());
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    expect(region().getByText('Claude is thinking…')).toBeVisible();
    await user.click(region().getByRole('button', { name: 'Stop' }));
    expect(await region().findByText('Stopped.')).toBeVisible();
    expect(fake.requests[0]!.signal.aborted).toBe(true);
    expect(fake.requests).toHaveLength(1);
    expect(region().queryByRole('button', { name: 'Stop' })).toBeNull();
  });

  it('the switch turned off while the world is read sends nothing', async () => {
    const editor = await openAssistant();
    highlight(editor, SECOND);
    await waitFor(() => expect(useWorld.getState().loaded).toBe('ready'));
    resetWorld();
    const real = store.worldFiles.bind(store);
    const { gate, release } = held();
    vi.spyOn(store, 'worldFiles').mockImplementation(async (p) => {
      await gate;
      return real(p);
    });
    await userEvent.click(button());
    await act(() => saveSettings({ assistant: { worldRules: 'off' } }));
    release();
    expect(
      await panel().findByText('To check highlighted text against your world, switch on “Check against the world’s rules” in Settings.'),
    ).toBeVisible();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(fake.requests).toHaveLength(0);
  });

  it('“What is sent” says what goes before pressing, sends nothing when opened, and matches the request', async () => {
    fake.script(answer([]));
    const editor = await openAssistant();
    highlight(editor, SECOND);
    const said = 'Sent: the highlighted text (7 words) and 1 settled card. The rest of the scene is not sent.';
    await userEvent.click(await region().findByText('What is sent'));
    expect(await region().findByText(said)).toBeVisible();
    expect(fake.requests).toHaveLength(0);
    await userEvent.click(button());
    await region().findByText('Nothing in the highlighted text breaks a settled rule.');
    const req = fake.requests[0]!;
    const words = req.volatile.split('\n').slice(1).join(' ').split(/\s+/).length;
    const settled = (req.stable[0]!.match(/^## \[\d+\]/gm) ?? []).length;
    expect(region().getByText(selectionSentText({ words, settled: Array(settled).fill(''), leftOut: 0 }))).toBeVisible();
    expect(region().getByText(said)).toBeVisible();
  });
});

describe('Check the selection in a screenplay', () => {
  it('sends the highlighted lines of the script, one per line, and nothing else of the scene', async () => {
    const script = (await store.createProject('Harbour Lights', 'screenplay')).id;
    const board = await store.createBoard(script, 'Magic');
    await store.createCard(script, { boardId: board, title: 'Souls', body: 'The dead never return.', x: 0, y: 0, state: 'settled' });
    const dock = await addScene(store, script, null, 'Dock', 'INT. DOCK - NIGHT\n\nFIRSTWORD rain hammers the boards.\n\nMARA\nThe ghost is home.\n');
    fake.script(answer([]));
    pid = script;
    sid = dock;
    const editor = await openAssistant();
    highlight(editor, 'MARA');
    act(() => {
      const from = editor.state.selection.from;
      let to = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === 'The ghost is home.') to = pos + node.text.length;
        return to < 0;
      });
      editor.commands.setTextSelection({ from, to });
    });
    await userEvent.click(await panel().findByRole('button', { name: 'Check the selection' }));
    expect(await region().findByText('Nothing in the highlighted text breaks a settled rule.')).toBeVisible();
    expect(fake.requests[0]!.volatile).toBe('# The passage the writer highlighted\nMARA\nThe ghost is home.');
    expect(JSON.stringify(fake.requests[0])).not.toContain('FIRSTWORD');
  });
});

describe('Check the selection, fix round', () => {
  const EARLIER = 'This is for the text you highlighted earlier.';
  const FINDING = answer([{ rule: 1, quote: 'A ghost came home', note: 'The dead come back here.' }]);

  it('findings for a selection moved during the wait say they are for the earlier text', async () => {
    const { gate, release } = held();
    fake.script({ ...FINDING, gate });
    const editor = await openAssistant();
    highlight(editor, SECOND);
    await userEvent.click(button());
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    highlight(editor, 'river dropped');
    release();
    expect(await region().findByText('The dead come back here.')).toBeVisible();
    expect(region().getByText(EARLIER)).toBeVisible();
  });

  it('findings for a passage edited during the wait say they are for the earlier text', async () => {
    const { gate, release } = held();
    fake.script({ ...FINDING, gate });
    const editor = await openAssistant();
    highlight(editor, SECOND);
    await userEvent.click(button());
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    act(() => {
      editor.commands.insertContentAt(editor.state.selection.from + 2, 'XX');
    });
    release();
    expect(await region().findByText('The dead come back here.')).toBeVisible();
    expect(region().getByText(EARLIER)).toBeVisible();
  });

  it('a selection changed after the result is shown says so too', async () => {
    fake.script(FINDING);
    const editor = await openAssistant();
    highlight(editor, SECOND);
    await userEvent.click(button());
    expect(await region().findByText('The dead come back here.')).toBeVisible();
    expect(region().queryByText(EARLIER)).toBeNull();
    highlight(editor, 'ghost');
    expect(await region().findByText(EARLIER)).toBeVisible();
    expect(region().getByText('The dead come back here.')).toBeVisible();
  });

  it('“What is sent” describes the current selection after a check, and says when nothing is highlighted', async () => {
    fake.script(answer([]));
    const editor = await openAssistant();
    await userEvent.click(await region().findByText('What is sent'));
    expect(region().getByText('Nothing is highlighted, so nothing would be sent.')).toBeVisible();
    highlight(editor, 'river dropped at FIRSTWORD dawn');
    await userEvent.click(button());
    await region().findByText('Nothing in the highlighted text breaks a settled rule.');
    expect(region().getByText('Sent: the highlighted text (5 words) and 1 settled card. The rest of the scene is not sent.')).toBeVisible();
    highlight(editor, SECOND);
    expect(await region().findByText('Sent: the highlighted text (7 words) and 1 settled card. The rest of the scene is not sent.')).toBeVisible();
    expect(fake.requests).toHaveLength(1);
  });

  it('a gate closed while Claude checks aborts it, and nothing comes back when it opens again', async () => {
    const { gate, release } = held();
    fake.script({ ...FINDING, gate });
    const editor = await openAssistant();
    highlight(editor, SECOND);
    await userEvent.click(button());
    await waitFor(() => expect(fake.requests).toHaveLength(1));
    await act(() => saveSettings({ assistant: { worldRules: 'off' } }));
    expect(fake.requests[0]!.signal.aborted).toBe(true);
    await act(() => saveSettings({ assistant: { worldRules: 'on' } }));
    release();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(panel().queryByText('The dead come back here.')).toBeNull();
    expect(panel().queryByText('Stopped.')).toBeNull();
    expect(panel().queryByText('Claude is thinking…')).toBeNull();
  });

  it('a selection with no words, only spaces or only a picture, counts as none', async () => {
    const picture = writePictureLine({ id: 'k3v9q2m8x1ab', ext: 'jpg', description: 'A heron' });
    sid = await addScene(store, pid, null, 'Pictured', `One   two.\n\n${picture}\n\nThree.`);
    const editor = await openAssistant();
    let spaces = -1;
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text!.startsWith('One')) spaces = pos + 3;
      if (node.type.name === 'picture') at = pos;
      return true;
    });
    act(() => {
      editor.commands.setTextSelection({ from: spaces, to: spaces + 3 });
    });
    expect(await panel().findByText('Highlight some text in the scene first.')).toBeVisible();
    expect(button()).toHaveAttribute('aria-disabled', 'true');
    act(() => {
      editor.commands.setNodeSelection(at);
    });
    expect(editor.state.selection.empty).toBe(false);
    expect(panel().getByText('Highlight some text in the scene first.')).toBeVisible();
    expect(button()).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(button());
    expect(fake.requests).toHaveLength(0);
  });
});
