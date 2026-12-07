// How the writing page looks (step 7): typeface, text size, line spacing and page width. A display
// setting of the writer's, the same for every book and synced with the other settings
// (src/settings/settings.ts, the `look` group); never written into the book. It applies to the
// prose editor's text only (`.manuscript`: a scene, a note page, a story bible entry), through four
// CSS variables; the interface and the script page do not change with it. With nothing chosen no
// variable is set, so the page is exactly the page as it was before (F11).

export type Typeface =
  | 'literata'
  | 'source-serif-4'
  | 'eb-garamond'
  | 'ibm-plex-sans'
  | 'atkinson-hyperlegible'
  | 'courier-prime'
  | 'opendyslexic'
  | 'device-serif'
  | 'device-sans';
export type Spacing = 'tight' | 'normal' | 'loose' | 'double';
export type Width = 'narrow' | 'normal' | 'wide';

export interface Look {
  font: Typeface;
  /** px, a whole number from TEXT_SIZE_MIN to TEXT_SIZE_MAX. */
  size: number;
  leading: Spacing;
  measure: Width;
}

export const LOOK_FIELDS = ['font', 'size', 'leading', 'measure'] as const satisfies readonly (keyof Look)[];

export const USUAL_LOOK: Look = { font: 'literata', size: 18, leading: 'normal', measure: 'normal' };

export const TEXT_SIZE_MIN = 14;
export const TEXT_SIZE_MAX = 28;

/**
 * The choices, in the order shown. `stack` is the font-family value: the bundled faces fall back
 * to the stacks the page already used (src/app/app.css), the device ones load nothing.
 */
export const TYPEFACES: readonly { id: Typeface; label: string; stack: string }[] = [
  { id: 'literata', label: 'Literata', stack: 'var(--serif)' },
  { id: 'source-serif-4', label: 'Source Serif 4', stack: "'Source Serif 4', var(--serif)" },
  { id: 'eb-garamond', label: 'EB Garamond', stack: "'EB Garamond', var(--serif)" },
  { id: 'ibm-plex-sans', label: 'IBM Plex Sans', stack: 'var(--sans)' },
  { id: 'atkinson-hyperlegible', label: 'Atkinson Hyperlegible', stack: "'Atkinson Hyperlegible', var(--sans)" },
  { id: 'courier-prime', label: 'Courier Prime (typewriter)', stack: 'var(--script)' },
  { id: 'opendyslexic', label: 'OpenDyslexic', stack: "'OpenDyslexic', var(--sans)" },
  { id: 'device-serif', label: "Your device's serif", stack: "ui-serif, Georgia, 'Times New Roman', serif" },
  {
    id: 'device-sans',
    label: "Your device's sans-serif",
    stack: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  },
];

/** Double is the manuscript look: no gap between paragraphs, a first-line indent instead (F32). */
export const SPACINGS: readonly { id: Spacing; label: string; lineHeight: number }[] = [
  { id: 'tight', label: 'Tight', lineHeight: 1.4 },
  { id: 'normal', label: 'Normal', lineHeight: 1.7 },
  { id: 'loose', label: 'Loose', lineHeight: 1.9 },
  { id: 'double', label: 'Double', lineHeight: 2 },
];

/** In em of the text size, so the column keeps its number of characters as the size changes. */
export const WIDTHS: readonly { id: Width; label: string; em: number }[] = [
  { id: 'narrow', label: 'Narrow', em: 28.5 },
  { id: 'normal', label: 'Normal', em: 34.5 },
  { id: 'wide', label: 'Wide', em: 42.5 },
];

const isSize = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= TEXT_SIZE_MIN && (v as number) <= TEXT_SIZE_MAX;
const oneOf = <T extends string>(choices: readonly { id: T }[], v: unknown): v is T =>
  choices.some((c) => c.id === v);

/** Whether `value` is a value this version can show for `field`. */
export function isLookValue(field: keyof Look, value: unknown): boolean {
  switch (field) {
    case 'font':
      return oneOf(TYPEFACES, value);
    case 'size':
      return isSize(value);
    case 'leading':
      return oneOf(SPACINGS, value);
    case 'measure':
      return oneOf(WIDTHS, value);
  }
}

/** The look fields of a stored or synced value that this version can show; anything else is left out. */
export function readLook(raw: unknown): Partial<Look> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const out: Record<string, unknown> = {};
  for (const field of LOOK_FIELDS) {
    const value = (raw as Record<string, unknown>)[field];
    if (isLookValue(field, value)) out[field] = value;
  }
  return out as Partial<Look>;
}

/** The look to show: what was chosen, the usual look for the rest. */
export function completeLook(chosen: Partial<Look>): Look {
  return { ...USUAL_LOOK, ...readLook(chosen) };
}

export function isUsualLook(look: Look): boolean {
  return LOOK_FIELDS.every((f) => look[f] === USUAL_LOOK[f]);
}

const stackOf = (font: Typeface) => TYPEFACES.find((t) => t.id === font)!.stack;
const lineHeightOf = (leading: Spacing) => SPACINGS.find((s) => s.id === leading)!.lineHeight;
const emOf = (measure: Width) => WIDTHS.find((w) => w.id === measure)!.em;

/**
 * The attributes the prose editor's `.manuscript` element gets: the four variables, and
 * `data-spacing="double"` for Double. None for the usual look, so the stylesheet's own values hold.
 */
export function manuscriptAttributes(look: Look): Record<string, string> {
  if (isUsualLook(look)) return {};
  const style =
    `--write-font: ${stackOf(look.font)}; --write-size: ${look.size}px; ` +
    `--write-leading: ${lineHeightOf(look.leading)}; --write-measure: min(${emOf(look.measure)}em, 100%);`;
  return look.leading === 'double' ? { style, 'data-spacing': 'double' } : { style };
}

/**
 * The width of the page around the text (the scene's or entry's column, which also holds its
 * heading line and the notes beside it), or undefined for the usual look's own width.
 */
export function pageColumn(look: Look): string | undefined {
  return isUsualLook(look) ? undefined : `${emOf(look.measure) * look.size}px`;
}
