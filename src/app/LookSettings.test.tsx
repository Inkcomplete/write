import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { bookHref, settingsHref } from './router';
import { applyRemoteSettings, loadSettings, resetSettingsForTests, saveSettings } from '../settings/settings';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  await resetSettingsForTests();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SAMPLE = 'The river dropped in the night, and by morning the salt barges sat in the mud like sleeping cattle.';

/** Every element that carries a look variable. */
const styled = () => Array.from(document.querySelectorAll<HTMLElement>('[style*="--write-"]'));

async function openScene(kind: 'novel' | 'screenplay' = 'novel') {
  const book = kind === 'novel' ? pid : (await store.createProject('Harbour Lights', 'screenplay')).id;
  const id = await addScene(store, book, null, 'Low water', 'The river dropped.');
  openApp(bookHref(book, id));
  return { ...(await findEditor()), id };
}

describe('the look on the writing page', () => {
  it('with nothing chosen, the text carries no variable and no attribute: the page as it was', async () => {
    const { box } = await openScene();
    expect(box).toHaveClass('manuscript');
    expect(box.getAttribute('style')).toBeNull();
    expect(box.hasAttribute('data-spacing')).toBe(false);
    expect(styled()).toEqual([]);
    expect(document.querySelector('.scene')!.getAttribute('style')).toBeNull();
  });

  it('a chosen look sets the four variables on the text and nowhere else; the column follows the width', async () => {
    const { box, id } = await openScene();
    await act(() => saveSettings({ look: { font: 'eb-garamond', size: 20, leading: 'double', measure: 'wide' } }));
    await waitFor(() => expect(box.style.getPropertyValue('--write-size')).toBe('20px'));
    expect(box.style.getPropertyValue('--write-font')).toBe("'EB Garamond', var(--serif)");
    expect(box.style.getPropertyValue('--write-leading')).toBe('2');
    expect(box.style.getPropertyValue('--write-measure')).toBe('min(42.5em, 100%)');
    expect(box.getAttribute('data-spacing')).toBe('double');
    // The interface, the binder and the inspector are untouched.
    expect(styled()).toEqual([box]);
    expect(document.documentElement.getAttribute('style') ?? '').not.toContain('--write-');
    expect((document.querySelector('.scene') as HTMLElement).style.getPropertyValue('--page-column')).toBe('850px');
    // The text itself is unchanged: the look is never written into the book.
    expect(await store.readScene(pid, id)).toMatchObject({ body: 'The river dropped.' });
  });

  it('a look changed on another device applies at once, without a reload, and Back to the usual look clears it', async () => {
    const { box } = await openScene();
    const stamp = new Date().toISOString();
    await act(() => applyRemoteSettings({ version: 1, look: { size: 24 }, stamps: { 'look.size': stamp }, updated: stamp }));
    await waitFor(() => expect(box.style.getPropertyValue('--write-size')).toBe('24px'));
    await act(() => saveSettings({ look: { font: 'literata', size: 18, leading: 'normal', measure: 'normal' } }));
    // ProseMirror empties the style attribute rather than removing it: nothing is set either way.
    await waitFor(() => expect(box.getAttribute('style') ?? '').toBe(''));
    expect(styled()).toEqual([]);
  });

  it('the script page ignores the look', async () => {
    await saveSettings({ look: { font: 'opendyslexic', size: 26, measure: 'narrow' } });
    const { box } = await openScene('screenplay');
    expect(box).toHaveClass('script');
    expect(box.getAttribute('style')).toBeNull();
    expect(styled()).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Aa, how the page looks' })).toBeNull();
  });

  it('a note page and a story bible entry follow the look', async () => {
    await saveSettings({ look: { size: 22 } });
    const id = await addScene(store, pid, null, 'Ideas', 'Salt.');
    await store.setPageKind(pid, id, 'note');
    openApp(bookHref(pid, id));
    const { box: note } = await findEditor('Note page text');
    expect(note.style.getPropertyValue('--write-size')).toBe('22px');
    expect(within(note.closest('article')!).getByRole('button', { name: 'Aa, how the page looks' })).toBeVisible();
    cleanup();
    const entry = await store.createBibleEntry(pid, 'character', 'Mara');
    openApp(bookHref(pid, { bibleId: entry.id }));
    const { box } = await findEditor('Entry text');
    expect(box.style.getPropertyValue('--write-size')).toBe('22px');
    expect(within(box.closest('article')!).getByRole('button', { name: 'Aa, how the page looks' })).toBeVisible();
  });
});

