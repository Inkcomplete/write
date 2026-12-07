import { plural } from './format';

/**
 * How many open notes a binder row, plot cell or plot line holds (preflight F9: named apart from
 * the note page's `NoteMark`): a small post-it with the number; screen readers hear “3 notes”.
 * Nothing at all for none.
 */
export function PostItCount({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="postit-count">
      <span aria-hidden="true">{count.toLocaleString('en-US')}</span>
      <span className="sr-only">{plural(count, 'note')}</span>
    </span>
  );
}
