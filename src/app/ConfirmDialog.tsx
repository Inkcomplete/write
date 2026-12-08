import { useEffect, useId, useRef } from 'react';

/**
 * In-page modal confirmation: focus starts on the confirm button (on Cancel when `cancelFirst`) and
 * stays inside; Escape cancels.
 */
export default function ConfirmDialog({
  title,
  text,
  note,
  cancelFirst = false,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  /** Optional heading; without it the text names the dialog. */
  title?: string;
  text: string;
  /** Optional warning after the text, in a paragraph of its own; it describes the dialog (final review I1). */
  note?: string;
  /** Focus starts on Cancel, so that an Enter pressed at once does nothing that cannot be undone. */
  cancelFirst?: boolean;
  confirmLabel: string;
  onConfirm(): void;
  onCancel(): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const textId = useId();
  const titleId = useId();
  const noteId = useId();
  useEffect(() => {
    const buttons = ref.current?.querySelectorAll<HTMLButtonElement>('button');
    buttons?.[cancelFirst ? buttons.length - 1 : 0]?.focus();
    // Only where focus starts when the dialog opens.
  }, []);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onCancel();
    } else if (e.key === 'Tab') {
      const buttons = ref.current!.querySelectorAll<HTMLButtonElement>('button');
      const first = buttons[0]!;
      const last = buttons[buttons.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };
  return (
    <div className="dialog-backdrop">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : textId}
        aria-describedby={[title ? textId : '', note ? noteId : ''].filter(Boolean).join(' ') || undefined}
        className="dialog"
        onKeyDown={onKeyDown}
      >
        {title && <h2 id={titleId}>{title}</h2>}
        <p id={textId}>{text}</p>
        {note && <p id={noteId}>{note}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn-danger" onClick={onConfirm}>
            {confirmLabel}
          </button>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
