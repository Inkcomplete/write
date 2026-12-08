// The small icons of the foot links in the Write left column (Book details, Find and replace,
// Export, Sharing, Trash, Wordict), drawn like the one `Import a manuscript` has from the stylesheet
// (.file-button::before): a 16-unit grid shown at 14 px, solid shapes in the text's colour, no
// stroke. Decoration only: the link's words carry the meaning, so each is hidden from screen readers.
const SHAPES = {
  // A page with a turned-down corner and three lines of writing cut out of it.
  details: 'M3 1h6.5L13 4.5V15H3z M5 6.25h6v1.5H5z M5 9h6v1.5H5z M5 11.75h4v1.5H5z',
  // A lens and its handle.
  find: 'M6.75 1.5a5.25 5.25 0 1 0 0 10.5 5.25 5.25 0 0 0 0-10.5zm0 2.5a2.75 2.75 0 1 1 0 5.5 2.75 2.75 0 0 1 0-5.5z M10.2 11.95l1.75-1.75 3.05 3.05-1.75 1.75z',
  // Import's mirror: its arrow points up from the tray, this one down into it.
  export: 'M8 11 3.5 6.5h3v-5h3v5h3z M2 12.5h12V15H2z',
  // A bin: handle, lid, body.
  trash: 'M6 1h4v2H6z M2 3h12v2.5H2z M3.5 6.5h9L11.75 15h-7.5z',
  // Wordict: three bars of a chart on a base line.
  progress: 'M2 13.5h12V15H2z M3 8h2.5v4.5H3z M6.75 4h2.5v8.5h-2.5z M10.5 1.5H13v11h-2.5z',
  // Sharing: three dots joined by two bars, the bars stopping short of the dots (no overlap to cut out).
  share:
    'M4 5.75a2.25 2.25 0 1 0 0 4.5 2.25 2.25 0 0 0 0-4.5z M12 .75a2.25 2.25 0 1 0 0 4.5 2.25 2.25 0 0 0 0-4.5z M12 10.75a2.25 2.25 0 1 0 0 4.5 2.25 2.25 0 0 0 0-4.5z M5.75 6.08 9.51 3.73 10.25 4.92 6.49 7.27z M5.75 9.92 9.51 12.27 10.25 11.08 6.49 8.73z',
} as const;

export default function FootIcon({ name }: { name: keyof typeof SHAPES }) {
  return (
    <svg className="foot-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <path d={SHAPES[name]} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
}
