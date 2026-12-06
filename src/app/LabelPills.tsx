import { Fragment } from 'react';
import type { Label } from '../project/types';

/**
 * The labels on a chapter or scene, as small coloured pills that always carry the label's name
 * (colour is never the only signal). Ids the book no longer has are not shown. A folder's note for
 * a label is the pill's tooltip. A space comes before the pills, so names read “Title Label”, and
 * only when there are pills to show.
 */
export function LabelPills({
  ids,
  labels,
  notes,
}: {
  ids: readonly string[] | undefined;
  labels: readonly Label[];
  notes?: Record<string, string>;
}) {
  const shown = (ids ?? []).flatMap((id) => labels.filter((l) => l.id === id));
  if (!shown.length) return null;
  return (
    <>
      {' '}
      <span className="label-pills">
      {shown.map((l, i) => {
        const note = notes?.[l.id];
        return (
          <Fragment key={l.id}>
            {/* Heard between two pills, so screen readers do not run the names together. */}
            {i > 0 && <><span className="sr-only">,</span>{' '}</>}
            <span className={`label-pill label-${l.colour}`} title={note ? `${l.title}: ${note}` : l.title}>
              {l.title}
            </span>
          </Fragment>
        );
      })}
      </span>
    </>
  );
}

/** The check before a complete chapter's or scene's title; screen readers hear “Complete”. */
export function CompleteMark({ done }: { done: boolean | undefined }) {
  if (!done) return null;
  return (
    <>
      <span className="complete-mark">
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
          <path d="M3 8.5 6.5 12 13 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="sr-only">Complete</span>
      </span>{' '}
    </>
  );
}
