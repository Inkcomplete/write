import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import Dexie from 'dexie';
import { DEFAULT_DEEP_MODEL, DEFAULT_FAST_MODEL } from '../assistant/defaults';
import {
  UnsupportedSettingsError,
  applyRemoteSettings,
  defaultSettings,
  loadSettings,
  resetSettingsForTests,
  saveSettings,
  settingsDb,
  mergeSettings,
  normaliseSettings,
  settingsFile,
  subscribeSettings,
  subscribeSettingsSaves,
  useSettings,
  type Settings,
} from './settings';

beforeEach(resetSettingsForTests);

describe('settings store', () => {
  it('returns the defaults when nothing is stored', async () => {
    const s = await loadSettings();
    expect(s).toEqual(defaultSettings());
    expect(s.models).toEqual({ fast: DEFAULT_FAST_MODEL, deep: DEFAULT_DEEP_MODEL });
    expect(s.assistant).toEqual({ fix: 'off', continue: 'off', notes: 'off', worldRules: 'off', worldAsk: 'off' });
  });

  it('saveSettings merges a patch, stamps updated and notifies useSettings', async () => {
    const { result } = renderHook(() => useSettings());
    await act(() => saveSettings({ assistant: { fix: 'ask' } }));
    const saved = await act(() => saveSettings({ perBook: { b1: { assistantOff: true } }, models: { deep: 'x' } }));
    expect(saved.assistant).toEqual({ fix: 'ask', continue: 'off', notes: 'off', worldRules: 'off', worldAsk: 'off' });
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
    expect(s.assistant).toEqual({ fix: 'off', continue: 'on', notes: 'off', worldRules: 'off', worldAsk: 'off' });
    expect(s.models.fast).toBe(DEFAULT_FAST_MODEL);
    expect(s.perBook).toEqual({ b: { assistantOff: true, updated: new Date(0).toISOString() } });
  });
});

const T1 = '2026-11-01T10:00:00.000Z';
const T2 = '2026-11-02T10:00:00.000Z';
const T3 = '2026-11-03T10:00:00.000Z';

/** Settings as the code at HEAD~ (before per-field stamps) stored and synced them. */
const OLD_FORMAT = {
  version: 1,
  assistant: { fix: 'on', continue: 'on', notes: 'off' },
  models: { fast: 'f', deep: 'd' },
  perBook: { b: { assistantOff: true } },
  updated: T1,
};

