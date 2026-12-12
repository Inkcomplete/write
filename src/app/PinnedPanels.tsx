// Pinned Sideworld entries (brief: sideworld-menu): small floating panels over the Write view, so the
// writer can read an entry while typing. Not modal: no backdrop, focus is not trapped, the text
// behind stays usable. Each panel shows the saved entry read-only and follows it (an edit or a rename
// shows without pinning again). Moved by its header (mouse, touch) or by the Move button's arrow
// keys; resized by the browser's own corner handle; always kept inside the window. A view only: not
// counted, not in History, never sent to Claude.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { JSONContent } from '@tiptap/core';
import { BIBLE_TYPE_LABELS, UNTITLED_ENTRY } from './bibleLabels';
import { getStore } from './store';
import { pictureSource } from './pictureSource';
import { bookHref, navigate } from './router';
import { useProject } from './useProject';
import {
  MOVE_STEP,
  PANEL_HEIGHT,
  PANEL_WIDTH,
  clampTo,
  placePin,
  unpinEntry,
  usePins,
  type Pin,
} from './pins';
import { mdToDoc, type PictureAttrs } from '../editor/markdown';
import type { PictureExt } from '../project/paths';
import type { BibleMeta } from '../project/types';

/** Narrower than this, Pin open is not offered and pinned panels are not shown. */
const NARROW = '(max-width: 759.98px)';

