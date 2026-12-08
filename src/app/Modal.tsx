import { useEffect, useRef, type ReactNode } from 'react';

/** Where focus starts when the dialog opens: its first form control (links are not chosen first). */
const CONTROLS = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** Everything Tab can reach in the dialog: links, summaries and editable areas too (final review I2). */
const FOCUSABLE = [
  'a[href]',
  'area[href]',
  'button:not(:disabled)',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  'summary',
  'iframe',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]',
]
  .map((s) => `${s}:not([tabindex="-1"])`)
  .join(', ');

/**
 * An in-page modal dialog: focus starts on the first control (or `initialFocus`) and stays inside;
 * Escape calls `onClose`. A click on the dialog's own text focuses the dialog, so Escape and Tab
 * still work (final review M4). The caller puts focus back where it belongs once the dialog is gone.
 */
export default function Modal({
  labelledBy,
  onClose,
  className = 'dialog',
  initialFocus,
  onKeys,
  keepFocusOnBackdrop = false,
  children,
}: {
  labelledBy: string;
  onClose(): void;
  className?: string;
  /** A selector for where focus starts; the first control when absent or not found. */
  initialFocus?: string;
  /** Optional: hears every key in the dialog, wherever focus is in it, before Escape and Tab are handled. */
  onKeys?: { down?(e: React.KeyboardEvent): void; up?(e: React.KeyboardEvent): void };
  /** Optional: a press on the backdrop leaves focus where it is (in the dialog) instead of on the page. */
  keepFocusOnBackdrop?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current;
    if (!box || box.contains(document.activeElement)) return;
    ((initialFocus && box.querySelector<HTMLElement>(initialFocus)) || box.querySelector<HTMLElement>(CONTROLS) || box.querySelector<HTMLElement>(FOCUSABLE))?.focus();
  }, []); // only when the dialog opens
  const onKeyDown = (e: React.KeyboardEvent) => {
    onKeys?.down?.(e);
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    } else if (e.key === 'Tab') {
      const items = [...ref.current!.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!items.length) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      // Focus on the dialog itself (a click on its text): Tab goes to its first or last control.
      if (document.activeElement === ref.current) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };
  return (
    <div
      className="dialog-backdrop"
      onMouseDown={keepFocusOnBackdrop ? (e) => e.target === e.currentTarget && e.preventDefault() : undefined}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        className={className}
        onKeyDown={onKeyDown}
        onKeyUp={onKeys?.up}
        tabIndex={-1}
      >
        {children}
      </div>
    </div>
  );
}
