import { describe, expect, it } from 'vitest';
import { createManifest, parseManifest, serializeManifest, UnsupportedVersionError } from './manifest';

// Preflight F1: a screenplay is written with formatVersion 2, so today's app (which refuses any
// version above 1 with its "saved by a newer version" messages) never opens, syncs or imports one.
describe('manifest of a screenplay', () => {
  it('a new screenplay is format 2, a new novel stays format 1', () => {
    expect(createManifest('Script', 'screenplay').formatVersion).toBe(2);
    expect(createManifest('Book', 'novel').formatVersion).toBe(1);
  });

  it('a format 2 screenplay round-trips byte for byte', () => {
    const text = serializeManifest(createManifest('Script', 'screenplay'));
    expect(serializeManifest(parseManifest(text))).toBe(text);
    expect(text).toContain('"formatVersion": 2');
  });

  it('format 2 is read only as a screenplay: a format 2 novel is from a newer version', () => {
    const novel = { ...createManifest('Book', 'novel'), formatVersion: 2 };
    expect(() => parseManifest(JSON.stringify(novel))).toThrow(UnsupportedVersionError);
  });

  it('a format 1 screenplay (never written by the app) still reads, so nothing written before is refused', () => {
    const old = { ...createManifest('Script', 'screenplay'), formatVersion: 1 };
    expect(parseManifest(JSON.stringify(old)).formatVersion).toBe(1);
  });

  it('format 3 is refused as newer, for either kind', () => {
    for (const kind of ['novel', 'screenplay'] as const)
      expect(() => parseManifest(JSON.stringify({ ...createManifest('x', kind), formatVersion: 3 }))).toThrow(UnsupportedVersionError);
  });
});
