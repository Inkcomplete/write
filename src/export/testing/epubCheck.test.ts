// The checker of preflight section H, on a small hand-made e-book: it passes the good file, and
// every rule fails on a file broken in that one way (so the checker cannot pass vacuously).
import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { checkEpub } from './epubCheck';

const ID = 'urn:uuid:12345678-1234-8234-9234-123456789abc';
const MODIFIED = '2026-12-08T10:11:12Z';
const XHTML_HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en-GB" xml:lang="en-GB">';
const page = (title: string, body: string) => `${XHTML_HEAD}<head><title>${title}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body>${body}</body></html>`;

const OPF = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="en-GB">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="book-id">${ID}</dc:identifier>
<dc:title id="title">The Salt Road</dc:title>
<meta refines="#title" property="title-type">main</meta>
<dc:language>en-GB</dc:language>
<meta property="dcterms:modified">${MODIFIED}</meta>
<meta name="cover" content="img-cover"/>
<meta property="schema:accessMode">textual</meta>
<meta property="schema:accessMode">visual</meta>
<meta property="schema:accessModeSufficient">textual</meta>
<meta property="schema:accessibilityFeature">structuralNavigation</meta>
<meta property="schema:accessibilityFeature">tableOfContents</meta>
<meta property="schema:accessibilityFeature">readingOrder</meta>
<meta property="schema:accessibilityFeature">alternativeText</meta>
<meta property="schema:accessibilityHazard">none</meta>
<meta property="schema:accessibilitySummary" xml:lang="en">A summary.</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
<item id="css" href="style.css" media-type="text/css"/>
<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>
<item id="front-title" href="front-title.xhtml" media-type="application/xhtml+xml"/>
<item id="ch-a" href="ch-a.xhtml" media-type="application/xhtml+xml"/>
<item id="ch-b" href="ch-b.xhtml" media-type="application/xhtml+xml"/>
<item id="img-cover" href="images/cover.jpg" media-type="image/jpeg" properties="cover-image"/>
<item id="img-pic" href="images/pic.png" media-type="image/png"/>
</manifest>
<spine toc="ncx">
<itemref idref="cover"/>
<itemref idref="front-title"/>
<itemref idref="nav"/>
<itemref idref="ch-a"/>
<itemref idref="ch-b"/>
</spine>
</package>
`;

const NAV = page(
  'Contents',
  '<nav epub:type="toc" id="toc"><h1>Contents</h1><ol><li><a href="ch-a.xhtml">One</a><ol><li><a href="ch-b.xhtml#ch-b">Two</a></li></ol></li></ol></nav>' +
    '<nav epub:type="landmarks" hidden=""><ol><li><a epub:type="cover" href="cover.xhtml">Cover</a></li><li><a epub:type="bodymatter" href="ch-a.xhtml">Start of the book</a></li></ol></nav>',
);

const NCX = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="en-GB">
<head><meta name="dtb:uid" content="${ID}"/><meta name="dtb:depth" content="2"/></head>
<docTitle><text>The Salt Road</text></docTitle>
<navMap>
<navPoint id="np-1" playOrder="1"><navLabel><text>One</text></navLabel><content src="ch-a.xhtml"/>
<navPoint id="np-2" playOrder="2"><navLabel><text>Two</text></navLabel><content src="ch-b.xhtml#ch-b"/></navPoint>
</navPoint>
</navMap>
</ncx>
`;

