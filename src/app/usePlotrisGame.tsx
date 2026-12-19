// Opening Plotris, the game, from the storyline board (decisions/plotris-game.md): a double-click (or a
// double-tap) on the word “Plotris” in the view's heading, or the letters p l o t r i s typed within
// 3 s while focus is in the view and not in a text field. The heading shows nothing of it: no
// hint, no tooltip, no role, the same accessible name; a double-click selects none of its text.
// The game itself is loaded only when opened.
import { Suspense, lazy, useCallback, useEffect, useRef, useState, type HTMLAttributes, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { typed, type Typed } from '../plotris/typed';

const PlotrisGame = lazy(() => import('./PlotrisGame'));

/** A second tap within this time is a double-tap. */
const DOUBLE_TAP_MS = 400;

const TEXT_FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

export function usePlotrisGame(
  projectId: string,
  root: RefObject<HTMLElement | null>,
): { nameProps: HTMLAttributes<HTMLSpanElement>; onViewKeyDown(e: KeyboardEvent): void; dialog: ReactNode } {
  const [open, setOpen] = useState(false);
  const isOpen = useRef(false);
  const back = useRef<Element | null>(null);
  const returning = useRef(false);
  const letters = useRef<Typed>(typed.none);
  const lastTap = useRef(0);

  const openGame = useCallback(() => {
    if (isOpen.current) return;
    isOpen.current = true;
    back.current = document.activeElement;
    setOpen(true);
  }, []);

  const close = useCallback(() => {
    isOpen.current = false;
    returning.current = true;
    setOpen(false);
  }, []);

  // Focus goes back to where it was in the view, else to the view's heading.
  useEffect(() => {
    if (open || !returning.current) return;
    returning.current = false;
    const view = root.current;
    const was = back.current as HTMLElement | null;
    back.current = null;
    if (was?.isConnected && view?.contains(was) && was !== document.body) {
      was.focus();
      return;
    }
    const heading = view?.querySelector<HTMLElement>('h2');
    if (!heading) return;
    heading.tabIndex = -1;
    heading.addEventListener('blur', () => heading.removeAttribute('tabindex'), { once: true });
    heading.focus();
  }, [open, root]);

  const nameProps: HTMLAttributes<HTMLSpanElement> = {
    // A double-tap opens the game; it must not zoom the page.
    style: { touchAction: 'manipulation' },
    onDoubleClick: openGame,
    // The second press of a double-click would select the heading's words: not here.
    onMouseDown: (e) => {
      if (e.detail > 1) e.preventDefault();
    },
    onPointerUp: (e) => {
      if (e.pointerType !== 'touch') return;
      const now = Date.now();
      if (now - lastTap.current <= DOUBLE_TAP_MS) {
        lastTap.current = 0;
        openGame();
      } else lastTap.current = now;
    },
  };

  const onViewKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Shift' || e.key === 'CapsLock') return; // capitals count
    const target = e.target as Element;
    if (isOpen.current || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || target.closest(`${TEXT_FIELD}, [role="dialog"]`)) {
      letters.current = typed.none;
      return;
    }
    const r = typed.key(letters.current, e.key, Date.now());
    letters.current = r.state;
    if (r.done) openGame();
  };

  const dialog = open ? (
    <Suspense fallback={null}>
      <PlotrisGame projectId={projectId} onClose={close} />
    </Suspense>
  ) : null;

  return { nameProps, onViewKeyDown, dialog };
}
