import { describe, expect, it } from 'vitest';
import { ListenGuard } from './listenGuard';

describe('ListenGuard', () => {
  it('allows only one listen in flight and starts a new cycle after it finishes', () => {
    const guard = new ListenGuard();
    const first = guard.start();
    expect(first).toBe(1);
    expect(guard.start()).toBeNull();
    expect(guard.current(first!)).toBe(true);
    expect(guard.finish(first!)).toBe(true);
    expect(guard.current(first!)).toBe(true);
    const second = guard.start();
    expect(second).toBe(2);
    expect(guard.current(first!)).toBe(false);
  });

  it('ignores a stale final result without clearing the newer listen', () => {
    const guard = new ListenGuard();
    const first = guard.start()!;
    guard.cancel();
    const second = guard.start()!;
    expect(guard.finish(first)).toBe(false);
    expect(guard.current(second)).toBe(true);
    expect(guard.start()).toBeNull(); // second is still in flight
    expect(guard.finish(second)).toBe(true);
  });

  it('cancel makes the pending listen stale and frees the slot', () => {
    const guard = new ListenGuard();
    const first = guard.start()!;
    guard.cancel();
    expect(guard.current(first)).toBe(false);
    expect(guard.finish(first)).toBe(false);
    const next = guard.start();
    expect(next).not.toBeNull();
    expect(guard.current(next!)).toBe(true);
  });
});