describe('per-field stamps', () => {
  it('a settings row written before per-field stamps still loads, every field stamped with its old updated', async () => {
    await settingsDb.rows.put({ id: 'settings', value: OLD_FORMAT });
    const s = await loadSettings();
    expect(s.assistant).toEqual({ ...OLD_FORMAT.assistant, worldRules: 'off', worldAsk: 'off' });
    expect(s.models).toEqual(OLD_FORMAT.models);
    expect(s.perBook).toEqual({ b: { assistantOff: true, updated: T1 } });
    const stampsBefore = ['assistant.fix', 'assistant.continue', 'assistant.notes', 'models.fast', 'models.deep'] as const;
    expect(stampsBefore.map((f) => s.stamps[f])).toEqual([T1, T1, T1, T1, T1]);
    expect(s.updated).toBe(T1);
  });

  it('a save stamps only the fields it changed', async () => {
    await settingsDb.rows.put({ id: 'settings', value: OLD_FORMAT });
    const saved = await saveSettings({ assistant: { fix: 'on', notes: 'on' }, perBook: { c: { assistantOff: true } } });
    expect(saved.stamps['assistant.fix']).toBe(T1); // unchanged
    expect(Date.parse(saved.stamps['assistant.notes'])).toBeGreaterThan(Date.parse(T1));
    expect(saved.stamps['models.fast']).toBe(T1);
    expect(saved.perBook.b).toEqual({ assistantOff: true, updated: T1 });
    expect(saved.perBook.c?.assistantOff).toBe(true);
    expect(saved.updated).toBe(saved.stamps['assistant.notes']);
  });

  it('merge is per field: the newer stamp wins each setting and each book', () => {
    const base = normaliseSettings(OLD_FORMAT);
    const mine: Settings = {
      ...base,
      assistant: { ...base.assistant, fix: 'ask' },
      perBook: { ...base.perBook, mineOnly: { assistantOff: true, updated: T2 } },
      stamps: { ...base.stamps, 'assistant.fix': T3 },
      updated: T3,
    };
    const theirs: Settings = {
      ...base,
      assistant: { ...base.assistant, fix: 'off', notes: 'on' },
      models: { ...base.models, deep: 'their-deep' },
      perBook: { b: { assistantOff: false, updated: T1 }, theirsOnly: { assistantOff: true, updated: T2 } },
      stamps: { ...base.stamps, 'assistant.fix': T2, 'assistant.notes': T2, 'models.deep': T2 },
      updated: T2,
    };
    for (const merged of [mergeSettings(mine, theirs), mergeSettings(theirs, mine)]) {
      expect(merged.assistant).toEqual({ fix: 'ask', continue: 'on', notes: 'on', worldRules: 'off', worldAsk: 'off' });
      expect(merged.models).toEqual({ fast: 'f', deep: 'their-deep' });
      expect(merged.perBook).toEqual({
        b: { assistantOff: true, updated: T1 }, // a tie on the assistant switch goes to off
        mineOnly: { assistantOff: true, updated: T2 },
        theirsOnly: { assistantOff: true, updated: T2 },
      });
      expect(merged.updated).toBe(T3);
    }
  });

  it('a newer change to a book’s switch wins, on or off; equal stamps on other settings pick the same on every device', () => {
    const base = normaliseSettings(OLD_FORMAT);
    const on: Settings = { ...base, perBook: { b: { assistantOff: false, updated: T2 } } };
    expect(mergeSettings(base, on).perBook.b).toEqual({ assistantOff: false, updated: T2 });
    expect(mergeSettings(on, base).perBook.b).toEqual({ assistantOff: false, updated: T2 });
    const ask: Settings = { ...base, assistant: { ...base.assistant, fix: 'ask' } };
    expect(mergeSettings(base, ask).assistant.fix).toBe(mergeSettings(ask, base).assistant.fix);
  });

  it('a change is stamped after the stamp it replaces, even when that one is ahead of this clock', async () => {
    const ahead = new Date(Date.now() + 60 * 60_000).toISOString();
    await applyRemoteSettings({ ...OLD_FORMAT, updated: ahead });
    const saved = await saveSettings({ assistant: { fix: 'ask' } });
    expect(Date.parse(saved.stamps['assistant.fix'])).toBe(Date.parse(ahead) + 1);
  });

  it('a stamp more than 24 hours ahead of this clock counts as now when merging, and a save rewrites it', async () => {
    const far = '9999-01-01T00:00:00.000Z';
    const base = normaliseSettings(OLD_FORMAT);
    const forged: Settings = { ...base, assistant: { ...base.assistant, fix: 'off' }, stamps: { ...base.stamps, 'assistant.fix': far } };
    const before = Date.now();
    const merged = mergeSettings(base, forged);
    expect(merged.assistant.fix).toBe('off');
    expect(Date.parse(merged.stamps['assistant.fix'])).toBeGreaterThanOrEqual(before);
    expect(Date.parse(merged.stamps['assistant.fix'])).toBeLessThan(Date.now() + 1000);
    expect(merged.updated).not.toBe(far);
    // Stored before this rule existed: the next save rewrites it.
    await settingsDb.rows.put({ id: 'settings', value: forged });
    const saved = await saveSettings({ assistant: { notes: 'on' } });
    expect(JSON.stringify(saved)).not.toContain('9999');
    const later = await saveSettings({ assistant: { fix: 'on' } });
    expect(later.assistant.fix).toBe('on');
  });

  it('local saves are told to subscribeSettingsSaves; settings from elsewhere are not', async () => {
    const saves: string[] = [];
    const stop = subscribeSettingsSaves((s) => saves.push(s.updated));
    await applyRemoteSettings({ ...OLD_FORMAT, updated: T2 });
    expect(saves).toEqual([]);
    const saved = await saveSettings({ assistant: { notes: 'on' } });
    stop();
    expect(saves).toEqual([saved.updated]);
  });
});

