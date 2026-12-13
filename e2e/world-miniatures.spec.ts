// The column of board miniatures (like slides) on Rule the World's Board: three boards drawn as
// miniatures with their cards; the third dragged above the first with the mouse, the new order kept
// over a reload; Move down from a board's ⋯ menu with the keyboard; and on a phone no column, the
// board list working as before.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { openWorld, seedWorld, showBoard, worldFiles } from './helpers/world';

const MAGIC = 'aaaaaaaaaaa1';
const PLACES = 'aaaaaaaaaaa2';
const PEOPLE = 'aaaaaaaaaaa3';
const id = (n: number) => `c${String(n).padStart(11, '0')}`;

async function seedThree(page: Page) {
  await seedWorld(
    page,
    'Salt Road',
    worldFiles(
      [
        { id: MAGIC, name: 'Magic' },
        { id: PLACES, name: 'Places' },
        { id: PEOPLE, name: 'People' },
      ],
      [
        { id: id(1), title: 'Devourers', board: MAGIC, x: 80, y: 80, state: 'settled', to: [id(2)] },
        { id: id(2), title: 'Salt', board: MAGIC, x: 500, y: 300, state: 'question' },
        { id: id(3), title: 'Iron', board: MAGIC, x: 80, y: 500 },
        { id: id(4), title: 'Harbour', board: PLACES, x: 80, y: 80 },
        { id: id(5), title: 'Ama', board: PEOPLE, x: 80, y: 80 },
        { id: id(6), title: 'Tomas', board: PEOPLE, x: 400, y: 80 },
      ],
    ),
  );
  await openWorld(page);
  await showBoard(page, 'Magic');
}

const column = (page: Page) => page.locator('nav.world-minis');
const minis = (page: Page) => column(page).locator('.world-mini-button');
const mini = (page: Page, name: string) => column(page).getByRole('button', { name, exact: true });

async function middle(target: Locator) {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test('three boards as miniatures; the third dragged above the first, kept over a reload', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedThree(page);
  await expect(minis(page)).toHaveText(['Magic', 'Places', 'People']);
  await expect(mini(page, 'Magic')).toHaveAttribute('aria-current', 'true');
  // No tabs while the column shows.
  await expect(page.locator('.world-board-list')).toHaveCount(0);
  await expect(mini(page, 'Magic').locator('svg [data-mini-card]')).toHaveCount(3);
  await expect(mini(page, 'Magic').locator('svg .world-mini-line')).toHaveCount(1);
  await expect(mini(page, 'Places').locator('svg [data-mini-card]')).toHaveCount(1);
  await expect(mini(page, 'People').locator('svg [data-mini-card]')).toHaveCount(2);

  // A press opens a board.
  await mini(page, 'Places').click();
  await expect(page.getByRole('region', { name: 'Board Places' })).toBeVisible();
  await expect(mini(page, 'Places')).toHaveAttribute('aria-current', 'true');

  // Drag People above Magic.
  const from = await middle(mini(page, 'People').locator('.world-mini-frame'));
  const to = await middle(mini(page, 'Magic').locator('.world-mini-frame'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y - 10, { steps: 3 });
  await page.mouse.move(to.x, to.y - 20, { steps: 12 });
  await expect(column(page).locator('.world-mini-item.drop-before')).toHaveCount(1);
  await page.mouse.up();
  await expect(minis(page)).toHaveText(['People', 'Magic', 'Places']);
  await expect(page.locator('.world-said p')).toHaveText('Moved the board “People” to place 1 of 3.');
  // The drag did not open the board.
  await expect(page.getByRole('region', { name: 'Board Places' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { level: 2, name: 'Rule the World world building' })).toBeVisible();
  await expect(minis(page)).toHaveText(['People', 'Magic', 'Places']);
});

test('Move down from a board’s ⋯ menu with the keyboard; focus stays on its ⋯ button; Undo puts it back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedThree(page);
  const menu = column(page).getByRole('button', { name: 'Menu for the board “Magic”' });
  await menu.focus();
  await page.keyboard.press('Enter');
  const down = column(page).getByRole('button', { name: 'Move down' });
  await expect(down).toBeVisible();
  await down.focus();
  await page.keyboard.press('Enter');
  await expect(minis(page)).toHaveText(['Places', 'Magic', 'People']);
  await expect(page.locator('.world-said p')).toHaveText('Moved the board “Magic” to place 2 of 3.');
  await expect(menu).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(minis(page)).toHaveText(['Magic', 'Places', 'People']);
  // Hide boards brings the tabs back, in the same order; Show boards brings the column back.
  await column(page).getByRole('button', { name: 'Hide boards' }).click();
  await expect(column(page)).toHaveCount(0);
  const tabs = page.getByRole('navigation', { name: 'Boards' });
  await expect(tabs.locator('.world-board-button')).toHaveText(['Magic', 'Places', 'People']);
  await tabs.getByRole('button', { name: 'Show boards' }).click();
  await expect(minis(page)).toHaveCount(3);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });

  test('there is no column, and the board list works as before', async ({ page }) => {
    await seedThree(page);
    await expect(page.getByRole('region', { name: 'Board Magic' })).toBeVisible();
    await expect(column(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Show boards' })).toHaveCount(0);
    const select = page.getByRole('navigation', { name: 'Boards' }).getByRole('combobox', { name: 'Board' });
    await select.selectOption({ label: 'People' });
    await expect(page.getByRole('region', { name: 'Board People' })).toBeVisible();
  });
});
