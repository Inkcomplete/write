// Step 6 Task 5a: S3-compatible storage on the two storage screens and in Settings.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { bookHref } from './router';
import { checkS3Fields, defaultPathStyle, pathStyleForcedBy, S3_FORM_TEXT, S3_GUIDE_URL, UNLOCK_TEXT, type S3Fields } from './S3Form';
import { STORAGE_KEYS_TEXT } from './StorageKeysSection';
import { S3_NOT_ANSWERING_TEXT } from './StorageView';
import { S3_TEXT } from '../storage/s3/s3Client';
import { S3_AUTH_TEXT, setProviders } from '../storage/providers';
import { createFakeS3, FAKE_S3_BUCKET, FAKE_S3_ENDPOINT, FAKE_S3_KEYS, FAKE_S3_REGION, type FakeS3, type FakeS3Options } from '../storage/testing/fakeS3';
import { S3Provider } from '../storage/s3/s3Provider';
import { MemoryProvider } from '../storage/memoryProvider';
import {
  forgetStorageKeysHere,
  getS3Connection,
  getStorageKeys,
  resetStorageKeysForTests,
  saveStorageKeys,
  type S3Connection,
} from '../vault/storageKeys';
import { settingsDb } from '../settings/settings';
import { linkProject } from '../sync/syncEngine';
import { useSyncStatus, whenSyncIdle } from '../sync/syncScheduler';
import type { ProjectStore } from '../store/projectStore';

// Fast PBKDF2 for tests; crypto.iterations.test.ts checks the real count.
vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));

const PASS = 'a long storage passphrase';
const CONN: S3Connection = {
  endpoint: FAKE_S3_ENDPOINT,
  region: FAKE_S3_REGION,
  bucket: FAKE_S3_BUCKET,
  prefix: 'inkcomplete',
  pathStyle: true,
  conditionalDelete: true,
};

let store: ProjectStore;
let pid: string;
let fake: FakeS3;
let logged: string[];

function useFake(options: FakeS3Options = {}, wrap?: (f: typeof fetch) => typeof fetch) {
  fake = createFakeS3(options);
  vi.stubGlobal('fetch', wrap ? wrap(fake.fetch) : fake.fetch);
}

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  await addScene(store, pid, null, 'Low water', 'The river dropped.');
  await resetStorageKeysForTests();
  setProviders({ gdrive: new MemoryProvider(new Map(), 'gdrive'), local: new MemoryProvider(new Map(), 'local') });
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'test-client.apps.googleusercontent.com');
  useFake();
  logged = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((a) => (a instanceof Error ? `${a.name} ${a.message} ${a.stack}` : JSON.stringify(a) ?? String(a))).join(' '));
    });
  }
});

