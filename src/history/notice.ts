import { create } from 'zustand';

// The space notice (constraint 3, preflight F10, F23): one calm banner, once per session, raised by
// the history store when the browser is short of space. The writer's text is saved either way.

export const HISTORY_THINNED = 'This browser is short of space, so the oldest earlier versions were removed. Your current text is safe.';
export const HISTORY_CANNOT_KEEP = 'This browser is short of space, and earlier versions can no longer be kept. Your current text is safe.';

/** `thinned`: old versions were removed to make room. `cannot-keep`: there is no room for a new version. */
export type HistoryNotice = 'thinned' | 'cannot-keep';

export function historyNoticeText(notice: HistoryNotice): string {
  return notice === 'thinned' ? HISTORY_THINNED : HISTORY_CANNOT_KEEP;
}

/** The notice to show, if any; `dismissed` once the writer has closed it this session. */
export const useHistoryNotice = create<{ notice: HistoryNotice | null; dismissed: boolean }>()(() => ({ notice: null, dismissed: false }));

/** Raises the notice, unless it was dismissed this session; `cannot-keep` replaces `thinned`, never the other way. */
export function raiseHistoryNotice(notice: HistoryNotice): void {
  const { notice: shown, dismissed } = useHistoryNotice.getState();
  if (dismissed || shown === 'cannot-keep' || shown === notice) return;
  useHistoryNotice.setState({ notice });
}

export function dismissHistoryNotice(): void {
  useHistoryNotice.setState({ notice: null, dismissed: true });
}