describe('applyRemoteSettings', () => {
  const remote = normaliseSettings({
    version: 1,
    assistant: { fix: 'ask', continue: 'on', notes: 'off' },
    models: { fast: 'f', deep: 'd' },
    perBook: {},
    updated: '2026-11-01T10:00:00.000Z',
  });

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

  it('merges into what is stored: a book switched off here survives newer settings from elsewhere without it', async () => {
    const mine = await saveSettings({ perBook: { here: { assistantOff: true } } });
    const theirs = { ...OLD_FORMAT, perBook: {}, updated: new Date(Date.now() + 60_000).toISOString() };
    const applied = await applyRemoteSettings(theirs);
    expect(applied.perBook.here).toEqual(mine.perBook.here);
    expect(applied.assistant).toEqual({ ...OLD_FORMAT.assistant, worldRules: 'off', worldAsk: 'off' });
  });

  it('malformed fields fall back one by one, as for stored settings', async () => {
    const applied = await applyRemoteSettings({ ...remote, assistant: { fix: 'sometimes' } });
    expect(applied.assistant).toEqual({ fix: 'off', continue: 'off', notes: 'off', worldRules: 'off', worldAsk: 'off' });
    expect(applied.updated).toBe(remote.updated);
  });
});

describe('two tabs', () => {
  /** Another tab of the app on this device: its own copy of the module over the same database. */
  type Tab = typeof import('./settings');
  const tabs: Tab[] = [];
  async function otherTab(): Promise<Tab> {
    vi.resetModules();
    const tab = await import('./settings');
    tabs.push(tab);
    return tab;
  }
  afterEach(async () => {
    vi.unstubAllGlobals();
    for (const tab of tabs.splice(0)) await tab.resetSettingsForTests({ keepStorage: true, closeChannel: true });
  });

  it('a book switched off in one tab is switched off in the other, without starting a sync there', async () => {
    const a = await otherTab();
    const b = await otherTab();
    await a.loadSettings().then(() => a.saveSettings({ assistant: { fix: 'on' } }));
    const saves: unknown[] = [];
    const stop = a.subscribeSettingsSaves((s) => saves.push(s));
    await b.saveSettings({ perBook: { memoir: { assistantOff: true } }, assistant: { notes: 'off', fix: 'off' } });
    await waitFor(() => expect(a.getSettings().perBook.memoir?.assistantOff).toBe(true));
    expect(a.getSettings().assistant.fix).toBe('off');
    stop();
    expect(saves).toEqual([]);
  });

  it('a pull in one tab and "off for this book" in another, at the same moment, both survive', async () => {
    const a = await otherTab();
    const b = await otherTab();
    await a.loadSettings();
    await b.loadSettings();
    const remote = defaultSettings();
    remote.assistant.fix = 'on';
    remote.stamps['assistant.fix'] = new Date(Date.now() + 1000).toISOString();
    remote.updated = remote.stamps['assistant.fix'];
    let bSaved: Promise<unknown> = Promise.resolve();
    const get = a.settingsDb.rows.get.bind(a.settingsDb.rows);
    const spy = vi.spyOn(a.settingsDb.rows, 'get').mockImplementationOnce(((key: string) => {
      const read = get(key);
      // The other tab switches the book off while this tab's pull is between its read and its write.
      bSaved = Dexie.ignoreTransaction(() => b.saveSettings({ perBook: { memoir: { assistantOff: true } } }));
      return read;
    }) as typeof a.settingsDb.rows.get);
    await a.applyRemoteSettings(remote);
    await bSaved;
    spy.mockRestore();
    const stored = await b.loadSettings();
    expect(stored.perBook.memoir?.assistantOff).toBe(true);
    expect(stored.assistant.fix).toBe('on');
  });

  it('without BroadcastChannel, a tab catches up when it is shown again', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const a = await otherTab();
    const b = await otherTab();
    await b.saveSettings({ assistant: { continue: 'on' } });
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(a.getSettings().assistant.continue).toBe('on'));
  });
});

