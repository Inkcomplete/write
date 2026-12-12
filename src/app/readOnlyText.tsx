// Prose shown read-only (an earlier version, a pinned story bible entry): the editor's document as
// plain HTML, with its bold, italic, struck and underlined text and its lists.
import type { ReactNode } from 'react';
import type { JSONContent } from '@tiptap/core';

/** One text node with its marks. */
export function inline(node: JSONContent, key: number): ReactNode {
  if (node.type !== 'text' || !node.text) return null;
  let out: ReactNode = node.text;
  for (const mark of node.marks ?? []) {
    if (mark.type === 'italic') out = <em>{out}</em>;
    else if (mark.type === 'bold') out = <strong>{out}</strong>;
    else if (mark.type === 'strike') out = <s>{out}</s>;
    else if (mark.type === 'underline') out = <u>{out}</u>;
  }
  return <span key={key}>{out}</span>;
}

export const isList = (node: JSONContent): boolean => node.type === 'bulletList' || node.type === 'orderedList';

/** A bullet or numbered list node, with the lists inside its items. */
export function ReadOnlyList({ node, className }: { node: JSONContent; className?: string }) {
  const items = (node.content ?? []).map((item, i) => (
    <li key={i}>
      {(item.content ?? []).map((child, j) =>
        isList(child) ? <ReadOnlyList key={j} node={child} className={className} /> : <p key={j}>{(child.content ?? []).map(inline)}</p>,
      )}
    </li>
  ));
  return node.type === 'orderedList' ? <ol className={className}>{items}</ol> : <ul className={className}>{items}</ul>;
}
