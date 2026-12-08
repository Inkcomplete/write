// The space notice (constraint 3, preflight F10): one calm banner, once per session, when the
// browser is short of space for History. Not an error: the writer's text is saved either way.
import { dismissHistoryNotice, historyNoticeText, useHistoryNotice } from '../history/notice';

export default function HistoryNotice() {
  const notice = useHistoryNotice((s) => (s.dismissed ? null : s.notice));
  if (!notice) return null;
  return (
    <div role="status" className="banner banner-calm history-notice">
      <p>{historyNoticeText(notice)}</p>
      <button type="button" onClick={dismissHistoryNotice}>
        Dismiss
      </button>
    </div>
  );
}