describe('look settings', () => {
  const NOW = () => new Date().toISOString();

  it('nothing is written for the look until it is changed: the file is as before', async () => {
    const file = settingsFile(await loadSettings());
    expect(file).toEqual({
      version: 1,
      // The world switches, never changed, are not written (absent reads as off).
      assistant: { fix: 'off', continue: 'off', notes: 'off' },
      models: { fast: DEFAULT_FAST_MODEL, deep: DEFAULT_DEEP_MODEL },
      perBook: {},
      stamps: {
        'assistant.fix': new Date(0).toISOString(),
        'assistant.continue': new Date(0).toISOString(),
        'assistant.notes': new Date(0).toISOString(),
        'assistant.worldRules': new Date(0).toISOString(),
        'assistant.worldAsk': new Date(0).toISOString(),
        'models.fast': new Date(0).toISOString(),
        'models.deep': new Date(0).toISOString(),
      },
      updated: new Date(0).toISOString(),
    });
    const saved = await saveSettings({ assistant: { fix: 'on' } });
    expect(settingsFile(saved)).not.toHaveProperty('look');
    expect(Object.keys(settingsFile(saved).stamps as object)).not.toContain('look.font');
    const old = normaliseSettings(OLD_FORMAT);
    expect(JSON.stringify(settingsFile(old))).not.toContain('look');
  });

  it('each look setting is its own field with its own stamp, kept in a look group', async () => {
    const saved = await saveSettings({ look: { size: 22 } });
    expect(saved.look).toEqual({ size: 22 });
    expect(Date.parse(saved.stamps['look.size'])).toBeGreaterThan(Date.now() - 5000);
    expect(saved.stamps['look.font']).toBe(new Date(0).toISOString());
    const file = settingsFile(saved) as { look: unknown; stamps: Record<string, string> };
    expect(file.look).toEqual({ size: 22 });
    expect(Object.keys(file.stamps).filter((k) => k.startsWith('look.'))).toEqual(['look.size']);
    expect(await loadSettings()).toEqual(saved);
    const all = await saveSettings({ look: { font: 'eb-garamond', leading: 'double', measure: 'narrow' } });
    expect(all.look).toEqual({ font: 'eb-garamond', size: 22, leading: 'double', measure: 'narrow' });
    expect(all.stamps['look.size']).toBe(saved.stamps['look.size']);
  });

  it('going back to the usual look is a change like any other: written, stamped, and it travels', async () => {
    await saveSettings({ look: { font: 'eb-garamond', size: 24 } });
    const back = await saveSettings({ look: { font: 'literata', size: 18, leading: 'normal', measure: 'normal' } });
    expect(back.look).toEqual({ font: 'literata', size: 18, leading: 'normal', measure: 'normal' });
    const file = settingsFile(back) as { look: unknown };
    expect(file.look).toEqual({ font: 'literata', size: 18, leading: 'normal', measure: 'normal' });
  });

  it('a value this version does not know reads as nothing chosen, but is kept in the file', async () => {
    const stamp = '2026-12-01T10:00:00.000Z';
    await settingsDb.rows.put({
      id: 'settings',
      value: {
        ...OLD_FORMAT,
        look: { font: 'future-face', size: 40, leading: 'loose', tracking: 'wide' },
        stamps: { 'look.font': stamp, 'look.size': stamp, 'look.leading': stamp },
      },
    });
    const s = await loadSettings();
    expect(s.look).toEqual({ leading: 'loose' });
    expect(settingsFile(s).look).toEqual({ font: 'future-face', size: 40, leading: 'loose', tracking: 'wide' });
    // A change here replaces the unknown value; the others stay.
    const saved = await saveSettings({ look: { size: 20 } });
    expect(settingsFile(saved).look).toEqual({ font: 'future-face', size: 20, leading: 'loose', tracking: 'wide' });
    expect(saved.look).toEqual({ size: 20, leading: 'loose' });
  });

  it('a patch with a value out of range changes nothing', async () => {
    await saveSettings({ look: { size: 20 } });
    const after = await saveSettings({ look: { size: 99, font: 'nope' as never } });
    expect(after.look).toEqual({ size: 20 });
  });

  it('merges field by field with the other device: the newer stamp wins each look setting', () => {
    const base = normaliseSettings(OLD_FORMAT);
    const mine: Settings = { ...base, look: { size: 20 }, stamps: { ...base.stamps, 'look.size': T3 }, updated: T3 };
    const theirs: Settings = {
      ...base,
      look: { size: 24, font: 'eb-garamond' },
      stamps: { ...base.stamps, 'look.size': T2, 'look.font': T2 },
      updated: T2,
    };
    for (const merged of [mergeSettings(mine, theirs), mergeSettings(theirs, mine)]) {
      expect(merged.look).toEqual({ size: 20, font: 'eb-garamond' });
      expect(merged.stamps['look.font']).toBe(T2);
      expect(merged.stamps['look.size']).toBe(T3);
    }
  });

  it('a look changed on another device applies here at once, without a reload', async () => {
    const { result } = renderHook(() => useSettings());
    await act(() => loadSettings());
    const stamp = NOW();
    await act(() =>
      applyRemoteSettings({ ...OLD_FORMAT, look: { measure: 'wide' }, stamps: { 'look.measure': stamp }, updated: stamp }),
    );
    expect(result.current.look).toEqual({ measure: 'wide' });
    expect(result.current.stamps['look.measure']).toBe(stamp);
  });
});

