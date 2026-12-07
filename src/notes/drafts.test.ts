import { describe, expect, it, vi } from 'vitest';
import { getNoteDraft, NOTE_DRAFT_PREFIX, setNoteDraft } from './drafts';
import { BIBLE_JOURNAL_PREFIX, JOURNAL_PREFIX, SCRIPT_JOURNAL_PREFIX } from '../app/unsavedJournal';

describe('note drafts (D21)', () => {
  it('keeps a draft per book and box under inkcomplete:note-draft:<projectId>:<key>', () => {
    expect(getNoteDraft('p1', 'reply:n1')).toBeNull();
    setNoteDraft('p1', 'reply:n1', 'Half a thought\nand a line');
    expect(localStorage.getItem('inkcomplete:note-draft:p1:reply:n1')).toBe('Half a thought\nand a line');
    expect(getNoteDraft('p1', 'reply:n1')).toBe('Half a thought\nand a line');
    expect(getNoteDraft('p2', 'reply:n1')).toBeNull();
    expect(getNoteDraft('p1', 'reply:n2')).toBeNull();
  });

  it('an empty text removes the draft', () => {
    setNoteDraft('p1', 'new', 'x');
    setNoteDraft('p1', 'new', '');
    expect(getNoteDraft('p1', 'new')).toBeNull();
    expect(localStorage.getItem('inkcomplete:note-draft:p1:new')).toBeNull();
  });

  it('keeps white space as typed', () => {
    setNoteDraft('p1', 'new', '  ');
    expect(getNoteDraft('p1', 'new')).toBe('  ');
  });

  it('the prefix is outside every unsaved-text journal prefix, so no journal recovery ever reads it (preflight F5)', () => {
    expect(NOTE_DRAFT_PREFIX).toBe('inkcomplete:note-draft:');
    for (const prefix of [JOURNAL_PREFIX, BIBLE_JOURNAL_PREFIX, SCRIPT_JOURNAL_PREFIX, 'inkcomplete:unsaved']) {
      expect(NOTE_DRAFT_PREFIX.startsWith(prefix)).toBe(false);
    }
  });

  it('does nothing, and reads nothing, when local storage refuses', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(() => setNoteDraft('p1', 'new', 'x')).not.toThrow();
    expect(getNoteDraft('p1', 'new')).toBeNull();
    vi.restoreAllMocks();
  });
});
