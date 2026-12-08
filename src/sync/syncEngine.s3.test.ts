// The sync engine over S3-compatible storage (step 6, Task 4a): what the engine relies on, checked
// through the engine against the fake S3. The random runs are in syncEngine.converge.s3.test.ts.
import { describe, expect, it } from 'vitest';
import { ProjectStore } from '../store/projectStore';
import { S3Provider, type S3BookRef } from '../storage/s3/s3Provider';
import { S3Error } from '../storage/s3/s3Client';
import { createFakeS3, FAKE_S3_BUCKET, FAKE_S3_ENDPOINT, FAKE_S3_KEYS, FAKE_S3_REGION, type FakeS3 } from '../storage/testing/fakeS3';
import type { S3Connection, StorageKeys } from '../vault/storageKeys';
import { linkProject, openRemoteProject, syncOnce } from './syncEngine';

const CONNECTION: S3Connection = { endpoint: FAKE_S3_ENDPOINT, region: FAKE_S3_REGION, bucket: FAKE_S3_BUCKET, prefix: 'inkcomplete', pathStyle: true, conditionalDelete: true };

let n = 0;
async function device(fake: FakeS3, keys: { current: StorageKeys | null } = { current: FAKE_S3_KEYS }, conditionalDelete = true) {
  const store = new ProjectStore(`s3-sync-${Date.now()}-${n++}`);
  await store.open();
  const provider = new S3Provider({ connection: async () => ({ ...CONNECTION, conditionalDelete }), keys: async () => keys.current, fetch: fake.fetch, sleep: async () => {} });
  return { store, provider, keys };
}

/** Device A with a linked novel of `scenes` scenes; device B has opened it. */
async function twoDevices(scenes = 2, fakeOptions: Parameters<typeof createFakeS3>[0] = {}) {
  const fake = createFakeS3(fakeOptions);
  const A = await device(fake, undefined, fakeOptions.conditionalDelete ?? true);
  const B = await device(fake, undefined, fakeOptions.conditionalDelete ?? true);
  const m = await A.store.createProject('The Salt Road', 'novel');
  const metas = [];
  for (let i = 0; i < scenes; i++) {
    const s = await A.store.createScene(m.id, null, `Scene ${i + 1}`);
    await A.store.writeScene(m.id, s, `Opening words of scene ${i + 1}.`);
    metas.push(s);
  }
  const { ref, result } = await linkProject(A.store, A.provider, m.id);
  expect(result.outcome).toBe('ok');
  await openRemoteProject(B.store, B.provider, ref);
  const key = (path: string) => `inkcomplete/${ref.id}/${path}`;
  const remoteText = (path: string) => {
    const o = fake.objects.get(key(path));
    return o && new TextDecoder().decode(o.body);
  };
  return { fake, A, B, id: m.id, ref: ref as S3BookRef, metas, key, remoteText };
}

