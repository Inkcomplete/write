// The thin bar at the foot of focus mode (step 10, preflight F31), left to right: the promise (a slot
// T7 fills), this session's words while this device counts, the save status when it needs saying,
// `Focus settings` and `Leave focus mode`. Quiet (`--muted`), 36 px, two lines on a phone.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import SyncStatus from './SyncStatus';
import { FOCUS_BOXES } from './WordictSettings';
import { words } from './wordictText';
import { useDismissOutside } from './useMenu';
import { setFocusPrefs, usePrefs } from '../goals/prefs';
import { useProgress } from '../goals/useProgress';

export default function FocusBar({ projectId, onLeave, promise = null }: { projectId: string; onLeave(): void; promise?: ReactNode }) {
  const counting = usePrefs((s) => s.wordict.count);
  return (
    <div className="focus-bar" role="group" aria-label="Focus mode">
      {/* The promise chip's place (T7): empty, and so not shown, until it is filled. */}
      <span className="focus-bar-promise" data-slot="promise">
        {promise}
      </span>
      {counting && <SessionWords projectId={projectId} />}
      <span className="focus-bar-status">
        <SyncStatus projectId={projectId} compact />
      </span>
      <FocusSettings />
      <button type="button" onClick={onLeave}>
        Leave focus mode
      </button>
    </div>
  );
}

function SessionWords({ projectId }: { projectId: string }) {
  const n = useProgress((s) => (s.projectId === projectId ? s.sessionWords : 0));
  return <span className="focus-bar-words">{`${words(n)} this session`}</span>;
}

/** `Focus settings`: the three boxes of Settings, in a popover over the bar. Escape closes it only. */
function FocusSettings() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = `focus-settings-${id}`;
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const focus = usePrefs((s) => s.focus);
  const close = useCallback(() => setOpen(false), []);
  useDismissOutside(open ? root : null, close);
  useEffect(() => {
    if (!open) return;
    pop.current?.querySelector<HTMLElement>('input')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      // Its own Escape: the popover closes, focus mode stays.
      e.stopPropagation();
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open]);
  return (
    <span
      className="focus-settings"
      data-menu-root={root}
      onBlur={(e) => {
        const to = e.relatedTarget as Node | null;
        if (open && to && !e.currentTarget.contains(to)) setOpen(false);
      }}
    >
      <button ref={button} type="button" aria-expanded={open} aria-controls={open ? `${root}-pop` : undefined} onClick={() => setOpen((v) => !v)}>
        Focus settings
      </button>
      {open && (
        <div id={`${root}-pop`} ref={pop} className="focus-settings-pop" role="dialog" aria-labelledby={`${root}-title`}>
          <h2 id={`${root}-title`}>Focus settings</h2>
          <div className="field-check">
            {FOCUS_BOXES.map((b) => (
              <label key={b.key}>
                <input type="checkbox" checked={focus[b.key]} onChange={(e) => setFocusPrefs({ ...focus, [b.key]: e.target.checked })} />
                {b.label}
              </label>
            ))}
          </div>
        </div>
      )}
    </span>
  );
}