describe('Aa in the scene line', () => {
  it('opens the four controls in a popover; a change applies at once; Escape closes it and returns focus', async () => {
    const user = userEvent.setup();
    const { box } = await openScene();
    const header = box.closest('article')!.querySelector('.scene-header') as HTMLElement;
    const aa = within(header).getByRole('button', { name: 'Aa, how the page looks' });
    expect(aa).toHaveTextContent('Aa');
    // Label in name (WCAG 2.5.3): the name begins with the text on the button.
    expect(aa.getAttribute('aria-label')!.startsWith(aa.textContent!)).toBe(true);
    expect(aa).toHaveAttribute('aria-expanded', 'false');
    // Never in the header: it holds only the four tools, the save status and Settings.
    expect(within(document.querySelector<HTMLElement>('.topbar')!).queryByRole('button', { name: 'Aa, how the page looks' })).toBeNull();
    await user.click(aa);
    expect(aa).toHaveAttribute('aria-expanded', 'true');
    const pop = screen.getByRole('dialog', { name: 'How the page looks' });
    expect(within(pop).getByLabelText('Typeface')).toHaveFocus();
    expect(within(pop).getByLabelText('Text size')).toHaveAttribute('aria-valuetext', '18 px');
    expect(within(pop).getByLabelText('Line spacing')).toBeVisible();
    expect(within(pop).getByLabelText('Page width')).toBeVisible();
    await user.selectOptions(within(pop).getByLabelText('Line spacing'), 'Loose');
    await waitFor(() => expect(box.style.getPropertyValue('--write-leading')).toBe('1.9'));
    expect((await loadSettings()).look).toEqual({ leading: 'loose' });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'How the page looks' })).toBeNull();
    expect(aa).toHaveFocus();
  });

  it('closes when Tab takes focus out of it; Shift+Tab back to Aa keeps it open', async () => {
    const user = userEvent.setup();
    await openScene();
    const aa = screen.getByRole('button', { name: 'Aa, how the page looks' });
    await user.click(aa);
    const pop = screen.getByRole('dialog', { name: 'How the page looks' });
    expect(within(pop).getByLabelText('Typeface')).toHaveFocus();
    await user.tab({ shift: true });
    expect(aa).toHaveFocus();
    expect(screen.getByRole('dialog', { name: 'How the page looks' })).toBeVisible();
    await user.tab();
    expect(within(pop).getByLabelText('Typeface')).toHaveFocus();
    for (let i = 0; i < 10 && pop.contains(document.activeElement); i++) await user.tab();
    expect(pop.contains(document.activeElement)).toBe(false);
    expect(screen.queryByRole('dialog', { name: 'How the page looks' })).toBeNull();
  });

  it('closes on a press outside it', async () => {
    const user = userEvent.setup();
    const { box } = await openScene();
    await user.click(screen.getByRole('button', { name: 'Aa, how the page looks' }));
    expect(screen.getByRole('dialog', { name: 'How the page looks' })).toBeVisible();
    fireEvent.pointerDown(box);
    expect(screen.queryByRole('dialog', { name: 'How the page looks' })).toBeNull();
  });
});

