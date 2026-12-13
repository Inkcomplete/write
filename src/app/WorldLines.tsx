// The lines on Rule the World's Board (Task 7; spec "Lines", plan D4): one SVG layer under the
// cards, each line a visible <line>, a wider invisible one that shows the pointer it can be taken,
// and an arrowhead at the far end; above the SVG, as page elements that take focus, each label on a
// chip at the line's middle, the label field, Flip and Delete on the selected line, and a tag at a
// card's edge for each line to a card on another board. The Board moves lines with the cards it
// drags through `track`, in the same animation frame, and asks `pick` which line a click is on.
import { useContext, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { WorldUiContext, flipLine, relabelLine, removeLine } from './worldUi';
import { cardName } from './worldWords';
import { arrowHead, hitLine, segmentBetween, type Point, type Segment } from '../world/geometry';
import type { World, WorldCard } from '../world/model';
import type { Rect } from '../world/types';

/** A click this many pixels on the screen from a line takes it, at any zoom. */
export const LINE_TOLERANCE = 8;
/** An arrowhead's length, in board pixels at 100%. */
const HEAD = 10;
/** One of a pair of opposite lines is drawn this far to one side, the other as far to the other. */
const PAIR = 8;
/** A tag stands this far from its card's edge; the first one's middle is this far down; the next this far below. */
const STUB = 24;
const TAG_TOP = 18;
const TAG_STEP = 34;

export interface LinesHandle {
  /** Starts following cards being moved: the painter puts their lines and tags where the given places say (board units). */
  track(ids: string[]): (at: ReadonlyMap<string, Point>) => void;
  /** The line within `tolerance` (board units) of a board point, or null. */
  pick(p: Point, tolerance: number): string | null;
  /** Shows the line being drawn, from a point to a point, or hides it. */
  draft(from: Point | null, to?: Point): void;
  /** Selects a line (`from>to`), or none. */
  select(key: string | null): void;
  /** Opens the label field of a line, once it is drawn. */
  edit(key: string): void;
  selectedLine(): string | null;
  /** Removes the selected line (Delete or Backspace on the board). */
  removeSelected(): void;
}

/** Which side of its line a label sits on: on the line, or (one of a pair) on its own side, away from the other. */
type Side = 'on' | 'above' | 'below' | 'left' | 'right';
type Drawn = { key: string; from: string; to: string; label: string; offset: number; side: Side; s: Segment; at: Point };
type Tag = { key: string; card: string; other: WorldCard; dir: 'out' | 'in'; text: string; i: number };

const keyOf = (from: string, to: string) => `${from}>${to}`;
const lerp = (s: Segment, t: number): Point => ({ x: s.x1 + (s.x2 - s.x1) * t, y: s.y1 + (s.y2 - s.y1) * t });

/** Where a line's label sits: its middle (one of a pair: on its own side of it, so the two labels never cover each other). */
const labelAt = (s: Segment): Point => lerp(s, 0.5);

/** The side of a pair's line its label goes on: the way the line is shifted from the centres' line. */
function sideOf(a: Rect, b: Rect, s: Segment, offset: number): Side {
  if (offset === 0) return 'on';
  const c = segmentBetween(a, b, 0);
  if (!c) return 'on';
  const m = labelAt(s);
  const o = labelAt(c);
  return Math.abs(s.x2 - s.x1) >= Math.abs(s.y2 - s.y1) ? (m.y < o.y ? 'above' : 'below') : m.x < o.x ? 'left' : 'right';
}

/** The visible line stops a little before the tip, under its arrowhead. */
function shaft(s: Segment): Segment {
  const l = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  if (l === 0) return s;
  const back = Math.min(HEAD / 2, l / 2) / l;
  return { ...s, x2: s.x2 - (s.x2 - s.x1) * back, y2: s.y2 - (s.y2 - s.y1) * back };
}

/** A tag's anchor (its middle on the side toward the card) and its stub from the card's edge. */
function tagPlace(r: Rect, dir: 'out' | 'in', i: number): { at: Point; stub: Segment } {
  const y = r.y + TAG_TOP + i * TAG_STEP;
  const edgeY = Math.min(Math.max(y, r.y + 8), Math.max(r.y + 8, r.y + r.h - 8));
  if (dir === 'out') return { at: { x: r.x + r.w + STUB, y }, stub: { x1: r.x + r.w, y1: edgeY, x2: r.x + r.w + STUB, y2: y } };
  return { at: { x: r.x - STUB, y }, stub: { x1: r.x, y1: edgeY, x2: r.x - STUB, y2: y } };
}

/** The cards one card's lines reach, in either direction, with the card itself. */
export function touchedBy(world: World, cardId: string): Set<string> {
  const near = new Set([cardId]);
  for (const l of world.lines) {
    if (l.from === cardId) near.add(l.to);
    if (l.to === cardId) near.add(l.from);
  }
  return near;
}

/** The lines between cards on this board, and the tags for lines to cards on other boards. */
function layout(world: World, boardId: string, rects: ReadonlyMap<string, Rect>): { drawn: Drawn[]; tags: Tag[] } {
  const keys = new Set(world.lines.map((l) => keyOf(l.from, l.to)));
  const drawn: Drawn[] = [];
  const out = new Map<string, Tag[]>();
  const into = new Map<string, Tag[]>();
  const boardName = (c: WorldCard) => world.boards.find((b) => b.id === c.boardId)?.name ?? '';
  for (const l of world.lines) {
    const a = rects.get(l.from);
    const b = rects.get(l.to);
    if (a && b) {
      const offset = keys.has(keyOf(l.to, l.from)) ? (l.from < l.to ? PAIR : -PAIR) : 0;
      const s = segmentBetween(a, b, offset);
      if (s) drawn.push({ key: keyOf(l.from, l.to), from: l.from, to: l.to, label: l.label, offset, side: sideOf(a, b, s, offset), s, at: labelAt(s) });
      continue;
    }
    // One end here, the other on another board (lines reach only live cards).
    const here = a ? l.from : b ? l.to : null;
    if (!here) continue;
    const other = world.cards.get(here === l.from ? l.to : l.from);
    if (!other || other.boardId === boardId) continue;
    const where = `${cardName(other)} · ${boardName(other)}`;
    if (here === l.from) {
      const list = out.get(here) ?? [];
      list.push({ key: keyOf(l.from, l.to), card: here, other, dir: 'out', text: `${l.label ? `${l.label} ` : ''}→ ${where}`, i: 0 });
      out.set(here, list);
    } else {
      const list = into.get(here) ?? [];
      list.push({ key: keyOf(l.from, l.to), card: here, other, dir: 'in', text: `← ${l.label ? `${l.label}, from ` : ''}${where}`, i: 0 });
      into.set(here, list);
    }
  }
  const tags: Tag[] = [];
  for (const list of [...out.values(), ...into.values()]) {
    list.sort((x, y) => x.text.localeCompare(y.text) || (x.key < y.key ? -1 : 1)).forEach((t, i) => tags.push({ ...t, i }));
  }
  return { drawn, tags };
}

export default function WorldLines({
  world,
  boardId,
  rects,
  selected,
  onGo,
  ref,
}: {
  world: World;
  boardId: string;
  /** Each card's rectangle on this board: its place, its width and its measured height. */
  rects: ReadonlyMap<string, Rect>;
  /** The selected cards: with exactly one, what it does not touch is dimmed. */
  selected: string[];
  /** Goes to a card on another board (a tag). */
  onGo(cardId: string): void;
  ref?: Ref<LinesHandle>;
}) {
  const ui = useContext(WorldUiContext);
  const { drawn, tags } = useMemo(() => layout(world, boardId, rects), [world, boardId, rects]);
  const [sel, setSel] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const draftLine = useRef<SVGLineElement>(null);
  const draftHead = useRef<SVGPolygonElement>(null);
  const now = useRef({ drawn, tags, rects, world, sel });
  now.current = { drawn, tags, rects, world, sel };

  const selLine = drawn.find((l) => l.key === sel) ?? null;
  const editLine = drawn.find((l) => l.key === editing) ?? null;
  // A card selected on the board takes the place of a selected line.
  useEffect(() => {
    if (selected.length) setSel(null);
  }, [selected]);

  const remove = (l: Drawn) => {
    setSel(null);
    void removeLine(ui, now.current.world, l.from, l.to).then(() => ui.focus(['.world-viewport']));
  };

  useImperativeHandle(ref, () => ({
    track(ids) {
      const moving = new Set(ids);
      const lines = now.current.drawn.filter((l) => moving.has(l.from) || moving.has(l.to));
      const tagged = now.current.tags.filter((t) => moving.has(t.card));
      const find = <T extends Element>(sel: string) => (svg.current?.querySelector<T>(sel) ?? layer.current?.querySelector<T>(sel)) || null;
      const parts = lines.map((l) => ({
        l,
        g: find<SVGGElement>(`[data-line="${l.key}"]`),
        label: layer.current?.querySelector<HTMLElement>(`[data-line-at="${l.key}"]`) ?? null,
      }));
      const tagParts = tagged.map((t) => ({ t, stub: find<SVGLineElement>(`[data-tag-stub="${t.key}"]`), el: find<HTMLElement>(`[data-tag-at="${t.key}"]`) }));
      const base = now.current.rects;
      return (at) => {
        const rectOf = (id: string): Rect | undefined => {
          const r = base.get(id);
          const p = at.get(id);
          return r && p ? { ...r, x: p.x, y: p.y } : r;
        };
        for (const { l, g, label } of parts) {
          const a = rectOf(l.from);
          const b = rectOf(l.to);
          const s = a && b ? segmentBetween(a, b, l.offset) : null;
          if (!g) continue;
          g.style.display = s ? '' : 'none';
          if (label) label.style.display = s ? '' : 'none';
          if (!s) continue;
          paintLine(g, s);
          if (label) label.style.transform = translate(labelAt(s));
        }
        for (const { t, stub, el } of tagParts) {
          const r = rectOf(t.card);
          if (!r) continue;
          const place = tagPlace(r, t.dir, t.i);
          if (stub) setSeg(stub, place.stub);
          if (el) el.style.transform = translate(place.at);
        }
      };
    },
    pick(p, tolerance) {
      return hitLine(p, now.current.drawn.map((l) => ({ id: l.key, s: l.s })), tolerance);
    },
    draft(from, to) {
      const line = draftLine.current;
      const head = draftHead.current;
      const g = line?.parentElement;
      if (!line || !head || !g) return;
      if (!from || !to) {
        g.style.display = 'none';
        return;
      }
      g.style.display = '';
      const s = { x1: from.x, y1: from.y, x2: to.x, y2: to.y };
      setSeg(line, shaft(s));
      head.setAttribute('points', arrowHead(s, HEAD));
      head.style.transformOrigin = `${s.x2}px ${s.y2}px`;
    },
    select(key) {
      setSel(key);
      setEditing(null);
    },
    edit(key) {
      setSel(null);
      setEditing(key);
    },
    selectedLine: () => (now.current.drawn.some((l) => l.key === now.current.sel) ? now.current.sel : null),
    removeSelected() {
      const l = now.current.drawn.find((x) => x.key === now.current.sel);
      if (l) remove(l);
    },
  }));

  // With exactly one card selected (on this board), what it does not touch is dimmed.
  const focus = selected.length === 1 && rects.has(selected[0]!) ? selected[0]! : null;
  const dimLine = (l: { from: string; to: string }) => !!focus && l.from !== focus && l.to !== focus;

  const name = (id: string) => `“${cardName(world.cards.get(id) ?? { title: '' })}”`;
  return (
    <>
      <svg ref={svg} className="world-lines" aria-hidden="true" focusable="false">
        {drawn.map((l) => {
          const v = shaft(l.s);
          return (
            <g key={l.key} data-line={l.key} className={`world-line-group${l.key === sel ? ' selected' : ''}${dimLine(l) ? ' dim' : ''}`}>
              <line className="world-line-hit" x1={l.s.x1} y1={l.s.y1} x2={l.s.x2} y2={l.s.y2} />
              <line className="world-line" x1={v.x1} y1={v.y1} x2={v.x2} y2={v.y2} />
              <polygon className="world-line-head" points={arrowHead(l.s, HEAD)} style={{ transformOrigin: `${l.s.x2}px ${l.s.y2}px` }} />
            </g>
          );
        })}
        {tags.map((t) => {
          const { stub } = tagPlace(rects.get(t.card)!, t.dir, t.i);
          return <line key={t.key} data-tag-stub={t.key} className={`world-tag-stub${focus && focus !== t.card ? ' dim' : ''}`} x1={stub.x1} y1={stub.y1} x2={stub.x2} y2={stub.y2} />;
        })}
        <g className="world-line-draft" style={{ display: 'none' }}>
          <line ref={draftLine} className="world-line" />
          <polygon ref={draftHead} className="world-line-head" />
        </g>
      </svg>
      <div ref={layer} className="world-line-layer">
        {drawn.map((l) =>
          l.label && l.key !== editing ? (
            <span key={l.key} data-line-at={l.key} className={`world-line-spot ${l.side}${l.key === sel ? ' selected' : ''}${dimLine(l) ? ' dim' : ''}`} style={{ transform: translate(l.at) }} aria-hidden="true">
              <span className="world-line-chip" data-line-label={l.key}>
                {l.label}
              </span>
            </span>
          ) : null,
        )}
        {editLine && (
          <span key={`edit:${editLine.key}`} data-line-at={editLine.key} className="world-line-spot editing" style={{ transform: translate(editLine.at) }}>
            <LabelInput
              initial={editLine.label}
              onDone={(label, back) => {
                setEditing(null);
                if (label !== null) void relabelLine(ui, now.current.world, editLine.from, editLine.to, label);
                if (back) ui.focus(['.world-viewport']);
              }}
            />
          </span>
        )}
        {selLine && !editLine && (
          <span key={`tools:${selLine.key}`} data-line-at={selLine.key} className="world-line-spot tools" style={{ transform: translate(selLine.at) }}>
            <span role="group" aria-label={`The line from ${name(selLine.from)} to ${name(selLine.to)}`} className="world-line-tools">
              <button
                type="button"
                onClick={() => {
                  const l = selLine;
                  void flipLine(ui, world, l.from, l.to).then((r) => {
                    if (r === 'flipped') setSel(keyOf(l.to, l.from));
                  });
                }}
              >
                Flip
              </button>
              <button type="button" onClick={() => remove(selLine)}>
                Delete
              </button>
            </span>
          </span>
        )}
        {tags.map((t) => (
          <span key={t.key} data-tag-at={t.key} className={`world-tag ${t.dir}${focus && focus !== t.card ? ' dim' : ''}`} style={{ transform: translate(tagPlace(rects.get(t.card)!, t.dir, t.i).at) }}>
            <button type="button" className="world-tag-button" data-tag={t.key} onClick={() => onGo(t.other.id)}>
              {t.text}
            </button>
          </span>
        ))}
      </div>
    </>
  );
}

const translate = (p: Point) => `translate(${p.x}px, ${p.y}px)`;

function setSeg(el: Element, s: Segment) {
  el.setAttribute('x1', String(s.x1));
  el.setAttribute('y1', String(s.y1));
  el.setAttribute('x2', String(s.x2));
  el.setAttribute('y2', String(s.y2));
}

/** Puts a drawn line (its group: the wide line, the visible one, the head) on a new segment. */
function paintLine(g: SVGGElement, s: Segment) {
  const [hit, line, head] = g.children as unknown as [SVGLineElement, SVGLineElement, SVGPolygonElement];
  setSeg(hit, s);
  setSeg(line, shaft(s));
  head.setAttribute('points', arrowHead(s, HEAD));
  head.style.transformOrigin = `${s.x2}px ${s.y2}px`;
}

/** The label field at a line's middle: Enter or leaving it saves; Escape leaves the label as it was. `back`: focus goes back to the board. */
function LabelInput({ initial, onDone }: { initial: string; onDone(label: string | null, back: boolean): void }) {
  const [value, setValue] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const latest = useRef({ value, onDone });
  latest.current = { value, onDone };
  const finish = (label: string | null, back: boolean) => {
    if (done.current) return;
    done.current = true;
    latest.current.onDone(label, back);
  };
  useEffect(() => {
    done.current = false;
    input.current?.focus({ preventScroll: true });
    input.current?.select();
    // Gone before Enter or leaving it (its line left the board): what was typed is saved.
    return () => {
      if (!done.current && latest.current.value !== initial) finish(latest.current.value, false);
    };
  }, []);
  return (
    <input
      ref={input}
      className="world-line-input"
      aria-label="Label of the line"
      value={value}
      maxLength={40}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(value, false)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(value, true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          finish(null, true);
        }
      }}
    />
  );
}
