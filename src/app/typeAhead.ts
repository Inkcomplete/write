// Keys typed while something is on its way (the name field of a column or storyline just added
// appears only once the add is saved): caught, so a quick typist loses nothing, and handed to the
// field when it comes. Letters and Backspace are kept; Enter ends the catch, as if pressed in the field.
// The catch lets go by itself after a moment, so a field that never comes (the view closed) takes no
// keys away for long.
export interface TypedAhead {
  text: string;
  /** Enter was pressed: the name is finished. */
  entered: boolean;
}

/** How long keys are caught at most. */
export const CATCH_MS = 2000;

export function catchTyping(): () => TypedAhead {
  const got: TypedAhead = { text: '', entered: false };
  let caught = true;
  const onKey = (e: KeyboardEvent) => {
    if (!caught || got.entered || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter') got.entered = true;
    else if (e.key === 'Backspace') got.text = got.text.slice(0, -1);
    else if (e.key.length === 1) got.text += e.key;
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const stop = () => {
    caught = false;
    window.removeEventListener('keydown', onKey, true);
  };
  window.addEventListener('keydown', onKey, true);
  const timer = setTimeout(stop, CATCH_MS);
  return () => {
    clearTimeout(timer);
    stop();
    return got;
  };
}
