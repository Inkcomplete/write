// The printed book, end to end (step 9, T6; preflight F6–F9, F12, F27, F30; T4 review I1, I2).
// The print view is opened from the Export menu; what the browser would print is the frame's own
// document (its srcdoc). A test cannot press "Save as PDF" in a print dialog, so, as F9 rules, the
// frame's document is loaded into a second page of the app's own address (so the font files
// resolve), the same faces are loaded there as the view loads before printing (printFontLoads), and
// Chromium's page.pdf({ preferCSSPageSize: true }) makes the PDF. e2e/helpers/pdf.ts reads it.
// Not tested: `Start chapters on a right-hand page` (not offered: Chromium ignores
// `break-before: right`, controller ruling); Firefox and Safari (hand checks in manual-checks.md).
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { APP_ORIGIN } from './helpers/app';
import { printFontLoads, TRIMS, type PrintSize, type PrintTypeface, type TrimId } from '../src/export/print';
import { readPdf, type PdfFacts } from './helpers/pdf';
import { binder, newBook } from './helpers/writing';

const TITLE = 'The Salt Road';
const AUTHOR = 'Ann Writer';
// No italic text anywhere (T4 review I1): the margin boxes' italic face must still reach the PDF.
const DRAFT = '# The Crossing\n\n## Dawn\n\nThe river dropped overnight.\n\n# The Bank\n\n## Ford\n\nNobody spoke.\n';

const frame = (page: Page) => page.getByTitle('Preview of the printed book');
const printButton = (page: Page) => page.getByRole('button', { name: 'Print or save as PDF' });

async function importDraft(page: Page, md: string) {
  await page.getByLabel('Import a manuscript').setInputFiles({ name: 'draft.md', mimeType: 'text/markdown', buffer: Buffer.from(md) });
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toBeVisible();
}

