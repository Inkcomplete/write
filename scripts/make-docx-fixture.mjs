// Generates src/io/fixtures/sample.docx: a minimal hand-written WordprocessingML
// manuscript used by importDocx tests. Run: node scripts/make-docx-fixture.mjs
import { zipSync, strToU8 } from 'fflate';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const run = (text, props = '') =>
  `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const para = (inner, style) =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${inner}</w:p>`;

const drawing =
  '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="9525" cy="9525"/>' +
  '<wp:docPr id="1" name="Picture 1" descr="ALT TEXT SHOULD NOT LEAK"/>' +
  '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
  '<pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="dot.png"/><pic:cNvPicPr/></pic:nvPicPr>' +
  '<pic:blipFill><a:blip r:embed="rId10"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
  '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="9525" cy="9525"/></a:xfrm>' +
  '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>' +
  '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';

const body = [
  para(run('One'), 'Heading1'),
  para(
    run('Some ') +
      run('italic', '<w:i/>') +
      run(' and ') +
      run('bold', '<w:b/>') +
      run(' text with 2*3 and a_b.') +
      '<w:commentRangeStart w:id="0"/>' + run(' Commented.') + '<w:commentRangeEnd w:id="0"/>' +
      '<w:r><w:commentReference w:id="0"/></w:r>' +
      run(' Noted') +
      '<w:r><w:footnoteReference w:id="2"/></w:r>' +
      run('.') +
      '<w:ins w:id="5" w:author="A" w:date="2026-01-01T00:00:00Z">' + run(' Inserted.') + '</w:ins>',
  ),
  para(drawing),
  para(run('Dawn'), 'Heading2'),
  para(run('Second scene text.')),
  para(run('***')),
  para(run('After the break.')),
  para(run('Deep'), 'Heading3'),
  para(run('Two'), 'Title'),
  para(run('Final paragraph.')),
].join('');

const document = `${XML}<w:document ${NS}><w:body>${body}<w:sectPr/></w:body></w:document>`;

const style = (id, name, extra = '') =>
  `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${extra}</w:style>`;
const styles =
  `${XML}<w:styles ${NS}>` +
  style('Normal', 'Normal') +
  style('Heading1', 'heading 1', '<w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr>') +
  style('Heading2', 'heading 2', '<w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr>') +
  style('Heading3', 'heading 3', '<w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="2"/></w:pPr>') +
  style('Title', 'Title', '<w:basedOn w:val="Normal"/>') +
  '</w:styles>';

const comments =
  `${XML}<w:comments ${NS}><w:comment w:id="0" w:author="A" w:date="2026-01-01T00:00:00Z">` +
  `<w:p>${run('COMMENT TEXT SHOULD NOT LEAK')}</w:p></w:comment></w:comments>`;
const footnotes =
  `${XML}<w:footnotes ${NS}>` +
  '<w:footnote w:type="separator" w:id="0"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>' +
  '<w:footnote w:type="continuationSeparator" w:id="1"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>' +
  `<w:footnote w:id="2"><w:p>${run('FOOTNOTE TEXT SHOULD NOT LEAK')}</w:p></w:footnote></w:footnotes>`;

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const docRels =
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/>` +
  `<Relationship Id="rId2" Type="${REL}/comments" Target="comments.xml"/>` +
  `<Relationship Id="rId3" Type="${REL}/footnotes" Target="footnotes.xml"/>` +
  `<Relationship Id="rId10" Type="${REL}/image" Target="media/dot.png"/>` +
  '</Relationships>';
const rootRels =
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`;
const WML = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
const types =
  `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Default Extension="png" ContentType="image/png"/>' +
  `<Override PartName="/word/document.xml" ContentType="${WML}.document.main+xml"/>` +
  `<Override PartName="/word/styles.xml" ContentType="${WML}.styles+xml"/>` +
  `<Override PartName="/word/comments.xml" ContentType="${WML}.comments+xml"/>` +
  `<Override PartName="/word/footnotes.xml" ContentType="${WML}.footnotes+xml"/>` +
  '</Types>';

// 1x1 transparent PNG.
const png = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64',
  ),
);

const zip = zipSync({
  '[Content_Types].xml': strToU8(types),
  '_rels/.rels': strToU8(rootRels),
  'word/document.xml': strToU8(document),
  'word/styles.xml': strToU8(styles),
  'word/comments.xml': strToU8(comments),
  'word/footnotes.xml': strToU8(footnotes),
  'word/_rels/document.xml.rels': strToU8(docRels),
  'word/media/dot.png': png,
}, { mtime: new Date('2026-01-01T00:00:00Z') });

const out = resolve(dirname(fileURLToPath(import.meta.url)), '../src/io/fixtures/sample.docx');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, zip);
console.log(`wrote ${out} (${zip.length} bytes)`);
