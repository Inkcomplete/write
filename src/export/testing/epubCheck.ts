// The structural checker of an e-book (step 9, preflight section H): what a valid EPUB 3 must hold
// to open in Apple Books, Kobo and through Send to Kindle, and to pass EPUBCheck, checked without a
// network or Java. Used by the unit tests of epub.ts and, with a parser handed in, by the e2e.
// It returns a list of problems (empty when the file passes), each starting with its rule:
//   H1 zip      mimetype first, stored, no extra field, exact content; no encryption, data
//               descriptors or zip64; pictures stored, every other part deflated
//   H2 container  one rootfile naming the package file, with its media type
//   H3 package  version 3.0, unique-identifier, xml:lang; identifier, title, language;
//               one dcterms:modified; refinements resolve; the identifier a UUID URN
//   H4 manifest every file in the zip (but mimetype and container.xml) listed and the reverse;
//               ids unique NCNames; media types by extension; one nav; cover-image and the
//               EPUB 2 cover meta
//   H5 spine    toc="ncx"; every idref resolves, once; every XHTML file in it; reading order
//   H6 nav      a toc nav holding one ol, every entry a link with text; a hidden landmarks nav
//               whose links carry epub:type
//   H7 ncx      dtb:uid equals the identifier; docTitle; playOrder from 1; the same entries as
//               the contents, in the same order
//   H8 xml      every XML part well-formed; XHTML namespace, lang and xml:lang equal to the
//               book's language, a title, unique ids, no named entity but the five of XML
//   H8 links    every href and src resolves to a file in the zip, a fragment to an id in it; no
//               reference to another host; every img has alt
//   I  a11y     the accessibility metadata of preflight section I
// The rules are proven to fail on broken files by epubCheck.test.ts.
import { unzipSync, strFromU8 } from 'fflate';
import { languageTag } from '../../project/details';

export interface EpubCheckOptions {
  /** Parses XML; defaults to the global DOMParser (jsdom in unit tests, the page in a browser). */
  parse?: (text: string, type: 'application/xml' | 'application/xhtml+xml') => Document;
  /** When given, the unique identifier must equal it. */
  identifier?: string;
  /** When given, dcterms:modified must equal it. */
  modified?: string;
  /** When given, a cover image must be there (true) or not (false). */
  cover?: boolean;
}

const XHTML = 'http://www.w3.org/1999/xhtml';
const OPS = 'http://www.idpf.org/2007/ops';
const OPF = 'http://www.idpf.org/2007/opf';
const DC = 'http://purl.org/dc/elements/1.1/';
const NCX = 'http://www.daisy.org/z3986/2005/ncx/';
const CONTAINER = 'urn:oasis:names:tc:opendocument:xmlns:container';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';

const MEDIA_TYPES: Record<string, string> = {
  xhtml: 'application/xhtml+xml',
  css: 'text/css',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  ncx: 'application/x-dtbncx+xml',
};
/** How a picture file of each kind begins. */
const MAGIC: Record<string, { name: string; bytes: number[] }> = {
  jpg: { name: 'JPEG', bytes: [0xff, 0xd8, 0xff] },
  jpeg: { name: 'JPEG', bytes: [0xff, 0xd8, 0xff] },
  png: { name: 'PNG', bytes: [0x89, 0x50, 0x4e, 0x47] },
};
const MIMETYPE = 'application/epub+zip';
const ID = /^[A-Za-z_][\w.-]*$/;
const UUID_URN = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MODIFIED = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;

interface ZipEntry {
  name: string;
  method: number;
  flags: number;
  extra: Uint8Array;
}

