// Steps for the Rule the World specs: the tab, a board, a card through the Outline, and a book
// seeded with world files through the app's own zip import (so the app gains no test hook).
import { expect, type Page } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { createManifest, serializeManifest } from '../../src/project/manifest';
import { waitStored } from './writing';

/** Opens the Rule the World tab of the open book. */
export async function openWorld(page: Page) {
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Rule the World world building' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Rule the World world building' })).toBeVisible();
}

/** Switches to the Outline. */
export async function showOutline(page: Page) {
  const outline = page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Outline' });
  if ((await outline.getAttribute('aria-pressed')) !== 'true') await outline.click();
  await expect(page.getByRole('region', { name: 'Outline' })).toBeVisible();
}

/** Adds a board and names it; it is the open board afterwards. */
export async function addBoard(page: Page, name: string) {
  await page.getByRole('button', { name: 'Add a board' }).first().click();
  const field = page.getByRole('textbox', { name: 'Name of the board' });
  await expect(field).toBeFocused();
  await field.fill(name);
  await field.press('Enter');
  await expect(page.getByRole('navigation', { name: 'Boards' }).getByRole('button', { name, exact: true })).toHaveAttribute('aria-current', 'true');
}

/** Adds a card to the open board through the Outline, names it, types its text, and waits until it is stored. The panel stays open. */
export async function addCard(page: Page, title: string, text?: string) {
  await showOutline(page);
  const board = (await page.getByRole('navigation', { name: 'Boards' }).locator('[aria-current="true"]').textContent()) ?? '';
  await page.getByRole('region', { name: 'Outline' }).getByRole('region', { name: board.trim(), exact: true }).getByRole('button', { name: 'Add a card' }).click();
  const panel = page.getByRole('region', { name: 'Card' });
  const field = panel.getByRole('textbox', { name: 'Title' });
  await expect(field).toBeFocused();
  await page.keyboard.type(title);
  if (text) {
    await panel.getByRole('textbox', { name: 'Card text' }).click();
    await page.keyboard.type(text);
    await waitStored(page, text, 'world/');
  }
  await waitStored(page, `title: ${title}`, 'world/');
}

/**
 * A new book named `title` holding `files` (path → text, e.g. a card's text, placing and board
 * files), opened through the app's own `Open a book from a zip file`. Resolves on the book's page.
 */
export async function seedWorld(page: Page, title: string, files: Record<string, string>, kind: 'novel' | 'screenplay' = 'novel') {
  const zip = zipSync({
    'project.json': strToU8(serializeManifest(createManifest(title, kind))),
    ...Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])),
  });
  await page.goto('./');
  await page.getByLabel('Open a book from a zip file').setInputFiles({ name: `${title}.zip`, mimeType: 'application/zip', buffer: Buffer.from(zip) });
  await page.locator('.books li').filter({ hasText: title }).first().getByRole('link').first().click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

