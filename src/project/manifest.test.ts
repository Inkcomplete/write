import { describe, expect, it } from 'vitest';
import { createManifest, InvalidProjectError, parseManifest, serializeManifest, UnsupportedVersionError } from './manifest';

describe('manifest', () => {
  it('createManifest starts empty at version 1', () =>
    expect(createManifest('The Salt Road', 'novel')).toMatchObject(
      { formatVersion: 1, title: 'The Salt Road', kind: 'novel', binder: [], plotLines: [], cells: {}, beatTemplate: null }));
  it('round-trips with 2-space JSON and trailing newline', () => {
    const m = createManifest('x', 'screenplay');
    const text = serializeManifest(m);
    expect(text.endsWith('}\n')).toBe(true);
    expect(text).toContain('\n  "title"');
    expect(parseManifest(text)).toEqual(m);
  });
  it('refuses a newer format', () =>
    expect(() => parseManifest(JSON.stringify({ ...createManifest('x', 'novel'), formatVersion: 2 })))
      .toThrow(UnsupportedVersionError));
  it('refuses non-project JSON', () => expect(() => parseManifest('{"hello":1}')).toThrow(InvalidProjectError));
  it('refuses text that is not JSON', () => expect(() => parseManifest('nope')).toThrow(InvalidProjectError));
});