afterEach(async () => {
  cleanup();
  await whenSyncIdle();
  location.hash = '';
  setProviders(null);
  await resetStorageKeysForTests();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const card = (name: string) => screen.getByRole('region', { name });
const s3Card = () => card('S3-compatible storage');

/** Nothing typed into the form's secret fields reached the console or the page's HTML. */
function noSecretLeaked() {
  for (const line of logged) {
    expect(line).not.toContain(FAKE_S3_KEYS.secretAccessKey);
    expect(line).not.toContain(FAKE_S3_KEYS.accessKeyId);
    expect(line).not.toContain(PASS);
  }
  expect(document.documentElement.outerHTML).not.toContain(FAKE_S3_KEYS.secretAccessKey);
  expect(document.documentElement.outerHTML).not.toContain(PASS);
}

async function fillForm(
  dialog: HTMLElement,
  over: Partial<Record<'endpoint' | 'region' | 'bucket' | 'folder' | 'keyId' | 'secret' | 'pass' | 'again', string>> = {},
) {
  const d = within(dialog);
  const type = async (label: string, value: string) => {
    const input = d.getByLabelText(label);
    await userEvent.clear(input);
    if (value) await userEvent.type(input, value);
  };
  await type('Endpoint', over.endpoint ?? FAKE_S3_ENDPOINT);
  await type('Region', over.region ?? FAKE_S3_REGION);
  await type('Bucket', over.bucket ?? FAKE_S3_BUCKET);
  if (over.folder !== undefined) await type('Folder in the bucket', over.folder);
  await type('Access key ID', over.keyId ?? FAKE_S3_KEYS.accessKeyId);
  await type('Secret access key', over.secret ?? FAKE_S3_KEYS.secretAccessKey);
  await type('Passphrase', over.pass ?? PASS);
  await type('Repeat passphrase', over.again ?? over.pass ?? PASS);
}

async function openForm(button = 'Use S3 storage') {
  await userEvent.click(await screen.findByRole('button', { name: button }));
  return screen.findByRole('dialog', { name: 'Connect S3-compatible storage' });
}

describe('checkS3Fields', () => {
  const base: S3Fields = {
    endpoint: 'https://s3.eu-north-1.amazonaws.com',
    region: 'eu-north-1',
    bucket: 'my-book-bucket',
    folder: 'inkcomplete',
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'test-secret-not-real',
    pathStyle: false,
  };
  const problem = (over: Partial<S3Fields>) => {
    const r = checkS3Fields({ ...base, ...over });
    return 'problem' in r ? r.problem : null;
  };

  it('gives the address, folder and keys the client takes, tidied', () => {
    expect(
      checkS3Fields({ ...base, endpoint: '  HTTPS://S3.EU-North-1.AmazonAWS.com/ ', region: ' EU-North-1 ', folder: '/books/2026/', accessKeyId: ' AKIDEXAMPLE ' }),
    ).toEqual({
      config: { endpoint: 'https://s3.eu-north-1.amazonaws.com', region: 'eu-north-1', bucket: 'my-book-bucket', prefix: 'books/2026', pathStyle: false },
      keys: { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'test-secret-not-real' },
    });
    expect(checkS3Fields({ ...base, endpoint: 'https://minio.example.test:9000' })).toMatchObject({ config: { endpoint: 'https://minio.example.test:9000' } });
  });

  it('refuses plain http except for this computer, and anything that is not an address', () => {
    for (const endpoint of ['http://minio.example.test', 'ftp://example.test', 's3.amazonaws.com', 'http://192.168.1.10:9000']) {
      expect(problem({ endpoint })).toBe('The address must start with https://.');
    }
    for (const endpoint of ['http://localhost:9000', 'http://127.0.0.1:9000', 'http://[::1]:9000']) expect(problem({ endpoint })).toBeNull();
  });

  it('refuses a path, a query, a fragment or a user name in the address', () => {
    expect(problem({ endpoint: 'https://s3.example.test/my-book-bucket' })).toBe('Enter only the address, without the bucket name.');
    for (const endpoint of ['https://s3.example.test/?x=1', 'https://s3.example.test?', 'https://s3.example.test/#a', 'https://me@s3.example.test', 'https://s3.example.com%2f@evil.com', 'https://@s3.example.test']) {
      expect(problem({ endpoint }), endpoint).toBe('That address is not a storage address. It should look like https://s3.example.com.');
    }
  });

  it('saves the address in its one normal form, the form the provider compares (review M4a-5)', () => {
    for (const endpoint of ['https://S3.Example.test/', 'https://s3.example.test:443', 'https://s3.example.test.']) {
      expect(checkS3Fields({ ...base, endpoint }), endpoint).toMatchObject({ config: { endpoint: 'https://s3.example.test' } });
    }
  });

  it('an address that starts with https:// but cannot be read gets the address sentence, not the https one (5-7 review M2)', () => {
    for (const endpoint of ['https://s3.example.com:99999', 'https://s3.exa mple.com']) {
      expect(problem({ endpoint }), endpoint).toBe('That address is not a storage address. It should look like https://s3.example.com.');
    }
  });

  it('a space in the secret marks the secret, not the access key ID (5-7 review M5)', () => {
    const at = (over: Partial<S3Fields>) => {
      const r = checkS3Fields({ ...base, ...over });
      return 'field' in r ? r.field : null;
    };
    expect(at({ secretAccessKey: 'abc def' })).toBe('secretAccessKey');
    expect(at({ accessKeyId: 'AKID EXAMPLE' })).toBe('accessKeyId');
  });

  it('an IP address forces path-style, like a bucket name with a dot (5-7 review M1)', () => {
    expect(pathStyleForcedBy('https://10.0.0.5', 'my-bucket')).toBe(S3_FORM_TEXT.pathStyleForcedIp);
    expect(pathStyleForcedBy('http://[::1]:9000', 'my-bucket')).toBe(S3_FORM_TEXT.pathStyleForcedIp);
    expect(pathStyleForcedBy('https://s3.example.com', 'my.bucket')).toBe(S3_FORM_TEXT.pathStyleForced);
    expect(pathStyleForcedBy('https://s3.example.com', 'my-bucket')).toBeNull();
  });

  it('every field must be filled in', () => {
    for (const field of ['endpoint', 'region', 'bucket', 'folder', 'accessKeyId', 'secretAccessKey'] as const) {
      expect(problem({ [field]: field === 'folder' ? ' / ' : '  ' })).toBe('Fill in every field.');
    }
  });

  it('bucket, region, folder and keys follow the storage’s rules', () => {
    for (const bucket of ['ab', 'My-Bucket', 'bucket_name', '-bucket', 'a'.repeat(64)]) {
      expect(problem({ bucket })).toBe('The bucket name can only hold lower-case letters, digits, hyphens and dots, 3 to 63 characters.');
    }
    expect(problem({ region: 'eu north' })).toBe('The region can only hold letters, digits and hyphens.');
    for (const folder of ['a//b', 'a/../b', '.', 'a/./b', 'a\\b']) {
      expect(problem({ folder })).toBe('Enter the folder as names separated by /, without empty parts, “.” or “..”.');
    }
    expect(problem({ accessKeyId: 'AKID EXAMPLE' })).toBe('The keys cannot contain spaces.');
    expect(problem({ secretAccessKey: 'a b' })).toBe('The keys cannot contain spaces.');
    expect(problem({ region: 'auto' })).toBeNull();
  });

  it('a bucket name with a dot always uses path-style addresses; Amazon’s own address starts without (F41)', () => {
    expect(checkS3Fields({ ...base, bucket: 'my.book.bucket' })).toMatchObject({ config: { pathStyle: true } });
    expect(defaultPathStyle('https://s3.eu-north-1.amazonaws.com')).toBe(false);
    expect(defaultPathStyle('https://abc.r2.cloudflarestorage.com')).toBe(true);
    expect(defaultPathStyle('http://localhost:9000')).toBe(true);
  });
});

describe('the S3 card on the book’s storage screen', () => {
  it('shows the name, the note, the guide link and the new ownership statement', async () => {
    openApp(`#/p/${pid}/storage`);
    await screen.findByRole('heading', { level: 2, name: 'S3-compatible storage' });
    expect(within(s3Card()).getByText('Amazon S3, Cloudflare R2, MinIO and others. For people who already have a bucket.')).toBeVisible();
    expect(within(s3Card()).getByRole('link', { name: /^How to set up a bucket ?\(opens in a new tab\)$/ })).toHaveAttribute('href', S3_GUIDE_URL);
    expect(
      screen.getByText(
        'Your books are stored in your own storage and nowhere else, unless you share a copy: in your browser on this device, in a folder on your computer, or in your own Google Drive, OneDrive or S3-compatible storage. Inkcomplete has no server, so nobody but you has access to them. When you share a chapter or a book, anyone who has the copy or its link can read that copy.',
      ),
    ).toBeVisible();
  });

  it('with no keys here, "Use S3 storage" opens the form with every label and help line', async () => {
    openApp(`#/p/${pid}/storage`);
    const dialog = await openForm();
    const d = within(dialog);
    expect(d.getByRole('heading', { name: 'Connect S3-compatible storage' })).toBeVisible();
    for (const label of ['Endpoint', 'Region', 'Bucket', 'Folder in the bucket', 'Access key ID', 'Secret access key', 'Use path-style addresses', 'Passphrase', 'Repeat passphrase']) {
      expect(d.getByLabelText(label)).toBeVisible();
    }
    for (const text of [
      'The address of your storage, for example https://s3.eu-north-1.amazonaws.com.',
      'Use “auto” for Cloudflare R2.',
      'Needed for MinIO and most self-hosted storage.',
      'Your keys are encrypted on this device before they are stored, and are sent only to the storage address above.',
      'Use at least 12 characters. If you forget the passphrase, remove the keys in Settings and enter them again.',
    ]) {
      expect(d.getByText(text)).toBeVisible();
    }
    expect(d.getByLabelText('Folder in the bucket')).toHaveValue('inkcomplete');
    expect(d.getByLabelText('Endpoint')).toHaveFocus();
    expect(d.getByRole('link', { name: /^How to set up a bucket ?\(opens in a new tab\)$/ })).toHaveAttribute('href', S3_GUIDE_URL);
    // The secret is a password field the browser should not fill or keep; the passphrases are new passwords.
    expect(d.getByLabelText('Secret access key')).toHaveAttribute('type', 'password');
    expect(d.getByLabelText('Secret access key')).toHaveAttribute('autocomplete', 'off');
    expect(d.getByLabelText('Passphrase')).toHaveAttribute('autocomplete', 'new-password');
    expect(d.getByLabelText('Access key ID')).toHaveAttribute('autocomplete', 'off');
    expect(d.getByRole('button', { name: 'Connect' })).toBeVisible();
    // Path-style follows the address until the writer changes it.
    await userEvent.type(d.getByLabelText('Endpoint'), 'https://s3.eu-north-1.amazonaws.com');
    expect(d.getByLabelText('Use path-style addresses')).not.toBeChecked();
    await userEvent.type(d.getByLabelText('Bucket'), 'my.dotted.bucket');
    expect(d.getByLabelText('Use path-style addresses')).toBeChecked();
    expect(d.getByLabelText('Use path-style addresses')).toBeDisabled();
    expect(d.getByText('A bucket name with a dot needs path-style addresses.')).toBeVisible();
  });

  it('Connect checks the storage, saves the keys encrypted on this device and links the book', async () => {
    openApp(`#/p/${pid}/storage`);
    const dialog = await openForm();
    await fillForm(dialog);
    const secret = within(dialog).getByLabelText('Secret access key') as HTMLInputElement;
    expect(secret.getAttribute('value')).toBeNull(); // never echoed into the page
    await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText(`Connected to ${FAKE_S3_BUCKET}. This book is now saved to S3 storage.`, {}, { timeout: 5000 })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    // The probe ran: list, create, refused create, replace, refused replace, head/get/list, deletes.
    const methods = fake.requests.map((r) => r.method);
    expect(methods.filter((m) => m === 'PUT').length).toBeGreaterThanOrEqual(4);
    expect([...fake.objects.keys()].some((k) => k.includes('.inkcomplete/probe-'))).toBe(false);
    expect(await getS3Connection()).toEqual(CONN);
    expect(await getStorageKeys()).toEqual(FAKE_S3_KEYS);
    // Stored encrypted: neither key appears in the table.
    const table = JSON.stringify(await settingsDb.vault.toArray());
    expect(table).not.toContain(FAKE_S3_KEYS.secretAccessKey);
    expect(table).not.toContain(FAKE_S3_KEYS.accessKeyId);
    expect((await store.getBinding(pid))?.provider).toBe('s3');
    expect([...fake.objects.keys()].some((k) => k.endsWith('/project.json'))).toBe(true);
    expect(within(s3Card()).getByText('In use')).toBeVisible();
    expect(within(s3Card()).getByText(`Keys saved for ${FAKE_S3_BUCKET} · unlocked on this device`)).toBeVisible();
    expect(within(s3Card()).getByText(/^In your bucket inkcomplete-test-bucket: inkcomplete \/ the-salt-road-/)).toBeVisible();
    // Focus lands on the page heading, as the dialog and its button are gone.
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Where this book is kept' })).toHaveFocus());
    noSecretLeaked();
  });

  it('while the storage is checked the form says so', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    useFake({}, (f) => async (input, init) => {
      await held;
      return f(input, init);
    });
    openApp(`#/p/${pid}/storage`);
    const dialog = await openForm();
    await fillForm(dialog);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));
    expect(within(dialog).getByRole('status')).toHaveTextContent('Checking the storage…');
    release();
    expect(await screen.findByText(/This book is now saved to S3 storage\./, {}, { timeout: 5000 })).toBeVisible();
  });

  describe('a Connect that fails stores nothing and leaves nothing in the bucket', () => {
    const cases: [string, FakeS3Options | null, string, ((f: typeof fetch) => typeof fetch)?][] = [
      ['no conditional PUT (G1)', { conditionalPut: false }, S3_TEXT.noConditionalPut],
      ['ETag hidden by CORS', { cors: 'no-expose-etag' }, S3_TEXT.etagHidden],
      ['wrong keys', { keys: { accessKeyId: 'AKIDEXAMPLEOTHER', secretAccessKey: 'other-test-secret' } }, S3_TEXT.keysRefused],
      ['wrong region', { region: 'other-region-2' }, S3_TEXT.elsewhere],
      ['wrong clock', { now: () => new Date(Date.now() + 3_600_000) }, S3_TEXT.clock],
      ['no such bucket', { bucket: 'another-bucket-name' }, S3_TEXT.noBucket],
      [
        'ETags that are not steady',
        {},
        S3_TEXT.etagUnsteady,
        (f) => async (input, init) => {
          const answer = await f(input, init);
          // A read of the probe's file gives another ETag than its write did.
          if (init?.method !== 'GET' || String(input).includes('list-type') || !answer.headers.get('etag')) return answer;
          const headers = new Headers(answer.headers);
          headers.set('etag', '"something-else"');
          return new Response(await answer.text(), { status: answer.status, headers });
        },
      ],
    ];
    for (const [name, options, sentence, wrap] of cases) {
      it(name, async () => {
        if (options) useFake(options, wrap);
        else useFake({}, wrap);
        openApp(`#/p/${pid}/storage`);
        const dialog = await openForm();
        await fillForm(dialog);
        await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));
        expect(await within(dialog).findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent(sentence);
        expect(await getS3Connection()).toBeNull();
        expect(await settingsDb.vault.get('storage-keys')).toBeUndefined();
        expect([...fake.objects.keys()].filter((k) => k.includes('probe-'))).toEqual([]);
        expect(await store.getBinding(pid)).toBeFalsy();
        noSecretLeaked();
      });
    }

    it('access denied', async () => {
      openApp(`#/p/${pid}/storage`);
      const dialog = await openForm();
      await fillForm(dialog);
      fake.failNext({ status: 403, code: 'AccessDenied' });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(S3_TEXT.denied);
      expect(await getS3Connection()).toBeNull();
    });

    it('no answer while online: the address or CORS, with the guide; while offline: offline (F25)', async () => {
      useFake({ cors: 'none' });
      openApp(`#/p/${pid}/storage`);
      const dialog = await openForm();
      await fillForm(dialog);
      await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        'The storage did not answer the browser. The address may be wrong, or the bucket’s CORS settings do not allow this site. See the setup guide.',
      );
      expect(within(dialog).getByRole('link', { name: /^How to set up a bucket ?\(opens in a new tab\)$/ })).toBeVisible();
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      // The fields keep what was typed after a failed attempt, so trying again needs no retyping.
      await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));
      await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('You seem to be offline. Try again when you are back online.'));
      expect(await getS3Connection()).toBeNull();
    });
  });

  it('the form’s own checks: https, the passphrase rules; nothing is sent before they pass', async () => {
    openApp(`#/p/${pid}/storage`);
    const dialog = await openForm();
    await fillForm(dialog, { endpoint: 'http://s3.example.test' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('The address must start with https://.');
    expect(within(dialog).getByLabelText('Endpoint')).toHaveFocus();
    expect(within(dialog).getByLabelText('Endpoint')).toHaveAttribute('aria-invalid', 'true');
    // The sentence is right under the field it is about, and describes it; a short pointer stays by Connect.
    const endpoint = within(dialog).getByLabelText('Endpoint');
    expect(endpoint).toHaveAccessibleDescription(/^The address must start with https:\/\/\./);
    expect(endpoint.nextElementSibling).toBe(within(dialog).getByRole('alert'));
    expect(within(dialog).getByText('Check Endpoint above.')).toBeInTheDocument();
    await fillForm(dialog, { pass: 'too short', again: 'too short' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('The passphrase must be at least 12 characters.');
    await fillForm(dialog, { pass: PASS, again: `${PASS}!` });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('The two passphrases do not match.');
    await fillForm(dialog, { bucket: 'x' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(S3_TEXT.badBucket);
    expect(fake.requests).toEqual([]);
  });

  it('Escape or Cancel closes the form, keeps nothing and puts focus back on the button', async () => {
    openApp(`#/p/${pid}/storage`);
    const dialog = await openForm();
    await fillForm(dialog);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Use S3 storage' })).toHaveFocus());
    const again = await openForm();
    // A fresh form: nothing typed before is kept.
    expect(within(again).getByLabelText('Endpoint')).toHaveValue('');
    expect((within(again).getByLabelText('Secret access key') as HTMLInputElement).value).toBe('');
    await userEvent.click(within(again).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Use S3 storage' })).toHaveFocus());
    expect(fake.requests).toEqual([]);
    expect(await getS3Connection()).toBeNull();
  });

  describe('Cancel while the keys are being saved keeps nothing (review I1)', () => {
    for (const how of ['Cancel', 'Escape', 'leaving the screen'] as const) {
      it(`${how}: no keys, no connection, nothing unlocked, the book not linked`, async () => {
        // Hold the key derivation, so the press lands while "Saving your keys on this device…" shows.
        let release!: () => void;
        const held = new Promise<void>((r) => (release = r));
        const derive = crypto.subtle.deriveKey.bind(crypto.subtle);
        vi.spyOn(crypto.subtle, 'deriveKey').mockImplementation(async (...args: Parameters<SubtleCrypto['deriveKey']>) => {
          await held;
          return derive(...args);
        });
        openApp(`#/p/${pid}/storage`);
        const dialog = await openForm();
        await fillForm(dialog);
        await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));
        await waitFor(() => expect(within(dialog).getByRole('status')).toHaveTextContent(S3_FORM_TEXT.saving), { timeout: 5000 });
        if (how === 'Cancel') await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
        else if (how === 'Escape') await userEvent.keyboard('{Escape}');
        else {
          // The browser's Back button, or any route change: the dialog goes with the screen (final review M4).
          act(() => {
            location.hash = bookHref(pid);
          });
          await screen.findByRole('navigation', { name: 'Binder' });
        }
        expect(screen.queryByRole('dialog')).toBeNull();
        release();
        // Let the save that was under way finish, then look.
        await act(async () => {
          for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 10));
        });
        const ids = (await settingsDb.vault.toArray()).map((r) => r.id);
        expect(ids.filter((id) => String(id).startsWith('storage-'))).toEqual([]);
        expect(await getS3Connection()).toBeNull();
        expect(await getStorageKeys()).toBeNull();
        expect(await store.getBinding(pid)).toBeFalsy();
        expect(screen.queryByText(/Connected to/)).toBeNull();
        if (how !== 'leaving the screen') expect(within(s3Card()).queryByText(/Keys saved for/)).toBeNull();
      });
    }
  });

  it('the secret and passphrase fields are emptied on Cancel and on success, not only when the dialog goes (review M10)', async () => {
    openApp(`#/p/${pid}/storage`);
    let dialog = await openForm();
    await fillForm(dialog);
    const fields = () => ['Secret access key', 'Passphrase', 'Repeat passphrase'].map((l) => within(dialog).getByLabelText(l) as HTMLInputElement);
    let held = fields();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(held.map((f) => f.value)).toEqual(['', '', '']);
    dialog = await openForm();
    await fillForm(dialog);
    held = fields();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText(/This book is now saved to S3 storage\./, {}, { timeout: 5000 })).toBeVisible();
    expect(held.map((f) => f.value)).toEqual(['', '', '']);
  });

  it('after keys are refused the secret and passphrases are emptied; after other refusals they stay (ruling)', async () => {
    useFake({ keys: { accessKeyId: 'AKIDEXAMPLEOTHER', secretAccessKey: 'other-test-secret' } });
    openApp(`#/p/${pid}/storage`);
    const dialog = await openForm();
    await fillForm(dialog);
    const secrets = () => ['Secret access key', 'Passphrase', 'Repeat passphrase'].map((l) => (within(dialog).getByLabelText(l) as HTMLInputElement).value);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));
    expect(await within(dialog).findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent(S3_TEXT.keysRefused);
    expect(secrets()).toEqual(['', '', '']);
    expect(within(dialog).getByLabelText('Access key ID')).toHaveValue(FAKE_S3_KEYS.accessKeyId);
    cleanup();

    useFake({ region: 'other-region-2' });
    openApp(`#/p/${pid}/storage`);
    const second = await openForm();
    await fillForm(second);
    await userEvent.click(within(second).getByRole('button', { name: 'Connect' }));
    expect(await within(second).findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent(S3_TEXT.elsewhere);
    expect(['Secret access key', 'Passphrase', 'Repeat passphrase'].map((l) => (within(second).getByLabelText(l) as HTMLInputElement).value)).toEqual([
      FAKE_S3_KEYS.secretAccessKey,
      PASS,
      PASS,
    ]);
  });

  it('Tab stays inside the form', async () => {
    openApp(`#/p/${pid}/storage`);
    const dialog = await openForm();
    within(dialog).getByRole('button', { name: 'Cancel' }).focus();
    await userEvent.tab();
    expect(within(dialog).getByLabelText('Endpoint')).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('with keys locked, "Use S3 storage" asks for the passphrase first; a wrong one says so', async () => {
    await saveStorageKeys(CONN, FAKE_S3_KEYS, PASS);
    await forgetStorageKeysHere();
    openApp(`#/p/${pid}/storage`);
    expect(await within(await screen.findByRole('region', { name: 'S3-compatible storage' })).findByText(`Keys saved for ${FAKE_S3_BUCKET} · locked on this device`)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Use S3 storage' }));
    const dialog = await screen.findByRole('dialog', { name: 'Unlock your storage keys' });
    expect(within(dialog).getByText('Forgotten your passphrase? Remove the keys in Settings and enter them again.')).toBeVisible();
    await userEvent.type(within(dialog).getByLabelText('Passphrase'), 'not the passphrase at all');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Unlock' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('That passphrase did not unlock your keys.');
    expect(within(dialog).getByLabelText('Passphrase')).toHaveFocus();
    await userEvent.type(within(dialog).getByLabelText('Passphrase'), PASS);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Unlock' }));
    expect(await screen.findByText('This book is now saved to S3 storage.', {}, { timeout: 5000 })).toBeVisible();
    expect(fake.requests.some((r) => r.url.includes('probe-'))).toBe(false); // no probe after an unlock
    noSecretLeaked();
  });

  it('with keys unlocked, "Use S3 storage" links at once', async () => {
    await saveStorageKeys(CONN, FAKE_S3_KEYS, PASS);
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Use S3 storage' }));
    expect(await screen.findByText('This book is now saved to S3 storage.', {}, { timeout: 5000 })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('a book kept in S3 storage', () => {
  async function linked() {
    await saveStorageKeys(CONN, FAKE_S3_KEYS, PASS);
    const provider = new S3Provider({ connection: getS3Connection, keys: getStorageKeys });
    await linkProject(store, provider, pid);
  }

  it('locked keys: the card and top bar say to unlock, and Unlock syncs again', async () => {
    await linked();
    await forgetStorageKeysHere();
    openApp(`#/p/${pid}/storage`);
    expect(await screen.findByRole('button', { name: 'Unlock to keep saving' }, { timeout: 5000 })).toBeVisible();
    expect(within(s3Card()).getByText(S3_AUTH_TEXT.again.locked)).toBeVisible();
    await userEvent.click(within(s3Card()).getByRole('button', { name: 'Unlock' }));
    const dialog = await screen.findByRole('dialog', { name: 'Unlock your storage keys' });
    await userEvent.type(within(dialog).getByLabelText('Passphrase'), PASS);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Unlock' }));
    expect(await screen.findAllByText('Saved to S3 storage', {}, { timeout: 5000 })).not.toHaveLength(0);
  });

  it('no keys on this device: the card says to enter them, and "Enter the keys" opens the form', async () => {
    await linked();
    await resetStorageKeysForTests();
    openApp(`#/p/${pid}/storage`);
    expect(await screen.findByRole('button', { name: 'Enter your storage keys to keep saving' }, { timeout: 5000 })).toBeVisible();
    expect(within(s3Card()).getByText(S3_AUTH_TEXT.again.none)).toBeVisible();
    await userEvent.click(within(s3Card()).getByRole('button', { name: 'Enter the keys' }));
    const dialog = await screen.findByRole('dialog', { name: 'Connect S3-compatible storage' });
    await fillForm(dialog);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));
    expect(await screen.findAllByText('Saved to S3 storage', {}, { timeout: 5000 })).not.toHaveLength(0);
    expect(screen.getByTestId('storage-status')).toHaveTextContent(`Connected to ${FAKE_S3_BUCKET}.`);
    expect(await getS3Connection()).toEqual(CONN);
  });

  it('offline while the browser is online: the card names CORS (F25)', async () => {
    await linked();
    openApp(`#/p/${pid}/storage`);
    await screen.findByText('In use');
    act(() => useSyncStatus.setState({ state: 'offline', waiting: 2, provider: 's3' }));
    expect(within(s3Card()).getByText(S3_NOT_ANSWERING_TEXT)).toBeVisible();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => useSyncStatus.setState({ state: 'offline', waiting: 3, provider: 's3' }));
    expect(within(s3Card()).queryByText(S3_NOT_ANSWERING_TEXT)).toBeNull();
  });

  it('"Stop syncing" works as for the other storages and leaves the bucket as it is', async () => {
    await linked();
    const before = [...fake.objects.keys()].sort();
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Stop syncing' }));
    const dialog = await screen.findByRole('dialog', { name: 'Stop syncing' });
    expect(dialog).toHaveTextContent('its files in S3 storage are left where they are');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stop syncing' }));
    expect(await screen.findByText('This book is kept on this device only now. Its copy in S3 storage was left as it was.')).toBeVisible();
    expect(await store.getBinding(pid)).toBeFalsy();
    expect([...fake.objects.keys()].sort()).toEqual(before);
    expect(await getS3Connection()).toEqual(CONN); // the keys stay for other books
  });
});

describe('opening a book from S3 storage', () => {
  it('"Look in S3 storage" connects first, then lists the books there', async () => {
    // Another device put a book in the bucket.
    await saveStorageKeys(CONN, FAKE_S3_KEYS, PASS);
    const other = await freshStore();
    const id = (await other.createProject('Under the Weir', 'novel')).id;
    await addScene(other, id, null, 'One', 'Text.');
    await linkProject(other, new S3Provider({ connection: getS3Connection, keys: getStorageKeys }), id);
    await resetStorageKeysForTests();
    store = await freshStore();
    openApp('#/storage');
    const dialog = await openForm('Look in S3 storage');
    await fillForm(dialog);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('heading', { name: 'Books in S3 storage' }, { timeout: 5000 })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Open Under the Weir' })).toBeVisible();
    expect(screen.getByTestId("storage-status")).toHaveTextContent(`Connected to ${FAKE_S3_BUCKET}.`);
  });
});

describe('Storage keys in Settings', () => {
  it('shows nothing while no keys are saved', async () => {
    openApp('#/settings');
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    expect(screen.queryByRole('heading', { name: 'Storage keys' })).toBeNull();
  });

  it('names the bucket; Forget locks, Unlock opens, Remove asks first and leaves bucket, books and links', async () => {
    await saveStorageKeys(CONN, FAKE_S3_KEYS, PASS);
    const provider = new S3Provider({ connection: getS3Connection, keys: getStorageKeys });
    await linkProject(store, provider, pid);
    const objects = [...fake.objects.keys()].sort();
    openApp('#/settings');
    const block = await screen.findByRole('region', { name: 'Storage keys' });
    const b = within(block);
    expect(await b.findByText(`Keys saved for ${FAKE_S3_BUCKET} · unlocked on this device`)).toBeVisible();
    expect(b.getByText('Forget on this device locks your storage keys here. Your passphrase unlocks them again.')).toBeVisible();
    await userEvent.click(b.getByRole('button', { name: 'Forget on this device' }));
    expect(await b.findByText(`Keys saved for ${FAKE_S3_BUCKET} · locked on this device`)).toBeVisible();
    expect(await getStorageKeys()).toBeNull();
    await userEvent.click(b.getByRole('button', { name: 'Unlock' }));
    const unlock = await screen.findByRole('dialog', { name: 'Unlock your storage keys' });
    await userEvent.type(within(unlock).getByLabelText('Passphrase'), PASS);
    await userEvent.click(within(unlock).getByRole('button', { name: 'Unlock' }));
    expect(await b.findByText(`Keys saved for ${FAKE_S3_BUCKET} · unlocked on this device`)).toBeVisible();

    await userEvent.click(b.getByRole('button', { name: 'Remove these keys' }));
    const confirm = await screen.findByRole('dialog', { name: 'Remove your storage keys?' });
    expect(confirm).toHaveTextContent(
      `The keys and the connection to ${FAKE_S3_BUCKET} are removed from this device. Books kept in S3 storage stay on this device, but stop syncing until you enter the keys again. Nothing in the bucket is changed.`,
    );
    await userEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(b.getByRole('button', { name: 'Remove these keys' })).toHaveFocus();
    expect(await getS3Connection()).toEqual(CONN);
    await userEvent.click(b.getByRole('button', { name: 'Remove these keys' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Remove your storage keys?' })).getByRole('button', { name: 'Remove these keys' }));
    expect(await screen.findByText(STORAGE_KEYS_TEXT.removed)).toBeVisible();
    // Focus goes to the sentence that says so, not to the page body (review M7).
    await waitFor(() => expect(screen.getByText(STORAGE_KEYS_TEXT.removed)).toHaveFocus());
    expect(await getS3Connection()).toBeNull();
    expect(await settingsDb.vault.get('storage-keys')).toBeUndefined();
    expect([...fake.objects.keys()].sort()).toEqual(objects);
    expect((await store.getBinding(pid))?.provider).toBe('s3');
    expect((await store.listProjects()).map((p) => p.id)).toContain(pid);
  });

  it('the strings shown come from one place', () => {
    expect(UNLOCK_TEXT.wrong).toBe('That passphrase did not unlock your keys.');
    expect(S3_FORM_TEXT.checking).toBe('Checking the storage…');
  });
});
