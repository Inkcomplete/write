// Fountain import (step 5, Task 7B): a .fountain file split into scenes. A scene starts at each
// scene heading as the parser reads it (a forced `.HEADING` is one; a heading inside a boneyard or a
// note, or one that is not alone on its line, is not). Each scene gets its text up to the next
// heading, with the one blank line that separates it from the next removed. Text before the first
// heading is a first scene unless it is blank; a file with no heading is one scene. The title-page
// block is not imported as text: it is read for the author. Nothing else is dropped (F23).
import { parseFountain, titlePageLines } from './fountain';
import type { ProjectStore } from '../store/projectStore';
import { headingTitle } from '../project/sceneTitle';

export interface FountainImport {
  /** The text of each scene, in file order. Empty when the file holds no text. */
  scenes: string[];
  /** The author the title page names, or null. */
  author: string | null;
}

const BOM = '﻿';
const LINE_ENDING = /(\r\n|\r|\n)$/;
const AUTHOR_KEY = /^authors?[ \t]*:[ \t]*(.*)$/i;
const ENDINGS = /\r\n|\r|\n/g;
const endings = (s: string) => s.match(ENDINGS)?.length ?? 0;

/** The author a title page block names: the value after `Author:`, with any indented lines under it joined by commas. */
function titleAuthor(sources: readonly string[]): string | null {
  const at = sources.findIndex((l) => AUTHOR_KEY.test(l));
  if (at < 0) return null;
  const parts = [AUTHOR_KEY.exec(sources[at]!)![1]!];
  for (let i = at + 1; i < sources.length && /^[ \t]+\S/.test(sources[i]!); i++) parts.push(sources[i]!);
  const name = parts.map((p) => p.trim()).filter(Boolean).join(', ');
  return name || null;
}

/** Splits a Fountain file's text into scenes. */
export function splitFountain(input: string): FountainImport {
  const text = input.startsWith(BOM) ? input.slice(1) : input;
  const { lines, gaps } = parseFountain(text);
  const title = titlePageLines({ lines, gaps });
  const author = title > 0 ? titleAuthor(lines.slice(0, title).map((l) => l.source!)) : null;

  // where each line starts in the text
  const start: number[] = [];
  let pos = gaps[0]!.length;
  for (let i = 0; i < lines.length; i++) {
    start.push(pos);
    pos += lines[i]!.source!.length + gaps[i + 1]!.length;
  }
  // the text after the title page and the blank lines that follow it
  const begin = title === 0 ? 0 : title < lines.length ? start[title]! : text.length;
  // a scene ends before its heading; the blank line that separated them is not part of it
  const cut = (from: number, headingLine: number | null): string => {
    const end = headingLine === null ? text.length : start[headingLine]!;
    const part = text.slice(from, end);
    return headingLine !== null && endings(gaps[headingLine]!) >= 2 ? part.replace(LINE_ENDING, '') : part;
  };
  const headings = lines.flatMap((l, i) => (i >= title && l.type === 'scene' ? [i] : []));
  const scenes: string[] = [];
  if (headings.length === 0) scenes.push(cut(begin, null));
  else {
    scenes.push(cut(begin, headings[0]!));
    headings.forEach((h, k) => scenes.push(cut(start[h]!, headings[k + 1] ?? null)));
  }
  return { scenes: scenes.filter((s) => s.trim() !== ''), author };
}

/**
 * Appends the scenes to the end of the binder, each its own file. All-or-nothing from the writer's
 * view, as the manuscript import is: if a write fails, the scenes this call made go to the trash
 * before the error is rethrown. The book's author is set from the title page only when it has none.
 */
export async function importScenes(store: ProjectStore, projectId: string, result: FountainImport): Promise<number> {
  const created: string[] = [];
  try {
    for (const body of result.scenes) {
      const meta = await store.createScene(projectId, null, headingTitle(body) ?? '');
      created.push(meta.id);
      await store.writeScene(projectId, meta, body);
    }
    if (result.author && !(await store.loadManifest(projectId)).author) await store.setAuthor(projectId, result.author);
  } catch (err) {
    for (const id of created) await store.trash(projectId, id).catch(() => undefined);
    throw err;
  }
  return created.length;
}
