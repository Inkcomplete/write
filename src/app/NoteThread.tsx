import type { ReactNode } from 'react';
import { formatNoteDate } from './format';
import type { Message } from '../notes/fold';

/** `<name> · <date>` or `<date>`, then ` (edited)` when the shown wording is an edit. */
export function metaLine(m: Pick<Message, 'author' | 'at' | 'edited'>): string {
  const date = formatNoteDate(m.at);
  const who = m.author?.trim();
  return `${who && date ? `${who} · ${date}` : who || date}${m.edited ? ' (edited)' : ''}`;
}

/**
 * The other wordings of a message, written on another device at the same time as the one shown (D2).
 * `Use this wording` and `Keep the one above` each write one edit naming every current wording.
 */
export function OtherWordings({
  message,
  about,
  enabled,
  onChoose,
}: {
  message: Message;
  /** What the buttons' names add: `note on “…”`. */
  about: string;
  enabled: boolean;
  onChoose(text: string): void;
}) {
  if (message.others.length === 0) return null;
  return (
    <div className="postit-others">
      {message.others.map((w) => (
        <div key={w.id} className="postit-other">
          <p className="postit-other-head">Another wording, from another device:</p>
          <p className="postit-text">{w.text}</p>
          {enabled && (
            <div className="postit-actions">
              <button type="button" aria-label={`Use this wording: ${about}`} onClick={() => onChoose(w.text)}>
                Use this wording
              </button>
              <button type="button" aria-label={`Keep the one above: ${about}`} onClick={() => onChoose(message.text)}>
                Keep the one above
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * A note's replies, oldest first; replies in the trash are not shown. With `actions`, each reply
 * offers `Edit` and `Move to trash`; `box` is shown under the reply being edited.
 */
export function NoteThread({
  replies,
  about,
  actions,
  editing,
  box,
  onEdit,
  onTrash,
  onChoose,
}: {
  replies: Message[];
  /** The post-it's name, lowered: `note on “…”`. */
  about: string;
  actions: boolean;
  editing: string | null;
  box: ReactNode;
  onEdit(reply: Message, button: HTMLButtonElement): void;
  onTrash(reply: Message, button: HTMLButtonElement): void;
  onChoose(reply: Message, text: string): void;
}) {
  const shown = replies.filter((r) => !r.trashed);
  if (shown.length === 0) return null;
  return (
    <ol className="postit-thread">
      {shown.map((r, i) => {
        const which = `reply ${i + 1} to ${about}`;
        return (
          <li key={r.id} className="postit-reply">
            <p className="postit-meta">{metaLine(r)}</p>
            {editing === r.id ? (
              box
            ) : (
              <>
                <p className="postit-text">{r.text}</p>
                <OtherWordings message={r} about={which} enabled={actions} onChoose={(text) => onChoose(r, text)} />
                {actions && (
                  <div className="postit-actions">
                    <button type="button" aria-label={`Edit: ${which}`} onClick={(e) => onEdit(r, e.currentTarget)}>
                      Edit
                    </button>
                    <button type="button" aria-label={`Move to trash: ${which}`} onClick={(e) => onTrash(r, e.currentTarget)}>
                      Move to trash
                    </button>
                  </div>
                )}
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}