const CONTAINER = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>
`;

const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 5, 6, 7, 8]);

type Files = Record<string, string | Uint8Array>;

function goodFiles(): Files {
  return {
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': CONTAINER,
    'OEBPS/content.opf': OPF,
    'OEBPS/nav.xhtml': NAV,
    'OEBPS/toc.ncx': NCX,
    'OEBPS/style.css': 'p { margin: 0; }\n',
    'OEBPS/cover.xhtml': page('The Salt Road', '<section epub:type="cover"><img src="images/cover.jpg" alt="Cover of The Salt Road"/></section>'),
    'OEBPS/front-title.xhtml': page('The Salt Road', '<section id="front-title"><h1>The Salt Road</h1></section>'),
    'OEBPS/ch-a.xhtml': page('One', '<section id="ch-a"><h1>One</h1><p>The river dropped.</p><figure><img src="images/pic.png" alt="A heron"/></figure></section>'),
    'OEBPS/ch-b.xhtml': page('Two', '<section id="ch-b"><h1>Two</h1><p>Nobody spoke. <a href="ch-a.xhtml#ch-a">Back</a></p></section>'),
    'OEBPS/images/cover.jpg': JPG,
    'OEBPS/images/pic.png': PNG,
  };
}

/** Zips as an e-book should be: mimetype first and stored, pictures stored, the rest deflated; `stored` and `deflated` override. */
function zip(files: Files, over: { stored?: string[]; deflated?: string[] } = {}): Uint8Array {
  const mtime = new Date(1980, 0, 1);
  const entries: Record<string, [Uint8Array, { level: 0 | 6; mtime: Date }]> = {};
  for (const [name, value] of Object.entries(files)) {
    const bytes = typeof value === 'string' ? strToU8(value) : value;
    let level: 0 | 6 = name === 'mimetype' || /\.(jpg|png)$/.test(name) ? 0 : 6;
    if (over.stored?.includes(name)) level = 0;
    if (over.deflated?.includes(name)) level = 6;
    entries[name] = [bytes, { level, mtime }];
  }
  return zipSync(entries, { mtime });
}

/** The good files with one file changed by `edit`. */
function broken(name: string, edit: (text: string) => string): Files {
  const files = goodFiles();
  files[name] = edit(files[name] as string);
  return files;
}

const OPTS = { identifier: ID, modified: MODIFIED, cover: true };
const problems = (files: Files, over?: Parameters<typeof zip>[1], opts: Parameters<typeof checkEpub>[1] = OPTS) => checkEpub(zip(files, over), opts);

describe('checkEpub', () => {
  it('passes the good file', () => {
    expect(problems(goodFiles())).toEqual([]);
  });

  const cases: [string, () => string[], RegExp][] = [
    // H1
    ['mimetype compressed', () => problems(goodFiles(), { deflated: ['mimetype'] }), /^H1 zip: mimetype is compressed/],
    [
      'mimetype not first',
      () => {
        const { mimetype, ...rest } = goodFiles();
        return problems({ ...rest, mimetype: mimetype! });
      },
      /^H1 zip: the first entry is not mimetype/,
    ],
    ['mimetype with a line end', () => problems({ ...goodFiles(), mimetype: 'application/epub+zip\n' }), /^H1 zip: mimetype does not hold exactly/],
    ['a text part stored', () => problems(goodFiles(), { stored: ['OEBPS/ch-a.xhtml'] }), /^H1 zip: OEBPS\/ch-a.xhtml is not deflated/],
    ['a picture compressed again', () => problems(goodFiles(), { deflated: ['OEBPS/images/pic.png'] }), /^H1 zip: picture OEBPS\/images\/pic.png is compressed again/],
    ['not a zip', () => checkEpub(strToU8('not a zip at all, just some text that is long enough to read'), OPTS), /^H1 zip: the file does not start/],
    // T3 review m4, m5: rules that had never been shown to fail, and two the checker lacked.
    ['two rootfiles', () => problems(broken('META-INF/container.xml', (t) => t.replace('</rootfiles>', '<rootfile full-path="OEBPS/other.opf" media-type="application/oebps-package+xml"/></rootfiles>'))), /^H2 container: 2 rootfiles instead of one/],
    ['a language that is not well-formed', () => problems(broken('OEBPS/content.opf', (t) => t.replace('<dc:language>en-GB</dc:language>', '<dc:language>en-12</dc:language>'))), /^H3 package: dc:language en-12 is not a well-formed language tag/],
    ['a package xml:lang that is not well-formed', () => problems(broken('OEBPS/content.opf', (t) => t.replace('unique-identifier="book-id" xml:lang="en-GB"', 'unique-identifier="book-id" xml:lang="en_GB"'))), /^H3 package: xml:lang en_GB is not a well-formed language tag/],
    ['no accessModeSufficient', () => problems(broken('OEBPS/content.opf', (t) => t.replace('<meta property="schema:accessModeSufficient">textual</meta>', ''))), /^I a11y: no schema:accessModeSufficient textual/],
    ['no structuralNavigation feature', () => problems(broken('OEBPS/content.opf', (t) => t.replace('>structuralNavigation<', '>index<'))), /^I a11y: no schema:accessibilityFeature structuralNavigation/],
    ['no tableOfContents feature', () => problems(broken('OEBPS/content.opf', (t) => t.replace('>tableOfContents<', '>index<'))), /^I a11y: no schema:accessibilityFeature tableOfContents/],
    ['a manifest href with a scheme', () => problems(broken('OEBPS/content.opf', (t) => t.replace('href="style.css"', 'href="https://example.org/style.css"'))), /^H4 manifest: https:\/\/example.org\/style.css is not a relative reference/],
    ['a file listed twice', () => problems(broken('OEBPS/content.opf', (t) => t.replace('<item id="css"', '<item id="css2" href="style.css" media-type="text/css"/>\n<item id="css"'))), /^H4 manifest: OEBPS\/style.css is listed twice/],
    ['two cover images', () => problems(broken('OEBPS/content.opf', (t) => t.replace('href="images/pic.png" media-type="image/png"', 'href="images/pic.png" media-type="image/png" properties="cover-image"'))), /^H4 manifest: more than one cover-image/],
    ['no cover image where one went in', () => problems(broken('OEBPS/content.opf', (t) => t.replace(' properties="cover-image"', '').replace('<meta name="cover" content="img-cover"/>', ''))), /^H4 manifest: no cover-image/],
    ['the EPUB 2 cover meta without a cover image', () => checkEpub(zip(broken('OEBPS/content.opf', (t) => t.replace(' properties="cover-image"', ''))), { ...OPTS, cover: false }), /^H4 manifest: <meta name="cover"> without a cover image/],
    ['a picture that is not the JPEG its name says', () => problems({ ...goodFiles(), 'OEBPS/images/cover.jpg': PNG }), /^H4 manifest: OEBPS\/images\/cover.jpg does not start as a JPEG file/],
    ['a picture that is not the PNG its name says', () => problems({ ...goodFiles(), 'OEBPS/images/pic.png': strToU8('<html>not a picture</html>') }), /^H4 manifest: OEBPS\/images\/pic.png does not start as a PNG file/],
    ['a toc nav with two lists', () => problems(broken('OEBPS/nav.xhtml', (t) => t.replace('</ol></nav><nav', '</ol><ol><li><a href="ch-a.xhtml">Again</a></li></ol></nav><nav'))), /^H6 nav: the toc nav does not hold exactly one ol/],
    ['no landmarks nav', () => problems(broken('OEBPS/nav.xhtml', (t) => t.replace('epub:type="landmarks"', 'epub:type="lot"'))), /^H6 nav: no landmarks nav/],
    ['an empty landmarks nav', () => problems(broken('OEBPS/nav.xhtml', (t) => t.replace(/<nav epub:type="landmarks" hidden=""><ol>.*<\/ol><\/nav>/, '<nav epub:type="landmarks" hidden=""><ol></ol></nav>'))), /^H6 nav: the landmarks nav is empty/],
    // H2
    ['container names a missing file', () => problems(broken('META-INF/container.xml', (t) => t.replace('OEBPS/content.opf', 'OEBPS/package.opf'))), /^H2 container: the rootfile OEBPS\/package.opf is not in the zip/],
    ['container with the wrong media type', () => problems(broken('META-INF/container.xml', (t) => t.replace('oebps-package+xml', 'xml'))), /^H2 container: the rootfile has the wrong media type/],
    // H3
    ['package version 2.0', () => problems(broken('OEBPS/content.opf', (t) => t.replace('version="3.0"', 'version="2.0"'))), /^H3 package: version is not 3.0/],
    ['package without xml:lang', () => problems(broken('OEBPS/content.opf', (t) => t.replace(' xml:lang="en-GB">\n<metadata', '>\n<metadata'))), /^H3 package: no xml:lang/],
    ['unique-identifier naming nothing', () => problems(broken('OEBPS/content.opf', (t) => t.replace('unique-identifier="book-id"', 'unique-identifier="other"'))), /^H3 package: unique-identifier does not name/],
    ['an identifier that is not a UUID', () => problems(broken('OEBPS/content.opf', (t) => t.replace(ID, 'urn:uuid:abcdefghijkl'))), /^H3 package: the identifier urn:uuid:abcdefghijkl is not a UUID URN/],
    ['another identifier than expected', () => checkEpub(zip(goodFiles()), { ...OPTS, identifier: 'urn:uuid:00000000-0000-8000-8000-000000000000' }), /^H3 package: the identifier is/],
    ['no title', () => problems(broken('OEBPS/content.opf', (t) => t.replace('<dc:title id="title">The Salt Road</dc:title>', '<dc:title id="title"> </dc:title>'))), /^H3 package: dc:title is missing or empty/],
    ['no language', () => problems(broken('OEBPS/content.opf', (t) => t.replace('<dc:language>en-GB</dc:language>', ''))), /^H3 package: dc:language is missing or empty/],
    ['two dcterms:modified', () => problems(broken('OEBPS/content.opf', (t) => t.replace('<meta name="cover"', `<meta property="dcterms:modified">${MODIFIED}</meta><meta name="cover"`))), /^H3 package: 2 dcterms:modified instead of one/],
    ['dcterms:modified with milliseconds', () => problems(broken('OEBPS/content.opf', (t) => t.replace(MODIFIED, '2026-12-08T10:11:12.000Z'))), /^H3 package: dcterms:modified .* is not CCYY-MM-DDThh:mm:ssZ/],
    ['another modified time than expected', () => checkEpub(zip(goodFiles()), { ...OPTS, modified: '2026-12-08T10:11:13Z' }), /^H3 package: dcterms:modified is/],
    ['a refinement of nothing', () => problems(broken('OEBPS/content.opf', (t) => t.replace('refines="#title"', 'refines="#subtitle"'))), /^H3 package: a meta refines #subtitle/],
    // I
    ['no accessMode textual', () => problems(broken('OEBPS/content.opf', (t) => t.replace('<meta property="schema:accessMode">textual</meta>', ''))), /^I a11y: no schema:accessMode textual/],
    ['pictures without accessMode visual', () => problems(broken('OEBPS/content.opf', (t) => t.replace('<meta property="schema:accessMode">visual</meta>', ''))), /^I a11y: pictures but no schema:accessMode visual/],
    ['no readingOrder feature', () => problems(broken('OEBPS/content.opf', (t) => t.replace('>readingOrder<', '>printPageNumbers<'))), /^I a11y: no schema:accessibilityFeature readingOrder/],
    ['no hazard', () => problems(broken('OEBPS/content.opf', (t) => t.replace('<meta property="schema:accessibilityHazard">none</meta>', ''))), /^I a11y: no schema:accessibilityHazard none/],
    ['a summary without its language', () => problems(broken('OEBPS/content.opf', (t) => t.replace(' xml:lang="en">A summary', '>A summary'))), /^I a11y: no accessibilitySummary with xml:lang/],
    // H4
    ['a file missing from the manifest', () => problems(broken('OEBPS/content.opf', (t) => t.replace('<item id="css" href="style.css" media-type="text/css"/>', ''))), /^H4 manifest: OEBPS\/style.css is in the zip but not in the manifest/],
    [
      'a manifest item missing from the zip',
      () => {
        const files = goodFiles();
        delete files['OEBPS/style.css'];
        return problems(files);
      },
      /^H4 manifest: OEBPS\/style.css is listed but not in the zip/,
    ],
    ['a wrong media type', () => problems(broken('OEBPS/content.opf', (t) => t.replace('href="images/pic.png" media-type="image/png"', 'href="images/pic.png" media-type="image/jpeg"'))), /^H4 manifest: OEBPS\/images\/pic.png has media type image\/jpeg/],
    ['an id that is not an NCName', () => problems(broken('OEBPS/content.opf', (t) => t.replace(/"ch-b"/g, '"1 b"'))), /^H4 manifest: the id "1 b" is not a valid id/],
    ['two nav items', () => problems(broken('OEBPS/content.opf', (t) => t.replace('href="ch-b.xhtml" media-type="application/xhtml+xml"', 'href="ch-b.xhtml" media-type="application/xhtml+xml" properties="nav"'))), /^H4 manifest: 2 items with properties="nav"/],
    ['a cover image without the EPUB 2 cover meta', () => problems(broken('OEBPS/content.opf', (t) => t.replace('<meta name="cover" content="img-cover"/>', ''))), /^H4 manifest: no <meta name="cover">/],
    ['a cover image where none went in', () => checkEpub(zip(goodFiles()), { ...OPTS, cover: false }), /^H4 manifest: a cover-image where none went in/],
    // H5
    ['a spine idref changed', () => problems(broken('OEBPS/content.opf', (t) => t.replace('<itemref idref="ch-b"/>', '<itemref idref="ch-c"/>'))), /^H5 spine: idref ch-c is not in the manifest/],
    ['the spine out of reading order', () => problems(broken('OEBPS/content.opf', (t) => t.replace('<itemref idref="front-title"/>\n<itemref idref="nav"/>', '<itemref idref="nav"/>\n<itemref idref="front-title"/>'))), /^H5 spine: OEBPS\/front-title.xhtml is out of reading order/],
    ['a page left out of the spine', () => problems(broken('OEBPS/content.opf', (t) => t.replace('<itemref idref="ch-b"/>', ''))), /^H5 spine: OEBPS\/ch-b.xhtml is not in the spine/],
    ['a page twice in the spine', () => problems(broken('OEBPS/content.opf', (t) => t.replace('<itemref idref="ch-b"/>', '<itemref idref="ch-b"/><itemref idref="ch-b"/>'))), /^H5 spine: ch-b is in the spine twice/],
    ['a spine without toc', () => problems(broken('OEBPS/content.opf', (t) => t.replace('<spine toc="ncx">', '<spine>'))), /^H5 spine: toc does not name the NCX/],
    // H8 xml
    ['a page that is not well-formed', () => problems(broken('OEBPS/ch-a.xhtml', (t) => t.replace('<p>The river dropped.</p>', '<p>The river dropped.</b>'))), /^H8 xml: OEBPS\/ch-a.xhtml is not well-formed/],
    ['a named entity', () => problems(broken('OEBPS/ch-a.xhtml', (t) => t.replace('The river', 'The&nbsp;river'))), /^H8 xml: OEBPS\/ch-a.xhtml uses the named entity &nbsp;/],
    ['a page in another language', () => problems(broken('OEBPS/ch-a.xhtml', (t) => t.replace('xml:lang="en-GB"', 'xml:lang="sv"'))), /^H8 xml: OEBPS\/ch-a.xhtml has lang and xml:lang other than en-GB/],
    ['a page without a title', () => problems(broken('OEBPS/ch-a.xhtml', (t) => t.replace('<title>One</title>', '<title></title>'))), /^H8 xml: OEBPS\/ch-a.xhtml has no title/],
    ['an id twice in a page', () => problems(broken('OEBPS/ch-a.xhtml', (t) => t.replace('<h1>One</h1>', '<h1 id="ch-a">One</h1>'))), /^H8 xml: OEBPS\/ch-a.xhtml uses the id ch-a twice/],
    ['a page without the XHTML namespace', () => problems(broken('OEBPS/ch-a.xhtml', (t) => t.replace('xmlns="http://www.w3.org/1999/xhtml" ', ''))), /^H8 xml: OEBPS\/ch-a.xhtml has no XHTML html root/],
    // H8 links
    ['a picture without alt', () => problems(broken('OEBPS/ch-a.xhtml', (t) => t.replace(' alt="A heron"', ''))), /^H8 links: an img in OEBPS\/ch-a.xhtml has no alt/],
    ['a link to a file not in the zip', () => problems(broken('OEBPS/ch-b.xhtml', (t) => t.replace('href="ch-a.xhtml#ch-a"', 'href="ch-z.xhtml"'))), /^H8 links: link ch-z.xhtml in OEBPS\/ch-b.xhtml is not in the zip/],
    ['a link to an id not there', () => problems(broken('OEBPS/ch-b.xhtml', (t) => t.replace('href="ch-a.xhtml#ch-a"', 'href="ch-a.xhtml#nowhere"'))), /^H8 links: ch-a.xhtml#nowhere in OEBPS\/ch-b.xhtml names no id there/],
    ['a picture from another host', () => problems(broken('OEBPS/ch-a.xhtml', (t) => t.replace('src="images/pic.png"', 'src="https://example.org/pic.png"'))), /^H8 links: OEBPS\/ch-a.xhtml refers to another host/],
    ['a stylesheet loading from another host', () => problems({ ...goodFiles(), 'OEBPS/style.css': 'body { background: url(https://example.org/x.png); }' }), /^H8 links: OEBPS\/style.css refers to another host/],
    // H6
    ['a contents entry without text', () => problems(broken('OEBPS/nav.xhtml', (t) => t.replace('>Two</a>', '></a>'))), /^H6 nav: a contents entry without a link with text/],
    ['no toc nav', () => problems(broken('OEBPS/nav.xhtml', (t) => t.replace('epub:type="toc"', 'epub:type="other"'))), /^H6 nav: 0 toc navs instead of one/],
    ['a landmarks nav that shows', () => problems(broken('OEBPS/nav.xhtml', (t) => t.replace(' hidden=""', ''))), /^H6 nav: the landmarks nav is not hidden/],
    ['a landmark without epub:type', () => problems(broken('OEBPS/nav.xhtml', (t) => t.replace('epub:type="bodymatter" ', ''))), /^H6 nav: a landmark without epub:type/],
    [
      'contents out of reading order',
      () => {
        const files = broken('OEBPS/nav.xhtml', (t) => t.replace('<li><a href="ch-a.xhtml">One</a><ol><li><a href="ch-b.xhtml#ch-b">Two</a></li></ol></li>', '<li><a href="ch-b.xhtml#ch-b">Two</a></li><li><a href="ch-a.xhtml">One</a></li>'));
        return problems(files);
      },
      /^H6 nav: the contents are not in reading order/,
    ],
    // H7
    ['an NCX uid other than the identifier', () => problems(broken('OEBPS/toc.ncx', (t) => t.replace(`content="${ID}"`, 'content="urn:uuid:other"'))), /^H7 ncx: dtb:uid is not the identifier/],
    ['an NCX label other than the contents', () => problems(broken('OEBPS/toc.ncx', (t) => t.replace('<text>Two</text>', '<text>Second</text>'))), /^H7 ncx: the entries differ from the contents/],
    ['an NCX playOrder gap', () => problems(broken('OEBPS/toc.ncx', (t) => t.replace('playOrder="2"', 'playOrder="3"'))), /^H7 ncx: playOrder 3 where 2 belongs/],
    ['an NCX without docTitle', () => problems(broken('OEBPS/toc.ncx', (t) => t.replace('<docTitle><text>The Salt Road</text></docTitle>', ''))), /^H7 ncx: no docTitle/],
    ['an NCX entry pointing nowhere', () => problems(broken('OEBPS/toc.ncx', (t) => t.replace('src="ch-b.xhtml#ch-b"', 'src="ch-b.xhtml#gone"'))), /^H8 links: ch-b.xhtml#gone in OEBPS\/toc.ncx names no id there/],
  ];

  for (const [name, run, expected] of cases) {
    it(`fails: ${name}`, () => {
      const found = run();
      expect(found.some((p) => expected.test(p)), found.join('\n')).toBe(true);
    });
  }

  it('fails: mimetype with an extra field, and says only that (T3 review m4)', () => {
    const mtime = new Date(1980, 0, 1);
    const entries: Record<string, [Uint8Array, { level: 0 | 6; mtime: Date; extra?: Record<number, Uint8Array> }]> = {};
    for (const [name, value] of Object.entries(goodFiles())) {
      const bytes = typeof value === 'string' ? strToU8(value) : value;
      entries[name] = [bytes, { level: name === 'mimetype' || /\.(jpg|png)$/.test(name) ? 0 : 6, mtime, ...(name === 'mimetype' ? { extra: { 0x7075: Uint8Array.from([1, 2, 3, 4]) } } : {}) }];
    }
    const found = checkEpub(zipSync(entries, { mtime }), OPTS);
    expect(found).toEqual(['H1 zip: mimetype has an extra field']);
  });

  it('takes another parser (for the e2e)', () => {
    let calls = 0;
    const parse = (text: string, type: 'application/xml' | 'application/xhtml+xml') => {
      calls++;
      return new DOMParser().parseFromString(text, type);
    };
    expect(checkEpub(zip(goodFiles()), { ...OPTS, parse })).toEqual([]);
    expect(calls).toBeGreaterThan(5);
  });
});
