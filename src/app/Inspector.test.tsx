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
});