/** Whether the window is wide enough for pinned panels; follows the window as it changes. */
export function useWideEnough(): boolean {
  const query = () => (typeof window.matchMedia === 'function' ? window.matchMedia(NARROW) : null);
  const [wide, setWide] = useState(() => !query()?.matches);
  useEffect(() => {
    const mq = query();
    if (!mq) return;
    const onChange = () => setWide(!mq.matches);
    onChange();
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return wide;
}

/** Stacking: the panel at the front is highest; all stay below the app's menus and dialogs (app.css). */
const Z_BASE = 3;

/**
 * The book's pinned panels, while the Write view shows (the caller decides: not in other views or
 * focus mode). `focusText` puts focus in the open text (Escape in a panel; Unpin with nowhere else).
 */
export default function PinnedPanels({ projectId, focusText }: { projectId: string; focusText(): void }) {
  const wide = useWideEnough();
  const pins = usePins(projectId);
  const bible = useProject((s) => s.bible);
  const ready = useProject((s) => s.status === 'ready' && s.manifest?.id === projectId);
  const [stack, setStack] = useState<string[]>([]);
  const [hint, setHint] = useState('');

  // An entry that is not in the book any more (moved to the trash, here or on another device) is unpinned.
  useEffect(() => {
    if (!ready) return;
    for (const p of pins) if (!bible.some((e) => e.id === p.id)) unpinEntry(projectId, p.id);
  }, [ready, bible, pins, projectId]);

  if (!wide) return null;
  const shown = pins.flatMap((pin) => {
    const meta = bible.find((e) => e.id === pin.id);
    return meta ? [{ pin, meta }] : [];
  });
  if (shown.length === 0) return null;
  const rank = (id: string) => {
    const at = stack.indexOf(id);
    return at < 0 ? -1 : at;
  };
  // The newest pins sit above older ones until one is brought to the front.
  const order = [...shown].sort((a, b) => rank(a.pin.id) - rank(b.pin.id) || pins.indexOf(a.pin) - pins.indexOf(b.pin));
  const front = (id: string) => setStack((s) => (s[s.length - 1] === id ? s : [...s.filter((x) => x !== id), id]));

  return createPortal(
    <div className="pin-layer">
      <p role="status" className="sr-only">
        {hint}
      </p>
      {shown.map(({ pin, meta }) => (
        <PinnedPanel
          key={pin.id}
          projectId={projectId}
          pin={pin}
          meta={meta}
          z={Z_BASE + order.findIndex((o) => o.pin.id === pin.id)}
          onFront={() => front(pin.id)}
          onMoveFocus={() => setHint('Use the arrow keys to move.')}
          focusText={focusText}
        />
      ))}
    </div>,
    document.body,
  );
}

function PinnedPanel({
  projectId,
  pin,
  meta,
  z,
  onFront,
  onMoveFocus,
  focusText,
}: {
  projectId: string;
  pin: Pin;
  meta: BibleMeta;
  z: number;
  onFront(): void;
  onMoveFocus(): void;
  focusText(): void;
}) {
  const title = meta.title || UNTITLED_ENTRY;
  const ref = useRef<HTMLElement>(null);
  const [at, setAt] = useState({ x: pin.x, y: pin.y });
  const atNow = useRef(at);
  atNow.current = at;
  // Where focus was before it came into this panel: where Unpin sends it back.
  const before = useRef<HTMLElement | null>(null);
  const body = useEntryBody(projectId, meta);

  useEffect(() => setAt({ x: pin.x, y: pin.y }), [pin.x, pin.y]);

  const size = () => {
    const el = ref.current;
    return {
      w: el?.offsetWidth || pin.w || PANEL_WIDTH,
      h: el?.offsetHeight || pin.h || Math.min(PANEL_HEIGHT, Math.round(window.innerHeight * 0.6)),
    };
  };
  const sizeNow = useRef(size);
  sizeNow.current = size;
  /** Moves the panel, kept inside the window; `save` remembers the place. */
  const moveTo = (x: number, y: number, save: boolean) => {
    const { w, h } = sizeNow.current();
    const next = clampTo(x, y, w, h);
    setAt(next);
    if (save) placePin(projectId, pin.id, next);
  };
  const moveRef = useRef(moveTo);
  moveRef.current = moveTo;

  // Kept inside the window when it opens and whenever the window changes size.
  useLayoutEffect(() => {
    const keepIn = () => moveRef.current(atNow.current.x, atNow.current.y, true);
    keepIn();
    window.addEventListener('resize', keepIn);
    return () => window.removeEventListener('resize', keepIn);
  }, []);

  // Any change of size (the writer's, or the shrink of a smaller window) keeps it inside the window.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => moveRef.current(atNow.current.x, atNow.current.y, true));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Only the size the writer gives it with the corner handle is remembered: a size that changed
  // between pressing on the panel and letting go. A window that shrinks it is not remembered, so
  // the panel grows back to the kept size when the window does.
  const onPanelPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    onFront();
    const el = e.currentTarget;
    const start = { w: el.offsetWidth, h: el.offsetHeight };
    const done = (end: PointerEvent) => {
      if (end.pointerId !== e.pointerId) return;
      window.removeEventListener('pointerup', done);
      window.removeEventListener('pointercancel', done);
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (!w || !h || (w === start.w && h === start.h)) return;
      placePin(projectId, pin.id, { w, h });
      moveRef.current(atNow.current.x, atNow.current.y, true);
    };
    window.addEventListener('pointerup', done);
    window.addEventListener('pointercancel', done);
  };

  // Dragging by the header, with a mouse, a pen or a finger.
  const drag = useRef<{ id: number; dx: number; dy: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('button')) return;
    e.preventDefault();
    drag.current = { id: e.pointerId, dx: e.clientX - at.x, dy: e.clientY - at.y };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (d?.id === e.pointerId) moveTo(e.clientX - d.dx, e.clientY - d.dy, false);
  };
  const endDrag = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (d?.id !== e.pointerId) return;
    drag.current = null;
    moveTo(e.clientX - d.dx, e.clientY - d.dy, true);
  };

  const onMoveKey = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step) return;
    e.preventDefault();
    moveTo(at.x + step[0]! * MOVE_STEP, at.y + step[1]! * MOVE_STEP, true);
  };

  const unpin = () => {
    const back = before.current;
    if (back?.isConnected && !back.closest('.pin-panel')) back.focus();
    else focusText();
    unpinEntry(projectId, pin.id);
  };

  const style: React.CSSProperties = { left: at.x, top: at.y, zIndex: z };
  if (pin.w && pin.h) Object.assign(style, { width: pin.w, height: pin.h });
  const aliases = meta.aliases.join(', ');

  return (
    <section
      ref={ref}
      role="dialog"
      aria-label={`Pinned: ${title}`}
      className="pin-panel"
      style={style}
      onPointerDown={onPanelPointerDown}
      onFocus={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) before.current = e.relatedTarget as HTMLElement | null;
        onFront();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        focusText();
      }}
    >
      <header className="pin-head" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
        <h2 className="pin-title" title={title}>
          {title}
        </h2>
        <span className="pin-buttons">
          <button type="button" className="pin-move" aria-label={`Move the pinned entry ${title}`} onKeyDown={onMoveKey} onFocus={onMoveFocus}>
            Move
          </button>
          <button type="button" onClick={() => navigate(bookHref(projectId, { bibleId: meta.id }))}>
            Open
          </button>
          <button type="button" onClick={unpin}>
            Unpin
          </button>
        </span>
      </header>
      <div className="pin-body" tabIndex={0} aria-label={`Text of ${title}`}>
        <p className="pin-kind">
          {BIBLE_TYPE_LABELS[meta.type]}
          {aliases && <span className="pin-aliases"> · Also called: {aliases}</span>}
        </p>
        {body !== null && <EntryText projectId={projectId} body={body} />}
      </div>
    </section>
  );
}

