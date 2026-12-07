import { describe, expect, it } from 'vitest';
import { MemoryProvider, type MemoryBacking } from './memoryProvider';
import { providerContract } from './providerContract';
import { AuthRequiredError, OfflineError } from './types';

providerContract('MemoryProvider', async () => {
  const backing: MemoryBacking = new Map();
  return {
    a: new MemoryProvider(backing),
    b: new MemoryProvider(backing),
    deleteProject: async (ref) => void backing.delete(ref.id),
    putRaw: async (ref, path, bytes) =>
      void backing.get(ref.id)!.files.set(path, { text: '', bytes: bytes.slice(), revision: crypto.randomUUID(), modified: new Date().toISOString() }),
  };
}, { appData: true });

describe('MemoryProvider test hooks', () => {
  it('defaults to the local id and accepts another', () => {
    expect(new MemoryProvider(new Map()).id).toBe('local');
    expect(new MemoryProvider(new Map(), 'gdrive').id).toBe('gdrive');
  });

  it('reports connection state', async () => {
    const p = new MemoryProvider(new Map());
    expect(p.isConnected()).toBe(false);
    await p.connect();
    expect(p.isConnected()).toBe(true);
  });

  it('failNext fails exactly the next call', async () => {
    const p = new MemoryProvider(new Map());
    p.failNext(new AuthRequiredError('sign in'));
    await expect(p.listProjects()).rejects.toBeInstanceOf(AuthRequiredError);
    await expect(p.listProjects()).resolves.toEqual([]);
  });

  it('failAfterNext applies the change, then rejects once', async () => {
    const p = new MemoryProvider(new Map());
    const project = await p.createProject('B');
    p.failAfterNext(new OfflineError('response lost'));
    await expect(p.write(project, 'project.json', 'x', null)).rejects.toBeInstanceOf(OfflineError);
    expect((await p.read(project, 'project.json')).text).toBe('x');
    await expect(p.write(project, 'other.json', 'y', null)).resolves.toBeDefined();
  });

  it('setOffline makes every call throw OfflineError until cleared', async () => {
    const p = new MemoryProvider(new Map());
    p.setOffline(true);
    await expect(p.listProjects()).rejects.toBeInstanceOf(OfflineError);
    await expect(p.createProject('x')).rejects.toBeInstanceOf(OfflineError);
    p.setOffline(false);
    await expect(p.listProjects()).resolves.toEqual([]);
  });
});

describe('MemoryProvider test hooks with picture files', () => {
  const JPG = 'images/k3v9q2m8x1ab.jpg';
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x80, 0xfe]);

  it('failAfterNext on writeBytes stores the bytes, then rejects once (a lost answer)', async () => {
    const p = new MemoryProvider(new Map());
    const project = await p.createProject('B');
    p.failAfterNext(new OfflineError('response lost'));
    await expect(p.writeBytes(project, JPG, bytes, 'image/jpeg', null)).rejects.toBeInstanceOf(OfflineError);
    const got = await p.readBytes(project, JPG);
    expect(got.bytes).toEqual(bytes);
    expect((await p.list(project)).map((f) => f.revision)).toEqual([got.revision]);
  });

  it('setOffline and failNext stop readBytes and writeBytes, storing nothing', async () => {
    const p = new MemoryProvider(new Map());
    const project = await p.createProject('B');
    p.setOffline(true);
    await expect(p.writeBytes(project, JPG, bytes, 'image/jpeg', null)).rejects.toBeInstanceOf(OfflineError);
    await expect(p.readBytes(project, JPG)).rejects.toBeInstanceOf(OfflineError);
    p.setOffline(false);
    p.failNext(new AuthRequiredError('sign in'));
    await expect(p.writeBytes(project, JPG, bytes, 'image/jpeg', null)).rejects.toBeInstanceOf(AuthRequiredError);
    expect(await p.list(project)).toEqual([]);
  });

  it('a refused path or size does not use up a failNext', async () => {
    const p = new MemoryProvider(new Map());
    const project = await p.createProject('B');
    p.failNext(new AuthRequiredError('sign in'));
    await expect(p.writeBytes(project, 'project.json', bytes, 'image/jpeg', null)).rejects.toThrow('Not a picture file');
    await expect(p.read(project, JPG)).rejects.toThrow('Not a text file');
    await expect(p.listProjects()).rejects.toBeInstanceOf(AuthRequiredError);
  });
});
