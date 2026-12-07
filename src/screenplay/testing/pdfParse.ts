// Test helpers: a small reader for what buildPdf writes (not shipped).
import { expect } from 'vitest';

export const latin1 = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');

export interface ParsedPdf {
  raw: string;
  /** Object number → the object's text (between `obj` and `endobj`). */
  objects: Map<number, string>;
  /** Each page's content stream. */
  streams: string[];
}

/** A small reader for what buildPdf writes: checks the xref table against the bytes while it reads. */
export function parsePdf(bytes: Uint8Array): ParsedPdf {
  const raw = latin1(bytes);
  const start = Number(/startxref\n(\d+)\n%%EOF\n?$/.exec(raw)![1]);
  expect(raw.startsWith('xref\n', start)).toBe(true);
  const [head, ...entries] = raw.slice(start).split('\n').slice(1);
  const [first, count] = head!.split(' ').map(Number) as [number, number];
  expect(first).toBe(0);
  const objects = new Map<number, string>();
  for (let n = 1; n < count; n++) {
    const [offset, gen, flag] = entries[n]!.split(' ');
    expect(entries[n]).toHaveLength(19); // the entry is 20 bytes with its newline
    expect(gen).toBe('00000');
    expect(flag).toBe('n');
    expect(raw.startsWith(`${n} 0 obj\n`, Number(offset))).toBe(true);
    objects.set(n, raw.slice(Number(offset), raw.indexOf('endobj', Number(offset))));
  }
  expect(entries[0]).toBe('0000000000 65535 f ');
  const streams: string[] = [];
  for (const body of objects.values()) {
    const m = /\/Length (\d+)>>\nstream\n/.exec(body);
    if (!m) continue;
    const from = m.index + m[0].length;
    const text = body.slice(from, from + Number(m[1]));
    expect(body.slice(from + Number(m[1]))).toMatch(/^\nendstream\n/);
    streams.push(text);
  }
  return { raw, objects, streams };
}

/** The strings a content stream shows, with their font and position: `(…) Tj` after `Tf` and `Tm`. */
export function shown(stream: string): { font: string; x: number; y: number; text: string }[] {
  const out: { font: string; x: number; y: number; text: string }[] = [];
  const re = /\/(F\d) [\d.]+ Tf 1 0 0 1 (-?[\d.]+) (-?[\d.]+) Tm \(((?:\\.|[^\\)])*)\) Tj/g;
  for (const m of stream.matchAll(re)) {
    const text = m[4]!.replace(/\\([0-7]{3}|.)/g, (_, c: string) => (c.length === 3 ? String.fromCharCode(parseInt(c, 8)) : c));
    out.push({ font: m[1]!, x: Number(m[2]), y: Number(m[3]), text });
  }
  return out;
}
