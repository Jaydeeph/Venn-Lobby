interface TokenBucketOptions {
  capacity: number;
  refillAmount: number;
  refillIntervalMs: number;
}

export class TokenBucket {
  private tokens: number;
  private lastRefillMs: number;
  private readonly ratePerMs: number;
  private readonly queue: Array<() => void> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly opts: TokenBucketOptions) {
    this.tokens = opts.capacity;
    this.lastRefillMs = Date.now();
    this.ratePerMs = opts.refillAmount / opts.refillIntervalMs;
  }

  private refill(): void {
    const now = Date.now();
    const elapsed = now - this.lastRefillMs;
    if (elapsed <= 0) return;
    this.tokens = Math.min(this.opts.capacity, this.tokens + elapsed * this.ratePerMs);
    this.lastRefillMs = now;
    this.drain();
  }

  private drain(): void {
    while (this.tokens >= 1 && this.queue.length > 0) {
      this.tokens -= 1;
      const resolve = this.queue.shift()!;
      resolve();
    }
    if (this.queue.length > 0 && this.timer === null) {
      const msUntilNextToken = Math.max(1, Math.ceil((1 - this.tokens) / this.ratePerMs));
      this.timer = setTimeout(() => {
        this.timer = null;
        this.refill();
      }, msUntilNextToken);
    }
  }

  take(): Promise<void> {
    this.refill();
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.queue.push(resolve);
      this.drain(); // arm the timer for this first waiter if refill() had elapsed=0
    });
  }
}

// Steam Store API: 200 requests per 5 minutes (global, shared across all users).
// Module-singleton so the bucket persists for the lifetime of the Node process.
export const steamStoreLimiter = new TokenBucket({
  capacity: 200,
  refillAmount: 200,
  refillIntervalMs: 5 * 60 * 1000,
});

// SteamSpy: 1 request per second (global). SteamSpy is an optional enrichment
// layer — it's flaky and its failures must never block our endpoints.
export const steamSpyLimiter = new TokenBucket({
  capacity: 1,
  refillAmount: 1,
  refillIntervalMs: 1000,
});
