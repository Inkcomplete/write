// The Settings block for the S3 storage keys kept on this device (step 6, Task 5a): which bucket
// they are for, whether they are unlocked here, and the two ways to put them away — lock them
// here (Forget on this device) or delete them and the connection from this device (Remove these
// keys). Neither touches the bucket, the books on this device or their links (ruling F49).
// Shown only while keys are saved here (or just after they were removed, to say so).
import { useRef, useState } from 'react';
import ConfirmDialog from './ConfirmDialog';
import { StorageKeysUnlockDialog, storageKeysLine } from './S3Form';
import { forgetStorageKeysHere, removeStorageKeys, useStorageKeys } from '../vault/storageKeys';

export const STORAGE_KEYS_TEXT = {
  heading: 'Storage keys',
  forgetHelp: 'Forget on this device locks your storage keys here. Your passphrase unlocks them again.',
  removeTitle: 'Remove your storage keys?',
  removeText: (bucket: string) =>
    `The keys and the connection to ${bucket} are removed from this device. Books kept in S3 storage stay on this device, but stop syncing until you enter the keys again. Nothing in the bucket is changed.`,
  removed: 'Your storage keys were removed from this device.',
  failed: 'Could not change the storage keys on this device.',
} as const;

export default function StorageKeysSection() {
  const view = useStorageKeys();
  const [unlocking, setUnlocking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const unlockButton = useRef<HTMLButtonElement>(null);
  const noticeLine = useRef<HTMLParagraphElement>(null);
  const line = storageKeysLine(view);
  if (!line && !notice) return null;

  const run = async (action: () => Promise<void>, done: string | null) => {
    try {
      await action();
      setNotice(done ? { text: done, error: false } : null);
    } catch (e) {
      console.error('Could not change the storage keys.', (e as Error)?.name);
      setNotice({ text: STORAGE_KEYS_TEXT.failed, error: true });
    }
  };

  return (
    <section className="storage-card" aria-labelledby="storage-keys-title">
      <h2 id="storage-keys-title">{STORAGE_KEYS_TEXT.heading}</h2>
      {line && (
        <>
          <p className="key-status" ref={status} tabIndex={-1}>
            {line}
          </p>
          <div className="setting-actions">
            {view.state === 'locked' && (
              <button ref={unlockButton} type="button" className="btn-primary" onClick={() => setUnlocking(true)}>
                Unlock
              </button>
            )}
            {view.state === 'unlocked' && (
              <button type="button" onClick={() => void run(forgetStorageKeysHere, null).then(() => status.current?.focus())}>
                Forget on this device
              </button>
            )}
            <button ref={removeButton} type="button" onClick={() => setRemoving(true)}>
              Remove these keys
            </button>
          </div>
          {view.state === 'unlocked' && <p className="storage-note">{STORAGE_KEYS_TEXT.forgetHelp}</p>}
        </>
      )}
      {notice && (
        <p ref={noticeLine} tabIndex={-1} role={notice.error ? 'alert' : 'status'} className={notice.error ? 'error' : 'storage-note'}>
          {notice.text}
        </p>
      )}
      {unlocking && (
        <StorageKeysUnlockDialog
          onCancel={() => {
            setUnlocking(false);
            setTimeout(() => unlockButton.current?.focus());
          }}
          onUnlocked={() => {
            setUnlocking(false);
            setTimeout(() => status.current?.focus());
          }}
        />
      )}
      {removing && view.connection && (
        <ConfirmDialog
          title={STORAGE_KEYS_TEXT.removeTitle}
          text={STORAGE_KEYS_TEXT.removeText(view.connection.bucket)}
          confirmLabel="Remove these keys"
          onConfirm={() => {
            setRemoving(false);
            // The block's buttons go with the keys: focus moves to the sentence that says what happened (review M7).
            void run(removeStorageKeys, STORAGE_KEYS_TEXT.removed).then(() => setTimeout(() => noticeLine.current?.focus()));
          }}
          onCancel={() => {
            setRemoving(false);
            removeButton.current?.focus();
          }}
        />
      )}
    </section>
  );
}
