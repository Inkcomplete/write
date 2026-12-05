import { useEffect, useState } from 'react';
import { useSaveStatus } from './autosave';
import { conflictsHref, navigate, storageHref } from './router';
import { explainError, preloadGoogleSignIn } from '../storage/providers';
import { signIn, useSyncStatus, type SyncStatusState } from '../sync/syncScheduler';
import type { ProviderId } from '../store/projectStore';

const savedTo: Record<ProviderId, string> = {
  gdrive: 'Saved to Google Drive',
  onedrive: 'Saved to OneDrive',
  local: 'Saved to folder',
};

/** The status words, shared by the top bar and the storage screen. */
export function syncLabel({ state, waiting, provider }: SyncStatusState): string {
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
  const [signInFailed, setSignInFailed] = useState<string | null>(null);
  useEffect(() => {
    if (status.state !== 'auth') setSignInFailed(null);
  }, [status.state]);
  if (saveFailed) return <span className="topbar-status">Not saved</span>;
  if (status.state === 'auth') {
    const provider = status.provider ?? 'gdrive';
    // signIn() connects inside this click (a user gesture), so Google's window may open; then it syncs.
    const click = () => {
      setSignInFailed(null);
      void signIn().then((error) => setSignInFailed(error ? explainError(error, provider) : null));
    };
    return (
      <>
        <button
          type="button"
          className="topbar-status-action"
          onClick={click}
          onPointerEnter={provider === 'gdrive' ? preloadGoogleSignIn : undefined}
          onFocus={provider === 'gdrive' ? preloadGoogleSignIn : undefined}
        >
          {syncLabel(status)}
        </button>
        {signInFailed && (
          <span role="alert" className="topbar-status error">
            {signInFailed}
          </span>
        )}
      </>
    );
  }
  if (status.state === 'attention') {
    // A storage problem is explained on the storage screen; conflicts and clashes on the conflict screen.
    const where = status.problem ? storageHref(projectId) : conflictsHref(projectId);
    return (
      <button type="button" className="topbar-status-action" onClick={() => navigate(where)}>
        {syncLabel(status)}
      </button>
    );
  }
  return <span className="topbar-status">{syncLabel(status)}</span>;
}