const u16 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u32 = (b: Uint8Array, at: number) => (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;

/** The central directory's entries, in order; null when there is none to read. */
function centralDirectory(b: Uint8Array): ZipEntry[] | null {
  for (let end = b.length - 22; end >= 0 && end >= b.length - 22 - 0xffff; end--) {
    if (u32(b, end) !== 0x06054b50) continue;
    const count = u16(b, end + 10);
    let at = u32(b, end + 16);
    const out: ZipEntry[] = [];
    for (let i = 0; i < count; i++) {
      if (u32(b, at) !== 0x02014b50) return null;
      const nameLength = u16(b, at + 28);
      const extraLength = u16(b, at + 30);
      const commentLength = u16(b, at + 32);
      out.push({
        flags: u16(b, at + 8),
        method: u16(b, at + 10),
        name: strFromU8(b.subarray(at + 46, at + 46 + nameLength)),
        extra: b.subarray(at + 46 + nameLength, at + 46 + nameLength + extraLength),
      });
      at += 46 + nameLength + extraLength + commentLength;
    }
    return out;
  }
  return null;
}

/** The ids of the extra fields of an entry (0x0001 is zip64). */
function extraIds(extra: Uint8Array): number[] {
  const ids: number[] = [];
  for (let at = 0; at + 4 <= extra.length; at += 4 + u16(extra, at + 2)) ids.push(u16(extra, at));
  return ids;
}

const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);

/** A relative reference resolved against the file it is in: the path in the zip and the fragment. */
function resolve(from: string, ref: string): { path: string; fragment: string | null } {
  const hash = ref.indexOf('#');
  const pathPart = hash < 0 ? ref : ref.slice(0, hash);
  const fragment = hash < 0 ? null : ref.slice(hash + 1);
  if (pathPart === '') return { path: from, fragment };
  const parts = (dirOf(from) + decodeURIComponent(pathPart)).split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (p === '..') out.pop();
    else if (p !== '.') out.push(p);
  }
  return { path: out.join('/'), fragment };
}

const extOf = (path: string) => path.slice(path.lastIndexOf('.') + 1).toLowerCase();
const all = (doc: Document | Element, ns: string, name: string) => [...doc.getElementsByTagNameNS(ns, name)];
const text = (e: Element | undefined | null) => (e?.textContent ?? '').trim();
const epubTypes = (e: Element) => (e.getAttributeNS(OPS, 'type') ?? '').split(/\s+/).filter(Boolean);

/** Where a spine item belongs in the reading order, by its file name (point 5 of section H). */
function readingRank(href: string): number {
  const name = href.slice(href.lastIndexOf('/') + 1);
  if (name === 'cover.xhtml') return 0;
  if (name === 'front-title.xhtml') return 1;
  if (name === 'front-copyright.xhtml') return 2;
  if (name === 'front-dedication.xhtml') return 3;
  if (name === 'nav.xhtml') return 4;
  if (name.startsWith('ch-')) return 5;
  if (name.startsWith('back-')) return 6;
  return -1;
}

