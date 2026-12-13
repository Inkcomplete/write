import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { BIBLE_TYPE_LABELS } from './bibleLabels';
import SceneEditor from '../editor/SceneEditor';
import { LookButton, usePageColumn } from './LookSettings';
import FormatTools from './FormatTools';
import type { TextNotes } from './NotesMargin';
import { PictureHostFor } from './InsertPicture';
import { BIBLE_TYPES } from '../project/types';
import { useWorld } from './useWorld';
import { worldHref } from './router';
import { isLive } from '../world/model';
import type { BibleMeta, BibleType } from '../project/types';

type EntryChange = Partial<Pick<BibleMeta, 'title' | 'type' | 'aliases'>>;

const splitAliases = (text: string): string[] =>
  text
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean);

/**
 * The open story bible entry: title, type, other names, and the same rich-text editor as a scene
 * (without the assistant). Every change is reported straight away; the caller journals and saves.
 * `body` is read once, so give the component a new `key` to load different content.
 */
export default function BibleEditor({
  meta,
  body,
  onMeta,
  onBody,
  onTrash,
  selectTitle,
  onTitleSelected,
  notes,
  projectId,
}: {
  meta: BibleMeta;
  body: string;
  onMeta(change: EntryChange): void;
  onBody(body: string): void;
  onTrash(): void;
  /** Select the title when the editor opens (a new entry), so typing replaces “Untitled …”. */
  selectTitle?: boolean;
  onTitleSelected?(): void;
  /** The entry's notes (TextNotesHost): their buttons above the text, the margin beside it. */
  notes?: TextNotes;
  /** The book, for pictures in the entry (a character's portrait); without it the entry offers none. */
  projectId?: string;
}) {
  const title = useRef<HTMLInputElement>(null);
  const column = usePageColumn();
  // The entry's editor, for the formatting buttons above it.
  const [editor, setEditor] = useState<Editor | null>(null);
  // What the writer types in Also called stays as typed (a trailing comma, a space); the saved
  // list is the cleaned one. A different text (pulled from another device) remounts the editor.
  const [aliasText, setAliasText] = useState(() => meta.aliases.join(', '));
  const selected = useRef(onTitleSelected);
  useEffect(() => {
    selected.current = onTitleSelected;
  }, [onTitleSelected]);
  useEffect(() => {
    if (!selectTitle) return;
    title.current?.focus();
    title.current?.select();
    selected.current?.();
  }, [selectTitle]);

  // An entry sent from a card (Send to Sideworld): where it came from, while that card is on a board.
  const fromCard = typeof meta.extra?.fromCard === 'string' ? meta.extra.fromCard : null;
  const source = useWorld((s) => {
    const card = fromCard ? s.world.cards.get(fromCard) : undefined;
    return card && isLive(s.world, card) ? card : null;
  });

  return (
    <article className={notes?.beside ? 'bible-entry with-margin' : 'bible-entry'} style={column}>
      {source && projectId && (
        <p className="entry-source">
          Sent from Rule the World. <a href={worldHref(projectId, { board: source.boardId!, card: source.id })}>Open the card</a>
        </p>
      )}
      <form className="bible-fields" onSubmit={(e) => e.preventDefault()}>
        <div className="field">
          <label htmlFor="bible-title">Title</label>
          <input
            ref={title}
            id="bible-title"
            value={meta.title}
            onChange={(e) => onMeta({ title: e.target.value })}
          />
        </div>
        <div className="field-pair">
          <div className="field">
            <label htmlFor="bible-type">Type</label>
            <select
              id="bible-type"
              value={meta.type}
              onChange={(e) => onMeta({ type: e.target.value as BibleType })}
            >
              {BIBLE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {BIBLE_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="bible-aliases">Also called</label>
            <input
              id="bible-aliases"
              value={aliasText}
              aria-describedby="bible-aliases-help"
              onChange={(e) => {
                setAliasText(e.target.value);
                onMeta({ aliases: splitAliases(e.target.value) });
              }}
            />
            <p id="bible-aliases-help" className="muted help">
              Other names used in the book, separated by commas.
            </p>
          </div>
        </div>
      </form>
      {projectId ? (
        <PictureHostFor projectId={projectId} where="entry">
          {(pictures) => (
            <>
              <div className="entry-notes-bar">
                <LookButton />
                <FormatTools editor={editor} />
                {pictures.button}
                {notes?.bar}
                {/* Beside Add a note, after it (brief: sideworld-menu). */}
                <button type="button" className="btn-warn-quiet" data-trash-entry onClick={onTrash}>
                  Move to trash
                </button>
              </div>
              <div className="notes-columns">
                <SceneEditor
                  body={body}
                  onChange={onBody}
                  label="Entry text"
                  noteMarks={notes?.noteMarks}
                  pictures={pictures.editorOptions}
                  onEditor={(e) => {
                    notes?.onEditor(e);
                    pictures.onEditor(e);
                    setEditor(e);
                  }}
                />
                {notes?.margin}
              </div>
              {pictures.ui}
            </>
          )}
        </PictureHostFor>
      ) : (
        <>
          <div className="entry-notes-bar">
            <LookButton />
            <FormatTools editor={editor} />
            {notes?.bar}
            <button type="button" className="btn-warn-quiet" data-trash-entry onClick={onTrash}>
              Move to trash
            </button>
          </div>
          <div className="notes-columns">
            <SceneEditor
              body={body}
              onChange={onBody}
              label="Entry text"
              noteMarks={notes?.noteMarks}
              onEditor={(e) => {
                notes?.onEditor(e);
                setEditor(e);
              }}
            />
            {notes?.margin}
          </div>
        </>
      )}
    </article>
  );
}
