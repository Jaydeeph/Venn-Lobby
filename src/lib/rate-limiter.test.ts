import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TokenBucket } from './rate-limiter';

describe('TokenBucket', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('grants tokens instantly while the bucket is not empty', async () => {
    const bucket = new TokenBucket({ capacity: 3, refillAmount: 3, refillIntervalMs: 1000 });
    await expect(bucket.take()).resolves.toBeUndefined();
    await expect(bucket.take()).resolves.toBeUndefined();
    await expect(bucket.take()).resolves.toBeUndefined();
  });

  it('queues a 4th take() when the bucket is exhausted', async () => {
    const bucket = new TokenBucket({ capacity: 2, refillAmount: 2, refillIntervalMs: 1000 });
    await bucket.take();
    await bucket.take();

    let resolved = false;
    const pending = bucket.take().then(() => {
      resolved = true;
    });

    await vi.advanceTimersByTimeAsync(100);
    expect(resolved).toBe(false);

    // Enough wall time to refill 1 token (rate = 2 tokens/sec, so 1 token takes 500ms).
    await vi.advanceTimersByTimeAsync(500);
    await pending;
    expect(resolved).toBe(true);
  });

  it('caps at capacity no matter how long it sat idle', async () => {
    const bucket = new TokenBucket({ capacity: 2, refillAmount: 2, refillIntervalMs: 1000 });
    await vi.advanceTimersByTimeAsync(10_000);
    await bucket.take();
    await bucket.take();
    let third = false;
    const thirdPromise = bucket.take().then(() => {
      third = true;
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(third).toBe(false); // no free 3rd token despite 10s idle
    // Drain the pending promise so it doesn't outlive afterEach's fake timer teardown.
    await vi.advanceTimersByTimeAsync(2000);
    await thirdPromise;
  });

  it('drains the FIFO queue as tokens replenish', async () => {
    const bucket = new TokenBucket({ capacity: 1, refillAmount: 1, refillIntervalMs: 1000 });
    await bucket.take();
    const order: number[] = [];
    const p1 = bucket.take().then(() => order.push(1));
    const p2 = bucket.take().then(() => order.push(2));
    const p3 = bucket.take().then(() => order.push(3));
    await vi.advanceTimersByTimeAsync(3000);
    await Promise.all([p1, p2, p3]);
    expect(order).toEqual([1, 2, 3]);
  });
});
