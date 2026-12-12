// A card's side panel (Task 5; the same component on the Board and in the Outline): its title and
// text (the editor a Sideworld entry has, through the card draft: journalled, autosaved, in
// History), its state and width (its placing file only), its area, its connections as sentences,
// and its actions. Escape or Close closes it; the caller puts focus back where it was opened from.
import { useContext, useEffect, useId, useRef, useState } from 'react';
import SceneEditor from '../editor/SceneEditor';
import HistoryPanel from './HistoryPanel';
import { PictureHostFor } from './InsertPicture';
import { flushPendingSave, useCardDraft } from './autosave';
import { useWorld } from './useWorld';
import { useProject } from './useProject';
import { bookHref } from './router';
import { LinkDialog, MoveAreaDialog, MoveBoardDialog, SendDialog } from './WorldDialogs';
import { STATE_LABELS, cardName } from './worldWords';
import { WorldUiContext, moveCardsToArea, moveCardsToBoard, trashCards, withUndo } from './worldUi';
import { areaOf } from '../world/layout';
import { connectionsOf, type World, type WorldCard } from '../world/model';
import type { CardState, CardWidth } from '../world/types';

const WIDTHS: [CardWidth, string][] = [
  ['s', 'Narrow'],
  ['m', 'Medium'],
  ['l', 'Wide'],
];

type Dialog = 'link' | 'board' | 'area' | 'send' | null;

