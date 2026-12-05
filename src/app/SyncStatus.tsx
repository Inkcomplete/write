import { useSaveStatus } from './autosave';
import { conflictsHref, navigate } from './router';
import { signIn, useSyncStatus, type SyncStatusState } from '../sync/syncScheduler';
import type { ProviderId } from '../store/projectStore';

const savedTo: Record<ProviderId, string> = {
  gdrive: 'Saved to Google Drive',
  onedrive: 'Saved to OneDrive',
  local: 'Saved to folder',
};

function label({ state, waiting, provider }: SyncStatusState): string {
  switch (state) {
    case 'device':
      return 'Saved on this device';
    case 'saved':
      return provider ? savedTo[provider] : 'Saved on this device';
    case 'saving':
      return 'Saving…';
    case 'offline':
      return `Offline · ${waiting} ${waiting === 1 ? 'change' : 'changes'} waiting`;
    case 'auth':
      return 'Sign in to keep saving';
    case 'attention':
      return 'Needs your attention';
  }
}

/** The top-bar save status. A failed local save ("Not saved") wins over every sync status. */
export default function SyncStatus({ projectId }: { projectId: string }) {
  const saveFailed = useSaveStatus((s) => s.failed);
  const status = useSyncStatus();
  if (saveFailed) return <span className="topbar-status">Not saved</span>;
  if (status.state === 'auth') {
    return (
      <button type="button" className="topbar-status-action" onClick={() => void signIn()}>
        {label(status)}
      </button>
    );
  }
  if (status.state === 'attention') {
    return (
      <button type="button" className="topbar-status-action" onClick={() => navigate(conflictsHref(projectId))}>
        {label(status)}
      </button>
    );
  }
  return <span className="topbar-status">{label(status)}</span>;
}
