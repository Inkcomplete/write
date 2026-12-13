// The cover and the Pictures link in the Write view's left column, between Sideworld and Export
// (step 7, plan Task 6; preflight F10): the cover as a small 2:3 picture, or the dashed frame `Add a
// cover`, which opens the cover picker; then `Pictures (<n>)`, which opens the Pictures page.
// A cover naming a picture that is not in the list, or whose bytes are not here, shows the frame.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Modal from './Modal';
import { getStore } from './store';
import { picturesHref } from './router';
import { useProject } from './useProject';
import { onPicturesChange } from './pictureSource';
import { bookPictures, thumbnail, type BookPicture } from './pictureThumbs';
import { picturesEdited, NO_DESCRIPTION_NAME } from './PicturesPanel';
import { intake, LOCATION_REMOVED, PictureError } from '../project/imageIntake';
import { BookPicturesFullError } from '../store/projectStore';

const NOT_CHANGED = 'Could not change the cover. Try again.';

/** The left column's cover and Pictures link. */
export function BinderPictures({ projectId, title }: { projectId: string; title: string }) {
  const manifest = useProject((s) => s.manifest);
  const [state, setState] = useState<{ count: number; cover: string | null; url: string | null } | null>(null);
  const [picking, setPicking] = useState(false);
  const [turn, setTurn] = useState(0);
  const frame = useRef<HTMLButtonElement>(null);
  useEffect(() => onPicturesChange((what) => what === 'pictures' && setTurn((n) => n + 1)), []);
  useEffect(() => {
    let live = true;
    void (async () => {
      const { pictures, cover } = await bookPictures(projectId);
      const shown = pictures.find((p) => p.picture.id === cover);
      if (live) setState((was) => ({ count: pictures.length, cover, url: was?.cover === cover ? was.url : null }));
      const url = shown?.digest ? await thumbnail(projectId, shown.picture.id, shown.digest) : null;
      if (live) setState({ count: pictures.length, cover, url });
    })().catch((e: unknown) => console.error(e));
    return () => {
      live = false;
    };
  }, [projectId, manifest, turn]);

  const hasCover = !!state?.cover;
  return (
    <div className="binder-pictures">
      <button
        ref={frame}
        type="button"
        className={state?.url ? 'binder-cover' : 'binder-cover empty'}
        aria-label={hasCover ? `Cover of ${title}. Change the cover` : undefined}
        onClick={() => setPicking(true)}
      >
        {state?.url ? <img src={state.url} alt="" /> : hasCover ? <span aria-hidden="true">{title}</span> : 'Add a cover'}
      </button>
      <a className="binder-pictures-link" href={picturesHref(projectId)}>
        {state && state.count > 0 ? `Pictures (${state.count})` : 'Pictures'}
      </a>
      {picking && (
        <CoverPicker
          projectId={projectId}
          title={title}
          onDone={() => {
            setPicking(false);
            setTurn((n) => n + 1);
            requestAnimationFrame(() => document.querySelector<HTMLElement>('.binder-cover')?.focus());
          }}
        />
      )}
    </div>
  );
}

