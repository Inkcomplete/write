import { stringify } from 'yaml';
import { hasFrontMatter, readFrontMatter } from '../project/sceneFile';

export const MARKS_MERGED = 'A scene’s marks were changed on both devices. Labels from both are kept, and it is complete if either device marked it.';

const isLabelList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** Deep equality of two parsed YAML values (mappings ignore key order). */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const [ka, kb] = [Object.keys(a), Object.keys(b)];
    return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return false;
}

/**
 * The front matter as written in the file, with the time and the labels and complete mark set
 * aside. A labels or done value this version cannot read is not set aside: it is compared like any
 * other value, as is every value this version would read as a default.
 */
function rest(data: Record<string, unknown>): Record<string, unknown> {
  const out = { ...data };
  delete out.updated;
  if (isLabelList(out.labels)) delete out.labels;
  if (typeof out.done === 'boolean') delete out.done;
  return out;
}

/**
 * Two versions of one scene file that differ only in their labels, complete mark and time (the
 * text and every other front-matter value, as written in the files, equal): this device's file with
 * the labels joined (this device's order, then the other's), complete if either side marked it, and
 * the later time. Everything else is written back as this device has it, unread values included.
 * No base is needed: no words can be lost. Null when anything else differs (the writer chooses on
 * the conflict screen). `sentence` is null when the marks already agreed.
 */
export function mergeSceneMarks(localText: string, remoteText: string): { text: string; sentence: string | null } | null {
  const l = readFrontMatter(localText);
  const r = readFrontMatter(remoteText);
  if (!l || !r || !hasFrontMatter(localText) || !hasFrontMatter(remoteText)) return null;
  if (l.body !== r.body || !same(rest(l.data), rest(r.data))) return null;
  const ll = isLabelList(l.data.labels) ? l.data.labels : [];
  const rl = isLabelList(r.data.labels) ? r.data.labels : [];
  const labels = [...ll, ...rl.filter((id) => !ll.includes(id))];
  const [ld, rd] = [l.data.done === true, r.data.done === true];
  const done = ld || rd;
  const agreed = labels.length === ll.length && labels.length === rl.length && ld === rd;
  const [lu, ru] = [String(l.data.updated ?? ''), String(r.data.updated ?? '')];
  const front = { ...rest(l.data), updated: lu >= ru ? lu : ru } as Record<string, unknown>;
  if (labels.length) front.labels = labels;
  else if ('labels' in l.data && !isLabelList(l.data.labels)) front.labels = l.data.labels;
  if (done) front.done = true;
  else if ('done' in l.data && typeof l.data.done !== 'boolean') front.done = l.data.done;
  return { text: `---\n${stringify(front)}---\n${l.body}`, sentence: agreed ? null : MARKS_MERGED };
}
