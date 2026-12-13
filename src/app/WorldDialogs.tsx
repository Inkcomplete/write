// The dialogs of Rule the World's card panel and Outline (Task 5): Link to…, Move to board…, Move
// to an area, Change state… and Send to Sideworld. Each is the app's Modal: focus starts in it,
// stays in it, and Escape or Cancel closes it; the caller puts focus back where it came from.
import { useId, useMemo, useState, type ReactNode } from 'react';
import Modal from './Modal';
import { BIBLE_TYPE_LABELS } from './bibleLabels';
import { BIBLE_TYPES, type BibleType } from '../project/types';
import { isLive, type World, type WorldCard } from '../world/model';
import type { CardState } from '../world/types';
import { STATE_LABELS, cardName, cardsSaid } from './worldWords';

/** The Link to… search shows at most this many cards. */
export const LINK_RESULTS = 50;

/** A dialog with a heading, its body, and an action and Cancel at the foot. */
function Shell({
  title,
  action,
  disabled = false,
  onAction,
  onClose,
  children,
}: {
  title: string;
  action: string;
  disabled?: boolean;
  onAction(): void;
  onClose(): void;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <Modal labelledBy={titleId} onClose={onClose} className="dialog world-dialog">
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!disabled) onAction();
        }}
      >
        <h2 id={titleId}>{title}</h2>
        {children}
        <div className="dialog-actions">
          <button type="submit" className="btn-primary" disabled={disabled}>
            {action}
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Radio buttons in a fieldset; `legend` may be visually hidden (the dialog's heading says it). */
function Choices<T extends string>({ legend, options, value, onChange }: { legend: string; options: { value: T; label: string }[]; value: T | null; onChange(v: T): void }) {
  const name = useId();
  return (
    <fieldset className="world-choices">
      <legend className="sr-only">{legend}</legend>
      {options.map((o) => (
        <label key={o.value} className="world-choice">
          <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}

/** The live cards whose title holds `query`, then those whose text holds it; never `self`. */
export function findCards(world: World, self: string, query: string): WorldCard[] {
  const q = query.trim().toLocaleLowerCase();
  const live = [...world.cards.values()].filter((c) => c.id !== self && isLive(world, c));
  const byTitle = (a: WorldCard, b: WorldCard) => cardName(a).localeCompare(cardName(b)) || (a.id < b.id ? -1 : 1);
  if (!q) return live.sort(byTitle);
  const inTitle = live.filter((c) => c.title.toLocaleLowerCase().includes(q)).sort(byTitle);
  const inText = live.filter((c) => !c.title.toLocaleLowerCase().includes(q) && c.body.toLocaleLowerCase().includes(q)).sort(byTitle);
  return [...inTitle, ...inText];
}

const boardName = (world: World, id: string | null) => world.boards.find((b) => b.id === id)?.name ?? '';

export function LinkDialog({ world, cardId, onLink, onClose }: { world: World; cardId: string; onLink(to: string, label: string): void; onClose(): void }) {
  const [query, setQuery] = useState('');
  const [to, setTo] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const found = useMemo(() => findCards(world, cardId, query), [world, cardId, query]);
  const shown = found.slice(0, LINK_RESULTS);
  const searchId = useId();
  const labelId = useId();
  const self = world.cards.get(cardId);
  return (
    <Shell title={`Link “${cardName(self ?? { title: '' })}” to…`} action="Link" disabled={!to || !shown.some((c) => c.id === to)} onAction={() => to && onLink(to, label)} onClose={onClose}>
      <div className="field">
        <label htmlFor={searchId}>Search cards</label>
        <input id={searchId} type="search" value={query} autoComplete="off" onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="world-results">
        {shown.length === 0 ? (
          <p>No card matches.</p>
        ) : (
          <Choices legend="Cards" options={shown.map((c) => ({ value: c.id, label: `${cardName(c)} · ${boardName(world, c.boardId)}` }))} value={to} onChange={setTo} />
        )}
      </div>
      {found.length > LINK_RESULTS && <p>Showing the first 50. Type more to narrow it down.</p>}
      <div className="field">
        <label htmlFor={labelId}>Label (optional)</label>
        <input id={labelId} value={label} maxLength={40} autoComplete="off" onChange={(e) => setLabel(e.target.value)} />
      </div>
    </Shell>
  );
}

export function MoveBoardDialog({ world, cardIds, onMove, onClose }: { world: World; cardIds: string[]; onMove(boardId: string): void; onClose(): void }) {
  const first = world.cards.get(cardIds[0] ?? '');
  const [to, setTo] = useState<string | null>(world.boards.find((b) => b.id === first?.boardId)?.id ?? world.boards[0]?.id ?? null);
  return (
    <Shell title={`Move ${cardsSaid(world, cardIds)} to…`} action="Move" disabled={!to || cardIds.every((id) => world.cards.get(id)?.boardId === to)} onAction={() => to && onMove(to)} onClose={onClose}>
      <Choices legend="Boards" options={world.boards.map((b) => ({ value: b.id, label: b.name }))} value={to} onChange={setTo} />
    </Shell>
  );
}

/** `''` is `Not in an area`. */
export function MoveAreaDialog({
  world,
  cardIds,
  boardId,
  current,
  onMove,
  onClose,
}: {
  world: World;
  cardIds: string[];
  boardId: string;
  current: string;
  onMove(areaId: string): void;
  onClose(): void;
}) {
  const board = world.boards.find((b) => b.id === boardId);
  const [to, setTo] = useState<string>(current);
  const options = [...(board?.areas ?? []).map((a) => ({ value: a.id, label: a.name || 'Untitled area' })), { value: '', label: 'Not in an area' }];
  return (
    <Shell title={`Move ${cardsSaid(world, cardIds)} to an area`} action="Move" onAction={() => onMove(to)} onClose={onClose}>
      <Choices legend="Areas" options={options} value={to} onChange={setTo} />
    </Shell>
  );
}

export function StateDialog({ world, cardIds, onChange, onClose }: { world: World; cardIds: string[]; onChange(state: CardState): void; onClose(): void }) {
  const states = cardIds.map((id) => world.cards.get(id)?.state);
  const [to, setTo] = useState<CardState | null>(states.every((s) => s === states[0]) ? (states[0] ?? null) : null);
  return (
    <Shell title={`Change the state of ${cardsSaid(world, cardIds)}`} action="Change" disabled={!to} onAction={() => to && onChange(to)} onClose={onClose}>
      <Choices<CardState> legend="State" options={(['idea', 'settled', 'question'] as const).map((s) => ({ value: s, label: STATE_LABELS[s] }))} value={to} onChange={setTo} />
    </Shell>
  );
}

export function SendDialog({ world, cardId, onSend, onClose }: { world: World; cardId: string; onSend(type: BibleType): void; onClose(): void }) {
  const [type, setType] = useState<BibleType>('note');
  const kindId = useId();
  const helpId = useId();
  return (
    <Shell title={`Send ${cardsSaid(world, [cardId])} to Sideworld`} action="Send" onAction={() => onSend(type)} onClose={onClose}>
      <div className="field">
        <label htmlFor={kindId}>Kind of entry</label>
        <select id={kindId} value={type} aria-describedby={helpId} onChange={(e) => setType(e.target.value as BibleType)}>
          {BIBLE_TYPES.map((t) => (
            <option key={t} value={t}>
              {BIBLE_TYPE_LABELS[t]}
            </option>
          ))}
        </select>
      </div>
      <p id={helpId}>This makes a story bible entry with the card’s title and text. It is a copy: later changes to one do not change the other.</p>
    </Shell>
  );
}

/** A board's Merge into…: the other boards to choose from. */
export function MergeDialog({ world, boardId, onMerge, onClose }: { world: World; boardId: string; onMerge(intoId: string): void; onClose(): void }) {
  const name = boardName(world, boardId);
  const [to, setTo] = useState<string | null>(null);
  const others = world.boards.filter((b) => b.id !== boardId);
  return (
    <Shell title={`Merge “${name}” into…`} action="Merge" disabled={!to || !others.some((b) => b.id === to)} onAction={() => to && onMerge(to)} onClose={onClose}>
      <Choices legend="Boards" options={others.map((b) => ({ value: b.id, label: b.name }))} value={to} onChange={setTo} />
      <p>{`Every card of “${name}” moves to the board you choose, into a new area named “${name}”. Lines are kept. The board “${name}” is then removed. Its own areas are not kept.`}</p>
    </Shell>
  );
}

/** A board's Mark all cards as…: one state for every card on it. */
export function MarkAllDialog({ world, boardId, onMark, onClose }: { world: World; boardId: string; onMark(state: CardState): void; onClose(): void }) {
  const [to, setTo] = useState<CardState | null>(null);
  return (
    <Shell title={`Mark all cards on “${boardName(world, boardId)}” as…`} action="Mark" disabled={!to} onAction={() => to && onMark(to)} onClose={onClose}>
      <Choices<CardState> legend="State" options={(['idea', 'settled', 'question'] as const).map((s) => ({ value: s, label: STATE_LABELS[s] }))} value={to} onChange={setTo} />
    </Shell>
  );
}
