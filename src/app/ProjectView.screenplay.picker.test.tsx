// Around the script editor (Task 4B): the Line type picker, its help, the live region, "Kept as
// written", the inspector footer, and the scene-title rule (preflight F11, F37).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TextSelection } from '@tiptap/pm/state';
import { redo, undo } from '@tiptap/pm/history';
import { docText } from '../editor/scriptLines';
import { flushPendingSave } from './ProjectView';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { bookHref } from './router';
import { SCRIPT_FOOTER, SCRIPT_HELP } from './ScriptHelp';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
beforeEach(async () => {
  store = await freshStore();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

const inspector = () => within(screen.getByRole('complementary', { name: 'Inspector' }));
const lines = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>('p.line')].map((p) => [p.dataset.lineType, p.textContent]);
const said = () => document.querySelector('.script-text [role="status"]')?.textContent;
const checked = () => inspector().getAllByRole('radio').filter((r) => (r as HTMLInputElement).checked).map((r) => (r as HTMLInputElement).value);

async function screenplay(body: string, card = {}) {
  const pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
  const id = await addScene(store, pid, null, 'Dock', body, card);
  return { pid, id };
}

describe('the Line type picker', () => {
  it('is a group of seven radios that follows the caret', async () => {
    const { pid, id } = await screenplay('INT. DOCK - NIGHT\n\nRain on the boards.\n');
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    const group = inspector().getByRole('group', { name: 'Line type' });
    expect(within(group).getAllByRole('radio').map((r) => r.parentElement?.textContent)).toEqual([
      'Scene heading', 'Action', 'Character', 'Parenthetical', 'Dialogue', 'Transition', 'Centred',
    ]);
    expect(checked()).toEqual(['scene']);
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, editor.state.doc.content.size - 2)));
    });
    expect(checked()).toEqual(['action']);
  });

  it('sets Centred, keeps the caret, returns focus to the text and says what it did', async () => {
    const { pid, id } = await screenplay('INT. DOCK - NIGHT\n\nRain on the boards.\n');
    openApp(bookHref(pid, id));
    const { box, editor } = await findEditor();
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, editor.state.doc.content.size - 5)));
    });
    const at = editor.state.selection.from;
    await userEvent.setup().click(inspector().getByRole('radio', { name: 'Centred' }));
    expect(lines(box)[1]).toEqual(['centred', 'Rain on the boards.']);
    expect(editor.state.selection.from).toBe(at);
    expect(document.activeElement).toBe(box);
    expect(checked()).toEqual(['centred']);
    expect(said()).toBe('Centred');
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, id)).body).toContain('>Rain on the boards.<');
  });

  it('makes the type the writer’s choice, as Tab does: a heading typed over an Action line it set stays Action', async () => {
    const { pid, id } = await screenplay('INT. DOCK - NIGHT\n\nRain on the boards.\n');
    openApp(bookHref(pid, id));
    const { box, editor } = await findEditor();
    const line = editor.state.doc.child(0).nodeSize;
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, line + 1)));
    });
    const user = userEvent.setup();
    await user.click(inspector().getByRole('radio', { name: 'Centred' }));
    await user.click(inspector().getByRole('radio', { name: 'Action' }));
    expect(lines(box)[1]).toEqual(['action', 'Rain on the boards.']);
    expect(editor.state.doc.child(1).attrs.chosen).toBe('action');
    act(() => {
      const view = editor.view;
      const from = line + 1;
      const to = editor.state.doc.content.size - 1;
      const deflt = () => view.state.tr.insertText('EXT. ROAD - DAY', from, to);
      if (!view.someProp('handleTextInput', (f) => f(view, from, to, 'EXT. ROAD - DAY', deflt))) view.dispatch(deflt());
    });
    expect(lines(box)[1]).toEqual(['action', 'EXT. ROAD - DAY']);
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, id)).body).toBe('INT. DOCK - NIGHT\n\n!EXT. ROAD - DAY\n');
  });

  it('is the select in the scene header too, with the same name', async () => {
    const { pid, id } = await screenplay('INT. DOCK - NIGHT\n\nRain on the boards.\n');
    openApp(bookHref(pid, id));
    const { box } = await findEditor();
    const select = screen.getByRole('combobox', { name: 'Line type' }) as HTMLSelectElement;
    expect(select.value).toBe('scene');
    await userEvent.setup().selectOptions(select, 'Action');
    expect(lines(box)[0]).toEqual(['action', 'INT. DOCK - NIGHT']);
    expect(document.activeElement).toBe(box);
    expect(select.value).toBe('action');
  });

  // (final review I1: arrow keys move within the group, ARIA radio group; focus goes back to the text
  // only on a click, Enter or Space)
  it('arrow keys change the type and keep focus in the group; Enter returns to the text', async () => {
    const { pid, id } = await screenplay('INT. DOCK - NIGHT\n\nMARA\nRain on the boards.\n');
    openApp(bookHref(pid, id));
    const { box, editor } = await findEditor();
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, editor.state.doc.content.size - 2)));
    });
    expect(checked()).toEqual(['dialogue']);
    const user = userEvent.setup();
    inspector().getByRole('radio', { name: 'Dialogue' }).focus();
    await user.keyboard('{ArrowUp}');
    expect(lines(box)[2]).toEqual(['parenthetical', '(Rain on the boards.)']);
    expect(document.activeElement).toBe(inspector().getByRole('radio', { name: 'Parenthetical' }));
    await user.keyboard('{ArrowDown}');
    expect(lines(box)[2]).toEqual(['dialogue', 'Rain on the boards.']);
    expect(document.activeElement).toBe(inspector().getByRole('radio', { name: 'Dialogue' }));
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(box);
  });

  // (final re-review R-I1: a run of arrow steps ends as if the last type had been chosen directly from
  // the line as it was when the run began; the capitals of a type passed on the way do not stay)
  describe('a run of arrow keys', () => {
    const START = 'INT. DOCK - NIGHT\n\nRain on the boards.\n';

    /** Opens a scene with the caret on its second line and focus on the radio the line shows. */
    async function onSecondLine(body: string) {
      const { pid, id } = await screenplay(body);
      openApp(bookHref(pid, id));
      const { box, editor } = await findEditor();
      act(() => {
        editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, editor.state.doc.child(0).nodeSize + 2)));
      });
      return { pid, id, box, editor };
    }

    /** What choosing the type directly with a click gives: the line, its chosen type and the saved bytes. */
    async function chosenDirectly(body: string, name: string) {
      const { pid, id, box, editor } = await onSecondLine(body);
      await userEvent.setup().click(inspector().getByRole('radio', { name }));
      await act(() => flushPendingSave());
      const result = { line: lines(box)[1], chosen: editor.state.doc.child(1).attrs.chosen, bytes: (await store.readScene(pid, id)).body };
      cleanup();
      return result;
    }

    it('Action ArrowDown five times gives the mixed-case Centred line a click on Centred gives', async () => {
      const direct = await chosenDirectly(START, 'Centred');
      expect(direct.line).toEqual(['centred', 'Rain on the boards.']);
      const { pid, id, box, editor } = await onSecondLine(START);
      inspector().getByRole('radio', { name: 'Action' }).focus();
      const user = userEvent.setup();
      await user.keyboard('{ArrowDown}{ArrowDown}');
      // Parenthetical cannot be kept here: the line is as it was when the run began
      expect(lines(box)[1]).toEqual(['action', 'Rain on the boards.']);
      expect(said()).toBe('This line cannot be Parenthetical here');
      for (let i = 0; i < 3; i++) await user.keyboard('{ArrowDown}');
      expect(lines(box)[1]).toEqual(direct.line);
      expect(editor.state.doc.child(1).attrs.chosen).toBe(direct.chosen);
      expect(document.activeElement).toBe(inspector().getByRole('radio', { name: 'Centred' }));
      expect(checked()).toEqual(['centred']);
      await act(() => flushPendingSave());
      expect((await store.readScene(pid, id)).body).toBe(direct.bytes);
    });

    it('arrowing away and back to the starting type gives back the starting bytes', async () => {
      const direct = await chosenDirectly(START, 'Action');
      const { pid, id, box, editor } = await onSecondLine(START);
      inspector().getByRole('radio', { name: 'Action' }).focus();
      const user = userEvent.setup();
      await user.keyboard('{ArrowDown}');
      expect(lines(box)[1]).toEqual(['character', 'RAIN ON THE BOARDS.']);
      await user.keyboard('{ArrowUp}');
      expect(lines(box)[1]).toEqual(['action', 'Rain on the boards.']);
      await user.keyboard('{ArrowUp}{ArrowDown}');
      expect(lines(box)[1]).toEqual(['action', 'Rain on the boards.']);
      expect(editor.state.doc.child(1).attrs.chosen).toBe(direct.chosen);
      await act(() => flushPendingSave());
      expect((await store.readScene(pid, id)).body).toBe(START);
      expect(direct.bytes).toBe(START);
    });

    it('one undo after a run gives back the starting line, and only that', async () => {
      const { box, editor } = await onSecondLine(START);
      // typing just before the run: the run must not be grouped with it
      act(() => {
        editor.view.dispatch(editor.state.tr.insertText(' Wet.', editor.state.doc.content.size - 1));
      });
      const before = docText(editor.state.doc);
      inspector().getByRole('radio', { name: 'Action' }).focus();
      const user = userEvent.setup();
      for (let i = 0; i < 5; i++) await user.keyboard('{ArrowDown}');
      expect(lines(box)[1]).toEqual(['centred', 'Rain on the boards. Wet.']);
      act(() => {
        undo(editor.state, editor.view.dispatch);
      });
      expect(docText(editor.state.doc)).toBe(before);
      expect(lines(box)[1]).toEqual(['action', 'Rain on the boards. Wet.']);
      expect(editor.state.doc.child(1).attrs.chosen).toBeNull();
    });

    it('a line the writer typed in capitals stays as typed', async () => {
      const typed = 'INT. DOCK - NIGHT\n\nRAIN ON the boards.\n';
      const direct = await chosenDirectly(typed, 'Centred');
      expect(direct.line).toEqual(['centred', 'RAIN ON the boards.']);
      const { pid, id, box } = await onSecondLine(typed);
      inspector().getByRole('radio', { name: 'Action' }).focus();
      const user = userEvent.setup();
      for (let i = 0; i < 5; i++) await user.keyboard('{ArrowDown}');
      expect(lines(box)[1]).toEqual(direct.line);
      await act(() => flushPendingSave());
      expect((await store.readScene(pid, id)).body).toBe(direct.bytes);
      for (let i = 0; i < 5; i++) await user.keyboard('{ArrowUp}');
      expect(lines(box)[1]).toEqual(['action', 'RAIN ON the boards.']);
      await act(() => flushPendingSave());
      expect((await store.readScene(pid, id)).body).toBe(typed);
    });

    it('the select stepped with the keyboard ends the same way', async () => {
      const direct = await chosenDirectly(START, 'Centred');
      const { pid, id, box } = await onSecondLine(START);
      const select = screen.getByRole('combobox', { name: 'Line type' }) as HTMLSelectElement;
      select.focus();
      for (const value of ['character', 'parenthetical', 'dialogue', 'transition', 'centred']) {
        fireEvent.keyDown(select, { key: 'ArrowDown' });
        fireEvent.change(select, { target: { value } });
        fireEvent.keyUp(select, { key: 'ArrowDown' });
      }
      expect(lines(box)[1]).toEqual(direct.line);
      expect(document.activeElement).toBe(select);
      await act(() => flushPendingSave());
      expect((await store.readScene(pid, id)).body).toBe(direct.bytes);
      for (const value of ['transition', 'dialogue', 'parenthetical', 'character', 'action']) {
        fireEvent.keyDown(select, { key: 'ArrowUp' });
        fireEvent.change(select, { target: { value } });
        fireEvent.keyUp(select, { key: 'ArrowUp' });
      }
      await act(() => flushPendingSave());
      expect((await store.readScene(pid, id)).body).toBe(START);
    });

    // (step-5 leftovers, final recheck R2-M1: redo after a refused last step brings back a step passed)
    it('redo after a run that ended on a refused type brings back nothing the writer passed (R2-M1)', async () => {
      const { pid, id, box, editor } = await onSecondLine(START);
      inspector().getByRole('radio', { name: 'Action' }).focus();
      const user = userEvent.setup();
      await user.keyboard('{ArrowDown}{ArrowDown}');
      expect(said()).toBe('This line cannot be Parenthetical here');
      expect(lines(box)[1]).toEqual(['action', 'Rain on the boards.']);
      act(() => {
        redo(editor.state, editor.view.dispatch);
      });
      expect(lines(box)[1]).toEqual(['action', 'Rain on the boards.']);
      await act(() => flushPendingSave());
      expect((await store.readScene(pid, id)).body).toBe(START);
    });

    it('a redo waiting before the run is still there after a run that changed nothing, as after a refused click (R2-M1)', async () => {
      const { box, editor } = await onSecondLine(START);
      act(() => {
        editor.view.dispatch(editor.state.tr.insertText(' Wet.', editor.state.doc.content.size - 1));
      });
      act(() => {
        undo(editor.state, editor.view.dispatch);
      });
      inspector().getByRole('radio', { name: 'Action' }).focus();
      const user = userEvent.setup();
      await user.keyboard('{ArrowDown}{ArrowDown}');
      expect(lines(box)[1]).toEqual(['action', 'Rain on the boards.']);
      act(() => {
        redo(editor.state, editor.view.dispatch);
      });
      expect(lines(box)[1]).toEqual(['action', 'Rain on the boards. Wet.']);
    });

    // (R2-M2: arrowing back onto the starting type right after a refused step)
    it('arrowing back to the type the line shows right after a refused step makes it chosen, as a click does (R2-M2)', async () => {
      const body = 'INT. DOCK - NIGHT\n\nMARA\nRain on the boards.\n';
      const direct = await chosenDirectly(body, 'Character');
      expect(direct.chosen).toBe('character');
      const { editor } = await onSecondLine(body);
      expect(editor.state.doc.child(1).attrs.chosen).toBeNull();
      inspector().getByRole('radio', { name: 'Character' }).focus();
      const user = userEvent.setup();
      await user.keyboard('{ArrowDown}');
      expect(said()).toBe('This line cannot be Parenthetical here');
      expect(checked()).toEqual(['character']);
      await user.keyboard('{ArrowUp}');
      expect(editor.state.doc.child(1).attrs.chosen).toBe('character');
      expect(document.activeElement).toBe(inspector().getByRole('radio', { name: 'Character' }));
    });

    // (R2-M3: the narrow-screen select stepped past a refused type with the arrow keys alone)
    it('the select steps past a refused type with the arrow keys, and ends as a direct choice (R2-M3)', async () => {
      const direct = await chosenDirectly(START, 'Centred');
      const { pid, id, box } = await onSecondLine(START);
      const select = screen.getByRole('combobox', { name: 'Line type' }) as HTMLSelectElement;
      select.focus();
      fireEvent.keyDown(select, { key: 'ArrowDown' });
      expect(lines(box)[1]).toEqual(['character', 'RAIN ON THE BOARDS.']);
      fireEvent.keyDown(select, { key: 'ArrowDown' });
      expect(said()).toBe('This line cannot be Parenthetical here');
      expect(select.value).toBe('action');
      for (let i = 0; i < 3; i++) fireEvent.keyDown(select, { key: 'ArrowDown' });
      expect(lines(box)[1]).toEqual(direct.line);
      expect(select.value).toBe('centred');
      expect(document.activeElement).toBe(select);
      // the last option: no further
      fireEvent.keyDown(select, { key: 'ArrowDown' });
      expect(lines(box)[1]).toEqual(direct.line);
      await act(() => flushPendingSave());
      expect((await store.readScene(pid, id)).body).toBe(direct.bytes);
      for (let i = 0; i < 5; i++) fireEvent.keyDown(select, { key: 'ArrowUp' });
      await act(() => flushPendingSave());
      expect((await store.readScene(pid, id)).body).toBe(START);
    });

    it('after focus leaves the picker, a new run starts from the line as it then is', async () => {
      const { box } = await onSecondLine(START);
      const select = screen.getByRole('combobox', { name: 'Line type' }) as HTMLSelectElement;
      select.focus();
      fireEvent.keyDown(select, { key: 'ArrowDown' });
      fireEvent.change(select, { target: { value: 'character' } });
      expect(lines(box)[1]).toEqual(['character', 'RAIN ON THE BOARDS.']);
      act(() => select.blur());
      select.focus();
      fireEvent.keyDown(select, { key: 'ArrowUp' });
      fireEvent.change(select, { target: { value: 'action' } });
      expect(lines(box)[1]).toEqual(['action', 'RAIN ON THE BOARDS.']);
    });
  });

  it('a click on the type the line already shows makes it the writer’s choice (re-review N4)', async () => {
    const { pid, id } = await screenplay('INT. DOCK - NIGHT\n\nRain on the boards.\n');
    openApp(bookHref(pid, id));
    const { box, editor } = await findEditor();
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, editor.state.doc.content.size - 2)));
    });
    expect(editor.state.doc.child(1).attrs.chosen).toBeNull();
    await userEvent.setup().click(inspector().getByRole('radio', { name: 'Action' }));
    expect(editor.state.doc.child(1).attrs.chosen).toBe('action');
    expect(document.activeElement).toBe(box);
  });

  // (R2-M4: MANUAL §32 says a click, Enter or Space puts the cursor back in the text)
  it('Space on the radio that is already checked returns focus to the text (R2-M4)', async () => {
    const { pid, id } = await screenplay('INT. DOCK - NIGHT\n\nRain on the boards.\n');
    openApp(bookHref(pid, id));
    const { box, editor } = await findEditor();
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, editor.state.doc.content.size - 2)));
    });
    inspector().getByRole('radio', { name: 'Action' }).focus();
    const user = userEvent.setup();
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(inspector().getByRole('radio', { name: 'Character' }));
    fireEvent.keyDown(document.activeElement!, { key: ' ' });
    expect(document.activeElement).toBe(box);
    expect(lines(box)[1]).toEqual(['character', 'RAIN ON THE BOARDS.']);
  });

  it('the select changed by the keyboard keeps focus', async () => {
    const { pid, id } = await screenplay('INT. DOCK - NIGHT\n\nRain on the boards.\n');
    openApp(bookHref(pid, id));
    const { box } = await findEditor();
    const select = screen.getByRole('combobox', { name: 'Line type' }) as HTMLSelectElement;
    select.focus();
    fireEvent.keyDown(select, { key: 'ArrowDown' });
    fireEvent.change(select, { target: { value: 'action' } });
    expect(lines(box)[0]).toEqual(['action', 'INT. DOCK - NIGHT']);
    expect(document.activeElement).toBe(select);
  });

  it('refuses a type the file would not keep, and says so', async () => {
    const { pid, id } = await screenplay('INT. DOCK - NIGHT\n\nRain on the boards.\n');
    openApp(bookHref(pid, id));
    const { box, editor } = await findEditor();
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, editor.state.doc.content.size - 2)));
    });
    await userEvent.setup().click(inspector().getByRole('radio', { name: 'Dialogue' }));
    expect(lines(box)[1]).toEqual(['action', 'Rain on the boards.']);
    expect(said()).toBe('This line cannot be Dialogue here');
  });

  it('says the same thing again when it happens again (review M5)', async () => {
    const { pid, id } = await screenplay('INT. DOCK - NIGHT\n\nRain on the boards.\n');
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, editor.state.doc.content.size - 2)));
    });
    const user = userEvent.setup();
    const region = document.querySelector('.script-text [role="status"]')!;
    await user.click(inspector().getByRole('radio', { name: 'Dialogue' }));
    const first = region.firstElementChild;
    expect(first?.textContent).toBe('This line cannot be Dialogue here');
    await user.click(inspector().getByRole('radio', { name: 'Dialogue' }));
    // a new node in the live region, so a screen reader reads it again
    expect(region.firstElementChild?.textContent).toBe('This line cannot be Dialogue here');
    expect(region.firstElementChild).not.toBe(first);
  });

  it('shows the help text and the footer, and no Scene title or Word target', async () => {
    const { pid, id } = await screenplay('INT. DOCK - NIGHT\n');
    openApp(bookHref(pid, id));
    await findEditor();
    expect(inspector().getByText(SCRIPT_HELP)).toBeTruthy();
    expect(SCRIPT_HELP).toBe(
      'Tab changes the line type. Enter starts the line that usually follows. On a new line, use Tab or the Line type picker for a scene heading or a character name: typing one does not change the type. Press Escape, then Tab, to leave the script.',
    );
    expect(inspector().getByText(SCRIPT_FOOTER).textContent).toBe('Stored as a Fountain text file. Exports to PDF and Final Draft.');
    expect(inspector().queryByLabelText('Scene title')).toBeNull();
    expect(inspector().queryByLabelText('Word target')).toBeNull();
    expect(inspector().getByLabelText('Synopsis')).toBeTruthy();
  });

  it('a note page’s footer says how it is stored, not that it exports (review M1)', async () => {
    const pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
    const note = await store.createScene(pid, null, 'Ideas', 'note');
    await store.writeScene(pid, note, 'Rain all week.');
    openApp(bookHref(pid, note.id));
    await findEditor('Note page text');
    const footer = document.querySelector('.inspector-footer');
    expect(footer?.textContent).toBe('Stored as a Fountain text file.');
  });

  it('a novel scene’s inspector is unchanged', async () => {
    const pid = (await store.createProject('Novel', 'novel')).id;
    const id = await addScene(store, pid, null, 'Dock', 'Rain.');
    openApp(bookHref(pid, id));
    await findEditor();
    expect(inspector().queryByRole('group', { name: 'Line type' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Line type' })).toBeNull();
    expect(inspector().getByLabelText('Scene title')).toBeTruthy();
    expect(inspector().getByLabelText('Word target')).toBeTruthy();
    expect(inspector().queryByText(/Fountain/)).toBeNull();
  });
});

describe('announcements', () => {
  it('Tab announces the new type', async () => {
    const { pid, id } = await screenplay('INT. DOCK - NIGHT\n\nRain on the boards.\n');
    openApp(bookHref(pid, id));
    const { box, editor } = await findEditor();
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, editor.state.doc.content.size - 2)));
    });
    act(() => {
      fireEvent.keyDown(box, { key: 'Tab' });
    });
    expect(said()).toBe('Character');
  });

  it('an edit that changes the type of the caret line says so, and says nothing of the lines after it', async () => {
    const { pid, id } = await screenplay('INT. DOCK - NIGHT\n\nMARA\nLate again.\n');
    openApp(bookHref(pid, id));
    const { box, editor } = await findEditor();
    expect(lines(box)[2]).toEqual(['dialogue', 'Late again.']);
    // "xMARA" is no character name, so the line after it is no longer dialogue either
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, editor.state.doc.child(0).nodeSize + 1)));
    });
    act(() => {
      const view = editor.view;
      const { from, to } = view.state.selection;
      const deflt = () => view.state.tr.insertText('x', from, to);
      if (!view.someProp('handleTextInput', (f) => f(view, from, to, 'x', deflt))) view.dispatch(deflt());
    });
    expect(lines(box).slice(1)).toEqual([['action', 'xMARA'], ['action', 'Late again.']]);
    expect(said()).toBe('Action');
  });

  it('a raw line is described as kept as written, and the picker leaves it alone', async () => {
    const { pid, id } = await screenplay('INT. DOCK - NIGHT\n\n# ACT ONE\n\nRain.\n');
    openApp(bookHref(pid, id));
    const { box, editor } = await findEditor();
    const raw = box.querySelector<HTMLElement>('p[data-line-type="raw"]')!;
    expect(raw.getAttribute('aria-description')).toBe('Kept as written');
    expect(box.querySelectorAll('[aria-description]')).toHaveLength(1);
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, editor.state.doc.child(0).nodeSize + 2)));
    });
    expect(checked()).toEqual([]);
    expect(inspector().getAllByRole('radio').every((r) => (r as HTMLInputElement).disabled)).toBe(true);
  });
});

