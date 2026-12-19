import type { HTMLAttributes } from 'react';

/**
 * The modules' names (docs/brand/BRANDING.md), shown wherever a module is named as a destination:
 * the module name, then the plain word in quieter text. The separator is for the eye only, so a
 * screen reader hears “Plotris storylines”. On a phone the view tabs may hide the plain word from
 * view; it stays in the accessible name.
 */
export const MODULES = {
  corkboard: { name: 'Make a Scene', plain: 'corkboard' },
  plot: { name: 'Plotris', plain: 'storylines' },
  bible: { name: 'Sideworld', plain: 'story bible' },
  world: { name: 'Rule the World', plain: 'world building' },
  notes: { name: 'Procrastinote', plain: 'notes' },
  /** The progress module (step 10). Its label is spelled here and nowhere else (preflight F5). */
  wordict: { name: 'Wordict', plain: 'progress' },
} as const;

export default function ModuleName({
  module,
  nameProps,
}: {
  module: keyof typeof MODULES;
  /** Handlers on the module name alone (the storyline board's hidden game); the name then sits in a plain span. */
  nameProps?: HTMLAttributes<HTMLSpanElement>;
}) {
  const { name, plain } = MODULES[module];
  return (
    <>
      {nameProps ? <span {...nameProps}>{name}</span> : name}{' '}
      <span className="module-plain">
        <span aria-hidden="true">· </span>
        {plain}
      </span>
    </>
  );
}