export default function WorldCardPanel({
  projectId,
  cardId,
  onClose,
  selectTitle = false,
}: {
  projectId: string;
  cardId: string;
  onClose(): void;
  /** Select the title once it shows (a new card), so typing replaces `Untitled card`. */
  selectTitle?: boolean;
}) {
  const ui = useContext(WorldUiContext);
  const world = useWorld((s) => s.world);
  const openCardId = useWorld((s) => s.openCardId);
  const cardMissing = useWorld((s) => s.cardMissing);
  const bible = useProject((s) => s.bible);
  const { draft, edit } = useCardDraft(projectId);
  const [dialog, setDialog] = useState<Dialog>(null);
  const root = useRef<HTMLElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const headingId = useId();

  // Open the card in useWorld (its text read, or its unsaved text); close it when the panel goes.
  useEffect(() => {
    void useWorld.getState().openCard(cardId);
  }, [cardId]);
  useEffect(() => () => void useWorld.getState().openCard(null), []);
  // Sync closed it (removed, or in the trash elsewhere): the panel goes too.
  const closed = useRef(onClose);
  closed.current = onClose;
  useEffect(() => {
    if (cardMissing === cardId && openCardId === null) closed.current();
  }, [cardMissing, openCardId, cardId]);

  const ready = draft?.meta.id === cardId ? draft : null;
  // The card whose title was selected: the panel stays open from one new card to the next.
  const selected = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || !selectTitle || selected.current === cardId) return;
    selected.current = cardId;
    titleInput.current?.focus();
    titleInput.current?.select();
  }, [ready, selectTitle, cardId]);

  const card = world.cards.get(cardId) ?? null;
  const board = world.boards.find((b) => b.id === card?.boardId) ?? null;
  const area = board && card ? areaOf(board, card) : null;
  const inSideworld = !!card?.sideworld && bible.some((e) => e.id === card.sideworld);

  const back = (action: string) => requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-panel-action="${action}"]`)?.focus());
  const closeDialog = (action: string) => {
    setDialog(null);
    back(action);
  };

  /** Writes the state or width; false (said on the status line) when it could not be written. */
  const place = async (change: { state?: CardState; width?: CardWidth }): Promise<boolean> => {
    const was = card ? { state: card.state, width: card.width } : null;
    const done = await withUndo(
      ui,
      (s, p) => s.placeCards(p, [{ id: cardId, ...change }]),
      (s, p) => (was ? s.placeCards(p, [{ id: cardId, ...(change.state ? { state: was.state } : { width: was.width }) }]) : Promise.resolve(0)),
    );
    if (done === null) ui.say(change.state ? 'The card’s state could not be changed.' : 'The card’s width could not be changed.');
    return done !== null;
  };

  return (
    <section ref={root} className="world-panel" aria-label="Card" onKeyDown={(e) => {
      if (e.key === 'Escape' && !dialog) {
        e.stopPropagation();
        onClose();
      }
    }}>
      <div className="world-panel-head">
        <h3 id={headingId}>{card ? cardName(card) : 'Card'}</h3>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
      {!ready ? (
        <p className="muted">Opening the card…</p>
      ) : (
        <>
          <div className="field">
            <label htmlFor={`${headingId}-title`}>Title</label>
            <input ref={titleInput} id={`${headingId}-title`} value={ready.meta.title} onChange={(e) => edit(cardId, { meta: { title: e.target.value } })} />
          </div>
          {card && (
            <div className="world-panel-pairs">
              <Radios legend="State" value={card.state} options={(['idea', 'settled', 'question'] as const).map((s) => [s, STATE_LABELS[s]])} onChange={(state) => place({ state })} />
              <Radios legend="Width" value={card.width} options={WIDTHS} onChange={(width) => place({ width })} />
            </div>
          )}
          <PictureHostFor key={ready.key} projectId={projectId} where="card">
            {(pictures) => (
              <div className="world-panel-text">
                <div className="entry-notes-bar">{pictures.button}</div>
                <SceneEditor body={ready.body} onChange={(body) => edit(cardId, { body })} label="Card text" pictures={pictures.editorOptions} onEditor={pictures.onEditor} />
                {pictures.ui}
              </div>
            )}
          </PictureHostFor>
        </>
      )}
      {card && (
        <>
          {board && (
            <p className="world-panel-area">
              <span>{area ? `Area: ${area.name || 'Untitled area'}` : 'Not in an area'}</span>
              <button type="button" data-panel-action="area" onClick={() => setDialog('area')}>
                Move to area…
              </button>
            </p>
          )}
          <Connections world={world} card={card} />
          <div className="world-panel-actions">
            <button type="button" data-panel-action="link" onClick={() => setDialog('link')}>
              Link to…
            </button>
            {inSideworld ? (
              <a className="button-link" href={bookHref(projectId, { bibleId: card.sideworld! })}>
                Open in Sideworld
              </a>
            ) : (
              <button type="button" data-panel-action="send" onClick={() => setDialog('send')}>
                Send to Sideworld…
              </button>
            )}
            <button type="button" data-panel-action="board" onClick={() => setDialog('board')}>
              Move to board…
            </button>
            <button type="button" className="btn-warn-quiet" onClick={() => void trashCards(world, [cardId], ui).then(onClose)}>
              Move to trash
            </button>
          </div>
          <details className="world-history">
            <summary>History</summary>
            <HistoryOf projectId={projectId} card={card} body={ready?.body ?? card.body} />
          </details>
        </>
      )}
      {dialog === 'link' && (
        <LinkDialog
          world={world}
          cardId={cardId}
          onClose={() => closeDialog('link')}
          onLink={(to, label) => {
            closeDialog('link');
            const existing = world.lines.find((l) => l.from === cardId && l.to === to);
            const other = cardName(world.cards.get(to) ?? { title: '' });
            const me = cardName(card ?? { title: '' });
            void useWorld
              .getState()
              .act((s, p) => s.setLine(p, cardId, to, { label }))
              .then((r) => {
                if (r === null || r === 'no-card') return;
                const clean = label.trim();
                if (!existing) ui.say(`Linked “${me}” to “${other}”.`);
                else if (existing.label === clean) ui.say(`“${me}” was already linked to “${other}”, so nothing was added.`);
                else ui.say(`“${me}” was already linked to “${other}”, so nothing was added. ${clean ? `The label is now “${clean}”.` : 'The line has no label now.'}`);
              });
          }}
        />
      )}
      {dialog === 'board' && (
        <MoveBoardDialog
          world={world}
          cardIds={[cardId]}
          onClose={() => closeDialog('board')}
          onMove={(to) => {
            closeDialog('board');
            void moveCardsToBoard(world, [cardId], to, ui);
          }}
        />
      )}
      {dialog === 'area' && board && card && (
        <MoveAreaDialog
          world={world}
          cardIds={[cardId]}
          boardId={board.id}
          current={area?.id ?? ''}
          onClose={() => closeDialog('area')}
          onMove={(to) => {
            closeDialog('area');
            void moveCardsToArea(world, [cardId], board.id, to, ui);
          }}
        />
      )}
      {dialog === 'send' && (
        <SendDialog
          world={world}
          cardId={cardId}
          onClose={() => closeDialog('send')}
          onSend={(type) => {
            setDialog(null);
            void (async () => {
              await flushPendingSave(); // what is typed goes in the entry
              const entry = await useWorld.getState().act((s, p) => s.sendCardToSideworld(p, cardId, type));
              if (!entry) return back('send');
              await useProject.getState().refreshBook(projectId);
              ui.say(`“${cardName(card ?? { title: '' })}” is now a story bible entry.`);
              requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('.world-panel-actions a')?.focus());
            })();
          }}
        />
      )}
    </section>
  );
}

function Radios<T extends string>({
  legend,
  value,
  options,
  onChange,
}: {
  legend: string;
  value: T;
  options: readonly (readonly [T, string])[];
  /** Resolves false when the choice could not be written: the stored value shows again. */
  onChange(v: T): Promise<boolean>;
}) {
  const name = useId();
  // The choice shows at once; the stored value (read back after the write, or from sync) wins when it changes.
  const [shown, setShown] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setShown(value);
  }
  return (
    <fieldset className="world-radios">
      <legend>{legend}</legend>
      {options.map(([v, label]) => (
        <label key={v}>
          <input
            type="radio"
            name={name}
            checked={shown === v}
            onChange={() => {
              setShown(v);
              void onChange(v).then((ok) => {
                if (!ok) setShown(value);
              });
            }}
          />
          {label}
        </label>
      ))}
    </fieldset>
  );
}

function HistoryOf({ projectId, card, body }: { projectId: string; card: WorldCard; body: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const details = ref.current?.closest('details');
    if (!details) return;
    const toggle = () => setOpen(details.open);
    details.addEventListener('toggle', toggle);
    return () => details.removeEventListener('toggle', toggle);
  }, []);
  return (
    <div ref={ref}>
      {open && (
        <HistoryPanel
          projectId={projectId}
          item={{ id: card.id, kind: 'card', title: cardName(card) }}
          current={body}
          onRestored={() => requestAnimationFrame(() => ref.current?.closest('.world-panel')?.querySelector<HTMLElement>('[aria-label="Card text"]')?.focus())}
        />
      )}
    </div>
  );
}

/** The lines leaving and reaching the card, as sentences, each a way to the card at the other end. */
function Connections({ world, card }: { world: World; card: WorldCard }) {
  const ui = useContext(WorldUiContext);
  const { out, in: into } = connectionsOf(world, card.id);
  const headingId = useId();
  const elsewhere = (c: WorldCard) => (c.boardId !== card.boardId ? ` · ${world.boards.find((b) => b.id === c.boardId)?.name ?? ''}` : '');
  const byName = (a: { card: WorldCard }, b: { card: WorldCard }) => cardName(a.card).localeCompare(cardName(b.card)) || (a.card.id < b.card.id ? -1 : 1);
  const rows = [
    ...[...out].sort(byName).map((o) => ({ dir: 'out' as const, other: o.card, label: o.label, from: card.id, to: o.card.id })),
    ...[...into].sort(byName).map((i) => ({ dir: 'in' as const, other: i.card, label: i.label, from: i.card.id, to: card.id })),
  ];
  const flip = async (r: (typeof rows)[number]) => {
    const result = await useWorld.getState().act((s, p) => s.flipLine(p, r.from, r.to));
    // The row's key turns round with the line: focus goes to the line, now the other way.
    ui.focus([result === 'flipped' ? `[data-connection="${r.to}>${r.from}"]` : `[data-connection="${r.from}>${r.to}"]`, `#${CSS.escape(headingId)}`]);
    if (result === 'taken') {
      const [a, b] = r.dir === 'out' ? [r.other, card] : [card, r.other];
      ui.say(`There is already a line from “${cardName(a)}” to “${cardName(b)}”.`);
    } else if (result === 'flipped') {
      const [a, b] = r.dir === 'out' ? [r.other, card] : [card, r.other];
      ui.say(`The line now runs from “${cardName(a)}” to “${cardName(b)}”.`);
    }
  };
  const remove = async (r: (typeof rows)[number]) => {
    const [a, b] = r.dir === 'out' ? [card, r.other] : [r.other, card];
    // Focus goes to the next connection (or the one before), else to the heading.
    const at = rows.indexOf(r);
    const next = [rows[at + 1], rows[at - 1]].filter((x) => !!x).map((x) => `[data-connection="${x.from}>${x.to}"]`);
    const result = await useWorld.getState().act((s, p) => s.setLine(p, r.from, r.to, { gone: true }));
    ui.focus([...next, `#${CSS.escape(headingId)}`]);
    if (result === 'set') ui.say(`Removed the line from “${cardName(a)}” to “${cardName(b)}”.`);
  };
  return (
    <div className="world-connections">
      <h4 id={headingId} tabIndex={-1}>
        Connections
      </h4>
      {rows.length === 0 ? (
        <p className="muted">No connections yet.</p>
      ) : (
        <ul aria-labelledby={headingId}>
          {rows.map((r) => {
            const name = cardName(r.other);
            const sentence =
              r.dir === 'out' ? `${r.label ? `${r.label} ` : ''}→ ${name}${elsewhere(r.other)}` : `← ${r.label ? `${r.label}, ` : ''}from ${name}${elsewhere(r.other)}`;
            return (
              <li key={`${r.from}>${r.to}`}>
                <button type="button" className="world-connection" data-connection={`${r.from}>${r.to}`} onClick={() => ui.showCard(r.other.id)}>
                  {sentence}
                </button>
                <span className="world-connection-tools">
                  <LabelField key={`${r.from}>${r.to}`} label={r.label} name={r.dir === 'out' ? `Label of the line to ${name}` : `Label of the line from ${name}`} onDone={(label) => {
                    if (label.trim() !== r.label) void useWorld.getState().act((s, p) => s.setLine(p, r.from, r.to, { label }));
                  }} />
                  <button type="button" onClick={() => void flip(r)}>
                    Flip
                  </button>
                  <button type="button" onClick={() => void remove(r)}>
                    Remove
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function LabelField({ label, name, onDone }: { label: string; name: string; onDone(label: string): void }) {
  const [value, setValue] = useState(label);
  // A label saved (here, or by sync) shows as stored: the field stays mounted, so focus stays in it.
  const [seen, setSeen] = useState(label);
  if (seen !== label) {
    setSeen(label);
    setValue(label);
  }
  return (
    <input
      className="world-line-label"
      aria-label={name}
      value={value}
      maxLength={40}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => onDone(value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          onDone(value);
        } else if (e.key === 'Escape' && value !== label) {
          e.stopPropagation();
          setValue(label);
        }
      }}
    />
  );
}
