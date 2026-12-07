// The writer's notes (post-its) sent with a question, only when the Ask panel's "Include the notes
// on this scene" box is ticked (step 5b Task 10; constraint 5). Pure, apart from the box's own
// remembered state.
//
// What goes: the open (not resolved, not trashed) notes on the scene being asked about, whole or on
// its words, each with its replies that are not in the trash; no names, dates, colours or ids.
// Never loose notes, notes on other scenes, on the scene's plot cells, on folders, entries or plot
// lines. Notes are placed in the text actually sent (F18): the quote shown is the words found there,
// and a note whose words are not found goes as a note on the scene, without any quote.
import { findAnchor, plainTextOfFountain, plainTextOfMarkdown, type Placement } from './anchor';
import { clipQuote } from './place';
import type { Note } from './fold';
import { estimateTokens } from '../assistant/estimateTokens';
import { ASK_NOTES_LIMITS } from '../assistant/defaults';
import { ASK_NOTES_TEXT } from '../assistant/prompts';

/** A quote in the block: one line, at most this many characters. */
const QUOTE_MAX = 120;

/** The open notes on this scene, in the order they were made: the only notes that may be sent. */
export function sceneNotesToSend(notes: readonly Note[], sceneId: string): Note[] {
  return notes.filter((n) => !n.missingNote && !n.trashed && n.status === 'open' && n.target?.kind === 'scene' && n.target.id === sceneId);
}

/** Where each anchored note's words are in `plain` (the text sent); notes without words are absent. */
export function placeAskNotes(notes: readonly Note[], plain: string): Map<string, Placement> {
  const placements = new Map<string, Placement>();
  for (const n of notes) {
    if (n.target?.kind === 'scene' && n.target.anchor) placements.set(n.id, findAnchor(plain, n.target.anchor));
  }
  return placements;
}

/** Every line after the first indented two spaces, so no line of a note can pass for a heading (any line break, U+2028, U+2029 and U+0085 too). */
const indented = (text: string): string => text.replace(/\r\n?|[\u2028\u2029\u0085]/g, '\n').split('\n').join('\n  ');

/**
 * The block for the notes given, placed by `placements` in `plain` (the plain text of the scene as
 * sent): whole-scene notes and notes whose words were not found first, then the others in text
 * order. Notes that would take the block past ASK_NOTES_LIMITS.maxTokens are left out from the
 * end; a note larger than that on its own is left out. Empty text when no note goes.
 */
export function askNotesBlock(notes: readonly Note[], placements: ReadonlyMap<string, Placement>, plain: string): { text: string; sent: number; total: number } {
  const open = notes.filter((n) => !n.trashed && n.status === 'open' && !n.missingNote);
  const entries = open.map((n, index) => {
    const p = placements.get(n.id) ?? null;
    const quote = p && p.to > p.from ? clipQuote(plain.slice(p.from, p.to), QUOTE_MAX) : '';
    const head = quote ? `${ASK_NOTES_TEXT.on} “${quote}”` : ASK_NOTES_TEXT.wholeScene;
    const lines = [`- ${head}: ${indented(n.text)}`, ...n.replies.filter((r) => !r.trashed).map((r) => `  ${ASK_NOTES_TEXT.reply}: ${indented(r.text)}`)];
    const text = lines.join('\n');
    return { text, at: quote && p ? p.from : -1, to: quote && p ? p.to : -1, index, tokens: estimateTokens([text]) };
  });
  entries.sort((a, b) => a.at - b.at || a.to - b.to || a.index - b.index);
  const kept: string[] = [];
  let tokens = 0;
  for (const e of entries) {
    if (e.tokens > ASK_NOTES_LIMITS.maxTokens) continue;
    if (tokens + e.tokens > ASK_NOTES_LIMITS.maxTokens) break;
    tokens += e.tokens;
    kept.push(e.text);
  }
  if (kept.length === 0) return { text: '', sent: 0, total: open.length };
  return { text: [`# ${ASK_NOTES_TEXT.heading}`, ASK_NOTES_TEXT.explained, ...kept].join('\n'), sent: kept.length, total: open.length };
}

/** The block for a question about `sceneId`, whose text as sent is `body` (Markdown, or Fountain in a screenplay). */
export function askNotesFor(notes: readonly Note[], sceneId: string, body: string, kind: 'novel' | 'screenplay'): { text: string; sent: number; total: number } {
  const mine = sceneNotesToSend(notes, sceneId);
  if (mine.length === 0) return { text: '', sent: 0, total: 0 };
  const plain = kind === 'screenplay' ? plainTextOfFountain(body) : plainTextOfMarkdown(body);
  return askNotesBlock(mine, placeAskNotes(mine, plain), plain);
}

// ---- The box: remembered per book, on this device only (F2, G1) -----------------------------------

/** `localStorage` key prefix; the value is `on`, absent = off. Never in settings, never synced, never in a zip. */
export const ASK_NOTES_KEY_PREFIX = 'inkcomplete:ask-notes:';

export function askNotesOn(projectId: string): boolean {
  try {
    return localStorage.getItem(`${ASK_NOTES_KEY_PREFIX}${projectId}`) === 'on';
  } catch {
    return false;
  }
}

export function setAskNotesOn(projectId: string, on: boolean): void {
  try {
    if (on) localStorage.setItem(`${ASK_NOTES_KEY_PREFIX}${projectId}`, 'on');
    else localStorage.removeItem(`${ASK_NOTES_KEY_PREFIX}${projectId}`);
  } catch {
    // Storage blocked: the box works for this visit only.
  }
}
