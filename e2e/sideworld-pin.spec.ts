// The Sideworld row menu end to end (brief: sideworld-menu): Pin open over the text while typing,
// dragging the panel and finding it where it was left after a reload, Open, Unpin; Rename… and Move to
// trash from the menu; the same pin in a screenplay. The pointer stays off the storage cards.
import { expect, test, type Page } from '@playwright/test';
import { binder, itemLink, newBook, waitStored } from './helpers/writing';

async function addEntry(page: Page, type: string, title: string) {
  await page.getByRole('button', { name: 'Add to story bible' }).click();
  await page.getByRole('button', { name: type, exact: true }).click();
  await expect(page.getByLabel('Title', { exact: true })).toBeFocused();
  await page.keyboard.type(title);
  await page.getByLabel('Entry text').click();
  await page.keyboard.type(`${title} keeps the lamp.`);
  await expect(itemLink(page, title)).toBeVisible();
  await waitStored(page, `${title} keeps the lamp.`, 'bible/');
}

async function menuItem(page: Page, entry: string, item: string) {
  await binder(page).getByRole('button', { name: `Actions for ${entry}` }).click();
  await binder(page).getByRole('group', { name: `Actions for ${entry}` }).getByRole('button', { name: item, exact: true }).click();
}

test.use({ viewport: { width: 1280, height: 800 } });

test('pin an entry, type beside it, drag it, reload; Open and Unpin; rename and trash from the menu', async ({ page }) => {
  await newBook(page, 'The Salt Road');
  await addEntry(page, 'Character', 'Mara');
  await addEntry(page, 'Place', 'The Keep');
  await page.getByRole('button', { name: 'Add scene' }).click();
  const text = page.getByLabel('Scene text');
  await expect(text).toBeVisible();

  await menuItem(page, 'Mara', 'Pin open');
  const pinned = page.getByRole('dialog', { name: 'Pinned: Mara' });
  await expect(pinned).toBeVisible();
  await expect(pinned).toContainText('Mara keeps the lamp.');
  await expect(pinned).not.toHaveAttribute('aria-modal', /.*/);

  // The text behind takes typing while the panel is open.
  await text.click();
  await page.keyboard.type('Low water.');
  await expect(text).toContainText('Low water.');
  await waitStored(page, 'Low water.');

  // Dragged by its header; after a reload it is where it was left.
  const head = pinned.locator('.pin-head');
  const box = (await head.boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 170, box.y + box.height / 2 + 120, { steps: 8 });
  await page.mouse.up();
  // The panel's edge is 1 px outside its header.
  const moved = { x: Math.round(box.x - 1 - 200), y: Math.round(box.y - 1 + 120) };
  const place = async () => {
    const b = (await pinned.boundingBox())!;
    return { x: Math.round(b.x), y: Math.round(b.y) };
  };
  await expect.poll(place).toEqual(moved);
  await page.reload();
  await expect(pinned).toBeVisible();
  await expect.poll(place).toEqual(moved);

  // Resized by its corner: the size is kept. A shorter window squeezes it, and it grows back after.
  const height = async () => Math.round((await pinned.boundingBox())!.height);
  const corner = (await pinned.boundingBox())!;
  await page.mouse.move(corner.x + corner.width - 3, corner.y + corner.height - 3);
  await page.mouse.down();
  await page.mouse.move(corner.x + corner.width + 57, corner.y + corner.height + 37, { steps: 6 });
  await page.mouse.up();
  const grown = Math.round(corner.height + 40);
  await expect.poll(height).toBe(grown);
  await expect
    .poll(() => page.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('inkcomplete.pins.'))?.[1] ?? ''))
    .toContain(`"h":${grown}`);
  await page.setViewportSize({ width: 1280, height: 300 });
  await expect.poll(height).toBeLessThan(grown);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(height).toBe(grown);

  // Open goes to the entry; the pin stays.
  await pinned.getByRole('button', { name: 'Open' }).click();
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Mara');
  await expect(pinned).toBeVisible();
  // A rename shows in the panel without pinning again.
  await page.getByLabel('Title', { exact: true }).fill('Mara Venn');
  await expect(page.getByRole('dialog', { name: 'Pinned: Mara Venn' })).toBeVisible();
  await page.getByRole('dialog', { name: 'Pinned: Mara Venn' }).getByRole('button', { name: 'Unpin' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Rename… from the menu.
  await menuItem(page, 'The Keep', 'Rename…');
  const field = binder(page).getByRole('textbox', { name: 'Entry title' });
  await expect(field).toBeFocused();
  await field.fill('The Old Keep');
  await page.keyboard.press('Enter');
  await expect(itemLink(page, 'The Old Keep')).toBeVisible();
  await expect(binder(page).getByRole('button', { name: 'Actions for The Old Keep' })).toBeFocused();
  await waitStored(page, 'title: The Old Keep', 'bible/');

  // Move to trash from the menu, for an entry that is not open: the open entry stays.
  await menuItem(page, 'The Old Keep', 'Move to trash');
  await page.getByRole('dialog', { name: 'Move “The Old Keep” to the trash?' }).getByRole('button', { name: 'Move to trash' }).click();
  await expect(itemLink(page, 'The Old Keep')).toHaveCount(0);
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Mara Venn');
  await binder(page).getByRole('link', { name: /^Trash( · \d+)?$/ }).click();
  await expect(page.getByRole('region', { name: 'Trash', exact: true }).getByText('The Old Keep', { exact: true })).toBeVisible();
});

test('the same pin in a screenplay', async ({ page }) => {
  await newBook(page, 'Harbour Lights', 'screenplay');
  await addEntry(page, 'Character', 'Mara');
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  const text = page.getByLabel('Scene text');
  await expect(text).toBeVisible();
  await menuItem(page, 'Mara', 'Pin open');
  const pinned = page.getByRole('dialog', { name: 'Pinned: Mara' });
  await expect(pinned).toContainText('Mara keeps the lamp.');
  await text.click();
  await page.keyboard.type('INT. DOCK - NIGHT');
  await expect(text).toContainText('INT. DOCK - NIGHT');
  await expect(pinned).toBeVisible();
  // Moved from the keyboard: Move and the arrow keys, 16 px a press.
  const before = (await pinned.boundingBox())!;
  await pinned.getByRole('button', { name: 'Move the pinned entry Mara' }).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect.poll(async () => Math.round((await pinned.boundingBox())!.y)).toBe(Math.round(before.y) + 32);
  // Escape sends focus back to the text; the panel stays.
  await page.keyboard.press('Escape');
  await expect(text).toBeFocused();
  await expect(pinned).toBeVisible();
});
