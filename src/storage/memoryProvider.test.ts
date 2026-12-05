import { describe, expect, it } from 'vitest';
import { MemoryProvider, type MemoryBacking } from './memoryProvider';
import { providerContract } from './providerContract';
import { AuthRequiredError, OfflineError } from './types';

providerContract('MemoryProvider', async () => {
  const backing: MemoryBacking = new Map();
  return { a: new MemoryProvider(backing), b: new MemoryProvider(backing) };
});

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

  it('setOffline makes every call throw OfflineError until cleared', async () => {
    const p = new MemoryProvider(new Map());
    p.setOffline(true);
    await expect(p.listProjects()).rejects.toBeInstanceOf(OfflineError);
    await expect(p.createProject('x')).rejects.toBeInstanceOf(OfflineError);
    p.setOffline(false);
    await expect(p.listProjects()).resolves.toEqual([]);
  });
});
