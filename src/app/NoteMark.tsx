/**
 * A sketchpad (in the code and the files: a note page): a pad with a spiral-bound top and a pencil
 * stroke on it, drawn here (owner, sideworld-menu second task). Always beside words, never colour alone.
 */
export function SketchpadIcon() {
  return (
    <svg data-icon="sketchpad" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <rect x="2.5" y="3.5" width="11" height="11" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M5 1.8v3.2M8 1.8v3.2M11 1.8v3.2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M4.8 11.4c1-1.6 1.9-2.6 2.6-2.2.8.4-.6 2 .3 2.2.8.2 1.7-1.5 3.5-3.4" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * The sketchpad icon before a sketchpad's title; screen readers hear “Sketchpad”. Sketchpads are in
 * the binder but not part of the book.
 */
export function NoteMark({ note }: { note: boolean | undefined }) {
  if (!note) return null;
  return (
    <>
      <span className="note-mark">
        <SketchpadIcon />
        <span className="sr-only">Sketchpad</span>
      </span>{' '}
    </>
  );
}
