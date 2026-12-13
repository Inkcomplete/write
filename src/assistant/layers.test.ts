// src/assistant is below the screens: none of its code imports from src/app (a helper both need
// lives in a lower layer, as `plural` does in src/project/plural.ts).
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('src/assistant', () => {
  it('imports nothing from src/app', () => {
    const files = readdirSync('src/assistant').filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));
    const offenders = files.filter((f) => /from '\.\.\/app\//.test(readFileSync(`src/assistant/${f}`, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
