// A screenplay as one plain Fountain file (step 5, Task 7A): the lossless way out. An optional
// title-page block (`Title:`, `Author:` when set), a blank line, then each scene's text exactly as
// written, in order. Only the newlines at the end of each scene are touched (F23): they are cut to
// exactly one, and one blank line joins one scene to the next. A scene's own line endings (LF, CRLF,
// CR) are kept as they are, and the newline added after it is the scene's own kind, so a CRLF file
// stays CRLF throughout and nothing inside a scene changes, with one exception (ruling 7A-a): a scene
// that ends inside an open boneyard comment gets a closing `*/` line, so the comment ends with the
// scene as it does in the app. No YAML, no front matter.
import { endsInOpenBoneyard, lineEnding, serialiseFountain, type Script } from './fountain';
import type { Manifest } from '../project/types';
import { authorOf } from '../project/manifest';

const TRAILING = /(?:\r\n|\r|\n)+$/;
const LAST_ENDING = /(\r\n|\r|\n)$/;
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The text of the .fountain file. */
export function fountainText(manifest: Pick<Manifest, 'title' | 'author'>, scripts: readonly Script[]): string {
  const title = oneLine(manifest.title);
  const author = oneLine(authorOf(manifest) ?? '');
  const parts = scripts
    .map((script) => {
      // a scene's leading U+FEFF is its byte order mark, as the app reads it: mid-file it would be text (7A review M2)
      const text = serialiseFountain(script).replace(/^\uFEFF/, '');
      const eol = LAST_ENDING.exec(text)?.[1] ?? lineEnding(script);
      return { body: text.replace(TRAILING, ''), eol, script };
    })
    .filter((s) => s.body !== '')
    // judged as the scene sits in the file: only the first scene of a file with no title block is
    // at its start, where a `Notes:` line opens a title page (and hides a `/*` under it)
    .map(({ script, ...s }, i) => ({ ...s, open: endsInOpenBoneyard(script, { titlePage: i === 0 && !title && !author }) }))
    // A scene is parsed on its own in the app, so a comment it leaves open ends with it; in one
    // file it would swallow every later scene. Ruling 7A-a: close it with a `*/` line (the only
    // change to a scene's text). The last scene has nothing after it to swallow: left as written.
    .map((s, i, all) => (s.open && i < all.length - 1 ? { ...s, body: `${s.body}${s.eol}*/` } : s));
  const eol = parts[0]?.eol ?? '\n';
  const head = [title && `Title: ${title}`, author && `Author: ${author}`].filter(Boolean).map((l) => l + eol).join('');
  // each scene ends with its newline; the blank line between two scenes is one more of the same kind
  const scenes = parts.map((s, i) => s.body + s.eol + (i < parts.length - 1 ? s.eol : '')).join('');
  return (head ? head + eol : '') + scenes;
}

/** The .fountain file's bytes (UTF-8). */
export function exportFountain(manifest: Pick<Manifest, 'title' | 'author'>, scripts: readonly Script[]): Uint8Array {
  return new TextEncoder().encode(fountainText(manifest, scripts));
}
