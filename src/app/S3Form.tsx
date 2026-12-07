// Connecting S3-compatible storage on this device (step 6, Task 5a): the form that takes the
// address and the keys, checks the storage (the probe) and saves the keys encrypted under a
// passphrase; the dialog that unlocks saved keys; and the gate the storage cards use before they
// link or browse.
//
// Secrets: the secret access key and the passphrases are uncontrolled password fields
// (UnlockDialog.SecretField). They are read on Connect, held only in the call that checks and
// saves them, and the fields are emptied once the keys are saved or the dialog is closed. They are
// never put in React state, a URL or a log (only an error's name is logged). Nothing typed is
// stored until the storage has passed the check; a refused Connect stores nothing, and the probe
// removes its own test file (s3Client.probe).
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import Modal from './Modal';
import { SecretField } from './UnlockDialog';
import { passphraseProblem } from './ApiKeySection';
import { S3Error, S3_TEXT, createS3Client, explainConnectFailure, isIpHost, normaliseEndpoint, probeRefusal, type S3Config } from '../storage/s3/s3Client';
import {
  NoStorageKeysError,
  StorageKeysChangedError,
  getStorageKeysView,
  removeStorageKeys,
  saveStorageKeys,
  unlockStorageKeys,
  type S3Connection,
  type StorageKeys,
  type StorageKeysView,
} from '../vault/storageKeys';
import { WrongPassphraseError } from '../vault/crypto';
import ExternalLink from './ExternalLink';

/** The setup guide for writers (written in step 6 Task 9b). */
export const S3_GUIDE_URL = 'https://github.com/Inkcomplete/write/blob/main/docs/s3-setup.md#top';

export const S3_FORM_TEXT = {
  title: 'Connect S3-compatible storage',
  endpointHelp: 'The address of your storage, for example https://s3.eu-north-1.amazonaws.com.',
  regionHelp: 'Use “auto” for Cloudflare R2.',
  pathStyleHelp: 'Needed for MinIO and most self-hosted storage.',
  pathStyleForced: 'A bucket name with a dot needs path-style addresses.',
  pathStyleForcedIp: 'An address that is an IP address needs path-style addresses.',
  keysNote: 'Your keys are encrypted on this device before they are stored, and are sent only to the storage address above.',
  passphraseNote: 'Use at least 12 characters. If you forget the passphrase, remove the keys in Settings and enter them again.',
  guide: 'How to set up a bucket',
  checking: 'Checking the storage…',
  saving: 'Saving your keys on this device…',
  emptyField: 'Fill in every field.',
  fieldSummary: (label: string) => `Check ${label} above.`,
  endpointPath: 'Enter only the address, without the bucket name.',
  badRegion: 'The region can only hold letters, digits and hyphens.',
  badFolder: 'Enter the folder as names separated by /, without empty parts, “.” or “..”.',
  spaceInKeys: 'The keys cannot contain spaces.',
  saveFailed: 'Could not save the keys on this device.',
} as const;

export const UNLOCK_TEXT = {
  title: 'Unlock your storage keys',
  wrong: 'That passphrase did not unlock your keys.',
  foot: 'Forgotten your passphrase? Remove the keys in Settings and enter them again.',
  failed: 'Your keys could not be unlocked.',
} as const;

/** The line naming the saved keys' bucket, as on the Settings screen; null when none are saved. */
export function storageKeysLine(view: StorageKeysView): string | null {
  if (view.state === 'none' || !view.connection) return null;
  return `Keys saved for ${view.connection.bucket} · ${view.state === 'unlocked' ? 'unlocked' : 'locked'} on this device`;
}

export interface S3Fields {
  endpoint: string;
  region: string;
  bucket: string;
  folder: string;
  accessKeyId: string;
  secretAccessKey: string;
  pathStyle: boolean;
}

/** Plain http is accepted only for a storage on this computer (as the client checks). */
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];
/** S3's bucket naming rules, as the client checks them. */
const BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

/** Path-style unless the address is Amazon's own (ruling F41). */
/**
 * Why path-style addresses must be used, or null when the writer may choose: a bucket name with a
 * dot, or an address that is an IP address (the client uses path style for both, review M1).
 */
export function pathStyleForcedBy(endpoint: string, bucket: string): string | null {
  try {
    if (isIpHost(new URL(endpoint.trim()).hostname)) return S3_FORM_TEXT.pathStyleForcedIp;
  } catch {
    // not an address yet
  }
  return bucket.includes('.') ? S3_FORM_TEXT.pathStyleForced : null;
}

