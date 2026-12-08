/**
 * The modules' names (docs/brand/BRANDING.md), shown wherever a module is named as a destination:
 * the module name, then the plain word in quieter text. The separator is for the eye only, so a
 * screen reader hears “Plotris plot grid”. On a phone the view tabs may hide the plain word from
 * view; it stays in the accessible name.
 */
export const MODULES = {
  corkboard: { name: 'Make a Scene', plain: 'corkboard' },
  plot: { name: 'Plotris', plain: 'plot grid' },
  bible: { name: 'Sideworld', plain: 'story bible' },
  notes: { name: 'Procrastinote', plain: 'notes' },
  /** The progress module (step 10). Its label is spelled here and nowhere else (preflight F5). */
  wordict: { name: 'Wordict', plain: 'progress' },
} as const;

export default function ModuleName({ module }: { module: keyof typeof MODULES }) {
  const { name, plain } = MODULES[module];
  return (
    <>
      {name}{' '}
      <span className="module-plain">
        <span aria-hidden="true">· </span>
        {plain}
      </span>
    </>
  );
}
