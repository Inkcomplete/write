// Fountain import (step 5, Task 7B): a .fountain file split into scenes. A scene starts at each
// scene heading as the parser reads it (a forced `.HEADING` is one; a heading inside a boneyard or a
// note, or one that is not alone on its line, is not). Each scene gets its text up to the next
// heading, with the one blank line that separates it from the next removed. Text before the first
// heading is a first scene unless it is blank; a file with no heading is one scene. The title-page
// block's key lines (and the indented lines under them) are not imported as text: they are read for
// the author. Every other line is kept, including one inside the block (ruling 7B-a, F23).
import { parseFountain, parseFountainMidFile, titlePageLines, TITLE_KEY, type Script } from './fountain';
import type { ProjectStore } from '../store/projectStore';
import { headingTitle } from '../project/sceneTitle';
import { authorOf } from '../project/manifest';

export interface FountainImport {
  /** The text of each scene, in file order. Empty when the file holds no text. */
  scenes: string[];
  /** The author the title page names, or null. */
  author: string | null;
}

const BOM = '﻿';
const LINE_ENDING = /(\r\n|\r|\n)$/;
const INDENTED = /^[ \t]+\S/;
const AUTHOR_KEY = /^authors?[ \t]*:[ \t]*(.*)$/i;
const ENDINGS = /\r\n|\r|\n/g;
const endings = (s: string) => s.match(ENDINGS)?.length ?? 0;

/** The author a title page block names: the value after `Author:`, with any indented lines under it joined by commas. */
function titleAuthor(sources: readonly string[]): string | null {
  const at = sources.findIndex((l) => AUTHOR_KEY.test(l));
  if (at < 0) return null;
  const parts = [AUTHOR_KEY.exec(sources[at]!)![1]!];
  for (let i = at + 1; i < sources.length && INDENTED.test(sources[i]!); i++) parts.push(sources[i]!);
  const name = parts.map((p) => p.trim()).filter(Boolean).join(', ');
  return name || null;
}

/** Where each line starts in the text. */
function lineStarts({ lines, gaps }: Script): number[] {
  const start: number[] = [];
  let pos = gaps[0]!.length;
  for (let i = 0; i < lines.length; i++) {
    start.push(pos);
    pos += lines[i]!.source!.length + gaps[i + 1]!.length;
  }
  return start;
}

/**
 * The file's text with its title-page key lines taken out (ruling 7B-a): a line in the title-page
 * block that starts with a key the parser knows (`Title:`, `Author:`, `Notes:` ...) goes, with the
 * indented lines under it. Every other line of the block is text and stays, each with the line
 * ending after it; the last one kept is followed by the blank line that ended the block, so it
 * stays apart from what comes next. The text after the block is untouched.
 */
export function fountainBody(text: string): string {
  const script = parseFountain(text);
  const title = titlePageLines(script);
  if (title === 0) return text;
  const { lines, gaps } = script;
  const kept: number[] = [];
  let underKey = false;
  for (let i = 0; i < title; i++) {
    const source = lines[i]!.source!;
    if (TITLE_KEY.test(source)) underKey = true;
    else if (!(underKey && INDENTED.test(source))) {
      underKey = false;
      kept.push(i);
    }
  }
  const head = kept.map((k, j) => lines[k]!.source! + (j < kept.length - 1 ? gaps[k + 1]! : gaps[title]!)).join('');
  const rest = title < lines.length ? lineStarts(script)[title]! : text.length;
  return head + text.slice(rest);
}

/** Splits a Fountain file's text into scenes. */
export function splitFountain(input: string): FountainImport {
  const text = input.startsWith(BOM) ? input.slice(1) : input;
  const script = parseFountain(text);
  const title = titlePageLines(script);
  const author = title > 0 ? titleAuthor(script.lines.slice(0, title).map((l) => l.source!)) : null;

  // the rest is read as it sits in the file, after the title page: a `Title:` line in it is text
  const body = fountainBody(text);
  const { lines, gaps } = (title === 0 ? parseFountain : parseFountainMidFile)(body);
  const start = lineStarts({ lines, gaps });
  // a scene ends before its heading; the blank line that separated them is not part of it
  const cut = (from: number, headingLine: number | null): string => {
    const end = headingLine === null ? body.length : start[headingLine]!;
    const part = body.slice(from, end);
    return headingLine !== null && endings(gaps[headingLine]!) >= 2 ? part.replace(LINE_ENDING, '') : part;
  };
  const headings = lines.flatMap((l, i) => (l.type === 'scene' ? [i] : []));
  const scenes: string[] = [];
  if (headings.length === 0) scenes.push(cut(0, null));
  else {
    scenes.push(cut(0, headings[0]!));
    headings.forEach((h, k) => scenes.push(cut(start[h]!, headings[k + 1] ?? null)));
  }
  // only a part with no line in it by Fountain's reading is dropped: empty, or lines of spaces and
  // tabs. A non-breaking space or the two-space line is a line, and is kept (7B Minor 2).
  return { scenes: scenes.filter((s) => parseFountainMidFile(s).lines.length > 0), author };
}

/** A failed import whose scenes could not all be put back in the trash: some may still be in the book. */
export class PartlyImported extends Error {
  constructor(readonly cause: unknown) {
    super('partly imported');
  }
}

/**
 * Appends the scenes to the end of the binder, each its own file. All-or-nothing from the writer's
 * view, as the manuscript import is: if a write fails, the scenes this call made go to the trash
 * before the error is rethrown. The book's author is set from the title page only when it has none.
 */
export async function importScenes(store: ProjectStore, projectId: string, result: FountainImport): Promise<number> {
  const created: string[] = [];
  // The book's list as it was before the import, at most once an hour (F24).
  await store.keepManifest(projectId, 'import');
  try {
    for (const body of result.scenes) {
      // Made with its text: an import replaces nothing (preflight F12).
      const meta = await store.createScene(projectId, null, headingTitle(body) ?? '', 'text', body);
      created.push(meta.id);
    }
    if (result.author && !authorOf(await store.loadManifest(projectId))) await store.setAuthor(projectId, result.author);
  } catch (err) {
    let left = false;
    for (const id of created) {
      await store.trash(projectId, id).catch(() => {
        left = true;
      });
    }
    // "Nothing was imported" would not be true then (7B review M6)
    throw left ? new PartlyImported(err) : err;
  }
  return created.length;
}
