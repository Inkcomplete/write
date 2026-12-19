import { describe, expect, it } from 'vitest';
import { columnPath, happeningPath, storylinePath } from '../project/paths';
import { EPOCH } from '../world/registers';
import { MAX_PLOT_RECORD_CHARS, newColumn, newHappening, newStoryline, parsePlotRecord, serializePlotRecord } from './records';
import type { HappeningRec } from './types';

const C = 'c0000000000a';
const S = 's0000000000a';
const S2 = 's0000000000b';
const H = 'h0000000000a';
const at = new Date(Date.UTC(2026, 11, 19, 10, 0));
const T = at.toISOString();

describe('plot records', () => {
  it('a column: written as the example, read back the same', () => {
    const col = newColumn(C, 'Opening', 1, at);
    const text = serializePlotRecord({ kind: 'column', value: col });
    expect(text).toBe(
      `{
  "formatVersion": 1,
  "column": "${C}",
  "name": {
    "v": "Opening",
    "at": "${T}",
    "past": []
  },
  "order": {
    "v": 1,
    "at": "${T}"
  },
  "bin": {
    "v": {
      "gone": false,
      "seen": {}
    },
    "at": "${T}"
  }
}
`,
    );
    expect(parsePlotRecord(columnPath(C), text)).toEqual({ kind: 'column', value: col });
  });

  it('a storyline and a happening read back as written, and serialise again to the same bytes', () => {
    const line = newStoryline(S, 'Mira', 'teal', 2, at);
    const h: HappeningRec = { ...newHappening(H, { title: 'Leaves home', text: 'At dawn.\n\nAlone.', column: C, rank: 1, storylines: [S, S2], scene: 'scn000000001' }, at) };
    for (const [path, rec] of [[storylinePath(S), { kind: 'storyline', value: line }], [happeningPath(H), { kind: 'happening', value: h }]] as const) {
      const text = serializePlotRecord(rec);
      const back = parsePlotRecord(path, text);
      expect(back).toEqual(rec);
      expect(serializePlotRecord(back as typeof rec)).toBe(text);
    }
    expect(h.on).toEqual({ [S]: { v: true, at: T }, [S2]: { v: true, at: T } });
    expect(h.home).toEqual({ v: S, at: T });
  });

  it('null for what is not a record at its own path: not JSON, not an object, another id, another kind, too long, a stray path', () => {
    const text = serializePlotRecord({ kind: 'column', value: newColumn(C, 'Opening', 1, at) });
    expect(parsePlotRecord(columnPath(C), 'not json')).toBeNull();
    expect(parsePlotRecord(columnPath(C), '[]')).toBeNull();
    expect(parsePlotRecord(columnPath('c0000000000b'), text)).toBeNull();
    expect(parsePlotRecord(storylinePath(C), text)).toBeNull();
    expect(parsePlotRecord('plot/readme.json', text)).toBeNull();
    expect(parsePlotRecord(columnPath(C), `${text}${' '.repeat(MAX_PLOT_RECORD_CHARS)}`)).toBeNull();
    expect(parsePlotRecord(columnPath(C), text.replace('"formatVersion": 1', '"formatVersion": "1"'))).toBeNull();
  });

  it("'newer' for a later format", () => {
    const text = serializePlotRecord({ kind: 'column', value: newColumn(C, 'Opening', 1, at) }).replace('"formatVersion": 1', '"formatVersion": 2');
    expect(parsePlotRecord(columnPath(C), text)).toBe('newer');
  });

  it('a hand-damaged register reads as its default at EPOCH; the rest is kept', () => {
    const raw = {
      formatVersion: 1,
      happening: H,
      title: { v: 42, at: T },
      text: 'loose',
      cell: { v: { column: 'NOT AN ID', rank: 1 }, at: T },
      on: { [S]: { v: true, at: T }, 'not-an-id': { v: true, at: T }, [S2]: { v: 'yes', at: T } },
      home: { v: S, at: 'yesterday' },
      scene: { v: 'a/b', at: T },
      into: null,
      bin: { v: { gone: 'no' }, at: T },
    };
    const r = parsePlotRecord(happeningPath(H), JSON.stringify(raw));
    expect(r).not.toBeNull();
    const h = (r as { value: HappeningRec }).value;
    expect(h.title).toEqual({ v: '', at: EPOCH, past: [] });
    expect(h.text).toEqual({ v: '', at: EPOCH, past: [] });
    expect(h.cell).toEqual({ v: { column: '', rank: 0 }, at: EPOCH });
    expect(h.on).toEqual({ [S]: { v: true, at: T }, [S2]: { v: false, at: EPOCH } });
    expect(h.home).toEqual({ v: S, at: EPOCH });
    expect(h.scene).toEqual({ v: null, at: EPOCH });
    expect(h.into).toEqual({ v: null, at: EPOCH });
    expect(h.bin).toEqual({ v: { gone: false, seen: {} }, at: EPOCH });
  });

  it('keys this version does not know are kept, written after the known ones in name order', () => {
    const text = serializePlotRecord({ kind: 'column', value: { ...newColumn(C, 'Opening', 1, at), extra: { zeta: 1, alpha: { deep: true } } } });
    expect(text.indexOf('"alpha"')).toBeGreaterThan(text.indexOf('"bin"'));
    expect(text.indexOf('"zeta"')).toBeGreaterThan(text.indexOf('"alpha"'));
    const back = parsePlotRecord(columnPath(C), text) as { value: { extra?: unknown } };
    expect(back.value.extra).toEqual({ alpha: { deep: true }, zeta: 1 });
  });

  it('a name is one line; a title is one line; a text keeps its lines', () => {
    const col = newColumn(C, 'Open\ning', 1, at);
    expect(col.name.v).toBe('Open ing');
    const raw = JSON.parse(serializePlotRecord({ kind: 'happening', value: newHappening(H, { title: 'A', text: 'x\ny', column: C, rank: 0, storylines: [S] }, at) }));
    raw.title.v = 'One\ntwo';
    const h = (parsePlotRecord(happeningPath(H), JSON.stringify(raw)) as { value: HappeningRec }).value;
    expect(h.title.v).toBe('One two');
    expect(h.text.v).toBe('x\ny');
  });
});
