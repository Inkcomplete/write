import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { flushPendingSave } from './ProjectView';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { bookHref } from './router';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});

afterEach(cleanup);

const inspector = () => within(screen.getByRole('complementary', { name: 'Inspector' }));

describe('Inspector (scene card)', () => {
  it('asks for a scene when none is open', async () => {
    openApp(bookHref(pid));
    expect(await screen.findByText('Open a scene to see its card.')).toBeVisible();
  });

  it('scene card edits synopsis, status, POV, place and word target', async () => {
    const id = await addScene(store, pid, null, 'Low water', 'The river dropped.', { wordTarget: 1200 });
    openApp(bookHref(pid, id));
    await findEditor();
    const user = userEvent.setup();
    const card = inspector();
    const status = card.getByLabelText('Status');
    expect([...status.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'To write',
      'Outline',
      'First draft',
      'Revised',
      'Final',
    ]);
    expect(card.getByLabelText('Word target')).toHaveValue(1200);

    await user.type(card.getByLabelText('Synopsis'), 'Mara crosses.');
    await user.selectOptions(status, 'First draft');
    await user.type(card.getByLabelText('POV'), 'Mara');
    await user.type(card.getByLabelText('Place'), 'The ford');
    await user.clear(card.getByLabelText('Word target'));
    await user.type(card.getByLabelText('Word target'), '900');
    await act(() => flushPendingSave());

    const saved = await store.readScene(pid, id);
    expect(saved.meta).toMatchObject({
      title: 'Low water',
      synopsis: 'Mara crosses.',
      status: 'first-draft',
      pov: 'Mara',
      place: 'The ford',
      wordTarget: 900,
    });
    expect(saved.body).toBe('The river dropped.');
    expect(within(screen.getByRole('main')).getByText('3 words · target 900')).toBeVisible();

    await user.clear(card.getByLabelText('Word target'));
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, id)).meta.wordTarget).toBeNull();
    expect(within(screen.getByRole('main')).getByText('3 words')).toBeVisible();
  });

  it('renaming a scene updates the binder row', async () => {
    const id = await addScene(store, pid, null, 'Low water');
    openApp(bookHref(pid, id));
    await findEditor();
    const user = userEvent.setup();
    const binder = within(screen.getByRole('navigation', { name: 'Binder' }));
    expect(binder.getByRole('link', { name: 'Low water' })).toBeVisible();
    const title = inspector().getByLabelText('Scene title');
    await user.clear(title);
    expect(title).toHaveAttribute('placeholder', 'Untitled scene');
    await user.type(title, 'High water');
    await act(() => flushPendingSave());
    expect(await binder.findByRole('link', { name: 'High water' })).toHaveAttribute('href', bookHref(pid, id));
    expect((await store.readScene(pid, id)).meta.title).toBe('High water');
  });

  it('a card edit made just before leaving the scene is saved (another scene, or home)', async () => {
    const a = await addScene(store, pid, null, '');
    const b = await addScene(store, pid, null, 'B');
    openApp(bookHref(pid, a));
    await findEditor();
    const user = userEvent.setup();
    await user.type(inspector().getByLabelText('Scene title'), 'Named');
    await act(async () => {
      location.hash = bookHref(pid, b);
    });
    expect(await inspector().findByDisplayValue('B')).toBeVisible();
    const binder = within(screen.getByRole('navigation', { name: 'Binder' }));
    expect(await binder.findByRole('link', { name: 'Named' })).toBeVisible();
    expect((await store.readScene(pid, a)).meta.title).toBe('Named');

    await user.type(inspector().getByLabelText('Synopsis'), 'Then home.');
    await act(async () => {
      location.hash = '#/';
    });
    await screen.findByLabelText('Book title');
    await vi.waitFor(async () => expect((await store.readScene(pid, b)).meta.synopsis).toBe('Then home.'));
  });

  it('inspector lists facts, lets the writer edit, add and remove them, and saves through autosave', async () => {
    const id = await addScene(store, pid, null, 'Low water', 'The river dropped.', {
      facts: ['Mara: green eyes', 'The ferry leaks'],
    });
    openApp(bookHref(pid, id));
    await findEditor();
    const user = userEvent.setup();
    const facts = within(inspector().getByRole('group', { name: 'Facts' }));
    expect(facts.getByLabelText('Fact 1')).toHaveValue('Mara: green eyes');
    expect(facts.getByLabelText('Fact 2')).toHaveValue('The ferry leaks');

    await user.type(facts.getByLabelText('Fact 1'), ', scar on chin');
    await user.type(facts.getByLabelText('New fact'), 'The ford is shallow');
    await user.click(facts.getByRole('button', { name: 'Add fact' }));
    expect(facts.getByLabelText('Fact 3')).toHaveValue('The ford is shallow');
    expect(facts.getByLabelText('New fact')).toHaveValue('');
    await user.click(facts.getByRole('button', { name: 'Remove fact 2' }));
    await act(() => flushPendingSave());

    const saved = await store.readScene(pid, id);
    expect(saved.meta.facts).toEqual(['Mara: green eyes, scar on chin', 'The ford is shallow']);
    // Both are now the writer's: the assistant must never replace them.
    expect(saved.meta.factsEdited).toEqual(['Mara: green eyes, scar on chin', 'The ford is shallow']);
    expect(saved.body).toBe('The river dropped.');

    await user.click(facts.getByRole('button', { name: 'Remove fact 1' }));
    await user.click(facts.getByRole('button', { name: 'Remove fact 1' }));
    expect(facts.getByText('No facts yet.')).toBeVisible();
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, id)).meta).toMatchObject({ facts: [], factsEdited: [] });
  });

  it('a fact the writer has not touched stays unmarked', async () => {
    const id = await addScene(store, pid, null, 'Low water', '', { facts: ['From Claude'] });
    openApp(bookHref(pid, id));
    await findEditor();
    const user = userEvent.setup();
    const facts = within(inspector().getByRole('group', { name: 'Facts' }));
    await user.type(facts.getByLabelText('New fact'), 'Mine{Enter}');
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, id)).meta).toMatchObject({ facts: ['From Claude', 'Mine'], factsEdited: ['Mine'] });
  });

  it('by keyboard: Enter adds a fact, and removing the last fact leaves focus on "New fact"', async () => {
    const id = await addScene(store, pid, null, 'Low water');
    openApp(bookHref(pid, id));
    await findEditor();
    const user = userEvent.setup();
    const facts = within(inspector().getByRole('group', { name: 'Facts' }));
    await user.click(facts.getByLabelText('New fact'));
    await user.keyboard('One{Enter}Two{Enter}');
    expect(facts.getByLabelText('New fact')).toHaveFocus();
    expect([facts.getByLabelText('Fact 1'), facts.getByLabelText('Fact 2')].map((f) => (f as HTMLInputElement).value)).toEqual(['One', 'Two']);

    facts.getByRole('button', { name: 'Remove fact 2' }).focus();
    await user.keyboard('{Enter}');
    expect(facts.getByLabelText('Fact 1')).toHaveFocus();
    facts.getByRole('button', { name: 'Remove fact 1' }).focus();
    await user.keyboard('{Enter}');
    expect(facts.getByText('No facts yet.')).toBeVisible();
    expect(facts.getByLabelText('New fact')).toHaveFocus();
  });

  it('blank facts are not saved and exact duplicates are not added; neither is marked as the writer’s', async () => {
    const id = await addScene(store, pid, null, 'Low water', '', { facts: ['From Claude', 'Also Claude'] });
    openApp(bookHref(pid, id));
    await findEditor();
    const user = userEvent.setup();
    const facts = within(inspector().getByRole('group', { name: 'Facts' }));
    const add = facts.getByLabelText('New fact');
    await user.type(add, '   {Enter}');
    expect(facts.queryByLabelText('Fact 3')).toBeNull();
    await user.type(add, ' From Claude {Enter}');
    expect(facts.queryByLabelText('Fact 3')).toBeNull();

    // Emptying a fact, or making it repeat another, removes it once the writer leaves the facts.
    await user.clear(facts.getByLabelText('Fact 2'));
    await user.type(add, 'Kept');
    await user.click(inspector().getByLabelText('Scene title'));
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, id)).meta).toMatchObject({ facts: ['From Claude', 'Kept'], factsEdited: ['Kept'] });

    await user.clear(facts.getByLabelText('Fact 2'));
    await user.type(facts.getByLabelText('Fact 2'), 'From Claude');
    await user.click(inspector().getByLabelText('Scene title'));
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, id)).meta).toMatchObject({ facts: ['From Claude'], factsEdited: [] });
  });

  it('a fact emptied while the writer is still in it is never saved blank', async () => {
    const id = await addScene(store, pid, null, 'Low water', '', { facts: ['From Claude', 'Also Claude'] });
    openApp(bookHref(pid, id));
    await findEditor();
    const user = userEvent.setup();
    const facts = within(inspector().getByRole('group', { name: 'Facts' }));
    await user.clear(facts.getByLabelText('Fact 2'));
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, id)).meta.facts).toEqual(['From Claude']);
    expect(facts.getByLabelText('Fact 2')).toHaveFocus();
  });

  it('switching to another window does not remove a fact emptied mid-edit; leaving the facts does', async () => {
    const id = await addScene(store, pid, null, 'Low water', '', { facts: ['From Claude', 'Also Claude'] });
    openApp(bookHref(pid, id));
    await findEditor();
    const user = userEvent.setup();
    const facts = within(inspector().getByRole('group', { name: 'Facts' }));
    const field = facts.getByLabelText('Fact 2');
    await user.clear(field);
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    act(() => field.blur());
    expect(facts.getByLabelText('Fact 2')).toHaveValue('');
    hasFocus.mockRestore();
    await user.click(facts.getByLabelText('Fact 2'));
    await user.type(facts.getByLabelText('Fact 2'), 'Rewritten');
    await user.click(inspector().getByLabelText('Scene title'));
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, id)).meta).toMatchObject({ facts: ['From Claude', 'Rewritten'], factsEdited: ['Rewritten'] });
  });

  it('the add button says what it adds', async () => {
    const id = await addScene(store, pid, null, 'Low water');
    openApp(bookHref(pid, id));
    await findEditor();
    const facts = within(inspector().getByRole('group', { name: 'Facts' }));
    expect(facts.getByRole('button', { name: 'Add fact' })).toHaveTextContent('Add');
    expect(facts.getByRole('textbox', { name: 'New fact' })).toBeVisible();
  });
});
