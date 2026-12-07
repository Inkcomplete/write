import { parseFountain, plainText, withoutSceneNumber } from '../screenplay/fountain';

/** The printed text of the first scene heading, without its scene number, in a Fountain body; null when there is none or it is empty (F11). */
export function headingTitle(body: string): string | null {
  const heading = parseFountain(body).lines.find((l) => l.type === 'scene');
  return (heading && withoutSceneNumber(plainText(heading).trim()).trim()) || null;
}

/**
 * A screenplay scene's title as the binder and the other screens show it: its first scene heading,
 * else the title in its front matter (D1, F11). Display only: a note page and a novel scene keep
 * their own titles, and an empty result is shown as "Untitled scene" by the screens.
 */
export function scriptSceneTitle(body: string, frontMatterTitle: string): string {
  const heading = headingTitle(body);
  if (heading === null) return frontMatterTitle;
  // A copy kept by a conflict choice ("<title> (other device)") keeps its mark after the heading, so
  // the two scenes can be told apart, as a novel's copy can (final review M2).
  const copy = COPY_MARK.exec(frontMatterTitle)?.[0];
  return copy && !heading.endsWith(copy) ? `${heading}${copy}` : heading;
}

const COPY_MARK = / \((?:this|other) device\)$/;