/** The entry's saved text, read again whenever the book's list of entries is (every save, every sync). */
function useEntryBody(projectId: string, meta: BibleMeta): string | null {
  const [body, setBody] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    getStore()
      .readBibleEntry(projectId, meta.id)
      .then(
        (entry) => !gone && setBody(entry.body),
        () => {},
      );
    return () => {
      gone = true;
    };
  }, [projectId, meta]);
  return body;
}

/** The text read-only: paragraphs with their bold and italic, and pictures with their descriptions. */
function EntryText({ projectId, body }: { projectId: string; body: string }) {
  const doc = mdToDoc(body);
  return (
    <div className="pin-text">
      {(doc.content ?? []).map((node, i) =>
        node.type === 'picture' ? (
          <PinnedPicture key={i} projectId={projectId} attrs={node.attrs as PictureAttrs} />
        ) : node.content?.length ? (
          <p key={i}>{node.content.map(inline)}</p>
        ) : null,
      )}
    </div>
  );
}

function inline(node: JSONContent, i: number): ReactNode {
  let out: ReactNode = node.text ?? '';
  const marks = (node.marks ?? []).map((m) => m.type);
  if (marks.includes('italic')) out = <em>{out}</em>;
  if (marks.includes('bold')) out = <strong>{out}</strong>;
  return <span key={i}>{out}</span>;
}

/** A picture from this device's store (a `blob:` URL, revoked when it goes), or its description in a frame. */
function PinnedPicture({ projectId, attrs }: { projectId: string; attrs: PictureAttrs }) {
  const [url, setUrl] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => pictureSource(projectId).subscribe((what) => what === 'pictures' && setTick((n) => n + 1)), [projectId]);
  useEffect(() => {
    let gone = false;
    let made: string | null = null;
    pictureSource(projectId)
      .load(attrs.id, attrs.ext as PictureExt)
      .then(
        (state) => {
          if (gone || state.kind !== 'here' || typeof URL.createObjectURL !== 'function') return;
          made = URL.createObjectURL(state.blob);
          setUrl(made);
        },
        () => {},
      );
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [projectId, attrs.id, attrs.ext, tick]);
  return (
    <figure className={url ? 'pin-picture' : 'pin-picture missing'}>
      {url ? <img src={url} alt={attrs.description} draggable={false} /> : <p className="pin-picture-description">{attrs.description}</p>}
      {attrs.caption && <figcaption>{attrs.caption}</figcaption>}
    </figure>
  );
}
