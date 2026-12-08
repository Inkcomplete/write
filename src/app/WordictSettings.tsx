// Settings for Wordict and focus mode (step 10, preflight F8, F18, F32, section F): this device's
// choices only, kept in localStorage through `prefs.ts`, like the theme. The synced settings file
// is not touched. Plain words, no jokes (Settings stay plain).
import { useId } from 'react';
import ModuleName from './ModuleName';
import { isMac } from './NotesMargin';
import { setFocusPrefs, setWordictPrefs, usePrefs, type FocusPrefs } from '../goals/prefs';

/** Focus mode's shortcut as this keyboard names it (preflight F2). */
export const focusKeys = (): string => (isMac() ? 'Cmd+Option+F' : 'Ctrl+Alt+F');

export const FOCUS_BOXES: readonly { key: keyof FocusPrefs; label: string }[] = [
  { key: 'fullScreen', label: 'Use the full screen' },
  { key: 'typewriter', label: 'Keep the line you are typing in the middle of the screen' },
  { key: 'fade', label: 'Fade all paragraphs but the one you are in' },
];

export default function WordictSettings() {
  const id = useId();
  const wordict = usePrefs((s) => s.wordict);
  const focus = usePrefs((s) => s.focus);
  return (
    <>
      <section className="storage-card" aria-labelledby={`${id}-wordict`}>
        <h2 id={`${id}-wordict`}>
          <ModuleName module="wordict" />
        </h2>
        <div className="field-check">
          <label>
            <input
              type="checkbox"
              checked={wordict.count}
              aria-describedby={`${id}-count-help`}
              onChange={(e) => setWordictPrefs({ ...wordict, count: e.target.checked })}
            />
            Count the words I write on this device
          </label>
          <p id={`${id}-count-help`} className="field-help">
            When this is off, nothing is counted on this device and the promise clock is not offered. Words already counted stay in the
            book’s files. Kept on this device.
          </p>
        </div>
      </section>
      <section className="storage-card" aria-labelledby={`${id}-focus`}>
        <h2 id={`${id}-focus`}>Focus mode</h2>
        <div className="field-check">
          {FOCUS_BOXES.map((b) => (
            <label key={b.key}>
              <input type="checkbox" checked={focus[b.key]} onChange={(e) => setFocusPrefs({ ...focus, [b.key]: e.target.checked })} />
              {b.label}
            </label>
          ))}
          <p className="field-help">{`Enter focus mode with the Focus button above the text or ${focusKeys()}. Press Escape to leave. Kept on this device.`}</p>
        </div>
      </section>
    </>
  );
}
