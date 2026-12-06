import { beforeEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { DEFAULT_DEEP_MODEL, DEFAULT_FAST_MODEL } from '../assistant/defaults';
import {
  UnsupportedSettingsError,
  applyRemoteSettings,
  defaultSettings,
  loadSettings,
  resetSettingsForTests,
  saveSettings,
  settingsDb,
  subscribeSettings,
  useSettings,
} from './settings';

beforeEach(resetSettingsForTests);

describe('settings store', () => {
  it('returns the defaults when nothing is stored', async () => {
    const s = await loadSettings();
    expect(s).toEqual(defaultSettings());
    expect(s.models).toEqual({ fast: DEFAULT_FAST_MODEL, deep: DEFAULT_DEEP_MODEL });
    expect(s.assistant).toEqual({ fix: 'off', continue: 'off', notes: 'off' });
  });

  it('saveSettings merges a patch, stamps updated and notifies useSettings', async () => {
    const { result } = renderHook(() => useSettings());
    await act(() => saveSettings({ assistant: { fix: 'ask' } }));
    const saved = await act(() => saveSettings({ perBook: { b1: { assistantOff: true } }, models: { deep: 'x' } }));
    expect(saved.assistant).toEqual({ fix: 'ask', continue: 'off', notes: 'off' });
    expect(saved.models).toEqual({ fast: DEFAULT_FAST_MODEL, deep: 'x' });
    expect(Date.parse(saved.updated)).toBeGreaterThan(Date.now() - 5000);
    expect(result.current).toEqual(saved);
    expect(await loadSettings()).toEqual(saved);
  });

  it('keeps both changes when two saves are made at once', async () => {
    await Promise.all([saveSettings({ assistant: { fix: 'on' } }), saveSettings({ assistant: { notes: 'on' } })]);
    expect((await loadSettings()).assistant).toMatchObject({ fix: 'on', notes: 'on' });
  });

  it('an unknown version or malformed stored value falls back to defaults without throwing', async () => {
    await settingsDb.rows.put({ id: 'settings', value: { version: 2, assistant: { fix: 'on' } } });
    expect(await loadSettings()).toEqual(defaultSettings());
    await settingsDb.rows.put({ id: 'settings', value: 'garbage' });
    expect(await loadSettings()).toEqual(defaultSettings());
    await settingsDb.rows.put({
      id: 'settings',
      value: { version: 1, assistant: { fix: 'maybe', continue: 'on' }, models: { fast: 7 }, perBook: { a: 3, b: { assistantOff: true } } },
    });
    const s = await loadSettings();
    expect(s.assistant).toEqual({ fix: 'off', continue: 'on', notes: 'off' });
    expect(s.models.fast).toBe(DEFAULT_FAST_MODEL);
    expect(s.perBook).toEqual({ b: { assistantOff: true } });
  });
});

describe('applyRemoteSettings', () => {
  const remote = {
    version: 1,
    assistant: { fix: 'ask', continue: 'on', notes: 'off' },
    models: { fast: 'f', deep: 'd' },
    perBook: {},
    updated: '2026-11-01T10:00:00.000Z',
  };

  it('stores settings from another device keeping their updated stamp, and notifies', async () => {
    const { result } = renderHook(() => useSettings());
    const seen: string[] = [];
    const stop = subscribeSettings((s) => seen.push(s.updated));
    const applied = await act(() => applyRemoteSettings(remote));
    stop();
    expect(applied).toEqual(remote);
    expect(await loadSettings()).toEqual(remote);
    expect(result.current).toEqual(remote);
    expect(seen.at(-1)).toBe(remote.updated);
  });

  it('refuses an unknown version and anything that is not settings, changing nothing', async () => {
    const before = await saveSettings({ assistant: { fix: 'on' } });
    for (const raw of [{ ...remote, version: 2 }, null, 'text', [remote]]) {
      await expect(applyRemoteSettings(raw)).rejects.toBeInstanceOf(UnsupportedSettingsError);
    }
    expect(await loadSettings()).toEqual(before);
  });

  it('malformed fields fall back one by one, as for stored settings', async () => {
    const applied = await applyRemoteSettings({ ...remote, assistant: { fix: 'sometimes' } });
    expect(applied.assistant).toEqual({ fix: 'off', continue: 'off', notes: 'off' });
    expect(applied.updated).toBe(remote.updated);
  });
});
