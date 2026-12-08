import { useEffect, useState } from 'react';
import { useSaveStatus } from './autosave';
import { conflictsHref, navigate, storageHref } from './router';
import { S3_AUTH_TEXT, explainError, preloadSignIn, signedOutText } from '../storage/providers';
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
  // The sign-in to Google Drive or OneDrive has ended (a folder and S3 have no sign-in to end).
  const signedOut = !saveFailed && status.state === 'auth' ? signedOutText(status.provider ?? 'gdrive') : null;
  return (
    <>
      {/* Always here, so that the warning arriving in it is read out once, and not again while it stays. */}
      <span className="topbar-signout" aria-live="polite">
        {signedOut && (
          <>
            <WarningIcon />
            <span>{signedOut}</span>
          </>
        )}
      </span>
      <Status projectId={projectId} saveFailed={saveFailed} status={status} warn={signedOut !== null} compact={compact} />
    </>
  );
}

/** A warning triangle; the words beside it say what it means. */
function WarningIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 2.8 18 16.6H2Z" />
      <path d="M10 8v4" />
      <path d="M10 14.4v.1" />
    </svg>
  );
}

function Status({ projectId, saveFailed, status, warn, compact }: { projectId: string; saveFailed: boolean; status: SyncStatusState; warn: boolean; compact: boolean }) {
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
          className={`topbar-status-action${warn ? ' warn' : ''}`}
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