/** A novel with two chapters, no italic text, and an author in Book details; left on the print view. */
async function bookToPrint(page: Page) {
  await newBook(page, TITLE);
  await importDraft(page, DRAFT);
  await binder(page).getByRole('link', { name: 'Book details' }).click();
  await page.getByLabel('Author', { exact: true }).fill(AUTHOR);
  await page.getByLabel('Author', { exact: true }).blur();
  await expect(page.getByLabel('Author', { exact: true })).toHaveValue(AUTHOR);
  await page.getByRole('button', { name: 'Export (save a copy)', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Printed book (PDF)' }).click();
  await expect(page).toHaveURL(/#\/p\/[^/]+\/print$/);
  await expect(page.getByRole('region', { name: 'Printed book' })).toBeVisible();
  // The menu closed in the left column and the pane changed: the page's heading has the focus (final review m6).
  await expect(page.getByRole('heading', { level: 1, name: 'Printed book' })).toBeFocused();
  // The author reached the book: the running heads in the frame's stylesheet name them.
  await expect(frame(page)).toHaveAttribute('srcdoc', new RegExp(AUTHOR));
  await expect(printButton(page)).not.toHaveAttribute('aria-disabled', 'true');
}

/** The frame's document as a PDF, made as the browser would print it (F9). */
async function printFrame(page: Page, context: BrowserContext, typeface: PrintTypeface, sizePt: PrintSize = 11): Promise<PdfFacts> {
  await expect(printButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  const srcdoc = (await frame(page).getAttribute('srcdoc'))!;
  const paper = await context.newPage();
  try {
    await paper.goto('./');
    await paper.setContent(srcdoc);
    const text = await paper.evaluate(() => document.body.textContent ?? '');
    const loads = printFontLoads({ typeface, sizePt, title: TITLE, author: AUTHOR }, text);
    const found = await paper.evaluate(async (ls) => Promise.all(ls.map(async (l) => (await document.fonts.load(l.font, l.text)).length)), loads);
    expect(found.every((n) => n > 0)).toBe(true);
    return readPdf(await paper.pdf({ preferCSSPageSize: true }));
  } finally {
    await paper.close();
  }
}

function expectTrim(pdf: PdfFacts, trim: TrimId) {
  expect(pdf.pages.length).toBeGreaterThan(1);
  for (const p of pdf.pages) {
    // Chromium rounds a size in millimetres to whole CSS pixels: A5 comes out 420 × 594.96 pt.
    expect(Math.abs(p.width - TRIMS[trim].widthPt)).toBeLessThanOrEqual(1);
    expect(Math.abs(p.height - TRIMS[trim].heightPt)).toBeLessThanOrEqual(1);
  }
}

/** The PDF's fonts are the chosen face's, regular and italic, embedded, and nothing else. */
function expectFace(pdf: PdfFacts, prefix: string) {
  expect(pdf.allEmbedded).toBe(true);
  expect(pdf.fonts.length).toBeGreaterThan(0);
  for (const f of pdf.fonts) expect(f).toMatch(new RegExp(`^${prefix}-`));
  expect(pdf.fonts).toContain(`${prefix}-Regular`);
  expect(pdf.fonts).toContain(`${prefix}-Italic`);
}

test('the print view shows the book; its notes are what this browser’s CSS parser says it cannot print; printed contents have no links; nothing is fetched from elsewhere', async ({ page }) => {
  const elsewhere: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith(`${APP_ORIGIN}/`) && !/^(blob|data|about):/.test(r.url())) elsewhere.push(r.url());
  });
  await bookToPrint(page);
  const doc = (await frame(page).getAttribute('srcdoc'))!;
  for (const text of [TITLE, AUTHOR, 'The Crossing', 'The river dropped overnight.', 'The Bank', 'Nobody spoke.']) expect(doc).toContain(text);
  // The frame holds the book only: no app chrome, no app stylesheet, no script.
  for (const chrome of ['Printed book', 'Back to the book', 'Print or save as PDF']) expect(doc).not.toContain(chrome);
  expect(doc).not.toMatch(/<link\b|<script\b/i);
  expect(await frame(page).getAttribute('sandbox')).toBe('allow-same-origin allow-modals');

  // The same three probes printCapabilities makes, asked of this browser's parser directly.
  const caps = await page.evaluate(() => {
    const kept = (css: string) => {
      const style = document.createElement('style');
      style.textContent = css;
      document.head.append(style);
      const rules = Array.from(style.sheet?.cssRules ?? []);
      style.remove();
      return rules as (CSSRule & { style?: CSSStyleDeclaration; cssRules?: CSSRuleList })[];
    };
    return {
      size: (kept('@page { size: 5in 8in }')[0]?.style?.getPropertyValue('size') ?? '') !== '',
      leftRight: kept('@page :left { margin-left: 1in }').length > 0,
      marginBoxes: (kept('@page { @bottom-center { content: "x" } }')[0]?.cssRules?.length ?? 0) > 0,
    };
  });
  const notes = {
    marginBoxes: 'This browser cannot print page numbers or running heads. Chrome and Edge can.',
    leftRight: 'This browser gives every page the same side margins, so the inner margin is not wider.',
    size: 'This browser may not set the paper to the book’s size. Choose it yourself in the print dialog, or use Chrome or Edge.',
  } as const;
  const view = page.getByRole('region', { name: 'Printed book' });
  for (const key of Object.keys(notes) as (keyof typeof notes)[]) await expect(view.getByText(notes[key])).toHaveCount(caps[key] ? 0 : 1);
  await expect(view.getByRole('heading', { name: 'In this browser' })).toHaveCount(Object.values(caps).every(Boolean) ? 0 : 1);
  // Chromium (the browser these tests run in) can do all three.
  expect(caps).toEqual({ size: true, leftRight: true, marginBoxes: true });
  // No language chosen: the view says which language divides the words.
  await expect(view.getByText(/^No language is chosen in Book details, so words are divided as in .+\.$/)).toBeVisible();

  // Table of contents: entries, but no link that could load anything into the frame (T4 review I2).
  await view.getByLabel('Table of contents').check();
  await expect(frame(page)).toHaveAttribute('srcdoc', /class="[^"]*contents/);
  await expect(printButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  const inFrame = await frame(page).evaluate((el: HTMLIFrameElement) => {
    const d = el.contentDocument!;
    return { links: d.querySelectorAll('a, [href]').length, text: d.body.textContent ?? '' };
  });
  expect(inFrame.links).toBe(0);
  expect(inFrame.text).toContain('The Crossing');
  // A click on a contents entry leaves the frame showing the book.
  await frame(page).contentFrame().getByText('The Bank').first().click();
  await expect(frame(page).contentFrame().getByText('The river dropped overnight.')).toBeVisible();
  await expect(frame(page).contentFrame().getByText('Back to the book')).toHaveCount(0);

  // Print waits for every face the pages need, the running heads' italic included (I1), on the
  // frame's own document. (The headless browser's print() itself does nothing.)
  const loadedFaces = () =>
    frame(page).evaluate((el: HTMLIFrameElement) =>
      Array.from(el.contentDocument!.fonts)
        .filter((f) => f.status === 'loaded')
        .map((f) => `${f.family.replace(/["']/g, '')} ${f.style} ${f.weight}`),
    );
  // On screen nothing is italic (the running heads exist only on printed pages), so before Print
  // the italic face has not been fetched.
  expect(await loadedFaces()).not.toContain('Literata italic 400');
  await printButton(page).click();
  await expect.poll(loadedFaces).toEqual(expect.arrayContaining(['Literata normal 400', 'Literata italic 400']));
  await expect(view.getByText('The typeface could not be loaded. Check your connection and try again.')).toHaveCount(0);
  expect(elsewhere).toEqual([]);
});

test('the PDF has the chosen book size and only the chosen face; a book with no italic text still has page numbers and running heads; each chapter opens a new page', async ({ page, context }) => {
  test.setTimeout(90_000);
  await bookToPrint(page);

  // 5.5 × 8.5 in, Literata (the defaults).
  const first = await printFrame(page, context, 'literata');
  expectTrim(first, '5.5x8.5');
  expectFace(first, 'Literata');
  expect(first.hasLinks).toBe(false);
  // Page 1 is the title page: no number, no running head.
  expect(first.pages[0]!.lines).toEqual([TITLE, AUTHOR]);
  // Each chapter opens a page; left pages carry the author, right pages the title, all a number.
  expect(first.pages).toHaveLength(3);
  expect(first.pages[1]!.lines).toEqual([AUTHOR, '2', 'The Crossing', 'The river dropped overnight.']);
  expect(first.pages[2]!.lines).toEqual([TITLE, '3', 'The Bank', 'Nobody spoke.']);

  // A third chapter makes one page more, and it opens that page.
  await importDraft(page, '# The Ford\n\n## Night\n\nThey waited for the water to fall.\n');
  await expect(frame(page)).toHaveAttribute('srcdoc', /They waited for the water to fall\./);
  const more = await printFrame(page, context, 'literata');
  expect(more.pages).toHaveLength(first.pages.length + 1);
  expect(more.pages.at(-1)!.lines).toEqual([AUTHOR, '4', 'The Ford', 'They waited for the water to fall.']);

  // A5 in EB Garamond: another size, another face, and nothing of Literata.
  const view = page.getByRole('region', { name: 'Printed book' });
  await view.getByLabel('Book size').selectOption('a5');
  await view.getByLabel('Typeface').selectOption('eb-garamond');
  await expect(frame(page)).toHaveAttribute('srcdoc', /eb-garamond\/[\s\S]*size: 148mm 210mm/);
  const a5 = await printFrame(page, context, 'eb-garamond');
  expectTrim(a5, 'a5');
  expectFace(a5, 'EBGaramond');
  expect(a5.pages.map((p) => p.lines[0])).toEqual([TITLE, AUTHOR, TITLE, AUTHOR]);
  expect(a5.pages.slice(1).map((p) => p.lines[1])).toEqual(['2', '3', '4']);

  // The choice is this device's: it is still there after a reload.
  await page.reload();
  await expect(view.getByLabel('Book size')).toHaveValue('a5');
  await expect(view.getByLabel('Typeface')).toHaveValue('eb-garamond');
});

test('at 390 px the print view does not scroll sideways, and says a computer is better', async ({ page }) => {
  await bookToPrint(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const view = page.getByRole('region', { name: 'Printed book' });
  await expect(view.getByText('Printing a book works best on a computer.')).toBeVisible();
  await expect(frame(page)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  // The frame is drawn at the sheet's real width and scaled to fit, not cut: it is laid out wider
  // than the screen (5.5 in is 528 px, plus the ground), drawn smaller, and the sheet inside it
  // keeps its whole width, so no line of the book is cut or scrolls sideways.
  // The scale follows a measurement of the pane, which arrives a moment after the screen narrows.
  await expect.poll(async () => { const b = (await frame(page).boundingBox())!; return b.x + b.width; }).toBeLessThanOrEqual(390);
  const drawn = (await frame(page).boundingBox())!;
  expect(drawn.x).toBeGreaterThanOrEqual(0);
  const laidOut = await frame(page).evaluate((el: HTMLIFrameElement) => {
    const inner = el.contentDocument!.documentElement;
    return { width: el.offsetWidth, transform: getComputedStyle(el).transform, innerScroll: inner.scrollWidth, innerWidth: inner.clientWidth };
  });
  expect(laidOut.width).toBe(528 + 48);
  expect(laidOut.width).toBeGreaterThan(390);
  expect(drawn.width).toBeLessThan(laidOut.width);
  expect(laidOut.transform).toMatch(/^matrix\(0\.\d+, 0, 0, 0\.\d+, 0, 0\)$/);
  expect(laidOut.innerScroll).toBeLessThanOrEqual(laidOut.innerWidth);
});