describe('the scene title follows the first heading (F11)', () => {
  it('writes the title only in a save that changed the text, and the binder shows it', async () => {
    const { pid, id } = await screenplay('INT. DOCK - NIGHT\n\nRain.\n', { title: 'Kept title' });
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    await act(() => flushPendingSave());
    // opened and left: nothing written, the stored title is as it was
    expect((await store.readScene(pid, id)).meta.title).toBe('Kept title');
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 18)).insertText('S'));
    });
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, id)).meta.title).toBe('INT. DOCK - NIGHTS');
    expect(await screen.findAllByText('INT. DOCK - NIGHTS')).not.toHaveLength(0);
  });

  it('the binder title of a file that was never saved from the editor is its heading, else its stored title', async () => {
    const a = await screenplay('INT. DOCK - NIGHT\n\nRain.\n', { title: 'Old' });
    const b = await store.createScene(a.pid, null, 'Other');
    expect((await store.sceneIndex(a.pid)).find((r) => r.id === a.id)?.title).toBe('INT. DOCK - NIGHT');
    expect(b.title).toBe('Other');
  });

  it('a scene with no heading keeps its title', async () => {
    const { pid, id } = await screenplay('Rain on the boards.\n', { title: 'Kept title' });
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    act(() => {
      editor.view.dispatch(editor.state.tr.insertText('x', 2));
    });
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, id)).meta.title).toBe('Kept title');
    expect((await store.sceneIndex(pid)).find((r) => r.id === id)?.title).toBe('Kept title');
  });
});