/** Choose the book's cover: a picture of the book, a new file (scaled as a cover), or none. */
export function CoverPicker({ projectId, title, onDone }: { projectId: string; title: string; onDone(): void }) {
  const titleId = useId();
  const inputId = useId();
  const [pictures, setPictures] = useState<{ p: BookPicture; url: string }[]>([]);
  const [cover, setCover] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // A picture of the book being looked at large, before it is taken as the cover or not.
  const [viewing, setViewing] = useState<{ p: BookPicture; url: string } | null>(null);
  const [large, setLarge] = useState<string | null>(null);
  const viewed = viewing?.p.picture.id;
  useEffect(() => {
    if (!viewed) return;
    let live = true;
    let made: string | null = null;
    getStore()
      .readPicture(projectId, viewed)
      .then(({ bytes, picture }) => {
        if (!live) return;
        made = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: picture.ext === 'png' ? 'image/png' : 'image/jpeg' }));
        setLarge(made);
      })
      // The small copy stays shown.
      .catch((e: unknown) => console.error(e));
    return () => {
      live = false;
      setLarge(null);
      if (made) URL.revokeObjectURL(made);
    };
  }, [projectId, viewed]);
  const back = () => {
    const id = viewed;
    setViewing(null);
    setProblem(null);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-cover-choice="${id}"]`)?.focus());
  };
  const stillOpen = useRef(true);
  useEffect(
    () => () => {
      stillOpen.current = false;
    },
    [],
  );

  useEffect(() => {
    let live = true;
    void (async () => {
      const now = await bookPictures(projectId);
      if (!live) return;
      setCover(now.cover);
      const shown: { p: BookPicture; url: string }[] = [];
      for (const p of now.pictures) {
        if (!p.digest) continue;
        const url = await thumbnail(projectId, p.picture.id, p.digest);
        if (!live) return;
        if (url) shown.push({ p, url });
      }
      setPictures(shown);
    })().catch((e: unknown) => console.error(e));
    return () => {
      live = false;
    };
  }, [projectId]);

  const choose = useCallback(
    async (work: () => Promise<void>) => {
      setBusy(true);
      setProblem(null);
      try {
        await work();
        picturesEdited();
        // The loaded book follows, so the export dialogs see the new cover (step 9 T6).
        await useProject.getState().refreshBook(projectId);
        if (stillOpen.current) onDone();
      } catch (e) {
        if (!stillOpen.current) return;
        setBusy(false);
        setProblem(e instanceof PictureError || e instanceof BookPicturesFullError ? e.message : NOT_CHANGED);
      }
    },
    [onDone, projectId],
  );

  const fromFile = (f: File) =>
    choose(async () => {
      let result;
      try {
        result = await intake(f, 'cover');
      } catch (e) {
        throw e instanceof PictureError ? e : new PictureError('not-a-picture');
      }
      const store = getStore();
      const added = await store.addPicture(projectId, result, `Cover of ${title}`);
      // Cancelled while it was being stored: taken out of the book again, as in Insert picture (review M2).
      if (!stillOpen.current) return store.withdrawPicture(projectId, added.id);
      await store.setCover(projectId, added.id);
    });

  const fromBook = (p: BookPicture) =>
    choose(async () => {
      const store = getStore();
      // Only a listed picture can be the cover: one here but not listed gets its entry first.
      if (!p.listed) await store.describePicture(projectId, p.picture.id, p.picture.description);
      await store.setCover(projectId, p.picture.id);
    });

  if (viewing) {
    const name = viewing.p.picture.description || NO_DESCRIPTION_NAME;
    const isCover = cover === viewing.p.picture.id;
    return (
      <Modal labelledBy={titleId} onClose={onDone} className="dialog picture-dialog cover-large">
        <h2 id={titleId}>Cover</h2>
        <figure>
          <img src={large ?? viewing.url} alt={name} />
          <figcaption>{isCover ? `${name}. This is the cover now.` : name}</figcaption>
        </figure>
        {problem && (
          <p role="alert" className="error">
            {problem}
          </p>
        )}
        <div className="dialog-actions">
          {!isCover && (
            <button type="button" className="btn-primary" disabled={busy} onClick={() => void fromBook(viewing.p)}>
              Use as cover
            </button>
          )}
          <button type="button" autoFocus onClick={back}>
            Back
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal labelledBy={titleId} onClose={onDone} className="dialog picture-dialog">
      <h2 id={titleId}>Cover</h2>
      <div className="picture-source">
        <input
          id={inputId}
          className="file-input"
          type="file"
          accept="image/*,.heic,.heif,.avif"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void fromFile(f);
          }}
        />
        <label htmlFor={inputId} className="file-button">
          Choose a file
        </label>
        <p className="muted help">{LOCATION_REMOVED}</p>
      </div>
      {pictures.length > 0 && (
        <div className="picture-choices cover-choices" role="group" aria-labelledby={`${titleId}-book`}>
          <h3 id={`${titleId}-book`}>Pictures in this book</h3>
          <ul>
            {pictures.map(({ p, url }) => (
              <li key={p.picture.id}>
                <button
                  type="button"
                  disabled={busy}
                  aria-pressed={cover === p.picture.id}
                  data-cover-choice={p.picture.id}
                  aria-label={p.picture.description || NO_DESCRIPTION_NAME}
                  onClick={() => setViewing({ p, url })}
                >
                  <img src={url} alt="" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {problem && (
        <p role="alert" className="error">
          {problem}
        </p>
      )}
      <div className="dialog-actions">
        {cover && (
          <button type="button" disabled={busy} onClick={() => void choose(() => getStore().setCover(projectId, null))}>
            No cover
          </button>
        )}
        <button type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </Modal>
  );
}
