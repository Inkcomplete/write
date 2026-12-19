import { useEffect, useRef } from 'react';

/**
 * The behaviour of a small pop-up menu of buttons, shared by the corkboard card and the storyline board
 * column: focus goes to the first item on open, arrows/Home/End step through the items, Escape closes
 * and returns to the menu's button, leaving the whole root closes it, and a click inside keeps focus
 * (Safari does not focus buttons on click). Spread `rootProps` on the element that holds both the
 * button and the menu, and `menuProps` on the menu.
 */
export function useMenu({ open, onClose, onDismiss }: { open: boolean; onClose(): void; onDismiss(): void }) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
  }, [open]);
  const step = (e: React.KeyboardEvent) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : at + (e.key === 'ArrowDown' ? 1 : -1);
    items[(next + items.length) % items.length]?.focus();
  };
  return {
    rootProps: {
      onBlur: (e: React.FocusEvent) => {
        // Focus left the root: the menu is done.
        if (open && !e.currentTarget.contains(e.relatedTarget as Node | null)) onDismiss();
      },
      onKeyDown: (e: React.KeyboardEvent) => {
        if (open && e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      },
    },
    menuProps: {
      ref: menu,
      onKeyDown: step,
      onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
    },
  };
}

/** Closes the open menu (named by its data-menu-root) on a pointer press anywhere outside it. */
export function useDismissOutside(openId: string | null, close: () => void) {
  useEffect(() => {
    if (!openId) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element).closest(`[data-menu-root="${openId}"]`)) close();
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
    // close is a state setter in both callers.
  }, [openId, close]);
}
