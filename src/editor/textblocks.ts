// The text blocks of a document, wherever they sit: top-level paragraphs, the paragraph of a list
// item at any level, a screenplay's lines. The assistant's plugins work block by block with these
// (text formatting, docs/superpowers/specs/2026-12-12-text-formatting-design.md, "Readers": typo
// fixes treat each item as a paragraph, notes anchor inside items).
import type { Node as PmNode } from '@tiptap/pm/model';

/** Every text block of the document in reading order (paragraphs, items' paragraphs, script lines), with the position before it. */
export function textblocks(doc: PmNode): { node: PmNode; pos: number }[] {
  const out: { node: PmNode; pos: number }[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    out.push({ node, pos });
    return false;
  });
  return out;
}

/** The position before the innermost text block holding `pos`; `pos` itself when it is in none. */
export function textblockStart(doc: PmNode, pos: number): number {
  const p = Math.max(0, Math.min(pos, doc.content.size));
  const $p = doc.resolve(p);
  for (let d = $p.depth; d > 0; d--) if ($p.node(d).isTextblock) return $p.before(d);
  return p;
}