describe('the world switches (Rule the World)', () => {
  it('both default to off', async () => {
    const s = await loadSettings();
    expect(s.assistant.worldRules).toBe('off');
    expect(s.assistant.worldAsk).toBe('off');
  });

  it('survive a round trip of the settings file, each with its own stamp', async () => {
    const saved = await saveSettings({ assistant: { worldRules: 'on' } });
    expect(saved.assistant.worldRules).toBe('on');
    expect(saved.assistant.worldAsk).toBe('off');
    expect(Date.parse(saved.stamps['assistant.worldRules'])).toBeGreaterThan(Date.now() - 5000);
    expect(saved.stamps['assistant.worldAsk']).toBe(new Date(0).toISOString());
    const file = settingsFile(saved) as { assistant: Record<string, unknown> };
    // Stored so that off sorts above on (true above false) in an older version's join.
    expect(file.assistant).toMatchObject({ worldRulesOff: false });
    expect(file.assistant).not.toHaveProperty('worldAskOff');
    expect(file.assistant).not.toHaveProperty('worldRules');
    expect(normaliseSettings(JSON.parse(JSON.stringify(file)))).toEqual(saved);
    const again = await saveSettings({ assistant: { worldAsk: 'on' } });
    expect(again.assistant).toMatchObject({ worldRules: 'on', worldAsk: 'on' });
    expect(await loadSettings()).toEqual(again);
  });

  it('a file from before them reads as off, and its stamp does not beat a switch turned on since', () => {
    const old = normaliseSettings(OLD_FORMAT);
    expect(old.assistant.worldRules).toBe('off');
    expect(old.assistant.worldAsk).toBe('off');
    // A field the file never had was never changed: its stamp is the epoch, not the file's.
    expect(old.stamps['assistant.worldRules']).toBe(new Date(0).toISOString());
    const mine: Settings = {
      ...old,
      assistant: { ...old.assistant, worldRules: 'on' },
      stamps: { ...old.stamps, 'assistant.worldRules': T1 },
    };
    const newerOld = normaliseSettings({ ...OLD_FORMAT, updated: T3 });
    expect(mergeSettings(mine, newerOld).assistant.worldRules).toBe('on');
    expect(mergeSettings(newerOld, mine).assistant.worldRules).toBe('on');
  });

  it('merge field by field with another device', () => {
    const base = normaliseSettings(OLD_FORMAT);
    const theirs: Settings = {
      ...base,
      assistant: { ...base.assistant, worldRules: 'on', worldAsk: 'on' },
      stamps: { ...base.stamps, 'assistant.worldRules': T2, 'assistant.worldAsk': T2 },
      updated: T2,
    };
    const mine: Settings = { ...base, assistant: { ...base.assistant, worldAsk: 'off' }, stamps: { ...base.stamps, 'assistant.worldAsk': T3 }, updated: T3 };
    for (const merged of [mergeSettings(mine, theirs), mergeSettings(theirs, mine)]) {
      expect(merged.assistant).toMatchObject({ worldRules: 'on', worldAsk: 'off' });
    }
    // With an older version: src/settings/settingsOlderVersion.test.ts.
  });

  it('a file written with the names before release (worldRules: on) reads as off and keeps nothing of them', () => {
    const s = normaliseSettings({ ...OLD_FORMAT, assistant: { ...OLD_FORMAT.assistant, worldRules: 'on', worldAsk: 'on' } });
    expect(s.assistant).toMatchObject({ worldRules: 'off', worldAsk: 'off' });
    expect(JSON.stringify(settingsFile(s))).not.toMatch(/"world(Rules|Ask)"/);
  });
});