export function checkEpub(bytes: Uint8Array, opts: EpubCheckOptions = {}): string[] {
  const problems: string[] = [];
  const say = (p: string) => problems.push(p);
  const parser = opts.parse ?? ((t: string, type: 'application/xml' | 'application/xhtml+xml') => new DOMParser().parseFromString(t, type));

  // H1: the zip itself.
  const head = (at: number, n: number) => strFromU8(bytes.subarray(at, at + n));
  if (bytes.length < 60 || u32(bytes, 0) !== 0x04034b50) say('H1 zip: the file does not start with a local file header');
  else {
    if (u16(bytes, 8) !== 0) say('H1 zip: mimetype is compressed (method is not 0)');
    if (u16(bytes, 6) !== 0) say('H1 zip: mimetype has general purpose flags set');
    if (u16(bytes, 26) !== 8 || head(30, 8) !== 'mimetype') say('H1 zip: the first entry is not mimetype');
    if (u16(bytes, 28) !== 0) say('H1 zip: mimetype has an extra field');
    // The content follows the name and the extra field, whatever their lengths.
    const at = 30 + u16(bytes, 26) + u16(bytes, 28);
    if (u32(bytes, 18) !== 20 || u32(bytes, 22) !== 20 || head(at, 20) !== MIMETYPE) say('H1 zip: mimetype does not hold exactly application/epub+zip');
    else if (head(at + 20, 2) !== 'PK') say('H1 zip: mimetype is followed by more than its content');
  }
  const entries = centralDirectory(bytes);
  if (!entries) {
    say('H1 zip: no readable central directory');
    return problems;
  }
  if (entries[0]?.name !== 'mimetype') say('H1 zip: mimetype is not the first entry of the central directory');
  for (const e of entries) {
    if (e.flags & 1) say(`H1 zip: ${e.name} is encrypted`);
    if (e.flags & 8) say(`H1 zip: ${e.name} has a data descriptor`);
    if (extraIds(e.extra).includes(1)) say(`H1 zip: ${e.name} is zip64`);
    if (e.name === 'mimetype') continue;
    const ext = extOf(e.name);
    const picture = ext === 'jpg' || ext === 'jpeg' || ext === 'png';
    if (picture && e.method !== 0) say(`H1 zip: picture ${e.name} is compressed again`);
    if (!picture && e.method !== 8) say(`H1 zip: ${e.name} is not deflated`);
  }

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch (err) {
    say(`H1 zip: cannot be unzipped (${String(err)})`);
    return problems;
  }
  const names = Object.keys(files);
  const textOf = (path: string) => strFromU8(files[path]!);

  // H8: every XML part parses.
  const docs = new Map<string, Document>();
  const parsed = (path: string): Document | null => {
    if (docs.has(path)) return docs.get(path)!;
    if (!files[path]) return null;
    const doc = parser(textOf(path), extOf(path) === 'xhtml' ? 'application/xhtml+xml' : 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) {
      say(`H8 xml: ${path} is not well-formed`);
      return null;
    }
    docs.set(path, doc);
    return doc;
  };
  for (const n of names) if (['xhtml', 'opf', 'ncx', 'xml'].includes(extOf(n))) parsed(n);
  for (const n of names) {
    if (!['xhtml', 'opf', 'ncx', 'xml'].includes(extOf(n))) continue;
    for (const m of textOf(n).matchAll(/&([^;\s&]*);/g)) {
      if (!/^(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+)$/.test(m[1]!)) say(`H8 xml: ${n} uses the named entity &${m[1]};`);
    }
  }

  // H2: the container.
  const container = parsed('META-INF/container.xml');
  let opfPath = '';
  if (!container) say('H2 container: META-INF/container.xml is missing or broken');
  else {
    const roots = all(container, CONTAINER, 'rootfile');
    if (roots.length !== 1) say(`H2 container: ${roots.length} rootfiles instead of one`);
    const root = roots[0];
    if (root) {
      opfPath = root.getAttribute('full-path') ?? '';
      if (root.getAttribute('media-type') !== 'application/oebps-package+xml') say('H2 container: the rootfile has the wrong media type');
      if (!files[opfPath]) say(`H2 container: the rootfile ${opfPath} is not in the zip`);
    }
  }
  const opf = opfPath ? parsed(opfPath) : null;
  if (!opf) {
    say('H3 package: no package file to read');
    return problems;
  }

  // H3: the package and its metadata.
  const pkg = opf.documentElement;
  if (pkg.namespaceURI !== OPF || pkg.localName !== 'package') say('H3 package: the root is not an OPF package');
  if (pkg.getAttribute('version') !== '3.0') say('H3 package: version is not 3.0');
  const pkgLang = pkg.getAttributeNS(XML_NS, 'lang');
  if (!pkgLang) say('H3 package: no xml:lang');
  else if (languageTag(pkgLang) === null) say(`H3 package: xml:lang ${pkgLang} is not a well-formed language tag`);
  const ids = new Map<string, Element>();
  for (const e of [...opf.getElementsByTagName('*')]) {
    const id = e.getAttribute('id');
    if (id === null) continue;
    if (ids.has(id)) say(`H3 package: the id ${id} is used twice`);
    ids.set(id, e);
  }
  const uidRef = pkg.getAttribute('unique-identifier') ?? '';
  const uidElement = ids.get(uidRef);
  let identifier = '';
  if (!uidElement || uidElement.namespaceURI !== DC || uidElement.localName !== 'identifier') say('H3 package: unique-identifier does not name a dc:identifier');
  else {
    identifier = text(uidElement);
    if (!UUID_URN.test(identifier)) say(`H3 package: the identifier ${identifier} is not a UUID URN`);
    if (opts.identifier !== undefined && identifier !== opts.identifier) say(`H3 package: the identifier is ${identifier}, not ${opts.identifier}`);
  }
  for (const name of ['identifier', 'title', 'language']) {
    const found = all(opf, DC, name);
    if (found.length === 0 || found.some((e) => !text(e))) say(`H3 package: dc:${name} is missing or empty`);
  }
  const language = text(all(opf, DC, 'language')[0]);
  // Every page's lang and xml:lang must equal it (H8), so this covers them too (EPUBCheck OPF-092).
  if (language && languageTag(language) === null) say(`H3 package: dc:language ${language} is not a well-formed language tag`);
  const metas = all(opf, OPF, 'meta');
  const property = (p: string) => metas.filter((m) => m.getAttribute('property') === p && !m.hasAttribute('refines'));
  const modified = property('dcterms:modified');
  if (modified.length !== 1) say(`H3 package: ${modified.length} dcterms:modified instead of one`);
  else {
    const value = text(modified[0]);
    if (!MODIFIED.test(value)) say(`H3 package: dcterms:modified ${value} is not CCYY-MM-DDThh:mm:ssZ`);
    if (opts.modified !== undefined && value !== opts.modified) say(`H3 package: dcterms:modified is ${value}, not ${opts.modified}`);
  }
  for (const m of metas) {
    const refines = m.getAttribute('refines');
    if (refines !== null && (!refines.startsWith('#') || !ids.has(refines.slice(1)))) say(`H3 package: a meta refines ${refines}, which is not there`);
  }

  // I: accessibility metadata.
  const values = (p: string) => property(`schema:${p}`).map((m) => text(m));
  const images = all(opf, OPF, 'item').filter((i) => (i.getAttribute('media-type') ?? '').startsWith('image/'));
  const modes = values('accessMode');
  if (!modes.includes('textual')) say('I a11y: no schema:accessMode textual');
  if (images.length > 0 && !modes.includes('visual')) say('I a11y: pictures but no schema:accessMode visual');
  if (images.length === 0 && modes.includes('visual')) say('I a11y: schema:accessMode visual without pictures');
  if (!values('accessModeSufficient').includes('textual')) say('I a11y: no schema:accessModeSufficient textual');
  const features = values('accessibilityFeature');
  for (const f of ['structuralNavigation', 'tableOfContents', 'readingOrder']) if (!features.includes(f)) say(`I a11y: no schema:accessibilityFeature ${f}`);
  if (images.length === 0 && features.includes('alternativeText')) say('I a11y: alternativeText without pictures');
  if (!values('accessibilityHazard').includes('none')) say('I a11y: no schema:accessibilityHazard none');
  const summary = property('schema:accessibilitySummary');
  if (summary.length !== 1 || !text(summary[0]) || !summary[0]!.getAttributeNS(XML_NS, 'lang')) say('I a11y: no accessibilitySummary with xml:lang');

  // H4: the manifest against the zip.
  const items = all(opf, OPF, 'item');
  const byId = new Map<string, { path: string; type: string; properties: string[] }>();
  const listed = new Set<string>();
  for (const item of items) {
    const id = item.getAttribute('id') ?? '';
    const href = item.getAttribute('href') ?? '';
    const type = item.getAttribute('media-type') ?? '';
    if (!ID.test(id)) say(`H4 manifest: the id "${id}" is not a valid id`);
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) say(`H4 manifest: ${href} is not a relative reference`);
    const path = resolve(opfPath, href).path;
    if (listed.has(path)) say(`H4 manifest: ${path} is listed twice`);
    listed.add(path);
    if (!files[path]) say(`H4 manifest: ${path} is listed but not in the zip`);
    const wanted = MEDIA_TYPES[extOf(path)];
    if (type !== wanted) say(`H4 manifest: ${path} has media type ${type}, not ${wanted ?? 'one this book uses'}`);
    // A picture is what its name says, by its first bytes (EPUBCheck reads them too).
    const magic = MAGIC[extOf(path)];
    const file = files[path];
    if (magic && file && !magic.bytes.every((b, i) => file[i] === b)) say(`H4 manifest: ${path} does not start as a ${magic.name} file`);
    byId.set(id, { path, type, properties: (item.getAttribute('properties') ?? '').split(/\s+/).filter(Boolean) });
  }
  for (const n of names) {
    if (n === 'mimetype' || n === 'META-INF/container.xml' || n === opfPath) continue;
    if (!listed.has(n)) say(`H4 manifest: ${n} is in the zip but not in the manifest`);
  }
  const withProperty = (p: string) => [...byId].filter(([, v]) => v.properties.includes(p));
  const navs = withProperty('nav');
  if (navs.length !== 1) say(`H4 manifest: ${navs.length} items with properties="nav" instead of one`);
  const covers = withProperty('cover-image');
  if (covers.length > 1) say('H4 manifest: more than one cover-image');
  if (opts.cover === true && covers.length === 0) say('H4 manifest: no cover-image');
  if (opts.cover === false && covers.length > 0) say('H4 manifest: a cover-image where none went in');
  const coverMeta = metas.filter((m) => m.getAttribute('name') === 'cover');
  if (covers.length === 1 && (coverMeta.length !== 1 || coverMeta[0]!.getAttribute('content') !== covers[0]![0])) say('H4 manifest: no <meta name="cover"> naming the cover image');
  if (covers.length === 0 && coverMeta.length > 0) say('H4 manifest: <meta name="cover"> without a cover image');

  // H5: the spine.
  const spine = all(opf, OPF, 'spine')[0];
  const order: string[] = [];
  if (!spine) say('H5 spine: no spine');
  else {
    const toc = byId.get(spine.getAttribute('toc') ?? '');
    if (!toc || toc.type !== MEDIA_TYPES.ncx) say('H5 spine: toc does not name the NCX');
    const seen = new Set<string>();
    let lastRank = -1;
    for (const ref of all(spine, OPF, 'itemref')) {
      const idref = ref.getAttribute('idref') ?? '';
      const item = byId.get(idref);
      if (!item) {
        say(`H5 spine: idref ${idref} is not in the manifest`);
        continue;
      }
      if (seen.has(idref)) say(`H5 spine: ${idref} is in the spine twice`);
      seen.add(idref);
      order.push(item.path);
      const rank = readingRank(item.path);
      if (rank < 0) say(`H5 spine: ${item.path} has no place in the reading order`);
      else if (rank < lastRank || (rank === lastRank && rank < 5)) say(`H5 spine: ${item.path} is out of reading order`);
      lastRank = Math.max(lastRank, rank);
    }
    for (const [id, item] of byId) if (item.type === MEDIA_TYPES.xhtml && !seen.has(id)) say(`H5 spine: ${item.path} is not in the spine`);
  }

  // H8: every content file.
  const xhtmlFiles = [...byId.values()].filter((i) => i.type === MEDIA_TYPES.xhtml).map((i) => i.path);
  const idsIn = (path: string): Set<string> => new Set([...(docs.get(path)?.getElementsByTagName('*') ?? [])].map((e) => e.getAttribute('id')).filter((v): v is string => v !== null));
  const checkLink = (from: string, ref: string, what: string) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(ref)) {
      say(`H8 links: ${from} refers to another place: ${ref}`);
      return;
    }
    const { path, fragment } = resolve(from, ref);
    if (!files[path]) say(`H8 links: ${what} ${ref} in ${from} is not in the zip`);
    else if (fragment !== null && !idsIn(path).has(fragment)) say(`H8 links: ${ref} in ${from} names no id there`);
  };
  for (const path of xhtmlFiles) {
    const doc = docs.get(path);
    if (!doc) continue;
    const html = doc.documentElement;
    if (html.namespaceURI !== XHTML || html.localName !== 'html') say(`H8 xml: ${path} has no XHTML html root`);
    if (html.getAttribute('lang') !== language || html.getAttributeNS(XML_NS, 'lang') !== language) say(`H8 xml: ${path} has lang and xml:lang other than ${language}`);
    if (!text(all(doc, XHTML, 'title')[0])) say(`H8 xml: ${path} has no title`);
    const seen = new Set<string>();
    for (const e of [...doc.getElementsByTagName('*')]) {
      const id = e.getAttribute('id');
      if (id !== null) {
        if (seen.has(id)) say(`H8 xml: ${path} uses the id ${id} twice`);
        seen.add(id);
      }
      for (const attr of [...e.attributes]) {
        if (attr.name === 'xmlns' || attr.prefix === 'xmlns') continue;
        if (/^\s*https?:/i.test(attr.value)) say(`H8 links: ${path} refers to another host: ${attr.value}`);
      }
    }
    for (const img of all(doc, XHTML, 'img')) {
      if (!img.hasAttribute('alt')) say(`H8 links: an img in ${path} has no alt`);
      checkLink(path, img.getAttribute('src') ?? '', 'picture');
    }
    for (const a of all(doc, XHTML, 'a')) checkLink(path, a.getAttribute('href') ?? '', 'link');
    for (const link of all(doc, XHTML, 'link')) checkLink(path, link.getAttribute('href') ?? '', 'stylesheet');
  }
  for (const n of names) if (extOf(n) === 'css' && /url\(\s*['"]?\s*https?:/i.test(textOf(n))) say(`H8 links: ${n} refers to another host`);

  // H6: the navigation document.
  const navPath = navs[0]?.[1].path;
  const nav = navPath ? docs.get(navPath) : undefined;
  const tocEntries: { label: string; target: string }[] = [];
  if (!nav || !navPath) say('H6 nav: no navigation document to read');
  else {
    const navs = all(nav, XHTML, 'nav');
    const tocs = navs.filter((n) => epubTypes(n).includes('toc'));
    if (tocs.length !== 1) say(`H6 nav: ${tocs.length} toc navs instead of one`);
    const toc = tocs[0];
    if (toc) {
      const lists = [...toc.children].filter((c) => c.localName === 'ol');
      if (lists.length !== 1) say('H6 nav: the toc nav does not hold exactly one ol');
      const walk = (ol: Element) => {
        const lis = [...ol.children].filter((c) => c.localName === 'li');
        if (lis.length === 0) say('H6 nav: an empty list in the contents');
        for (const li of lis) {
          const a = [...li.children].find((c) => c.localName === 'a');
          if (!a || !text(a) || !a.getAttribute('href')) say('H6 nav: a contents entry without a link with text');
          else tocEntries.push({ label: text(a), target: resolve(navPath, a.getAttribute('href')!).path });
          for (const sub of [...li.children].filter((c) => c.localName === 'ol')) walk(sub);
        }
      };
      if (lists[0]) walk(lists[0]);
    }
    const landmarks = navs.filter((n) => epubTypes(n).includes('landmarks'));
    if (landmarks.length !== 1) say('H6 nav: no landmarks nav');
    else {
      if (!landmarks[0]!.hasAttribute('hidden')) say('H6 nav: the landmarks nav is not hidden');
      const links = all(landmarks[0]!, XHTML, 'a');
      if (links.length === 0) say('H6 nav: the landmarks nav is empty');
      for (const a of links) if (epubTypes(a).length === 0 || !text(a)) say('H6 nav: a landmark without epub:type or text');
    }
    // The contents follow the reading order.
    const positions = tocEntries.map((e) => order.indexOf(e.target));
    if (positions.some((p, i) => p < 0 || (i > 0 && p < positions[i - 1]!))) say('H6 nav: the contents are not in reading order');
  }

  // H7: the NCX.
  const ncxItem = [...byId.values()].find((i) => i.type === MEDIA_TYPES.ncx);
  const ncx = ncxItem ? docs.get(ncxItem.path) : undefined;
  if (!ncx || !ncxItem) say('H7 ncx: no NCX to read');
  else {
    const uid = all(ncx, NCX, 'meta').find((m) => m.getAttribute('name') === 'dtb:uid');
    if (!uid || uid.getAttribute('content') !== identifier) say('H7 ncx: dtb:uid is not the identifier');
    if (!text(all(ncx, NCX, 'docTitle')[0])) say('H7 ncx: no docTitle');
    const points = all(ncx, NCX, 'navPoint');
    const entries = points.map((p) => {
      const label = [...p.children].find((c) => c.localName === 'navLabel');
      const content = [...p.children].find((c) => c.localName === 'content');
      return { label: text(label), target: resolve(ncxItem.path, content?.getAttribute('src') ?? '').path, src: content?.getAttribute('src') ?? '', playOrder: p.getAttribute('playOrder') };
    });
    entries.forEach((e, i) => {
      if (e.playOrder !== String(i + 1)) say(`H7 ncx: playOrder ${e.playOrder} where ${i + 1} belongs`);
      if (!e.label) say('H7 ncx: an entry without a label');
      checkLink(ncxItem.path, e.src, 'entry');
    });
    const same = entries.length === tocEntries.length && entries.every((e, i) => e.label === tocEntries[i]!.label && e.target === tocEntries[i]!.target);
    if (!same) say('H7 ncx: the entries differ from the contents');
  }
  return problems;
}
