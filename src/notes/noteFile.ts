// The note event file (plan D1): YAML front matter like a scene, then the text. Written once by
// the app and never changed or deleted by it. A file this module cannot read (parseNoteFile
// returns null) is left exactly as it is; later tasks count it as unreadable. Parsing is lossy for
// known keys in the wrong place (a target on a reply, an unknown colour): never write a parsed event back.
import { parse, stringify } from 'yaml';
import { noteIdOf } from '../project/paths';
import { FRONT_MATTER } from '../project/sceneFile';
import { NOTE_EVENT_KINDS, POSTIT_COLOURS } from './types';
import type { NoteEvent, NoteEventKind, NoteTarget, PostitColour, TextAnchor } from './types';

/** The front-matter keys this version knows, in the order they are written. */
const KNOWN_KEYS = ['id', 'kind', 'note', 'about', 'base', 'target', 'on', 'colour', 'author', 'source', 'at'] as const;

/** An ISO 8601 date and time with seconds optional, fraction optional and a zone (Z or ±hh:mm). */
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Whether the date and time fields of an ISO_RE match name a real moment (no 30 February, no hour 24; Task 1 M3). */
function realDateTime(at: string): boolean {
  const [y, mo, d, h, mi, se] = [0, 5, 8, 11, 14, 17].map((i) => Number(at.slice(i, i + (i === 0 ? 4 : 2))));
  const days = new Date(Date.UTC(y!, mo!, 0)).getUTCDate();
  const seconds = at[16] === ':' ? se! : 0;
  return mo! >= 1 && mo! <= 12 && d! >= 1 && d! <= days && h! < 24 && mi! < 60 && seconds < 60;
}

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v !== '';
const isMapping = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isColour = (v: unknown): v is PostitColour => POSTIT_COLOURS.includes(v as PostitColour);

/** An anchor, or null when it cannot be read (not a mapping, no quote). Context that is not text reads as ''; a start that is not a whole number ≥ 0 reads as 0. */
function readAnchor(v: unknown): TextAnchor | null {
  if (!isMapping(v) || typeof v.quote !== 'string') return null;
  const text = (x: unknown) => (typeof x === 'string' ? x : '');
  const start = typeof v.start === 'number' && Number.isInteger(v.start) && v.start >= 0 ? v.start : 0;
  return { quote: v.quote, prefix: text(v.prefix), suffix: text(v.suffix), start };
}

/** A target, `null` for a loose note, or undefined when it cannot be read. Keys a target does not have are not read. */
function readTarget(v: unknown): NoteTarget | null | undefined {
  if (v === null) return null;
  if (!isMapping(v)) return undefined;
  switch (v.kind) {
    case 'scene':
    case 'entry': {
      if (!nonEmpty(v.id)) return undefined;
      if (v.anchor === undefined) return { kind: v.kind, id: v.id };
      const anchor = readAnchor(v.anchor);
      return anchor ? { kind: v.kind, id: v.id, anchor } : undefined;
    }
    case 'folder':
      return nonEmpty(v.id) ? { kind: v.kind, id: v.id } : undefined;
    case 'plotline':
      // A happening's note (the storyline board) names it; one that is not text is read as none.
      if (!nonEmpty(v.id)) return undefined;
      return nonEmpty(v.happening) ? { kind: 'plotline', id: v.id, happening: v.happening } : { kind: 'plotline', id: v.id };
    case 'cell':
      return nonEmpty(v.scene) && nonEmpty(v.line) ? { kind: 'cell', scene: v.scene, line: v.line } : undefined;
    default:
      return undefined;
  }
}

/**
 * The note event in the file at `path`, or null when it is not a readable note event: no front
 * matter, a missing or wrong id (it must be the file's own name, preflight F28), kind or note, a
 * 'note' whose note is not its id, a 'note' or 'attach' without a readable target, a 'colour'
 * without a known colour, or an `at` that is not an ISO time.
 */
export function parseNoteFile(path: string, text: string): NoteEvent | null {
  const fileId = noteIdOf(path);
  const m = FRONT_MATTER.exec(text);
  if (fileId === null || !m) return null;
  let data: unknown;
  try {
    data = parse(m[1] ?? '', { logLevel: 'error' });
  } catch {
    return null;
  }
  if (!isMapping(data)) return null;
  const d = data;
  const kind = d.kind as NoteEventKind;
  if (d.id !== fileId || !NOTE_EVENT_KINDS.includes(kind) || !nonEmpty(d.note)) return null;
  if (kind === 'note' && d.note !== d.id) return null;
  if (typeof d.at !== 'string' || !ISO_RE.test(d.at) || !realDateTime(d.at) || !Number.isFinite(Date.parse(d.at))) return null;

  const event: NoteEvent = { id: d.id, kind, note: d.note, source: d.source === 'claude' ? 'claude' : 'writer', at: d.at, text: text.slice(m[0].length) };
  if (typeof d.about === 'string') event.about = d.about;
  if (typeof d.base === 'string') event.base = [d.base];
  else if (Array.isArray(d.base)) event.base = d.base.filter((b): b is string => typeof b === 'string');
  if (kind === 'note' || kind === 'attach') {
    const target = readTarget(d.target);
    if (target === undefined) return null;
    event.target = target;
    event.on = typeof d.on === 'string' ? d.on : '';
  } else if (typeof d.on === 'string') {
    event.on = d.on;
  }
  if (isColour(d.colour)) event.colour = d.colour;
  else if (kind === 'colour') return null;
  if (typeof d.author === 'string') event.author = d.author;

  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) if (!(KNOWN_KEYS as readonly string[]).includes(k)) extra[k] = v;
  if (Object.keys(extra).length) event.extra = extra;
  return event;
}

/** The file for a note event: known keys in their fixed order (absent ones not written), then unknown keys, then the text. */
export function serializeNoteFile(e: NoteEvent): string {
  const front: Record<string, unknown> = {};
  for (const key of KNOWN_KEYS) if (e[key] !== undefined) front[key] = e[key];
  for (const [k, v] of Object.entries(e.extra ?? {})) if (!(KNOWN_KEYS as readonly string[]).includes(k)) front[k] = v;
  return `---\n${stringify(front, { lineWidth: 0 })}---\n${e.text}`;
}
