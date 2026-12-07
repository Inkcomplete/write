import { plural } from './format';

/**
 * How many open notes a binder row, plot cell or plot line holds (preflight F9: named apart from
 * the note page's `NoteMark`): a small post-it with the number; screen readers hear “3 notes”,
 * after `before` (a row's name reads “The Storm, 3 notes”). Nothing at all for none.
 */
export function PostItCount({ count, before = '' }: { count: number; before?: string }) {
  if (count <= 0) return null;
  return (
    <span className="postit-count">
      <span aria-hidden="true">{count.toLocaleString('en-US')}</span>
      <span className="sr-only">{`${before}${plural(count, 'note')}`}</span>
    </span>
  );
}
