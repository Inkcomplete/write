// Book details (step 9, the form half of plan Task 1; preflight F1, F2, F14–F16, F36, F38, section F):
// a novel's title and the details that go on the title page and into the e-book, at
// #/p/<id>/details in the Write view's main pane, so the one-tab hold of ProjectView covers it (F14).
// Each field is saved as it is typed (after a short pause, at once when the field is left, and when
// the page goes away), through the store's setTitle and setDetail only: the form holds no copy of
// the book to write back. Opening the page writes nothing. A screenplay never shows it (F35).
import { useEffect, useId, useRef, useState } from 'react';
import { getStore } from './store';
import { arrivedForHeading, detailsHref, useRoute } from './router';
import { useProject } from './useProject';
import { rememberedAuthor } from './ExportDialog';
import { requestSync } from '../sync/syncScheduler';
import { DETAIL_KEYS, LANGUAGES, cleanDetail, detailsOf, isIsbn, isLanguageTag, type DetailKey } from '../project/details';
import { languageTag } from '../export/book';
import { EmptyTitleError } from '../store/projectStore';

export const DETAILS_TEXT = {
  heading: 'Book details',
  intro: 'What goes on the title page and into the e-book’s details. Saved in the book as you type.',
  languageHelp: 'Used for hyphenation and by e-readers and screen readers.',
  codeHelp: 'A code such as pt-BR or is.',
  codeError: 'This does not look like a language code. Use one such as en-GB or sv.',
  isbnHelp: 'Optional. If you have one, type it with or without hyphens.',
  isbnError: 'This does not look like an ISBN. Check the digits.',
  titleError: 'Give the book a title first.',
  failed: 'Could not save the book details. Try again.',
  usual: 'Use the usual wording',
  aboutDefault: 'About the author',
  useName: 'Use this name',
} as const;

/** How long typing may pause before what is typed is saved. */
export const DETAILS_SAVE_MS = 400;

type Field = 'title' | Exclude<DetailKey, 'language'>;
const FIELDS: readonly Field[] = ['title', ...DETAIL_KEYS.filter((k): k is Exclude<DetailKey, 'language'> => k !== 'language')];

/** `© <year> <author>. All rights reserved.`, or without the author when there is none. */
export function usualNotice(year: number, author: string): string {
  return author ? `© ${year} ${author}. All rights reserved.` : `© ${year}. All rights reserved.`;
}

/** A code typed under Other…, with its first part lower-cased (T1 review Minor 4). */
export function typedLanguage(text: string): string {
  const s = text.trim();
  const at = s.indexOf('-');
  return at < 0 ? s.toLowerCase() : `${s.slice(0, at).toLowerCase()}${s.slice(at)}`;
}

/** Whether a typed code may be saved: the shape the book accepts, and well-formed for the e-book. */
const goodLanguage = (code: string) => isLanguageTag(code) && languageTag(code) !== null;

/** What a field's text is stored as: the heading equal to its default is not stored (F16). */
function stored(field: Field, text: string): string {
  if (field === 'title') return text.trim();
  const clean = cleanDetail(field, text);
  return field === 'aboutHeading' && clean === DETAILS_TEXT.aboutDefault ? '' : clean;
}

const listed = (code: string) => LANGUAGES.find((l) => l.code.toLowerCase() === code.toLowerCase())?.code;

