import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAssistant } from './fakeProvider';
import { getAssistant, setAssistant } from './claudeProvider';
import { AssistantUnavailable, type AssistantRequest } from './types';
import { getUsage, resetUsageForTests } from './usage';
import { getAssistantStatus, resetAssistantStatusForTests } from './status';

const req = (over: Partial<AssistantRequest> = {}): AssistantRequest => ({
  model: 'fast',
  stable: [],
  volatile: 'teh cat',
  instructions: 'Fix typos.',
  maxTokens: 100,
  signal: new AbortController().signal,
  ...over,
});

beforeEach(() => {
  resetUsageForTests();
  resetAssistantStatusForTests();
});

describe('FakeAssistant', () => {
  it('answers scripted values in order and records each request', async () => {
    const fake = new FakeAssistant().script({ value: { fixed: 'the cat' } }, { value: 'second' });
    expect((await fake.complete(req())).value).toEqual({ fixed: 'the cat' });
    expect((await fake.complete(req({ volatile: 'x' }))).value).toBe('second');
    expect(fake.requests.map((r) => r.volatile)).toEqual(['teh cat', 'x']);
    expect(fake.pending()).toBe(0);
  });

  it('streams scripted deltas and resolves with their text', async () => {
    const fake = new FakeAssistant().script({ value: 'ignored', deltas: ['a', 'b'] });
    const got: string[] = [];
    expect((await fake.stream(req(), (d) => got.push(d), () => got.push('RESET'))).value).toBe('ab');
    expect(got).toEqual(['a', 'b']);
  });

  it('a scripted reset in a stream tells the consumer to start again', async () => {
    const fake = new FakeAssistant().script({ value: 'ignored', deltas: ['old', { reset: true }, 'new'] });
    const got: string[] = [];
    expect((await fake.stream(req(), (d) => got.push(d), () => got.push('RESET'))).value).toBe('new');
    expect(got).toEqual(['old', 'RESET', 'new']);
  });

  it('fails with a scripted reason and sets the shared status', async () => {
    const fake = new FakeAssistant().script({ fail: 'rate-limit' });
    const err = await fake.complete(req()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AssistantUnavailable);
    expect((err as AssistantUnavailable).reason).toBe('rate-limit');
    expect(getAssistantStatus()).toBe('rate-limit');
  });

  it('adds scripted usage to the session counter', async () => {
    const fake = new FakeAssistant().script({ value: 'x', usage: { input: 3, output: 4 } });
    await fake.complete(req());
    expect(getUsage()).toEqual({ input: 3, cachedRead: 0, cacheWrite: 0, output: 4, requests: 1 });
  });

  it('holds an answer until released, and an abort meanwhile rejects with AbortError and no usage', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fake = new FakeAssistant().script({ value: 'late', gate, usage: { input: 1 } }, { value: 'held', gate });
    const ctl = new AbortController();
    const first = fake.complete(req({ signal: ctl.signal }));
    ctl.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    const second = fake.complete(req());
    release();
    expect((await second).value).toBe('held');
    expect(getUsage().input).toBe(0);
  });

  it('an unscripted request fails loudly', async () => {
    await expect(new FakeAssistant().complete(req())).rejects.toThrow(/no scripted answer/);
  });

  it('countTokens returns the set count and records the request', async () => {
    const fake = new FakeAssistant();
    fake.tokens = 42;
    expect(await fake.countTokens({ model: 'deep', stable: ['b'], volatile: 'v', instructions: 'i' })).toBe(42);
    expect(fake.counted).toHaveLength(1);
  });

  it('replaces the app’s assistant through setAssistant', () => {
    const fake = new FakeAssistant();
    setAssistant(fake);
    expect(getAssistant()).toBe(fake);
    setAssistant(null);
    expect(getAssistant()).not.toBe(fake);
  });
});