export function defaultPathStyle(endpoint: string): boolean {
  try {
    return !new URL(endpoint.trim()).hostname.toLowerCase().endsWith('.amazonaws.com');
  } catch {
    return true;
  }
}

/**
 * Checks the form the way the client will (pre-flight F32, F41, F42) and gives the address and
 * keys in the form the client takes, or the sentence to show and the field it is about.
 */
export function checkS3Fields(
  f: S3Fields,
): { config: S3Config; keys: StorageKeys } | { problem: string; field: keyof S3Fields } {
  const endpoint = f.endpoint.trim();
  const region = f.region.trim().toLowerCase();
  const bucket = f.bucket.trim();
  const folder = f.folder.trim().replace(/^\/+|\/+$/g, '');
  const accessKeyId = f.accessKeyId.trim();
  const secretAccessKey = f.secretAccessKey.trim();
  const empty = (['endpoint', 'region', 'bucket', 'folder', 'accessKeyId', 'secretAccessKey'] as const).find(
    (name) => (name === 'folder' ? folder : name === 'endpoint' ? endpoint : name === 'region' ? region : name === 'bucket' ? bucket : name === 'accessKeyId' ? accessKeyId : secretAccessKey) === '',
  );
  if (empty) return { problem: S3_FORM_TEXT.emptyField, field: empty };
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    // Text that starts as an https address but cannot be read is not an https problem (review M2).
    return { problem: /^https:\/\//i.test(endpoint) ? S3_TEXT.badAddress : S3_TEXT.httpsOnly, field: 'endpoint' };
  }
  const local = url.protocol === 'http:' && LOOPBACK.includes(url.hostname);
  if ((url.protocol !== 'https:' && !local) || !/^https?:\/\//i.test(endpoint)) return { problem: S3_TEXT.httpsOnly, field: 'endpoint' };
  // The client refuses these too, with the same sentence (review M-P1-c); a path is most often the
  // bucket name typed into the address, so it gets its own sentence here.
  const bare = /[@?#\\]/.test(endpoint) || url.username || url.password || url.search || url.hash;
  if (!bare && url.pathname.replace(/\/+$/, '') !== '') return { problem: S3_FORM_TEXT.endpointPath, field: 'endpoint' };
  let normal: string;
  try {
    normal = normaliseEndpoint(endpoint);
  } catch {
    return { problem: S3_TEXT.badAddress, field: 'endpoint' };
  }
  if (!/^[a-z0-9-]{1,64}$/.test(region)) return { problem: S3_FORM_TEXT.badRegion, field: 'region' };
  if (!BUCKET_RE.test(bucket)) return { problem: S3_TEXT.badBucket, field: 'bucket' };
  const segments = folder.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..') || /[\u0000-\u001f\u007f\\]/.test(folder)) {
    return { problem: S3_FORM_TEXT.badFolder, field: 'folder' };
  }
  if (/\s/.test(accessKeyId)) return { problem: S3_FORM_TEXT.spaceInKeys, field: 'accessKeyId' };
  if (/\s/.test(secretAccessKey)) return { problem: S3_FORM_TEXT.spaceInKeys, field: 'secretAccessKey' };
  return {
    config: {
      endpoint: normal,
      region,
      bucket,
      prefix: folder,
      pathStyle: f.pathStyle || bucket.includes('.'),
    },
    keys: { accessKeyId, secretAccessKey },
  };
}

/**
 * Checks the storage with the probe and, only when it passes, saves the connection and the keys
 * (encrypted under `passphrase`) on this device. Resolves to the sentence that says why the
 * storage was refused, or null when it is connected. Throws what the probe throws.
 * `stillWanted` is asked before saving and again once the keys are encrypted and after they are
 * written: a dialog closed at any point meanwhile keeps nothing (review I1), and the result is as if
 * Connect had never been pressed.
 */
export async function connectS3(
  config: S3Config,
  keys: StorageKeys,
  passphrase: string,
  opts: { stillWanted?: () => boolean; onChecked?: () => void } = {},
): Promise<{ refused: string } | { connection: S3Connection }> {
  const client = createS3Client({ config, keys: async () => keys });
  const result = await client.probe();
  const refused = probeRefusal(result);
  if (refused) return { refused };
  if (opts.stillWanted && !opts.stillWanted()) return { refused: '' };
  opts.onChecked?.();
  const connection: S3Connection = { ...config, endpoint: normaliseEndpoint(config.endpoint), conditionalDelete: result.conditionalDelete };
  const saved = await saveStorageKeys(connection, keys, passphrase, { stillWanted: opts.stillWanted });
  if (!saved) return { refused: '' };
  if (opts.stillWanted && !opts.stillWanted()) {
    // Closed between the write and now: take the record away again (the form opens only when no keys are saved here).
    await removeStorageKeys();
    return { refused: '' };
  }
  return { connection };
}

function GuideLink() {
  return (
    <ExternalLink href={S3_GUIDE_URL}>{S3_FORM_TEXT.guide}</ExternalLink>
  );
}

/** A field's sentence, right under the field it is about. */
function FieldError({ id, text }: { id: string; text: string }) {
  return (
    <p id={id} role="alert" className="error field-error">
      {text}
    </p>
  );
}

function TextField({
  id,
  label,
  value,
  onChange,
  help,
  readOnly,
  invalid,
  errorId,
  inputMode,
  inputRef,
}: {
  id: string;
  label: string;
  value: string;
  onChange(value: string): void;
  help?: string;
  readOnly: boolean;
  /** The sentence about this field, shown under it while it is wrong. */
  invalid: string | null;
  errorId: string;
  inputMode?: 'url';
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const helpId = `${id}-help`;
  const describedBy = [invalid ? errorId : null, help ? helpId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        ref={inputRef}
        type="text"
        value={value}
        inputMode={inputMode}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        readOnly={readOnly}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
        onChange={(e) => onChange(e.target.value)}
      />
      {invalid && <FieldError id={errorId} text={invalid} />}
      {help && (
        <p id={helpId} className="field-help">
          {help}
        </p>
      )}
    </div>
  );
}

/** The field names, as their labels say them, for the summary beside Connect. */
const FIELD_LABELS: Record<keyof S3Fields | 'passphrase', string> = {
  endpoint: 'Endpoint',
  region: 'Region',
  bucket: 'Bucket',
  folder: 'Folder in the bucket',
  accessKeyId: 'Access key ID',
  secretAccessKey: 'Secret access key',
  pathStyle: 'Use path-style addresses',
  passphrase: 'Passphrase',
};

/** The connection form, in a dialog. `onConnected` gets the bucket once the keys are saved. */
export function S3ConnectDialog({ onConnected, onCancel }: { onConnected(bucket: string): void; onCancel(): void }) {
  const titleId = useId();
  const errorId = useId();
  const [endpoint, setEndpoint] = useState('');
  const [region, setRegion] = useState('');
  const [bucket, setBucket] = useState('');
  const [folder, setFolder] = useState('inkcomplete');
  const [accessKeyId, setAccessKeyId] = useState('');
  const [pathStyle, setPathStyle] = useState(true);
  const [pathTouched, setPathTouched] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ text: string; field: keyof S3Fields | 'passphrase' | null } | null>(null);
  const secretField = useRef<HTMLInputElement>(null);
  const passField = useRef<HTMLInputElement>(null);
  const againField = useRef<HTMLInputElement>(null);
  const fieldRefs: Partial<Record<keyof S3Fields | 'passphrase', RefObject<HTMLInputElement | null>>> = {
    endpoint: useRef<HTMLInputElement>(null),
    region: useRef<HTMLInputElement>(null),
    bucket: useRef<HTMLInputElement>(null),
    folder: useRef<HTMLInputElement>(null),
    accessKeyId: useRef<HTMLInputElement>(null),
    secretAccessKey: secretField,
    passphrase: passField,
  };
  const open = useRef(true);
  // Leaving the screen (Back, a route change) unmounts the form: that is a cancel too (review M4).
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const forcedBy = pathStyleForcedBy(endpoint, bucket);
  const dotted = forcedBy !== null;

  const clearSecrets = () => {
    for (const r of [secretField, passField, againField]) if (r.current) r.current.value = '';
  };
  const cancel = () => {
    open.current = false;
    clearSecrets();
    onCancel();
  };
  const fail = (text: string, field: keyof S3Fields | 'passphrase' | null) => {
    setError({ text, field });
    if (field) fieldRefs[field]?.current?.focus();
  };
  // The field is focused (which scrolls it into view); its sentence, shown under it once rendered,
  // is brought into view too, so a dialog taller than the screen never hides it (review I2).
  useEffect(() => {
    if (!error?.field) return;
    const el = document.getElementById(errorId);
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [error, errorId]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const checked = checkS3Fields({
      endpoint,
      region,
      bucket,
      folder,
      accessKeyId,
      secretAccessKey: secretField.current?.value ?? '',
      pathStyle: pathStyle || dotted,
    });
    if ('problem' in checked) return fail(checked.problem, checked.field);
    const first = passField.current?.value ?? '';
    const second = againField.current?.value ?? '';
    const problem = first ? passphraseProblem(first, second) : S3_FORM_TEXT.emptyField;
    if (problem) return fail(problem, 'passphrase');
    setError(null);
    setBusy(S3_FORM_TEXT.checking);
    let saving = false;
    try {
      const outcome = await connectS3(checked.config, checked.keys, first, {
        stillWanted: () => open.current,
        onChecked: () => {
          saving = true;
          setBusy(S3_FORM_TEXT.saving);
        },
      });
      if (!open.current) return;
      if ('refused' in outcome) {
        setBusy(null);
        fail(outcome.refused, null);
        return;
      }
      open.current = false;
      clearSecrets();
      setAccessKeyId('');
      onConnected(outcome.connection.bucket);
    } catch (err) {
      if (!open.current) return;
      console.error('Could not connect the storage.', (err as Error)?.name);
      setBusy(null);
      // Keys the storage refused are typed again from scratch; after other refusals (address, CORS,
      // region, clock) they stay, so the writer need not retype them (ruling, review M4).
      if (err instanceof S3Error && err.message === S3_TEXT.keysRefused) clearSecrets();
      fail(saving ? S3_FORM_TEXT.saveFailed : explainConnectFailure(err, navigator.onLine), null);
    }
  };

  const invalid = (field: keyof S3Fields | 'passphrase') => (error && error.field === field ? error.text : null);
  const common = { readOnly: busy !== null, errorId };

  return (
    <Modal labelledBy={titleId} onClose={cancel} className="dialog s3-dialog">
      <h2 id={titleId}>{S3_FORM_TEXT.title}</h2>
      <form className="dialog-form" autoComplete="off" noValidate onSubmit={(e) => void submit(e)}>
        <TextField
          id="s3-endpoint"
          label="Endpoint"
          value={endpoint}
          inputMode="url"
          help={S3_FORM_TEXT.endpointHelp}
          invalid={invalid('endpoint')}
          inputRef={fieldRefs.endpoint}
          onChange={(v) => {
            setEndpoint(v);
            if (!pathTouched) setPathStyle(defaultPathStyle(v));
          }}
          {...common}
        />
        <TextField id="s3-region" label="Region" value={region} help={S3_FORM_TEXT.regionHelp} invalid={invalid('region')} inputRef={fieldRefs.region} onChange={setRegion} {...common} />
        <TextField id="s3-bucket" label="Bucket" value={bucket} invalid={invalid('bucket')} inputRef={fieldRefs.bucket} onChange={setBucket} {...common} />
        <TextField id="s3-folder" label="Folder in the bucket" value={folder} invalid={invalid('folder')} inputRef={fieldRefs.folder} onChange={setFolder} {...common} />
        <div className="field-check">
          <label>
            <input
              type="checkbox"
              checked={pathStyle || dotted}
              disabled={dotted}
              aria-describedby="s3-path-style-help"
              onChange={(e) => {
                if (busy) return;
                setPathTouched(true);
                setPathStyle(e.target.checked);
              }}
            />
            Use path-style addresses
          </label>
          <p id="s3-path-style-help" className="field-help">
            {forcedBy ?? S3_FORM_TEXT.pathStyleHelp}
          </p>
        </div>
        <TextField id="s3-access-key-id" label="Access key ID" value={accessKeyId} invalid={invalid('accessKeyId')} inputRef={fieldRefs.accessKeyId} onChange={setAccessKeyId} {...common} />
        <SecretField
          id="s3-secret-access-key"
          label="Secret access key"
          inputRef={secretField}
          autoComplete="off"
          readOnly={busy !== null}
          errorId={invalid('secretAccessKey') ? errorId : null}
        />
        {invalid('secretAccessKey') && <FieldError id={errorId} text={error!.text} />}
        <p className="storage-note">{S3_FORM_TEXT.keysNote}</p>
        <SecretField id="s3-passphrase" label="Passphrase" inputRef={passField} autoComplete="new-password" readOnly={busy !== null} errorId={invalid('passphrase') ? errorId : null} />
        {invalid('passphrase') && <FieldError id={errorId} text={error!.text} />}
        <SecretField id="s3-passphrase-again" label="Repeat passphrase" inputRef={againField} autoComplete="new-password" readOnly={busy !== null} />
        <p className="storage-note">{S3_FORM_TEXT.passphraseNote}</p>
        <p className="storage-note">
          <GuideLink />
        </p>
        <p role="status" className="storage-note">
          {busy ?? ''}
        </p>
        {error && !error.field && (
          <p id={errorId} role="alert" className="error">
            {error.text}
          </p>
        )}
        {error?.field && <p className="error">{S3_FORM_TEXT.fieldSummary(FIELD_LABELS[error.field])}</p>}
        <div className="dialog-actions">
          <button type="submit" className="btn-primary" aria-disabled={busy !== null || undefined}>
            Connect
          </button>
          <button type="button" onClick={cancel}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Unlocks the saved storage keys with their passphrase (a variant of the Claude key's dialog). */
export function StorageKeysUnlockDialog({ onUnlocked, onCancel }: { onUnlocked(): void; onCancel(): void }) {
  const titleId = useId();
  const errorId = useId();
  const field = useRef<HTMLInputElement>(null);
  const [filled, setFilled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const passphrase = field.current?.value ?? '';
    if (field.current) field.current.value = '';
    setFilled(false);
    if (!passphrase) return;
    setBusy(true);
    setError(null);
    try {
      await unlockStorageKeys(passphrase);
      onUnlocked();
    } catch (err) {
      if (!(err instanceof WrongPassphraseError)) console.error('Could not unlock the storage keys.', (err as Error)?.name);
      setError(
        err instanceof WrongPassphraseError
          ? UNLOCK_TEXT.wrong
          : err instanceof NoStorageKeysError || err instanceof StorageKeysChangedError
            ? err.message
            : UNLOCK_TEXT.failed,
      );
      setBusy(false);
      field.current?.focus();
    }
  };

  return (
    <Modal labelledBy={titleId} onClose={onCancel}>
      <h2 id={titleId}>{UNLOCK_TEXT.title}</h2>
      <form className="dialog-form" onSubmit={(e) => void submit(e)}>
        <SecretField
          id="storage-keys-passphrase"
          label="Passphrase"
          inputRef={field}
          autoComplete="current-password"
          readOnly={busy}
          onFilled={setFilled}
          errorId={error ? errorId : null}
        />
        {error && (
          <p id={errorId} role="alert" className="error">
            {error}
          </p>
        )}
        <p>{UNLOCK_TEXT.foot}</p>
        <div className="dialog-actions">
          <button type="submit" className="btn-primary" disabled={!busy && !filled} aria-disabled={busy || undefined}>
            {busy ? 'Unlocking…' : 'Unlock'}
          </button>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}

type Gate = { kind: 'form' | 'unlock'; then(connected: string | null): void; opener: HTMLElement | null };

/**
 * What the S3 cards do before they link or browse: with the keys unlocked, go on at once; locked,
 * unlock first; none on this device, connect first. `ensure` takes what to do next (given
 * `Connected to <bucket>.` after a Connect) and the control to give focus back to on Cancel;
 * `want` forces the form (`Enter the keys`) or the unlock. `dialog` is to be rendered by the screen;
 * after a dialog succeeds, focus goes to `landing` (the page's heading).
 */
export function useS3Access(landing?: RefObject<HTMLElement | null>): {
  ensure(then: (connected: string | null) => void, opener: HTMLElement | null, want?: 'form' | 'unlock'): Promise<void>;
  dialog: React.ReactNode;
} {
  const [gate, setGate] = useState<Gate | null>(null);
  const ensure = async (then: (connected: string | null) => void, opener: HTMLElement | null, want?: 'form' | 'unlock') => {
    const view = await getStorageKeysView();
    const kind = want ?? (view.state === 'unlocked' ? null : view.state === 'locked' ? 'unlock' : 'form');
    if (kind === null) then(null);
    else setGate({ kind, then, opener });
  };
  const cancel = () => {
    const opener = gate?.opener;
    setGate(null);
    setTimeout(() => opener?.focus());
  };
  const done = (connected: string | null) => {
    const next = gate;
    setGate(null);
    next?.then(connected);
    // The dialog is gone and the button that opened it may be too: focus where the page starts.
    setTimeout(() => {
      if (!document.activeElement || document.activeElement === document.body) landing?.current?.focus();
    });
  };
  const dialog =
    gate?.kind === 'form' ? (
      <S3ConnectDialog onCancel={cancel} onConnected={(bucket) => done(`Connected to ${bucket}.`)} />
    ) : gate?.kind === 'unlock' ? (
      <StorageKeysUnlockDialog onCancel={cancel} onUnlocked={() => done(null)} />
    ) : null;
  return { ensure, dialog };
}