export default function BookDetails({ projectId }: { projectId: string }) {
  const titleId = useId();
  const id = useId();
  const manifest = useProject((s) => (s.manifest?.id === projectId ? s.manifest : null));
  const book = manifest ? { title: manifest.title, ...detailsOf(manifest) } : null;
  const storedOf = (field: Field) => (book ? (book[field] ?? '') : '');

  const [drafts, setDrafts] = useState<Record<Field, string>>(() => Object.fromEntries(FIELDS.map((f) => [f, storedOf(f)])) as Record<Field, string>);
  const lang = book?.language ?? '';
  const [choice, setChoice] = useState<string>(() => (lang ? (listed(lang) ?? 'other') : ''));
  const [code, setCode] = useState(() => (lang && !listed(lang) ? lang : ''));
  const [failed, setFailed] = useState(false);
  const [remembered] = useState(() => rememberedAuthor(projectId));

  const heading = useRef<HTMLHeadingElement>(null);
  // Opened from the e-book dialog, whose controls are gone: the heading takes the focus.
  useEffect(() => {
    if (arrivedForHeading()) heading.current?.focus();
  }, []);

  const live = useRef(true);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const timers = useRef(new Map<Field | 'language', ReturnType<typeof setTimeout>>());
  const waiting = useRef(new Map<Field | 'language', () => void>());

  /** The fields with a save that has left `waiting` and is not written yet, each with how many. */
  const inFlight = useRef(new Map<Field | 'language', number>());

  /** One store write after another, in the order typed; a sync is asked for only when it wrote. */
  const write = (key: Field | 'language', work: () => Promise<boolean>) => {
    inFlight.current.set(key, (inFlight.current.get(key) ?? 0) + 1);
    const landed = () => {
      const left = (inFlight.current.get(key) ?? 1) - 1;
      if (left > 0) inFlight.current.set(key, left);
      else inFlight.current.delete(key);
    };
    queue.current = queue.current
      .then(async () => {
        let wrote = false;
        try {
          wrote = await work();
        } finally {
          landed();
        }
        if (wrote) {
          requestSync('edit');
          await useProject.getState().refreshBook(projectId);
        }
        if (live.current) setFailed(false);
      })
      .catch((e: unknown) => {
        if (e instanceof EmptyTitleError) return;
        console.error(e);
        if (live.current) setFailed(true);
      });
  };

  /** Runs `save` after the pause, or at once with `now`; a newer edit of the same field replaces it. */
  const schedule = (key: Field | 'language', save: () => void, now = false) => {
    clearTimeout(timers.current.get(key));
    timers.current.delete(key);
    waiting.current.delete(key);
    if (now) return save();
    waiting.current.set(key, save);
    timers.current.set(
      key,
      setTimeout(() => {
        timers.current.delete(key);
        waiting.current.delete(key);
        save();
      }, DETAILS_SAVE_MS),
    );
  };
  const flush = (key?: Field | 'language') => {
    for (const [k, save] of [...waiting.current]) {
      if (key !== undefined && k !== key) continue;
      schedule(k, save, true);
    }
  };

  // What is typed is saved when the page goes away (another screen, the tab closing).
  useEffect(() => {
    live.current = true;
    const onHide = () => flush();
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      flush();
      live.current = false;
    };
    // flush reads refs only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const saveField = (field: Field, text: string) => {
    const value = stored(field, text);
    if (field === 'title') {
      if (value === '') return;
      write(field, () => getStore().setTitle(projectId, value));
    } else write(field, () => getStore().setDetail(projectId, field, value));
  };

  const edit = (field: Field, text: string, now = false) => {
    setDrafts((d) => ({ ...d, [field]: text }));
    schedule(field, () => saveField(field, text), now);
  };

  // A change that did not come from this form (a sync, another device) shows in every field that
  // has no save waiting or on its way to the store; what is typed stays as typed while it means
  // the same as what is stored.
  const busy = (key: Field | 'language') => waiting.current.has(key) || inFlight.current.has(key);
  const signature = book ? JSON.stringify(book) : '';
  useEffect(() => {
    if (!book) return;
    setDrafts((d) => {
      let next = d;
      for (const f of FIELDS) {
        if (busy(f)) continue;
        if (f === 'title' && d.title.trim() === '') continue;
        const now = book[f] ?? '';
        if (stored(f, d[f]) !== now) next = { ...next, [f]: now };
      }
      return next;
    });
    // Other… with no code yet, or one still being typed, is the writer's choice in the making:
    // nothing was written for it, so nothing stored may take it back (final review m2).
    const choosing = choice === 'other' && !goodLanguage(typedLanguage(code));
    if (!busy('language') && !choosing) {
      const l = book.language ?? '';
      if (l && listed(l)) setChoice(listed(l)!);
      else if (l) {
        setChoice('other');
        setCode((c) => (typedLanguage(c) === l ? c : l));
      } else setChoice((c) => (c === 'other' ? c : ''));
    }
    // signature stands for the stored values
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  if (!manifest || manifest.kind !== 'novel' || !book) return null;

  const titleEmpty = drafts.title.trim() === '';
  const isbnBad = drafts.isbn.trim() !== '' && !isIsbn(drafts.isbn);
  const codeBad = choice === 'other' && code.trim() !== '' && !goodLanguage(typedLanguage(code));
  const suggestion = !book.author && drafts.author.trim() === '' && remembered ? remembered : null;

  const chooseLanguage = (value: string) => {
    setChoice(value);
    if (value === 'other') {
      setCode((c) => c || (lang && !listed(lang) ? lang : ''));
      return;
    }
    schedule('language', () => write('language', () => getStore().setDetail(projectId, 'language', value)), true);
  };
  const typeCode = (text: string) => {
    setCode(text);
    const next = typedLanguage(text);
    if (next !== '' && !goodLanguage(next)) {
      // The last good code stays (F15); nothing is written.
      clearTimeout(timers.current.get('language'));
      timers.current.delete('language');
      waiting.current.delete('language');
      return;
    }
    schedule('language', () => write('language', () => getStore().setDetail(projectId, 'language', next)));
  };

  const input = (field: Field, label: string, opts: { help?: string; error?: string | false; placeholder?: string; many?: boolean; autoComplete?: string } = {}) => {
    const fieldId = `${id}-${field}`;
    const describedBy = [opts.help && `${fieldId}-help`, opts.error && `${fieldId}-error`].filter(Boolean).join(' ') || undefined;
    const common = {
      id: fieldId,
      value: drafts[field],
      'aria-describedby': describedBy,
      'aria-invalid': opts.error ? (true as const) : undefined,
      placeholder: opts.placeholder,
      onBlur: () => flush(field),
    };
    return (
      <div className="field">
        <label htmlFor={fieldId}>{label}</label>
        {opts.many ? (
          <textarea {...common} rows={3} onChange={(e) => edit(field, e.target.value)} />
        ) : (
          <input {...common} type="text" autoComplete={opts.autoComplete ?? 'off'} onChange={(e) => edit(field, e.target.value)} />
        )}
        {opts.help && (
          <p id={`${fieldId}-help`} className="field-help">
            {opts.help}
          </p>
        )}
        {opts.error && (
          <p id={`${fieldId}-error`} className="error field-error">
            {opts.error}
          </p>
        )}
      </div>
    );
  };

  const languageId = `${id}-language`;
  const codeId = `${id}-language-code`;
  return (
    <section className="details-page" aria-labelledby={titleId}>
      <h1 id={titleId} tabIndex={-1} ref={heading}>
        {DETAILS_TEXT.heading}
      </h1>
      <p className="details-intro">{DETAILS_TEXT.intro}</p>
      {failed && (
        <p role="alert" className="banner error">
          {DETAILS_TEXT.failed}
        </p>
      )}
      <form className="details-form" noValidate onSubmit={(e) => e.preventDefault()}>
        {input('title', 'Title', { error: titleEmpty && DETAILS_TEXT.titleError })}
        {input('subtitle', 'Subtitle')}
        <div className="details-author">
          {input('author', 'Author', { autoComplete: 'name' })}
          {suggestion && (
            <p className="details-suggestion">
              <span>This device remembers “{suggestion}” from the Word export.</span>{' '}
              <button type="button" onClick={() => edit('author', suggestion, true)}>
                {DETAILS_TEXT.useName}
              </button>
            </p>
          )}
        </div>
        <div className="field">
          <label htmlFor={languageId}>Language</label>
          <select id={languageId} value={choice} aria-describedby={`${languageId}-help`} onChange={(e) => chooseLanguage(e.target.value)}>
            <option value="">Not chosen</option>
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name}
              </option>
            ))}
            <option value="other">Other…</option>
          </select>
          <p id={`${languageId}-help`} className="field-help">
            {DETAILS_TEXT.languageHelp}
          </p>
        </div>
        {choice === 'other' && (
          <div className="field details-code">
            <label htmlFor={codeId}>Language code</label>
            <input
              id={codeId}
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={code}
              aria-invalid={codeBad || undefined}
              aria-describedby={`${codeId}-help${codeBad ? ` ${codeId}-error` : ''}`}
              onChange={(e) => typeCode(e.target.value)}
              onBlur={() => flush('language')}
            />
            <p id={`${codeId}-help`} className="field-help">
              {DETAILS_TEXT.codeHelp}
            </p>
            {codeBad && (
              <p id={`${codeId}-error`} className="error field-error">
                {DETAILS_TEXT.codeError}
              </p>
            )}
          </div>
        )}
        <div className="details-notice">
          {input('copyright', 'Copyright notice', { many: true })}
          {/* Only into an empty field: it never replaces a notice the writer wrote (final review I2). */}
          {drafts.copyright.trim() === '' && (
            <button
              type="button"
              onClick={() => edit('copyright', usualNotice(new Date().getFullYear(), drafts.author.trim() || (book.author ?? '')), true)}
            >
              {DETAILS_TEXT.usual}
            </button>
          )}
        </div>
        {input('dedication', 'Dedication', { many: true })}
        {input('aboutAuthor', 'About the author', { many: true })}
        {input('aboutHeading', 'Heading', { placeholder: DETAILS_TEXT.aboutDefault })}
        {input('publisher', 'Publisher')}
        {input('isbn', 'ISBN', { help: DETAILS_TEXT.isbnHelp, error: isbnBad && DETAILS_TEXT.isbnError })}
      </form>
    </section>
  );
}

/** `Book details` in a novel's left column, under the cover and Pictures (F2). */
export function DetailsLink({ projectId }: { projectId: string }) {
  const route = useRoute();
  return (
    <a className="binder-trash-link" href={detailsHref(projectId)} aria-current={route.name === 'details' ? 'page' : undefined}>
      {DETAILS_TEXT.heading}
    </a>
  );
}
