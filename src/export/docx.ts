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
// Every character of the writer's text goes in: escaped for XML, kept with xml:space="preserve",
// tabs as <w:tab/>; only characters XML 1.0 cannot carry (most control characters, lone surrogates,
// U+FFFE/U+FFFF) are removed. Right-to-left paragraphs are not marked as such (w:bidi): a known
// limit. Fonts are named, not embedded. Two exports of the same book are byte-identical: fixed
// zip times and part order, and no dates in the document properties.
import { strToU8, zipSync } from 'fflate';
import type { Block, Inline } from './manuscript';

export interface DocxOptions {
  paper: 'a4' | 'letter';
  title: string;
  author?: string;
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
const zipTime = () => new Date(1980, 0, 1, 0, 0, 0);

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

function runXml(run: Inline): string {
  const props = `${run.bold ? '<w:b/><w:bCs/>' : ''}${run.italic ? '<w:i/><w:iCs/>' : ''}`;
  const rPr = props ? `<w:rPr>${props}</w:rPr>` : '';
  // Tabs and line ends are their own elements; the rest is text.
  const parts = xmlSafe(run.text).split(/(\t|\n)/);
  const inner = parts
    .map((p) => (p === '\t' ? '<w:tab/>' : p === '\n' ? '<w:br/>' : p ? `<w:t xml:space="preserve">${xmlEscape(p)}</w:t>` : ''))
    .join('');
  return inner ? `<w:r>${rPr}${inner}</w:r>` : '';
}

function paragraph(style: string, runs: Inline[], extra = ''): string {
  return `<w:p><w:pPr><w:pStyle w:val="${style}"/>${extra}</w:pPr>${runs.map(runXml).join('')}</w:p>`;
}

function documentXml(blocks: readonly Block[], paper: DocxOptions['paper']): string {
  const out: string[] = [];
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
        out.push(paragraph(`Heading${b.depth}`, [{ text: b.text }], b.depth === 1 && out.length === 0 ? '<w:pageBreakBefore w:val="0"/>' : breakBefore));
        break;
      case 'sceneTitle':
        out.push(paragraph(`Heading${b.depth}`, [{ text: b.text }], breakBefore));
        break;
      case 'break':
        out.push(paragraph('SceneBreak', [{ text: '* * *' }], breakBefore));
        break;
      case 'para':
        out.push(paragraph(b.first ? 'FirstParagraph' : 'Normal', b.runs, breakBefore));
        break;
    }
  });
  const { w, h } = PAPER[paper];
  const sect =
    `<w:sectPr><w:headerReference w:type="default" r:id="rId3"/>` +
    `<w:pgSz w:w="${w}" w:h="${h}"/>` +
    `<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>` +
    `<w:titlePg/></w:sectPr>`;
  return `${XML_HEAD}<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${out.join('')}${sect}</w:body></w:document>`;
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
  `<w:style w:type="paragraph" w:customStyle="1" w:styleId="Header"><w:name w:val="header"/><w:basedOn w:val="Normal"/>` +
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

export function buildDocx(blocks: readonly Block[], opts: DocxOptions): Uint8Array {
  const parts: Record<(typeof DOCX_PARTS)[number], string> = {
    '[Content_Types].xml': CONTENT_TYPES,
    '_rels/.rels': PACKAGE_RELS,
    'word/document.xml': documentXml(blocks, opts.paper),
    'word/styles.xml': STYLES,
    'word/settings.xml': SETTINGS,
    'word/header1.xml': HEADER,
    'word/_rels/document.xml.rels': DOCUMENT_RELS,
    'docProps/core.xml': coreXml(opts.title, opts.author?.trim() || undefined),
  };
  const mtime = zipTime();
  const entries: Record<string, [Uint8Array, { mtime: Date }]> = {};
  for (const name of DOCX_PARTS) entries[name] = [strToU8(parts[name]), { mtime }];
  return zipSync(entries, { level: 6, mtime });
}
