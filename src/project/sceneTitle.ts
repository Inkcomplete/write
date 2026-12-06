import { parseFountain, plainText } from '../screenplay/fountain';

/** The printed text of the first scene heading in a Fountain body; null when there is none or it is empty (F11). */
export function headingTitle(body: string): string | null {
  const heading = parseFountain(body).lines.find((l) => l.type === 'scene');
  return (heading && plainText(heading).trim()) || null;
}

/**
 * A screenplay scene's title as the binder and the other screens show it: its first scene heading,
 * else the title in its front matter (D1, F11). Display only: a note page and a novel scene keep
 * their own titles, and an empty result is shown as "Untitled scene" by the screens.
 */
export function scriptSceneTitle(body: string, frontMatterTitle: string): string {
  return headingTitle(body) ?? frontMatterTitle;
}
