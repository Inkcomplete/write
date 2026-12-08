// The e-book, end to end (step 9, T6; preflight F11, F13, F20, F23, F31, F38, sections H and I).
// A novel with two chapters, a described picture with a caption, a picture marked as decoration and
// a cover is exported from the Export menu. The downloaded file itself is checked against section H:
// the zip's first entry; the container; the package's metadata, manifest and spine; the contents'
// links; every XML part parsed by this browser's own DOMParser (and the whole file run through the
// structural checker of src/export/testing/epubCheck.ts, with jsdom as its parser). Two exports are
// byte for byte equal, the book's stored rows do not change, and no request leaves the app's origin.
// The dialog's checklist says what is missing before the details are filled in, and what is there
// after. A screenplay's Export menu is as it was.
import { expect, test, type Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkEpub } from '../src/export/testing/epubCheck';
import { binder, itemLink, newBook } from './helpers/writing';

const FIXTURE = fileURLToPath(new URL('fixtures/pictures/camera-gps.jpg', import.meta.url));
const TITLE = 'The Salt Road';

/** Every row of the book database, as text: an export must leave it exactly as it was. */
function bookRows(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('inkcomplete');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const out: Record<string, unknown> = {};
    for (const name of Array.from(db.objectStoreNames)) {
      out[name] = await new Promise<unknown[]>((resolve, reject) => {
        const r = db.transaction(name).objectStore(name).getAll();
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    }
    db.close();
    return JSON.stringify(out);
  });
}

/** Every picture's bytes in this browser's picture database, by path. */
async function storedPictures(page: Page): Promise<Map<string, Buffer>> {
  const rows = await page.evaluate(
    () =>
      new Promise<{ path: string; b64: string }[]>((resolve, reject) => {
        const open = indexedDB.open('inkcomplete-pictures');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const req = open.result.transaction('pictureBytes').objectStore('pictureBytes').getAll();
          req.onsuccess = () =>
            resolve(
              (req.result as { path: string; bytes: Uint8Array }[]).map(({ path, bytes }) => {
                let s = '';
                for (const b of bytes) s += String.fromCharCode(b);
                return { path, b64: btoa(s) };
              }),
            );
        };
      }),
  );
  return new Map(rows.map((r) => [r.path, Buffer.from(r.b64, 'base64')]));
}

async function insertPicture(page: Page, how: { description: string; caption?: string } | 'decoration') {
  await page.getByRole('button', { name: 'Insert picture' }).click();
  const dialog = page.getByRole('dialog', { name: 'Insert a picture' });
  await dialog.getByLabel('Choose a file').setInputFiles(FIXTURE);
  await expect(dialog.locator('img.picture-preview')).toBeVisible();
  if (how === 'decoration') await dialog.getByLabel('This picture is decoration only').check();
  else {
    await dialog.getByLabel('Describe the picture').fill(how.description);
    if (how.caption) await dialog.getByLabel('Caption (optional)').fill(how.caption);
  }
  await dialog.getByRole('button', { name: 'Insert' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel('Scene text')).toBeFocused();
}

const checklist = (page: Page) => page.getByRole('dialog', { name: 'Export as an e-book' }).getByRole('list', { name: 'Before you publish' }).getByRole('listitem');

async function openEbookDialog(page: Page) {
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'E-book (.epub)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export as an e-book' });
  await expect(dialog).toBeVisible();
  return dialog;
}

let downloads = 0;
async function exportEbook(page: Page) {
  const dialog = await openEbookDialog(page);
  await expect(dialog.getByLabel('Include the cover')).toBeChecked();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export' }).click();
  const d = await download;
  const file = test.info().outputPath(`${++downloads}-${d.suggestedFilename()}`);
  await d.saveAs(file);
  await expect(dialog).toBeHidden();
  return { name: d.suggestedFilename(), bytes: new Uint8Array(readFileSync(file)) };
}

