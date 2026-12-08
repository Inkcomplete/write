import { describe, expect, it } from 'vitest';
import { MAX_COPIES_FOLDER_NAMES, copiesFolderName, isCopiesFolderName } from './copiesFolder';

describe('the copies folder’s names (F21)', () => {
  it('“Shared copies”, then “Shared copies (2)” up to (20); every one of them is known, in any capitals, and nothing else is', () => {
    expect(copiesFolderName(1)).toBe('Shared copies');
    expect(copiesFolderName(2)).toBe('Shared copies (2)');
    for (let n = 1; n <= MAX_COPIES_FOLDER_NAMES; n++) expect(isCopiesFolderName(copiesFolderName(n))).toBe(true);
    expect(isCopiesFolderName('shared COPIES (7)')).toBe(true);
    for (const name of ['Shared copies (1)', 'Shared copies (21)', 'Shared copies ', 'Shared copies (2) ', 'Shared copies of mine', 'Shared copies (02)', '']) expect(isCopiesFolderName(name)).toBe(false);
  });
});
