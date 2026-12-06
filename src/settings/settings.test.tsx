import { beforeEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { DEFAULT_DEEP_MODEL, DEFAULT_FAST_MODEL } from '../assistant/defaults';
import { defaultSettings, loadSettings, resetSettingsForTests, saveSettings, settingsDb, useSettings } from './settings';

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