/** Text inside `selector` whose contrast with what is behind it is below 4.5:1 (WCAG AA). */
export async function lowContrastIn(page: Page, selector: string): Promise<string[]> {
  return page.evaluate((selector) => {
    type C = { r: number; g: number; b: number; a: number };
    const parse = (value: string): C => {
      const srgb = /color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)/.exec(value);
      if (srgb) return { r: +srgb[1]! * 255, g: +srgb[2]! * 255, b: +srgb[3]! * 255, a: srgb[4] ? +srgb[4] : 1 };
      const rgb = /rgba?\(([\d.]+),? ([\d.]+),? ([\d.]+)(?:[,/] ?([\d.]+))?\)/.exec(value);
      if (!rgb) throw new Error(`Unknown colour ${value}`);
      return { r: +rgb[1]!, g: +rgb[2]!, b: +rgb[3]!, a: rgb[4] ? +rgb[4] : 1 };
    };
    const over = (top: C, under: C): C => ({
      r: top.r * top.a + under.r * (1 - top.a),
      g: top.g * top.a + under.g * (1 - top.a),
      b: top.b * top.a + under.b * (1 - top.a),
      a: 1,
    });
    const lum = (c: C) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const background = (el: Element): C => {
      const layers: C[] = [];
      for (let e: Element | null = el; e; e = e.parentElement) {
        const c = parse(getComputedStyle(e).backgroundColor);
        if (c.a > 0) layers.push(c);
        if (c.a >= 1) break;
      }
      return layers.reduceRight<C>((under, top) => over(top, under), { r: 255, g: 255, b: 255, a: 1 });
    };
    const found: string[] = [];
    for (const el of document.querySelectorAll(`${selector} *`)) {
      const own = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== '');
      if (!own || (el as HTMLButtonElement).disabled) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1 || getComputedStyle(el).visibility === 'hidden') continue;
      const bg = background(el);
      const fg = over(parse(getComputedStyle(el).color), bg);
      const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x) as [number, number];
      const ratio = (hi + 0.05) / (lo + 0.05);
      if (ratio < 4.5) found.push(`${ratio.toFixed(2)} “${el.textContent!.trim().slice(0, 40)}”`);
    }
    return found;
  }, selector);
}

/** Switches to the Board and resolves its viewport (the region `Board <name>`). */
export async function showBoard(page: Page, name: string) {
  const board = page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Board' });
  if ((await board.getAttribute('aria-pressed')) !== 'true') await board.click();
  const viewport = page.getByRole('region', { name: `Board ${name}` });
  await expect(viewport).toBeVisible();
  return viewport;
}

type SeedCard = { id: string; title: string; board: string; x: number; y: number; body?: string; state?: 'idea' | 'settled' | 'question'; to?: (string | { id: string; label: string })[] };

/** World files (path → text) for seedWorld: boards by id and name, cards with a place and lines to other cards. */
export function worldFiles(boards: { id: string; name: string }[], cards: SeedCard[]): Record<string, string> {
  const at = '2026-12-01T10:00:00.000Z';
  const reg = <T,>(v: T) => ({ v, at });
  const files: Record<string, string> = {};
  boards.forEach((b, i) => {
    files[`world/${b.id}.board.json`] = JSON.stringify({ formatVersion: 1, board: b.id, name: reg(b.name), order: reg(i + 1), bin: reg('no'), areas: {} });
  });
  for (const c of cards) {
    files[`world/${c.id}.md`] = `---\nid: ${c.id}\ntitle: ${c.title}\nupdated: ${at}\n---\n${c.body ?? ''}`;
    files[`world/${c.id}.place.json`] = JSON.stringify({
      formatVersion: 1,
      card: c.id,
      board: reg(c.board),
      place: reg({ x: c.x, y: c.y }),
      width: reg('m'),
      state: reg(c.state ?? 'idea'),
      bin: reg('no'),
      sideworld: reg(null),
      lines: Object.fromEntries((c.to ?? []).map((to) => (typeof to === 'string' ? [to, { label: '', gone: false, at }] : [to.id, { label: to.label, gone: false, at }]))),
    });
  }
  return files;
}

/** A card's place as stored in its placing file. */
export async function storedPlace(page: Page, id: string): Promise<{ x: number; y: number } | null> {
  const files = await page.evaluate(
    (path) =>
      new Promise<string | null>((resolve, reject) => {
        const open = indexedDB.open('inkcomplete');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const req = open.result.transaction('files').objectStore('files').getAll();
          req.onsuccess = () => {
            const row = (req.result as Array<{ path: string; text: string }>).find((f) => f.path === path);
            resolve(row?.text ?? null);
            open.result.close();
          };
          req.onerror = () => reject(req.error);
        };
      }),
    `world/${id}.place.json`,
  );
  return files ? (JSON.parse(files) as { place: { v: { x: number; y: number } } }).place.v : null;
}
