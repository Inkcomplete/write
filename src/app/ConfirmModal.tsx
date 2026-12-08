import { useId } from 'react';
import Modal from './Modal';

/**
 * A confirmation in the app's Modal. A `danger` one (delete for good, empty the trash, clear
 * history) starts on Cancel, so Enter never confirms it by accident; its confirm button is red.
 */
export default function ConfirmModal({
  title,
  text,
  more,
  confirmLabel,
  danger = false,
  startOnCancel = danger,
  onConfirm,
  onCancel,
}: {
  title?: string;
  text: string;
  /** Further sentences, each its own paragraph. */
  more?: readonly string[];
  confirmLabel: string;
  danger?: boolean;
  /** Start on Cancel without the red button (a large change that can still be undone, M10). Every `danger` one does. */
  startOnCancel?: boolean;
  onConfirm(): void;
  onCancel(): void;
}) {
  const titleId = useId();
  const textId = useId();
  return (
    <Modal labelledBy={title ? titleId : textId} onClose={onCancel} initialFocus={startOnCancel ? '[data-cancel]' : '[data-confirm]'}>
      {title && <h2 id={titleId}>{title}</h2>}
      <p id={textId}>{text}</p>
      {more?.map((s) => <p key={s}>{s}</p>)}
      <div className="dialog-actions">
        <button type="button" data-confirm className={danger ? 'btn-danger' : 'btn-primary'} onClick={onConfirm}>
          {confirmLabel}
        </button>
        <button type="button" data-cancel onClick={onCancel}>
          Cancel
        </button>
      </div>
    </Modal>
  );
}