describe('How the page looks in Settings', () => {
  it('comes after Models, shows the controls, a live sample, and the way back to the usual look', async () => {
    const user = userEvent.setup();
    openApp(settingsHref());
    const section = (await screen.findByRole('heading', { name: 'How the page looks' })).closest('section')!;
    const models = screen.getByRole('heading', { name: 'Models' }).closest('section')!;
    expect(models.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const card = within(section);
    const face = card.getByLabelText('Typeface') as HTMLSelectElement;
    expect(Array.from(face.options).map((o) => o.text)).toEqual([
      'Literata',
      'Source Serif 4',
      'EB Garamond',
      'IBM Plex Sans',
      'Atkinson Hyperlegible',
      'Courier Prime (typewriter)',
      'OpenDyslexic',
      "Your device's serif",
      "Your device's sans-serif",
    ]);
    // Each option is shown in its own face.
    expect(face.options[2]!.style.fontFamily).toContain('EB Garamond');
    expect(Array.from((card.getByLabelText('Line spacing') as HTMLSelectElement).options).map((o) => o.text)).toEqual([
      'Tight',
      'Normal',
      'Loose',
      'Double',
    ]);
    expect(Array.from((card.getByLabelText('Page width') as HTMLSelectElement).options).map((o) => o.text)).toEqual([
      'Narrow',
      'Normal',
      'Wide',
    ]);
    const size = card.getByLabelText('Text size');
    expect(size).toHaveAttribute('min', '14');
    expect(size).toHaveAttribute('max', '28');
    expect(size).toHaveAttribute('step', '1');
    expect(card.getByText('18 px')).toBeVisible();
    const sample = card.getByText(SAMPLE);
    expect(card.getByRole('button', { name: 'Back to the usual look' })).toBeDisabled();

    fireEvent.change(size, { target: { value: '23' } });
    await waitFor(() => expect(size).toHaveAttribute('aria-valuetext', '23 px'));
    expect(card.getByText('23 px')).toBeVisible();
    expect((sample.closest('.look-sample') as HTMLElement).style.getPropertyValue('--write-size')).toBe('23px');
    await user.selectOptions(face, 'EB Garamond');
    await waitFor(async () => expect((await loadSettings()).look).toEqual({ size: 23, font: 'eb-garamond' }));

    await user.click(card.getByRole('button', { name: 'Back to the usual look' }));
    await waitFor(async () =>
      expect((await loadSettings()).look).toEqual({ font: 'literata', size: 18, leading: 'normal', measure: 'normal' }),
    );
    expect(face.value).toBe('literata');
    expect(card.getByRole('button', { name: 'Back to the usual look' })).toBeDisabled();
  });

  it('is in a book’s Settings too', async () => {
    openApp(settingsHref(pid));
    expect(await screen.findByRole('heading', { name: 'How the page looks' })).toBeVisible();
  });
});

describe('the stylesheet', () => {
  const css = readFileSync(join(__dirname, 'app.css'), 'utf8');

  it('the text falls back to the page as it was when no variable is set; the script page keeps its own', () => {
    const rule = /\n\.manuscript \{([^}]*)\}/.exec(css)![1]!;
    expect(rule).toContain('font-family: var(--write-font, var(--serif));');
    expect(rule).toContain('font-size: var(--write-size, var(--text-prose));');
    expect(rule).toContain('line-height: var(--write-leading, 1.7);');
    expect(rule).toContain('max-width: var(--write-measure, none);');
    expect(css).toMatch(/\.scene \{ max-width: var\(--page-column, 620px\);/);
    const script = /\n\.manuscript\.script \{([^}]*)\}/.exec(css)![1]!;
    expect(script).toMatch(/font-family: var\(--script\);.*font-size: var\(--text-xl\);.*line-height: 1\.5;/);
  });

  it('nothing of the look moves: no transition or animation', () => {
    const rules = css.match(/[^}]*\.look-[^{]*\{[^}]*\}/g) ?? [];
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) expect(rule).not.toMatch(/transition|animation/);
  });
});

describe('Light or dark, in How the page looks (owner, step 7)', () => {
  afterEach(() => {
    localStorage.removeItem('inkcomplete.theme');
    delete document.documentElement.dataset.theme;
  });

  it('offers Same as this device (chosen at first), Light and Dark; a choice applies at once and stays on this device only', async () => {
    const user = userEvent.setup();
    openApp(settingsHref());
    const section = (await screen.findByRole('heading', { name: 'How the page looks' })).closest('section')!;
    const group = within(within(section).getByRole('radiogroup', { name: 'Light or dark' }));
    expect(group.getAllByRole('radio').map((r) => (r as HTMLInputElement).labels![0]!.textContent)).toEqual(['Same as this device', 'Light', 'Dark']);
    expect(group.getByRole('radio', { name: 'Same as this device' })).toBeChecked();
    expect(within(section).getByText('Kept on this device only.')).toBeVisible();
    await user.click(group.getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem('inkcomplete.theme')).toBe('dark');
    // Not in the synced settings.
    expect(JSON.stringify(await loadSettings())).not.toMatch(/theme|dark/i);
    await user.click(group.getByRole('radio', { name: 'Same as this device' }));
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(localStorage.getItem('inkcomplete.theme')).toBeNull();
  });
});
