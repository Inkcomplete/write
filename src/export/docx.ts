// A novel as a Word document (step 6, Task 7; plan D6; rulings F35, F50). Built by hand from the
// manuscript blocks (manuscript.ts) and zipped with fflate, which the app already uses for "Book as
// a zip file": no new dependency.
//
// The document: a title page (title, author when set); folders as Heading 1–3 (Word's own heading
// styles, so the navigation pane and a later import see the structure), Heading 1 starting on a new
// page; scenes separated by a centred `* * *`; scene titles (optional) as headings; the text in a
// manuscript style — Times New Roman 12 pt, double spacing, 1.27 cm first-line indent, none on the
// first paragraph after a heading or a break; page numbers in the header from page 2. A4 or US
// Letter.
//
// Pictures (step 7, F27): each picture used is one part, `word/media/image<n>.<ext>`, numbered in
// document order (no picture id in the file), with one image relationship and a content type for
// its extension (only those used); each use is an inline drawing in a centred paragraph, scaled
// down to the text width and height (never enlarged), with the line's description as alt text and
// its caption as a centred paragraph below.
// The optional cover is the first page, a section of its own, before the title page; page numbers
// then start at the title page. Picture bytes go in as stored, not compressed again. A book without
// pictures and without a cover gives exactly the bytes it gave before step 7.
//
// Every character of the writer's text goes in: escaped for XML, kept with xml:space="preserve",
// tabs as <w:tab/>; only characters XML 1.0 cannot carry (most control characters, lone surrogates,
// U+FFFE/U+FFFF) are removed. Right-to-left paragraphs are not marked as such (w:bidi): a known
// limit. Fonts are named, not embedded. Two exports of the same book are byte-identical: fixed
// zip times and part order, and no dates in the document properties.
//
// Open notes (step 11, D11, F25 4), only when the writer ticked `Include open notes`: each is a
// comment, `word/comments.xml` (added after the parts above, only with comments), with its content
// type and a relationship of the fixed id `rIdComments`, which no picture's `rId<n>` can be; in
// document.xml a commentRangeStart before its words and a commentRangeEnd and reference run after
// them. Only comments whose range is in the document are written, and only ranges whose comment is
// given: without comments the file is byte for byte as before.
//
// Lists, strike-through and underline (plan 2026-12-12-text-formatting, Task 5): strike-through is
// `w:strike` and underline `w:u` (single) on the run. List items are real Word list paragraphs, in
// the `ListParagraph` style (no first-line indent), with `w:numPr` (level and list instance). Only
// when a block is an item, `word/numbering.xml` (added after the parts above, before comments) holds
// two three-level definitions, bullets (`•`, `◦`, `▪`) and decimal (`%1.`, `%2.`, `%3.`), one list
// instance for every bullet list, and one for each numbered list of each scene, restarting at 1 on its
// level (`w:startOverride`), so two numbered lists that meet stay two. Its content type and a
// relationship of the fixed id `rIdNumbering` go with it, and the style is added to styles.xml. A
// paragraph right after a list has no first-line indent, as after a heading. A book without lists
// gives exactly the bytes it gave before.
import { strToU8, zipSync } from 'fflate';
import type { Block, ExportComment, Inline } from './manuscript';
import { pictureExtOf, picturePath } from '../project/paths';

/** A picture's bytes as stored (JPEG or PNG) and its size in pixels. */
export interface DocxPicture {
  bytes: Uint8Array;
  width: number;
  height: number;
}

export interface DocxOptions {
  paper: 'a4' | 'letter';
  title: string;
  author?: string;
  /**
   * The pictures that are on this device, by path (`images/<id>.<ext>`). A picture block whose
   * path is not here is left out, with its caption (the caller says so in its result line).
   */
  pictures?: ReadonlyMap<string, DocxPicture>;
  /** The cover: the first page, in a section of its own before the title page. Alt text: its description. */
  cover?: DocxPicture & { path: string; description: string };
  /** Open notes as comments (exportNotes), only when the writer asked for them. */
  comments?: readonly ExportComment[];
}