describe('the sync engine over S3 storage', () => {
  it('links a book into <folder>/<slug>-<first six of the book id>/ with its marker', async () => {
    const { fake, id, ref } = await twoDevices(1);
    expect(ref.id).toBe(`the-salt-road-${id.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6)}`);
    expect(fake.objects.has(`inkcomplete/${ref.id}/.inkcomplete-book`)).toBe(true);
    expect(fake.objects.has(`inkcomplete/${ref.id}/project.json`)).toBe(true);
  });

  it('two devices change the same scene: the second gets the conflict, nothing is overwritten', async () => {
    const { A, B, id, metas, remoteText } = await twoDevices(1);
    const path = `manuscript/${metas[0]!.id}.md`;
    await A.store.writeScene(id, metas[0]!, 'A version.');
    await B.store.writeScene(id, metas[0]!, 'B version.');
    expect(await syncOnce(A.store, A.provider, id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
    expect(await syncOnce(B.store, B.provider, id)).toMatchObject({ outcome: 'ok', conflicts: 1 });
    expect(remoteText(path)).toContain('A version.');
    const conflict = (await B.store.listConflicts(id)).find((c) => c.path === path)!;
    expect(conflict.localText).toContain('B version.');
    expect(conflict.remoteText).toContain('A version.');
  });

  it('a listing that still shows an older ETag for a file this device last wrote: its new text is pushed, no conflict (task-4 review M4a-1)', async () => {
    const { A, id, metas, remoteText } = await twoDevices(1);
    const path = `manuscript/${metas[0]!.id}.md`;
    await A.store.writeScene(id, metas[0]!, 'First change.');
    expect(await syncOnce(A.store, A.provider, id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
    // The storage lists late: the listing names an older version of the file than the one A wrote.
    const list = A.provider.list.bind(A.provider);
    A.provider.list = async (ref) => (await list(ref)).map((f) => (f.path === path ? { ...f, revision: '"an-older-etag"' } : f));
    await A.store.writeScene(id, metas[0]!, 'Second change.');
    expect(await syncOnce(A.store, A.provider, id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
    expect(await A.store.listConflicts(id)).toEqual([]);
    expect(remoteText(path)).toContain('Second change.');
  });

  it('a write whose answer is lost: the pass ends offline, the next one recognises the text and moves on', async () => {
    const { fake, A, B, id, metas, remoteText } = await twoDevices(1);
    await A.store.writeScene(id, metas[0]!, 'Typed just before the line dropped.');
    fake.failAfterNext('network');
    expect(await syncOnce(A.store, A.provider, id)).toMatchObject({ outcome: 'offline' });
    expect(remoteText(`manuscript/${metas[0]!.id}.md`)).toContain('Typed just before the line dropped.');
    expect(await syncOnce(A.store, A.provider, id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
    expect((await A.store.syncSnapshot(id)).files.filter((f) => f.dirty)).toEqual([]);
    await syncOnce(B.store, B.provider, id);
    expect((await B.store.readScene(id, metas[0]!.id)).body).toBe('Typed just before the line dropped.');
  });

  it('a 503 answered after the write landed: the retry is refused (412), the next pass recognises its own text, no conflict (task-4 review M4a-4)', async () => {
    const { fake, A, B, id, metas, remoteText } = await twoDevices(1);
    const path = `manuscript/${metas[0]!.id}.md`;
    await A.store.writeScene(id, metas[0]!, 'Saved, though the answer said otherwise.');
    fake.failAfterNext({ status: 503, code: 'SlowDown' });
    // The pass that met the refusal leaves the change waiting; the next one recognises its own text.
    expect(await syncOnce(A.store, A.provider, id)).toMatchObject({ conflicts: 0 });
    expect(await syncOnce(A.store, A.provider, id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
    expect(await A.store.listConflicts(id)).toEqual([]);
    expect((await A.store.syncSnapshot(id)).files.filter((f) => f.dirty)).toEqual([]);
    expect(remoteText(path)).toContain('Saved, though the answer said otherwise.');
    await syncOnce(B.store, B.provider, id);
    expect((await B.store.readScene(id, metas[0]!.id)).body).toBe('Saved, though the answer said otherwise.');
  });

  for (const conditionalDelete of [true, false]) {
    it(`a scene trashed on one device goes to the trash on the other (${conditionalDelete ? 'conditional' : 'no conditional'} delete)`, async () => {
      const { fake, A, B, id, metas, key } = await twoDevices(2, { conditionalDelete });
      const scene = metas[0]!.id;
      await A.store.trash(id, scene);
      await syncOnce(A.store, A.provider, id);
      expect(fake.objects.has(key(`manuscript/${scene}.md`))).toBe(false);
      expect(fake.objects.has(key(`trash/${scene}.md`))).toBe(true);
      await syncOnce(B.store, B.provider, id);
      expect((await B.store.listFiles(id)).map((f) => f.path)).toContain(`trash/${scene}.md`);
      expect((await B.store.listFiles(id)).map((f) => f.path)).not.toContain(`manuscript/${scene}.md`);
      expect(await syncOnce(B.store, B.provider, id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0 });
    });
  }

  it('the keys locked mid-session: the pass ends in auth, no request is made, nothing is lost; unlocked, it syncs', async () => {
    const { fake, A, id, metas, remoteText } = await twoDevices(1);
    await A.store.writeScene(id, metas[0]!, 'Written while locked.');
    A.keys.current = null;
    const before = fake.requests.length;
    expect(await syncOnce(A.store, A.provider, id)).toMatchObject({ outcome: 'auth' });
    expect(fake.requests.length).toBe(before);
    A.keys.current = FAKE_S3_KEYS;
    expect(await syncOnce(A.store, A.provider, id)).toMatchObject({ outcome: 'ok' });
    expect(remoteText(`manuscript/${metas[0]!.id}.md`)).toContain('Written while locked.');
  });

  it('a refusal (the key may not write) ends the pass with an S3Error and keeps the change waiting', async () => {
    const { fake, A, id, metas } = await twoDevices(1);
    await A.store.writeScene(id, metas[0]!, 'Not allowed yet.');
    fake.failNext({ status: 403, code: 'AccessDenied' });
    await expect(syncOnce(A.store, A.provider, id)).rejects.toBeInstanceOf(S3Error);
    expect((await A.store.syncSnapshot(id)).files.find((f) => f.path === `manuscript/${metas[0]!.id}.md`)?.dirty).toBe(true);
  });

  it('the book folder deleted in the bucket: the pass ends gone, the book on the device is kept', async () => {
    const { fake, A, id, ref } = await twoDevices(1);
    for (const k of [...fake.objects.keys()]) if (k.startsWith(`inkcomplete/${ref.id}/`)) fake.objects.delete(k);
    expect(await syncOnce(A.store, A.provider, id)).toMatchObject({ outcome: 'gone' });
    expect((await A.store.listFiles(id)).length).toBeGreaterThan(0);
    expect([...fake.objects.keys()].filter((k) => k.startsWith(`inkcomplete/${ref.id}/`))).toEqual([]);
  });

  it('a book linked to another bucket does not sync and says so; nothing is sent', async () => {
    const { fake, A, id, ref } = await twoDevices(1);
    await A.store.setBinding(id, A.provider.id, { ...ref, bucket: 'my-old-bucket' });
    const before = fake.requests.length;
    await expect(syncOnce(A.store, A.provider, id)).rejects.toThrow(
      'This book is kept in another bucket (my-old-bucket). To keep saving there, remove the storage keys in Settings and enter that storage’s keys, or stop syncing. Your copy on this device is safe.',
    );
    expect(fake.requests.length).toBe(before);
  });

  it('a large book: 300 scenes link with one PUT each, and a pass with nothing to do is a single listing request', async () => {
    const fake = createFakeS3();
    const A = await device(fake);
    const m = await A.store.createProject('Long Book', 'novel');
    for (let i = 0; i < 300; i++) await A.store.writeScene(m.id, await A.store.createScene(m.id, null, `S${i}`), `Words ${i}.`);
    const { result } = await linkProject(A.store, A.provider, m.id);
    expect(result).toMatchObject({ outcome: 'ok', pushed: 301 });
    expect(fake.requests.filter((r) => r.method === 'PUT')).toHaveLength(302); // the marker, project.json and the scenes
    fake.requests.length = 0;
    expect(await syncOnce(A.store, A.provider, m.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0 });
    expect(fake.requests.map((r) => r.method)).toEqual(['GET']);
    const B = await device(fake);
    const [ref] = await B.provider.listProjects();
    await openRemoteProject(B.store, B.provider, ref!);
    expect((await B.store.listFiles(m.id)).length).toBe((await A.store.listFiles(m.id)).length);
  });
});
