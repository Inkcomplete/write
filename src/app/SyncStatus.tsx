import { useEffect, useState } from 'react';
import { useSaveStatus } from './autosave';
import { conflictsHref, navigate, storageHref } from './router';
import { S3_AUTH_TEXT, explainError, preloadSignIn } from '../storage/providers';
import { useStorageKeys, type StorageKeysState } from '../vault/storageKeys';
import { signIn, useSyncStatus, type SyncStatusState } from '../sync/syncScheduler';
import type { ProviderId } from '../store/projectStore';

const savedTo: Record<ProviderId, string> = {
  gdrive: 'Saved to Google Drive',
  onedrive: 'Saved to OneDrive',
  local: 'Saved to folder',
  s3: 'Saved to S3 storage',
};

/**
 * The status words, shared by the top bar and the storage screen. `keys`: the state of the S3
 * storage keys on this device, which words `auth` for a book kept in S3 (there is no sign-in).
 */
export function syncLabel({ state, waiting, provider }: SyncStatusState, keys?: StorageKeysState): string {
  switch (state) {
    case 'device':
      return 'Saved on this device';
    case 'saved':
      return provider ? (savedTo[provider] ?? 'Saved on this device') : 'Saved on this device';
    case 'saving':
      return 'Saving…';
    case 'offline':
      return `Offline · ${waiting} ${waiting === 1 ? 'change' : 'changes'} waiting`;
    case 'auth':
      if (provider === 's3') return keys === 'none' ? S3_AUTH_TEXT.label.none : S3_AUTH_TEXT.label.locked;
      return 'Sign in to keep saving';
    case 'attention':
      return 'Needs your attention';
  }
}

/**
 * The top-bar save status. A failed local save ("Not saved") wins over every sync status.
 * `compact` (the focus bar, step 10 F31): nothing while the text is saved or being saved, so typing
 * makes nothing come and go there; the same words and buttons when something needs saying.
 */
export default function SyncStatus({ projectId, compact = false }: { projectId: string; compact?: boolean }) {
  const saveFailed = useSaveStatus((s) => s.failed);
  const status = useSyncStatus();
  const [signInFailed, setSignInFailed] = useState<string | null>(null);
  useEffect(() => {
    if (status.state !== 'auth') setSignInFailed(null);
  }, [status.state]);
  // A quiet status is a link to the book's storage screen (step 6b); one the writer can act on is a button.
  const quiet = (text: string) => (
    <a href={storageHref(projectId)} className="topbar-status">
      {text}
    </a>
  );
  if (saveFailed) return quiet('Not saved');
  if (compact && (status.state === 'device' || status.state === 'saved' || status.state === 'saving')) return null;
  if (status.state === 'auth' && status.provider === 's3') return <S3KeysNeeded projectId={projectId} status={status} />;
  if (status.state === 'auth') {
    const provider = status.provider ?? 'gdrive';
    // signIn() connects inside this click (a user gesture), so the sign-in window may open; then it syncs.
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
          onPointerEnter={() => preloadSignIn(provider)}
          onFocus={() => preloadSignIn(provider)}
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
  return quiet(syncLabel(status));
}

/** S3 keys locked or not saved here: nothing to sign in to; the storage screen unlocks or takes them. */
function S3KeysNeeded({ projectId, status }: { projectId: string; status: SyncStatusState }) {
  const { state } = useStorageKeys();
  return (
    <button type="button" className="topbar-status-action" onClick={() => navigate(storageHref(projectId))}>
      {syncLabel(status, state)}
    </button>
  );
}
