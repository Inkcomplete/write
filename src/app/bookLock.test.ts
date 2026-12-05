import { afterEach, describe, expect, it } from 'vitest';
import { bookLockName, holdBook, setBookLocks, whileBookFree } from './bookLock';
import { memoryLocks } from './testing';

afterEach(() => setBookLocks(undefined));

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('book lock', () => {
  it('names the lock after the book', () => {
    expect(bookLockName('abc')).toBe('inkcomplete:book:abc');
  });

  it('holds the book until released', async () => {
    const locks = memoryLocks();
    setBookLocks(locks);
    const hold = holdBook('b1');
    expect(await hold.granted).toBe(true);
    expect(locks.held.has('inkcomplete:book:b1')).toBe(true);
    hold.release();
    await settle();
    expect(locks.held.size).toBe(0);
  });

  it('is refused while another tab holds the book, and granted once it is free', async () => {
    const locks = memoryLocks();
    setBookLocks(locks);
    locks.held.add('inkcomplete:book:b1');
    const denied = holdBook('b1');
    expect(await denied.granted).toBe(false);
    denied.release();
    locks.held.delete('inkcomplete:book:b1');
    const again = holdBook('b1');
    expect(await again.granted).toBe(true);
    again.release();
  });

  it('two holds in this tab share one lock (React re-runs effects), released by the last', async () => {
    const locks = memoryLocks();
    setBookLocks(locks);
    const a = holdBook('b1');
    const b = holdBook('b1');
    a.release();
    expect(await b.granted).toBe(true);
    await settle();
    expect(locks.held.has('inkcomplete:book:b1')).toBe(true);
    b.release();
    await settle();
    expect(locks.held.size).toBe(0);
  });

  it('a hold released before the lock arrives does not keep the lock', async () => {
    const locks = memoryLocks();
    setBookLocks(locks);
    holdBook('b1').release();
    await settle();
    expect(locks.held.size).toBe(0);
  });

  it('without Web Locks every book is granted', async () => {
    setBookLocks(null);
    expect(await holdBook('b1').granted).toBe(true);
    let ran = false;
    expect(await whileBookFree('b1', async () => void (ran = true))).toBe(true);
    expect(ran).toBe(true);
  });

  it('whileBookFree runs only when no tab holds the book, and holds it meanwhile', async () => {
    const locks = memoryLocks();
    setBookLocks(locks);
    let inside = false;
    expect(await whileBookFree('b1', async () => void (inside = locks.held.has('inkcomplete:book:b1')))).toBe(true);
    expect(inside).toBe(true);
    locks.held.add('inkcomplete:book:b1');
    let ran = false;
    expect(await whileBookFree('b1', async () => void (ran = true))).toBe(false);
    expect(ran).toBe(false);
  });
});
