// The scene card in place on the corkboard (owner, step 7): opening a card edits the same fields,
// with the same component, as the Scene card panel on the Write page. A dialog on a desktop, a
// full-screen sheet at phone width; `Open in Write` goes to the scene's text. The heading and Close
// stay at the top while the fields scroll under them. The Book holds the
// scene's one draft, so the card is saved, journalled and synced exactly as from the Write page.
import { useEffect, useId, useRef } from 'react';
import Modal from './Modal';
import { SceneCard, type CardChange } from './Inspector';
import { bookHref } from './router';
import type { Label, SceneMeta } from '../project/types';

/** Said in the card when its scene went while it was open (final review I3). */
export const SCENE_GONE = 'This scene is not here any more.';

export default function CardDialog({
  projectId,
  sceneId,
  meta,
  gone = false,
  labels,
  script,
  onChange,
  onManageLabels,
  onOpenWrite,
  onClose,
}: {
  projectId: string;
  sceneId: string;
  /** The scene's card as its draft holds it; null while the scene is being opened. */
  meta: SceneMeta | null;
  /** The scene is not here any more (moved to the trash by a sync, or not found). */
  gone?: boolean;
  labels: readonly Label[];
  /** A screenplay scene: its title is its first scene heading. */
  script: boolean;
  onChange(change: CardChange): void;
  onManageLabels(): void;
  onOpenWrite(): void;
  onClose(): void;
}) {
  const titleId = useId();
  const close = useRef<HTMLButtonElement>(null);
  // The fields go when the scene does: focus would drop to the page, so it goes to Close (step 7 N8).
  useEffect(() => {
    if (gone) close.current?.focus();
  }, [gone]);
  return (
    <Modal labelledBy={titleId} onClose={onClose} className="dialog card-dialog scroll-dialog" initialFocus="#card-title, #card-synopsis">
      <div className="dialog-head">
        <h2 id={titleId}>Scene card</h2>
        {!gone && (
          <a href={bookHref(projectId, sceneId)} onClick={onOpenWrite}>
            Open in Write
          </a>
        )}
        <button type="button" ref={close} className="dialog-close" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="dialog-body">
        {gone ? (
          <p role="status">{SCENE_GONE}</p>
        ) : meta ? (
          <SceneCard projectId={projectId} meta={meta} labels={labels} onChange={onChange} onManageLabels={onManageLabels} script={script} />
        ) : (
          <p className="muted">Opening…</p>
        )}
      </div>
    </Modal>
  );
}
