import { describe, expect, it, vi } from 'vitest';
import { getNoteName, NOTE_NAME_KEY, setNoteName } from './noteName';

describe('the name on notes (D19)', () => {
  it('is empty by default', () => {
    expect(getNoteName()).toBe('');
  });

  it('is set trimmed, kept on this device under its own key, and cleared by an empty name', () => {
    setNoteName('  Ann Quill ');
    expect(getNoteName()).toBe('Ann Quill');
    expect(NOTE_NAME_KEY).toBe('inkcomplete:note-name');
    expect(localStorage.getItem('inkcomplete:note-name')).toBe('Ann Quill');
    setNoteName('   ');
    expect(getNoteName()).toBe('');
    expect(localStorage.getItem('inkcomplete:note-name')).toBeNull();
  });

  it('reads as empty, and is not saved, when local storage refuses', () => {
    setNoteName('Ann');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(getNoteName()).toBe('');
    expect(() => setNoteName('Bo')).not.toThrow();
    vi.restoreAllMocks();
    expect(getNoteName()).toBe('Ann');
  });
});
