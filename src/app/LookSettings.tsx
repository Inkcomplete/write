// How the page looks (step 7): the four look controls, in Settings with a live sample, and in a
// popover from the `Aa` button in a scene's or entry's own line (F10). Changes are saved to the
// synced settings at once; the editor follows (src/editor/SceneEditor.tsx).
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  SPACINGS,
  TEXT_SIZE_MAX,
  TEXT_SIZE_MIN,
  TYPEFACES,
  USUAL_LOOK,
  WIDTHS,
  completeLook,
  isUsualLook,
  pageColumn,
  type Look,
} from './look';
import { saveSettings, useSettings } from '../settings/settings';
import { useDismissOutside } from './useMenu';
import { THEME_CHOICES, chosenTheme, setTheme, type ThemeChoice } from './theme';

const SAVE_FAILED = 'Could not save on this device.';
const SAMPLE = 'The river dropped in the night, and by morning the salt barges sat in the mud like sleeping cattle.';

/** The look to show now: what the writer chose, the usual look for the rest. */
export function useLook(): Look {
  return completeLook(useSettings().look);
}

/**
 * The style of the page around the text (a scene's or entry's column, which also holds its line of
 * tools and the notes beside it), so a wider or larger page has room; none for the usual look.
 */
export function usePageColumn(): React.CSSProperties | undefined {
  const column = pageColumn(useLook());
  return column ? ({ '--page-column': column } as React.CSSProperties) : undefined;
}

/** The variables of a look, for the sample (always set, so the sample shows exactly the look). */
function sampleStyle(look: Look): React.CSSProperties {
  return {
    '--write-font': TYPEFACES.find((t) => t.id === look.font)!.stack,
    '--write-size': `${look.size}px`,
    '--write-leading': String(SPACINGS.find((s) => s.id === look.leading)!.lineHeight),
  } as React.CSSProperties;
}

/** The four controls and the way back to the usual look. `autoFocus` puts focus on the first. */
function LookControls({ autoFocus = false }: { autoFocus?: boolean }) {
  const look = useLook();
  const id = useId();
  const [error, setError] = useState(false);
  const save = (patch: Partial<Look>) =>
    void saveSettings({ look: patch }).then(
      () => setError(false),
      (e: unknown) => {
        console.error(e);
        setError(true);
      },
    );
  const size = `${look.size} px`;
  return (
    <div className="look-controls">
      <div className="field">
        <label htmlFor={`${id}-font`}>Typeface</label>
        <select
          id={`${id}-font`}
          autoFocus={autoFocus}
          value={look.font}
          style={{ fontFamily: TYPEFACES.find((t) => t.id === look.font)!.stack }}
          onChange={(e) => save({ font: e.target.value as Look['font'] })}
        >
          {TYPEFACES.map((t) => (
            <option key={t.id} value={t.id} style={{ fontFamily: t.stack }}>
              {t.label}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${id}-size`}>Text size</label>
        <div className="look-size">
          <input
            id={`${id}-size`}
            type="range"
            min={TEXT_SIZE_MIN}
            max={TEXT_SIZE_MAX}
            step={1}
            value={look.size}
            aria-valuetext={size}
            onChange={(e) => save({ size: Number(e.target.value) })}
          />
          <output htmlFor={`${id}-size`}>{size}</output>
        </div>
      </div>
      <div className="field-pair">
        <div className="field">
          <label htmlFor={`${id}-leading`}>Line spacing</label>
          <select id={`${id}-leading`} value={look.leading} onChange={(e) => save({ leading: e.target.value as Look['leading'] })}>
            {SPACINGS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-measure`}>Page width</label>
          <select id={`${id}-measure`} value={look.measure} onChange={(e) => save({ measure: e.target.value as Look['measure'] })}>
            {WIDTHS.map((w) => (
              <option key={w.id} value={w.id}>
                {w.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <button type="button" className="look-reset" disabled={isUsualLook(look)} onClick={() => save(USUAL_LOOK)}>
        Back to the usual look
      </button>
      {error && (
        <p role="alert" className="error">
          {SAVE_FAILED}
        </p>
      )}
    </div>
  );
}

/** Light or dark for the whole app, kept on this device only (src/app/theme.ts). */
function ThemeChoices() {
  const id = useId();
  const [theme, setChoice] = useState<ThemeChoice>(chosenTheme);
  return (
    <div className="theme-choice" role="radiogroup" aria-labelledby={`${id}-t`} aria-describedby={`${id}-h`}>
      <span id={`${id}-t`} className="field-label">
        Light or dark
      </span>
      <div className="theme-options">
        {THEME_CHOICES.map((c) => (
          <label key={c.id}>
            <input
              type="radio"
              name={`${id}-theme`}
              checked={theme === c.id}
              onChange={() => {
                setTheme(c.id);
                setChoice(c.id);
              }}
            />
            {c.label}
          </label>
        ))}
      </div>
      <p id={`${id}-h`} className="muted help">
        Kept on this device only.
      </p>
    </div>
  );
}

/** The Settings section: the controls and a sample paragraph in the chosen look. */
export default function LookSettings() {
  const look = useLook();
  return (
    <section className="storage-card" aria-labelledby="look-title">
      <h2 id="look-title">How the page looks</h2>
      <LookControls />
      <div className="look-sample" style={sampleStyle(look)}>
        <p>{SAMPLE}</p>
      </div>
      <ThemeChoices />
    </section>
  );
}

/**
 * `Aa` in a scene's or entry's own line: the same controls in a popover. Escape or a press outside
 * closes it; Escape returns focus to the button.
 */
export function LookButton() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = `look-${id}`;
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismissOutside(open ? root : null, close);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open]);
  return (
    <span
      className="look-menu"
      data-menu-root={root}
      onBlur={(e) => {
        // Tab (or Shift+Tab) out of the button and its popover closes it (task 1 review M4).
        const to = e.relatedTarget as Node | null;
        if (open && to && !e.currentTarget.contains(to)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        className="look-button"
        aria-label="Aa, how the page looks"
        aria-expanded={open}
        aria-controls={open ? `${root}-pop` : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        Aa
      </button>
      {open && (
        <div id={`${root}-pop`} className="look-popover" role="dialog" aria-label="How the page looks">
          <LookControls autoFocus />
        </div>
      )}
    </span>
  );
}