/** The parts of the package, in the order they are zipped. */
export const DOCX_PARTS = [
  '[Content_Types].xml',
  '_rels/.rels',
  'word/document.xml',
  'word/styles.xml',
  'word/settings.xml',
  'word/header1.xml',
  'word/_rels/document.xml.rels',
  'docProps/core.xml',
] as const;

/**
 * Fixed zip time (ruling F35). Zip stores local calendar fields, and fflate refuses a local year
 * before 1980, so this is 1 January 1980, 00:00 on the writer's own clock: valid in every time
 * zone, and the same bytes in every zone. Made at each export, so it follows the clock's zone then.
 */
export const zipTime = (): Date => new Date(1980, 0, 1, 0, 0, 0);

const PAPER = {
  a4: { w: 11906, h: 16838 },
  letter: { w: 12240, h: 15840 },
} as const;

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** Characters XML 1.0 can carry: lone surrogates, U+FFFE/U+FFFF and C0 controls but tab, LF, CR are removed (CR too: parsers turn it into LF). */
export function xmlSafe(text: string): string {
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000D\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
}

/** Text or attribute value, escaped (after removing what XML cannot carry). */
export function xmlEscape(text: string): string {
  return xmlSafe(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

const NONE: ReadonlySet<number> = new Set();

/** A run, with the comment ranges that start before it and end after it: only those in `written`, the comments this file holds. */
function runXml(run: Inline, written: ReadonlySet<number> = NONE): string {
  const starts = (run.startComments ?? []).filter((n) => written.has(n)).map((n) => `<w:commentRangeStart w:id="${n}"/>`).join('');
  const ends = (run.endComments ?? []).filter((n) => written.has(n)).map((n) => `<w:commentRangeEnd w:id="${n}"/><w:r><w:commentReference w:id="${n}"/></w:r>`).join('');
  return starts + textRunXml(run) + ends;
}

function textRunXml(run: Inline): string {
  const props = `${run.bold ? '<w:b/><w:bCs/>' : ''}${run.italic ? '<w:i/><w:iCs/>' : ''}${run.strike ? '<w:strike/>' : ''}${run.underline ? '<w:u w:val="single"/>' : ''}`;
  const rPr = props ? `<w:rPr>${props}</w:rPr>` : '';
  // Tabs and line ends are their own elements; the rest is text.
  const parts = xmlSafe(run.text).split(/(\t|\n)/);
  const inner = parts
    .map((p) => (p === '\t' ? '<w:tab/>' : p === '\n' ? '<w:br/>' : p ? `<w:t xml:space="preserve">${xmlEscape(p)}</w:t>` : ''))
    .join('');
  return inner ? `<w:r>${rPr}${inner}</w:r>` : '';
}

function paragraph(style: string, runs: Inline[], extra = '', written: ReadonlySet<number> = NONE): string {
  return `<w:p><w:pPr><w:pStyle w:val="${style}"/>${extra}</w:pPr>${runs.map((r) => runXml(r, written)).join('')}</w:p>`;
}

/** EMU (English Metric Units) per pixel at 96 dpi, and per twip. */
const EMU_PER_PX = 9525;
const EMU_PER_TWIP = 635;
/** The page margins, in twips (1 inch). */
const MARGIN = 1440;
/** A picture is kept one double-spaced line short of the text height, so that it fits on a page. */
const LINE = 480;

const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
const IMAGE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
const CONTENT_TYPE = { jpg: 'image/jpeg', png: 'image/png' } as const;

/** The media parts of a document: path in the book → relationship id and part name. */
interface Media {
  rel: Map<string, { rId: string; part: string; ext: 'jpg' | 'png'; picture: DocxPicture }>;
}

/**
 * The pictures used (blocks and cover) whose bytes are given, in document order (the cover first),
 * numbered from rId4 and named `word/media/image<n>.<ext>`: no picture id reaches the file.
 */
function mediaOf(blocks: readonly Block[], opts: DocxOptions): Media {
  const used = new Map<string, DocxPicture>();
  if (opts.cover) used.set(opts.cover.path, opts.cover);
  for (const b of blocks) {
    if (b.kind !== 'picture') continue;
    const path = picturePath(b.id, b.ext);
    const picture = opts.pictures?.get(path);
    if (picture && !used.has(path)) used.set(path, picture);
  }
  const rel: Media['rel'] = new Map();
  [...used].forEach(([path, picture], i) => {
    const ext = pictureExtOf(path) ?? 'jpg';
    rel.set(path, { rId: `rId${4 + i}`, part: `word/media/image${i + 1}.${ext}`, ext, picture });
  });
  return { rel };
}

/** The size in EMU: the picture's own at 96 dpi, scaled down (never up) to fit `maxW` × `maxH`. */
function extent(p: DocxPicture, maxW: number, maxH: number): { cx: number; cy: number } {
  const w = Math.max(1, p.width) * EMU_PER_PX;
  const h = Math.max(1, p.height) * EMU_PER_PX;
  const scale = Math.min(1, maxW / w, maxH / h);
  return { cx: Math.max(1, Math.round(w * scale)), cy: Math.max(1, Math.round(h * scale)) };
}

/** An inline drawing; `n` is its drawing id, unique in the document. */
function drawingXml(n: number, rId: string, size: { cx: number; cy: number }, description: string): string {
  const descr = description ? ` descr="${xmlEscape(description)}"` : '';
  const name = `Picture ${n}`;
  return (
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${size.cx}" cy="${size.cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="${n}" name="${name}"${descr}/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic><a:graphicData uri="${PIC}"><pic:pic>` +
    `<pic:nvPicPr><pic:cNvPr id="0" name="${name}"${descr}/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${size.cx}" cy="${size.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
  );
}

/** Centred, with no first-line indent: a picture's paragraph and its caption. */
const CENTRED = '<w:ind w:firstLine="0"/><w:jc w:val="center"/>';

type Para = Extract<Block, { kind: 'para' }>;

/** The list instances of a document: `w:numId` 1 for every bullet list, then one per numbered list, in document order. */
interface Numbering {
  /** The numbered lists, by `listKey`, and the level each starts on. */
  numbered: Map<string, { numId: number; level: number }>;
}

const BULLET_NUM = 1;
const listKey = (b: Para) => `${b.scene ?? ''}\u0000${b.list!.list}`;

/** The document's list instances, or null when no block is a list item (no numbering part then). */
function numberingOf(blocks: readonly Block[]): Numbering | null {
  const numbered: Numbering['numbered'] = new Map();
  let any = false;
  for (const b of blocks) {
    if (b.kind !== 'para' || !b.list) continue;
    any = true;
    if (b.list.ordered && !numbered.has(listKey(b))) numbered.set(listKey(b), { numId: BULLET_NUM + 1 + numbered.size, level: b.list.level });
  }
  return any ? { numbered } : null;
}

/** An item's numbering: its level and list instance. */
function numPr(b: Para, numbering: Numbering): string {
  const numId = b.list!.ordered ? numbering.numbered.get(listKey(b))!.numId : BULLET_NUM;
  return `<w:numPr><w:ilvl w:val="${b.list!.level}"/><w:numId w:val="${numId}"/></w:numPr>`;
}

const BULLETS = ['•', '◦', '▪'];
/** Each level half an inch further in, the number or bullet hanging a quarter inch before the text. */
const levelXml = (ilvl: number, fmt: 'bullet' | 'decimal') =>
  `<w:lvl w:ilvl="${ilvl}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${fmt === 'bullet' ? BULLETS[ilvl] : `%${ilvl + 1}.`}"/><w:lvlJc w:val="left"/>` +
  `<w:pPr><w:ind w:left="${720 * (ilvl + 1)}" w:hanging="360"/></w:pPr></w:lvl>`;
const abstractXml = (id: number, fmt: 'bullet' | 'decimal') =>
  `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${[0, 1, 2].map((l) => levelXml(l, fmt)).join('')}</w:abstractNum>`;

/** word/numbering.xml: the two definitions, the bullet instance, and one restarting instance per numbered list. */
function numberingXml(numbering: Numbering): string {
  const numbered = [...numbering.numbered.values()]
    .map(({ numId, level }) => `<w:num w:numId="${numId}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`)
    .join('');
  return `${XML_HEAD}<w:numbering xmlns:w="${W}">${abstractXml(0, 'bullet')}${abstractXml(1, 'decimal')}<w:num w:numId="${BULLET_NUM}"><w:abstractNumId w:val="0"/></w:num>${numbered}</w:numbering>`;
}

function documentXml(blocks: readonly Block[], opts: DocxOptions, media: Media, written: ReadonlySet<number>, numbering: Numbering | null): string {
  const { paper } = opts;
  const { w, h } = PAPER[paper];
  const maxW = (w - 2 * MARGIN) * EMU_PER_TWIP;
  const maxH = (h - 2 * MARGIN - LINE) * EMU_PER_TWIP;
  const pgSz = `<w:pgSz w:w="${w}" w:h="${h}"/>`;
  const pgMar = `<w:pgMar w:top="${MARGIN}" w:right="${MARGIN}" w:bottom="${MARGIN}" w:left="${MARGIN}" w:header="720" w:footer="720" w:gutter="0"/>`;
  let drawings = 0;
  const out: string[] = [];
  const cover = opts.cover && media.rel.get(opts.cover.path);
  if (opts.cover && cover) {
    // A section of its own: no header, the picture in the middle of the page.
    const sect = `<w:sectPr>${pgSz}${pgMar}<w:vAlign w:val="center"/></w:sectPr>`;
    const size = extent(opts.cover, maxW, maxH);
    out.push(`<w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/>${CENTRED}${sect}</w:pPr>${drawingXml(++drawings, cover.rId, size, opts.cover.description)}</w:p>`);
  }
  const body = out.length;
  blocks.forEach((b, i) => {
    const prev = blocks[i - 1];
    // After the title page, the next paragraph starts a page unless it is a Heading 1 (which does).
    const afterTitle = prev?.kind === 'title' && !(b.kind === 'heading' && b.depth === 1);
    const breakBefore = afterTitle ? '<w:pageBreakBefore/>' : '';
    switch (b.kind) {
      case 'title':
        out.push(paragraph('Title', [{ text: b.title }]));
        if (b.author) out.push(paragraph('Author', [{ text: b.author }]));
        break;
      case 'heading':
        // A Heading 1 that opens the document (no title page) must not leave an empty first page (F50).
        out.push(paragraph(`Heading${b.depth}`, [{ text: b.text }], b.depth === 1 && out.length === body ? '<w:pageBreakBefore w:val="0"/>' : breakBefore));
        break;
      case 'sceneTitle':
        out.push(paragraph(`Heading${b.depth}`, [{ text: b.text }], breakBefore));
        break;
      case 'break':
        out.push(paragraph('SceneBreak', [{ text: '* * *' }], breakBefore));
        break;
      case 'para':
        if (b.list && numbering) out.push(paragraph('ListParagraph', b.runs, breakBefore + numPr(b, numbering), written));
        // Right after a list, as after a heading: no first-line indent.
        else out.push(paragraph(b.first || (prev?.kind === 'para' && prev.list) ? 'FirstParagraph' : 'Normal', b.runs, breakBefore, written));
        break;
      case 'picture': {
        const m = media.rel.get(picturePath(b.id, b.ext));
        if (!m) break; // not on this device: left out, with its caption
        const keep = b.caption ? '<w:keepNext/>' : '';
        const space = `<w:spacing w:before="240" w:after="${b.caption ? 0 : 240}" w:line="240" w:lineRule="auto"/>`;
        out.push(`<w:p><w:pPr>${keep}${breakBefore}${space}${CENTRED}</w:pPr>${drawingXml(++drawings, m.rId, extent(m.picture, maxW, maxH), b.description)}</w:p>`);
        if (b.caption) out.push(`<w:p><w:pPr><w:spacing w:after="240"/>${CENTRED}</w:pPr>${runXml({ text: b.caption })}</w:p>`);
        break;
      }
    }
  });
  const sect =
    `<w:sectPr><w:headerReference w:type="default" r:id="rId3"/>` +
    pgSz +
    pgMar +
    (cover ? '<w:pgNumType w:start="1"/>' : '') +
    `<w:titlePg/></w:sectPr>`;
  const ns = drawings ? ` xmlns:wp="${WP}" xmlns:a="${A}" xmlns:pic="${PIC}"` : '';
  return `${XML_HEAD}<w:document xmlns:w="${W}" xmlns:r="${R}"${ns}><w:body>${out.join('')}${sect}</w:body></w:document>`;
}

const STYLES =
  `${XML_HEAD}<w:styles xmlns:w="${W}">` +
  `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/>` +
  `<w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:rPrDefault>` +
  `<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="480" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
  `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/>` +
  `<w:pPr><w:ind w:firstLine="720"/></w:pPr></w:style>` +
  `<w:style w:type="paragraph" w:styleId="FirstParagraph"><w:name w:val="First Paragraph"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
  `<w:pPr><w:ind w:firstLine="0"/></w:pPr></w:style>` +
  `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Author"/><w:qFormat/>` +
  `<w:pPr><w:spacing w:before="2880" w:after="480"/><w:ind w:firstLine="0"/><w:jc w:val="center"/></w:pPr>` +
  `<w:rPr><w:b/><w:bCs/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>` +
  `<w:style w:type="paragraph" w:customStyle="1" w:styleId="Author"><w:name w:val="Author"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
  `<w:pPr><w:ind w:firstLine="0"/><w:jc w:val="center"/></w:pPr></w:style>` +
  `<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="FirstParagraph"/><w:qFormat/>` +
  `<w:pPr><w:keepNext/><w:pageBreakBefore/><w:spacing w:before="1440" w:after="480"/><w:ind w:firstLine="0"/><w:jc w:val="center"/><w:outlineLvl w:val="0"/></w:pPr>` +
  `<w:rPr><w:b/><w:bCs/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>` +
  `<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="FirstParagraph"/><w:qFormat/>` +
  `<w:pPr><w:keepNext/><w:spacing w:before="480" w:after="240"/><w:ind w:firstLine="0"/><w:jc w:val="center"/><w:outlineLvl w:val="1"/></w:pPr>` +
  `<w:rPr><w:b/><w:bCs/></w:rPr></w:style>` +
  `<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="FirstParagraph"/><w:qFormat/>` +
  `<w:pPr><w:keepNext/><w:spacing w:before="240" w:after="0"/><w:ind w:firstLine="0"/><w:outlineLvl w:val="2"/></w:pPr>` +
  `<w:rPr><w:i/><w:iCs/></w:rPr></w:style>` +
  `<w:style w:type="paragraph" w:customStyle="1" w:styleId="SceneBreak"><w:name w:val="Scene Break"/><w:basedOn w:val="Normal"/><w:next w:val="FirstParagraph"/><w:qFormat/>` +
  `<w:pPr><w:keepNext/><w:ind w:firstLine="0"/><w:jc w:val="center"/></w:pPr></w:style>` +
  `<w:style w:type="paragraph" w:styleId="Header"><w:name w:val="header"/><w:basedOn w:val="Normal"/>` +
  `<w:pPr><w:spacing w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0"/><w:jc w:val="right"/></w:pPr></w:style>` +
  `</w:styles>`;

const SETTINGS =
  `${XML_HEAD}<w:settings xmlns:w="${W}"><w:defaultTabStop w:val="720"/><w:characterSpacingControl w:val="doNotCompress"/>` +
  `<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;

/** The page number, right-aligned; shown from page 2 (the section has a different first page). */
const HEADER =
  `${XML_HEAD}<w:hdr xmlns:w="${W}" xmlns:r="${R}"><w:p><w:pPr><w:pStyle w:val="Header"/></w:pPr>` +
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>` +
  `<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>2</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:hdr>`;

const CONTENT_TYPES =
  `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
  `<Default Extension="xml" ContentType="application/xml"/>` +
  `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
  `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
  `<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>` +
  `<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>` +
  `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
  `</Types>`;

const PACKAGE_RELS =
  `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
  `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
  `</Relationships>`;

const NUMBERING_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml';
const NUMBERING_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering';
/** The numbering part's relationship id: fixed, and never one a picture gets. */
export const NUMBERING_REL_ID = 'rIdNumbering';
export const NUMBERING_PART = 'word/numbering.xml';
/** The style of a list item: Normal without the first-line indent (the numbering indents the item). */
const LIST_STYLE =
  `<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/>` +
  `<w:pPr><w:ind w:firstLine="0"/></w:pPr></w:style>`;

const COMMENTS_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml';
const COMMENTS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments';
/** The comments part's relationship id: fixed, and never one a picture gets (`rId<n>`, F25 4). */
export const COMMENTS_REL_ID = 'rIdComments';
export const COMMENTS_PART = 'word/comments.xml';

const DOCUMENT_RELS =
  `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
  `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>` +
  `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>` +
  `</Relationships>`;

/** Title and author only: no created or modified date, so the same book gives the same bytes. */
function coreXml(title: string, author?: string): string {
  return (
    `${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
    `xmlns:dc="http://purl.org/dc/elements/1.1/">` +
    `<dc:title>${xmlEscape(title)}</dc:title>${author ? `<dc:creator>${xmlEscape(author)}</dc:creator>` : ''}` +
    `</cp:coreProperties>`
  );
}

/** Up to three initials of a name: `A. Writer` → `AW`. */
function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .flatMap((w) => {
      const c = Array.from(w.replace(/^[^\p{L}\p{N}]+/u, ''))[0];
      return c ? [c.toUpperCase()] : [];
    })
    .slice(0, 3)
    .join('');
}

/** A comment's date as Word writes it (whole seconds, UTC), or nothing for one that cannot be read. */
function commentDate(at: string): string {
  const t = Date.parse(at);
  return Number.isNaN(t) ? '' : ` w:date="${new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z')}"`;
}

/** word/comments.xml: each comment's paragraphs, the first holding the comment's mark. */
function commentsXml(comments: readonly ExportComment[]): string {
  const body = comments
    .map((c) => {
      const initials = initialsOf(c.author);
      const paras = (c.paragraphs.length ? c.paragraphs : ['']).map(
        (text, i) => `<w:p>${i === 0 ? '<w:r><w:annotationRef/></w:r>' : ''}${textRunXml({ text })}</w:p>`,
      );
      return `<w:comment w:id="${c.n}" w:author="${xmlEscape(c.author)}"${commentDate(c.at)}${initials ? ` w:initials="${xmlEscape(initials)}"` : ''}>${paras.join('')}</w:comment>`;
    })
    .join('');
  return `${XML_HEAD}<w:comments xmlns:w="${W}">${body}</w:comments>`;
}

/** `xml` with `entry` put before its closing tag `close`, when `wanted`; else `xml` as it is. */
function withEntry(xml: string, wanted: boolean, entry: string, close: string): string {
  if (!wanted) return xml;
  const at = xml.lastIndexOf(close);
  return xml.slice(0, at) + entry + xml.slice(at);
}

/** The content types: a default for each picture extension used, after the two there always are. */
function contentTypes(media: Media): string {
  const exts = new Set([...media.rel.values()].map((m) => m.ext));
  const defaults = (['jpg', 'png'] as const)
    .filter((e) => exts.has(e))
    .map((e) => `<Default Extension="${e}" ContentType="${CONTENT_TYPE[e]}"/>`)
    .join('');
  const at = CONTENT_TYPES.indexOf('<Override ');
  return CONTENT_TYPES.slice(0, at) + defaults + CONTENT_TYPES.slice(at);
}

/** The document's relationships: styles, settings, header, then one image relationship per media part. */
function documentRels(media: Media): string {
  const images = [...media.rel.values()]
    .map((m) => `<Relationship Id="${m.rId}" Type="${IMAGE_REL}" Target="${m.part.slice('word/'.length)}"/>`)
    .join('');
  const at = DOCUMENT_RELS.indexOf('</Relationships>');
  return DOCUMENT_RELS.slice(0, at) + images + DOCUMENT_RELS.slice(at);
}

/** The comments given whose range starts and ends in the blocks, in the order given. */
function commentsIn(blocks: readonly Block[], comments: readonly ExportComment[]): ExportComment[] {
  const starts = new Set<number>();
  const ends = new Set<number>();
  for (const b of blocks) {
    if (b.kind !== 'para') continue;
    for (const r of b.runs) {
      r.startComments?.forEach((n) => starts.add(n));
      r.endComments?.forEach((n) => ends.add(n));
    }
  }
  const seen = new Set<number>();
  return comments.filter((c) => starts.has(c.n) && ends.has(c.n) && !seen.has(c.n) && seen.add(c.n));
}

export function buildDocx(blocks: readonly Block[], opts: DocxOptions): Uint8Array {
  const media = mediaOf(blocks, opts);
  const comments = commentsIn(blocks, opts.comments ?? []);
  const numbering = numberingOf(blocks);
  const document = documentXml(blocks, opts, media, new Set(comments.map((c) => c.n)), numbering);
  const types = withEntry(contentTypes(media), !!numbering, `<Override PartName="/${NUMBERING_PART}" ContentType="${NUMBERING_TYPE}"/>`, '</Types>');
  const rels = withEntry(documentRels(media), !!numbering, `<Relationship Id="${NUMBERING_REL_ID}" Type="${NUMBERING_REL}" Target="numbering.xml"/>`, '</Relationships>');
  const parts: Record<(typeof DOCX_PARTS)[number], string> = {
    '[Content_Types].xml': withEntry(types, comments.length > 0, `<Override PartName="/${COMMENTS_PART}" ContentType="${COMMENTS_TYPE}"/>`, '</Types>'),
    '_rels/.rels': PACKAGE_RELS,
    'word/document.xml': document,
    'word/styles.xml': withEntry(STYLES, !!numbering, LIST_STYLE, '</w:styles>'),
    'word/settings.xml': SETTINGS,
    'word/header1.xml': HEADER,
    'word/_rels/document.xml.rels': withEntry(rels, comments.length > 0, `<Relationship Id="${COMMENTS_REL_ID}" Type="${COMMENTS_REL}" Target="comments.xml"/>`, '</Relationships>'),
    'docProps/core.xml': coreXml(opts.title, opts.author?.trim() || undefined),
  };
  const mtime = zipTime();
  const entries: Record<string, [Uint8Array, { mtime: Date; level?: 0 }]> = {};
  for (const name of DOCX_PARTS) entries[name] = [strToU8(parts[name]), { mtime }];
  if (numbering) entries[NUMBERING_PART] = [strToU8(numberingXml(numbering)), { mtime }];
  if (comments.length) entries[COMMENTS_PART] = [strToU8(commentsXml(comments)), { mtime }];
  // Pictures are JPEG or PNG, already compressed: stored as they are.
  for (const m of media.rel.values()) entries[m.part] = [m.picture.bytes, { mtime, level: 0 }];
  return zipSync(entries, { level: 6, mtime });
}