/** The identifier F5 rules: SHA-256 of `inkcomplete:<book id>`, 16 bytes, version 8, variant 10. */
function expectedIdentifier(bookId: string): string {
  const h = createHash('sha256').update(`inkcomplete:${bookId}`).digest().subarray(0, 16);
  h[6] = (h[6]! & 0x0f) | 0x80;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.toString('hex');
  return `urn:uuid:${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** What this browser's own XML parser reads in every XML part of the e-book. */
interface Parsed {
  path: string;
  error: boolean;
  root: string;
  lang: string | null;
  xmlLang: string | null;
  ids: string[];
  refs: string[];
  imgs: { src: string; alt: string | null; role: string | null }[];
  captions: string[];
  text: string;
}

function parseInPage(page: Page, parts: Record<string, string>): Promise<Parsed[]> {
  return page.evaluate((all) => {
    const XML_NS = 'http://www.w3.org/XML/1998/namespace';
    return Object.entries(all).map(([path, text]) => {
      const doc = new DOMParser().parseFromString(text, path.endsWith('.xhtml') ? 'application/xhtml+xml' : 'application/xml');
      const els = Array.from(doc.getElementsByTagName('*'));
      return {
        path,
        error: doc.getElementsByTagName('parsererror').length > 0,
        root: doc.documentElement.localName,
        lang: doc.documentElement.getAttribute('lang'),
        xmlLang: doc.documentElement.getAttributeNS(XML_NS, 'lang'),
        ids: els.map((e) => e.getAttribute('id')).filter((v): v is string => v !== null),
        refs: path.endsWith('.xhtml') ? els.flatMap((e) => ['href', 'src'].map((a) => e.getAttribute(a)).filter((v): v is string => v !== null)) : [],
        imgs: els.filter((e) => e.localName === 'img').map((e) => ({ src: e.getAttribute('src')!, alt: e.getAttribute('alt'), role: e.getAttribute('role') })),
        captions: els.filter((e) => e.localName === 'figcaption').map((e) => e.textContent ?? ''),
        text: doc.documentElement.textContent ?? '',
      };
    });
  }, parts);
}

/** The package document's facts, read by this browser's parser. */
function readPackage(page: Page, opf: string) {
  return page.evaluate((text) => {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const DC = 'http://purl.org/dc/elements/1.1/';
    const pkg = doc.documentElement;
    const dc = (name: string) => Array.from(doc.getElementsByTagNameNS(DC, name)).map((e) => ({ id: e.getAttribute('id'), text: e.textContent ?? '' }));
    const metas = Array.from(doc.getElementsByTagName('meta'));
    return {
      version: pkg.getAttribute('version'),
      uniqueIdentifier: pkg.getAttribute('unique-identifier'),
      xmlLang: pkg.getAttributeNS('http://www.w3.org/XML/1998/namespace', 'lang'),
      identifiers: dc('identifier'),
      titles: dc('title'),
      creators: dc('creator').map((c) => c.text),
      languages: dc('language').map((c) => c.text),
      rights: dc('rights').map((c) => c.text),
      publishers: dc('publisher').map((c) => c.text),
      modified: metas.filter((m) => m.getAttribute('property') === 'dcterms:modified').map((m) => m.textContent ?? ''),
      coverMeta: metas.find((m) => m.getAttribute('name') === 'cover')?.getAttribute('content') ?? null,
      items: Array.from(doc.getElementsByTagName('item')).map((i) => ({
        id: i.getAttribute('id')!,
        href: i.getAttribute('href')!,
        mediaType: i.getAttribute('media-type')!,
        properties: i.getAttribute('properties'),
      })),
      spineToc: doc.getElementsByTagName('spine')[0]?.getAttribute('toc') ?? null,
      spine: Array.from(doc.getElementsByTagName('itemref')).map((r) => r.getAttribute('idref')!),
    };
  }, opf);
}

test('a novel’s e-book: the checklist says what is missing, then the downloaded file is a valid EPUB with the picture, its description and the cover; two exports are equal; nothing stored changes; nothing leaves the device', async ({ page }) => {
  test.setTimeout(90_000);
  await newBook(page, TITLE);
  await page.getByLabel('Import a manuscript').setInputFiles({
    name: 'draft.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# The Crossing\n\n## Dawn\n\nThe river *dropped* overnight.\n\n# The Bank\n\n## Ford\n\nNobody spoke.\n'),
  });
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toHaveText(/^Imported 2 chapters, 2 scenes/);
  // A described picture with a caption, and one marked as decoration, at the end of Dawn.
  await itemLink(page, 'Dawn').click();
  await page.getByLabel('Scene text').click();
  await page.keyboard.press('Control+End');
  await insertPicture(page, { description: 'A heron on the weir', caption: 'At dawn' });
  await insertPicture(page, 'decoration');
  await expect(page.locator('.manuscript figure.picture')).toHaveCount(2);
  await expect(page.locator('.topbar-status')).toHaveText('Saved on this device');

  // The novel's Export menu.
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Word document (.docx)', 'Markdown (.md)', 'E-book (.epub)', 'Printed book (PDF)', 'Book as a zip file']);
  await page.keyboard.press('Escape');

  // Nothing filled in yet: the checklist says so.
  let dialog = await openEbookDialog(page);
  await expect(dialog.getByText('For e-readers, phones and e-book shops. The reader chooses the typeface and size. Note pages, notes, the story bible and the trash are left out.')).toBeVisible();
  await expect(dialog.getByText('Amazon Kindle accepts EPUB files when you upload a book for sale. To read it on your own Kindle, use Send to Kindle.')).toBeVisible();
  await expect(checklist(page)).toHaveText([
    'No author yet.',
    /^No language chosen\. This export will say .+\.$/,
    'No copyright notice yet.',
    'No cover yet. Choose one with the cover button in the left column.',
    '1 picture is marked as decoration only. A screen reader will skip it.',
  ]);
  await expect(dialog.getByLabel('Include the cover')).toHaveCount(0);
  // Its link goes to Book details and closes the dialog.
  await dialog.getByRole('link', { name: 'Open Book details' }).click();
  await expect(dialog).toBeHidden();
  const details = page.getByRole('region', { name: 'Book details' });
  await expect(details).toBeVisible();
  await details.getByLabel('Subtitle').fill('A river story');
  await details.getByLabel('Author', { exact: true }).fill('Ann Writer');
  await details.getByLabel('Language', { exact: true }).selectOption('en-GB');
  await details.getByRole('button', { name: 'Use the usual wording' }).click();
  await details.getByLabel('Publisher').fill('Salt Press');
  await details.getByLabel('ISBN').fill('978-0-306-40615-7');
  await details.getByLabel('ISBN').blur();
  await expect.poll(async () => (await bookRows(page)).includes('978-0-306-40615-7')).toBe(true);
  // The described picture becomes the cover.
  await binder(page).getByRole('link', { name: /^Pictures/ }).click();
  const main = page.locator('main.editor-pane');
  await main.getByRole('button', { name: 'Actions for A heron on the weir' }).click();
  await main.getByRole('button', { name: 'Use as cover' }).click();
  await expect(binder(page).getByRole('button', { name: `Cover of ${TITLE}. Change the cover` }).locator('img')).toHaveAttribute('src', /^blob:/);
  await itemLink(page, 'Dawn').click();
  await expect(page.locator('.topbar-status')).toHaveText('Saved on this device');

  dialog = await openEbookDialog(page);
  await expect(checklist(page)).toHaveText(['Author: Ann Writer', 'Language: English (United Kingdom)', 'Copyright notice', 'Cover', '1 picture is marked as decoration only. A screen reader will skip it.']);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  const projectId = /#\/p\/([^/]+)/.exec(page.url())![1]!;
  const pictures = await storedPictures(page);
  const before = await bookRows(page);
  const elsewhere: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith('http://localhost:4173/') && !/^(blob|data):/.test(r.url())) elsewhere.push(r.url());
  });

  const first = await exportEbook(page);
  expect(first.name).toBe(`${TITLE}.epub`);
  await expect(page.getByText(`Exported 6 words to ${TITLE}.epub.`)).toBeVisible();
  const second = await exportEbook(page);
  // Same book, same choices: the same bytes.
  expect(Buffer.from(second.bytes).equals(Buffer.from(first.bytes))).toBe(true);
  // An export reads; it never writes (constraint 1), and nothing left this device (constraint 2).
  expect(await bookRows(page)).toBe(before);
  expect(elsewhere).toEqual([]);

  const bytes = first.bytes;
  const latin1 = (from: number, n: number) => Buffer.from(bytes.subarray(from, from + n)).toString('latin1');
  const u16 = (at: number) => bytes[at]! | (bytes[at + 1]! << 8);
  // H1: the first entry is `mimetype`, stored (method 0), no extra field, exactly the 20 bytes.
  expect(latin1(0, 4)).toBe('PK\x03\x04');
  expect(u16(8)).toBe(0);
  expect(u16(26)).toBe(8);
  expect(u16(28)).toBe(0);
  expect(latin1(30, 8)).toBe('mimetype');
  expect(latin1(38, 20)).toBe('application/epub+zip');
  expect(latin1(58, 2)).toBe('PK');

  const files = unzipSync(bytes);
  const names = Object.keys(files);
  expect(names[0]).toBe('mimetype');
  const text = (path: string) => strFromU8(files[path]!);
  const xmlParts = Object.fromEntries(names.filter((n) => /\.(xhtml|opf|ncx|xml)$/.test(n)).map((n) => [n, text(n)]));

  // H8: every XML part is well-formed to this browser's own parser.
  const parsed = await parseInPage(page, xmlParts);
  expect(parsed.filter((p) => p.error).map((p) => p.path)).toEqual([]);
  const byPath = new Map(parsed.map((p) => [p.path, p]));

  // H2: the container names the package document.
  const container = text('META-INF/container.xml');
  expect(container.match(/<rootfile\b/g)).toHaveLength(1);
  expect(container).toMatch(/<rootfile full-path="OEBPS\/content\.opf" media-type="application\/oebps-package\+xml"\s*\/>/);

  // H3: the package document's metadata.
  const opf = await readPackage(page, text('OEBPS/content.opf'));
  expect(opf.version).toBe('3.0');
  expect(opf.xmlLang).toBe('en-GB');
  const mainId = opf.identifiers.find((i) => i.id === opf.uniqueIdentifier);
  expect(mainId?.text).toBe(expectedIdentifier(projectId));
  expect(opf.identifiers.map((i) => i.text)).toContain('urn:isbn:9780306406157');
  expect(opf.titles.map((t) => t.text)).toEqual([TITLE, 'A river story']);
  expect(opf.creators).toEqual(['Ann Writer']);
  expect(opf.languages).toEqual(['en-GB']);
  expect(opf.publishers).toEqual(['Salt Press']);
  expect(opf.rights).toEqual([expect.stringMatching(/^© \d{4} Ann Writer\. All rights reserved\.$/)]);
  expect(opf.modified).toHaveLength(1);
  expect(opf.modified[0]).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);

  // H4: the manifest lists every file but mimetype, container.xml and itself, and nothing else.
  expect(new Set(opf.items.map((i) => `OEBPS/${i.href}`))).toEqual(new Set(names.filter((n) => !['mimetype', 'META-INF/container.xml', 'OEBPS/content.opf'].includes(n))));
  expect(new Set(opf.items.map((i) => i.id)).size).toBe(opf.items.length);
  for (const i of opf.items) {
    expect(i.id).toMatch(/^[A-Za-z_][\w.-]*$/);
    const ext = i.href.split('.').pop()!;
    expect(i.mediaType).toBe({ xhtml: 'application/xhtml+xml', css: 'text/css', jpg: 'image/jpeg', png: 'image/png', ncx: 'application/x-dtbncx+xml' }[ext]);
  }
  expect(opf.items.filter((i) => i.properties?.split(' ').includes('nav'))).toHaveLength(1);
  const covers = opf.items.filter((i) => i.properties?.split(' ').includes('cover-image'));
  expect(covers).toHaveLength(1);
  expect(opf.coverMeta).toBe(covers[0]!.id);

  // H5: the spine, every idref an item, in reading order.
  expect(opf.spineToc).toBe('ncx');
  const itemById = new Map(opf.items.map((i) => [i.id, i]));
  const spine = opf.spine.map((id) => itemById.get(id)?.href);
  expect(spine.every(Boolean)).toBe(true);
  expect(spine.slice(0, 4)).toEqual(['cover.xhtml', 'front-title.xhtml', 'front-copyright.xhtml', 'nav.xhtml']);
  expect(spine.slice(4).every((h) => /^ch-.+\.xhtml$/.test(h!))).toBe(true);
  expect(spine).toHaveLength(6);

  // H6 and links: every href and src in every content file resolves to a file, a fragment to an id there.
  for (const p of parsed.filter((x) => x.path.endsWith('.xhtml'))) {
    expect(p.root).toBe('html');
    expect([p.lang, p.xmlLang]).toEqual(['en-GB', 'en-GB']);
    for (const ref of p.refs) {
      expect(ref).not.toMatch(/^[a-z]+:/i);
      const [file, fragment] = ref.split('#');
      const target = file ? `OEBPS/${file}` : p.path;
      expect(names, `${p.path} → ${ref}`).toContain(target);
      if (fragment) expect(byPath.get(target)!.ids, `${p.path} → ${ref}`).toContain(fragment);
    }
    for (const img of p.imgs) expect(img.alt, `${p.path} ${img.src}`).not.toBeNull();
  }
  const nav = text('OEBPS/nav.xhtml');
  const tocLinks = [.../<nav[^>]*epub:type="toc"[\s\S]*?<\/nav>/.exec(nav)![0].matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]);
  expect(tocLinks.map(([, label]) => label)).toEqual(['The Crossing', 'The Bank']);
  expect(tocLinks.map(([href]) => `OEBPS/${href}`)).toEqual(spine.slice(4).map((h) => `OEBPS/${h}`));

  // The picture is in the file, its description as alt text and its caption under it; the bytes
  // are the stored picture's. The decoration has an empty alt and is presentation only.
  const chapter = byPath.get(`OEBPS/${spine[4]}`)!;
  expect(chapter.text).toContain('The river dropped overnight.');
  const described = chapter.imgs.filter((i) => i.alt === 'A heron on the weir');
  expect(described).toHaveLength(1);
  expect(chapter.captions).toEqual(['At dawn']);
  expect(chapter.imgs.filter((i) => i.alt === '' && i.role === 'presentation')).toHaveLength(1);
  const coverPath = [...pictures.keys()].find((p) => described[0]!.src === `images/${p.split('/').pop()}`)!;
  expect(coverPath).toBeTruthy();
  expect(Buffer.from(files[`OEBPS/${described[0]!.src}`]!).equals(pictures.get(coverPath)!)).toBe(true);
  // The cover: the same picture, one file, first in the book, with the description as its alt.
  expect(covers[0]!.href).toBe(described[0]!.src);
  expect(byPath.get('OEBPS/cover.xhtml')!.imgs).toEqual([{ src: covers[0]!.href, alt: 'A heron on the weir', role: null }]);
  // Pictures are JPEG or PNG by their bytes as well as their names (T3 review m5).
  for (const i of opf.items.filter((x) => x.mediaType.startsWith('image/'))) {
    const head = [...files[`OEBPS/${i.href}`]!.subarray(0, 4)];
    expect(i.mediaType === 'image/jpeg' ? head.slice(0, 3) : head).toEqual(i.mediaType === 'image/jpeg' ? [0xff, 0xd8, 0xff] : [0x89, 0x50, 0x4e, 0x47]);
  }
  // No font file inside the e-book (owner rule).
  expect(names.filter((n) => /\.(woff2?|ttf|otf)$/i.test(n))).toEqual([]);

  // The whole of section H once more, by the structural checker the unit tests use, with jsdom as
  // its XML parser (the one the unit tests use too).
  const { JSDOM } = (await import('jsdom' as string)) as { JSDOM: new (html: string) => { window: { DOMParser: typeof DOMParser } } };
  const { DOMParser: NodeParser } = new JSDOM('').window;
  expect(checkEpub(bytes, { parse: (t, type) => new NodeParser().parseFromString(t, type), identifier: expectedIdentifier(projectId), cover: true })).toEqual([]);
});

test('a screenplay’s Export menu lists PDF, Final Draft, Fountain and the zip only', async ({ page }) => {
  await newBook(page, 'Harbour Lights', 'screenplay');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['PDF', 'Final Draft (.fdx)', 'Fountain (.fountain)', 'Book as a zip file']);
});
