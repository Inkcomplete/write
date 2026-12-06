/**
 * The pencil before a note page's title; screen readers hear “Note page”. A shape and words, never
 * colour alone. Note pages are in the binder but not part of the book.
 */
export function NoteMark({ note }: { note: boolean | undefined }) {
  if (!note) return null;
  return (
    <>
      <span className="note-mark">
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
          <path d="M3 13l.7-3L11 2.7a1.4 1.4 0 0 1 2 0l.3.3a1.4 1.4 0 0 1 0 2L6 12.3 3 13z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
          <path d="M9.5 4.2l2.3 2.3" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
        <span className="sr-only">Note page</span>
      </span>{' '}
    </>
  );
}
