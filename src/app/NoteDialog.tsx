import { useEffect, useId, useState } from 'react';
import Modal from './Modal';
import { NoteBox } from './NoteBox';
import { ColourChoice } from './PostIt';
import { announceNote } from './NoteLive';
import { bookShapeNow } from './bookShape';
import { describeTarget, onText } from '../notes/place';
import { useNotes } from '../notes/useNotes';
import type { NoteTarget, PostitColour } from '../notes/types';
import { targetParam } from './router';

/** The draft key of a new note on `target` (D21): one unsaved note per target (a happening's apart from its storyline's). */
export function draftKeyOf(target: NoteTarget | null): string {
  if (!target) return 'new:loose';
  return `new:${targetParam(target)}`;
}

/**
 * The add-a-note dialog, for targets with no text of their own (folders, storylines, happenings,
 * cards, binder rows) and loose notes. `on` is the target's name, stored with the note (D3); the
 * line under the heading is `line` when given (the target's `describeTarget`), else `On <on>`, and
 * `A loose note` for a loose one. Focus stays inside; when the dialog goes, focus goes back to
 * whatever opened it.
 */
export function NoteDialog({
  target,
  on,
  heading = 'Add a note',
  line,
  onClose,
}: {
  target: NoteTarget | null;
  on: string;
  heading?: string;
  /** The line under the heading; `On <on>` when absent. */
  line?: string;
  onClose(added: boolean): void;
}) {
  const id = useId();
  const [colour, setColour] = useState<PostitColour>('yellow');
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(
    () => () => {
      // Back to the opener once the dialog is gone (it may have gone too: then nowhere).
      setTimeout(() => {
        if (opener?.isConnected) opener.focus();
      });
    },
    [opener],
  );

  return (
    <Modal labelledBy={`${id}-title`} onClose={() => onClose(false)} className="dialog note-dialog">
      <h2 id={`${id}-title`}>{heading}</h2>
      <p>{target ? (line ?? `On ${on}`) : 'A loose note'}</p>
      <NoteBox
        label="Note"
        draftKey={draftKeyOf(target)}
        submitLabel="Add note"
        onSubmit={async (text) => {
          await useNotes.getState().add({ target, on: target ? on : '', text, colour });
          announceNote('Note added.');
          onClose(true);
        }}
        onCancel={() => onClose(false)}
      >
        <ColourChoice value={colour} onChange={(c) => setColour(c)} />
      </NoteBox>
    </Modal>
  );
}

/**
 * The add-a-note dialog for a thing in the book (a binder row, story bible entry, storyline,
 * happening or corkboard card): its line is the target's `describeTarget`, and `on` its name as it is now.
 */
export function NoteDialogOn({ target, onClose }: { target: NoteTarget; onClose(added: boolean): void }) {
  const [named] = useState(() => {
    const book = bookShapeNow();
    return { on: onText(target, book), line: describeTarget(target, book) };
  });
  return <NoteDialog target={target} on={named.on} line={named.line} onClose={onClose} />;
}
