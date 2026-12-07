import { afterEach, describe, expect, it } from 'vitest';
import { pictureSource, pictureTroubleLine } from './pictureSource';
import { useSyncStatus } from '../sync/syncScheduler';
import { freshStore } from './testing';

const ID = 'abcdefghij12';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);

afterEach(() => useSyncStatus.setState({ pictureProblems: [] }));

describe('a picture’s trouble reaching the storage (3b pictureProblems)', () => {
  it('is said on the picture for lasting reasons; offline and sign-in are left to the save status', () => {
    const source = pictureSource('p');
    useSyncStatus.setState({ pictureProblems: [{ path: `images/${ID}.jpg`, reason: 'failed' }] });
    expect(source.problem(ID, 'jpg')).toBe('This picture could not be copied to or from your storage. It will be tried again.');
    expect(source.problem(ID, 'png')).toBeNull();
    useSyncStatus.setState({ pictureProblems: [{ path: `images/${ID}.jpg`, reason: 'offline' }] });
    expect(source.problem(ID, 'jpg')).toBeNull();
  });

  it('is counted on the storage screen, where the save status leads', () => {
    expect(pictureTroubleLine([])).toBeNull();
    expect(pictureTroubleLine([{ path: 'project.json', reason: 'failed' }, { path: `images/${ID}.jpg`, reason: 'auth' }])).toBeNull();
    expect(pictureTroubleLine([{ path: `images/${ID}.jpg`, reason: 'too-large' }])).toBe('1 picture could not be copied to or from your storage yet. The picture itself says why.');
    expect(pictureTroubleLine([{ path: `images/${ID}.jpg`, reason: 'failed' }, { path: 'images/zzzzzzzzzzz9.png', reason: 'no-room' }])).toMatch(/^2 pictures could not/);
  });

  it('tells listening editors when pictures arrive or fail', () => {
    const source = pictureSource('p');
    let calls = 0;
    const off = source.subscribe(() => calls++);
    useSyncStatus.setState({ pictureChanges: useSyncStatus.getState().pictureChanges + 1 });
    useSyncStatus.setState({ pictureProblems: [{ path: `images/${ID}.jpg`, reason: 'failed' }] });
    useSyncStatus.setState({ waiting: 3 });
    expect(calls).toBe(2);
    off();
  });

  it('here, listed but not here, here but not listed, or nothing', async () => {
    const store = await freshStore();
    const pid = (await store.createProject('B', 'novel')).id;
    const listed = await store.addPicture(pid, { bytes: JPEG, ext: 'jpg', width: 1, height: 1 }, 'd');
    const source = pictureSource(pid);
    expect((await source.load(listed.id, 'jpg')).kind).toBe('here');
    await store.writePictureFile(pid, `images/${ID}.jpg`, JPEG);
    expect((await source.load(ID, 'jpg')).kind).toBe('here');
    expect((await source.load('zzzzzzzzzzz9', 'png')).kind).toBe('not-in-book');
    await (store as unknown as { updateManifest(id: string, f: (m: Record<string, unknown>) => object): Promise<void> }).updateManifest(pid, (m) => ({ ...m, pictures: [...(m.pictures as object[]), { id: 'yyyyyyyyyyy1', ext: 'png', description: '', width: 0, height: 0, bytes: 0 }] }));
    expect((await source.load('yyyyyyyyyyy1', 'png')).kind).toBe('away');
  });
});
