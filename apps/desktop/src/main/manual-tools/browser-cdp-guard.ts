const heapLimitBytes = 1_500_000_000;
export const cdpCooldownMs = 10 * 60_000;

// One sampler per Electron main process. Track only debuggers attached by the sidebar.
export class BrowserHeapGuard {
  private readonly connections = new Set<() => void>();
  private timer?: NodeJS.Timeout;
  private blockedUntil = 0;

  constructor(private readonly now = () => performance.now()) {}

  get coolingDown() {
    return this.now() < this.blockedUntil;
  }

  track(disconnect: () => void) {
    this.connections.add(disconnect);
    this.timer ??= setInterval(() => this.check(process.memoryUsage().heapUsed), 15_000).unref();
    return () => {
      this.connections.delete(disconnect);
      if (!this.connections.size) {
        clearInterval(this.timer);
        delete this.timer;
      }
    };
  }

  check(heapUsed: number) {
    if (heapUsed < heapLimitBytes || !this.connections.size || this.coolingDown) return;
    this.blockedUntil = this.now() + cdpCooldownMs;
    // Detaching unregisters each connection. A newly requested connection must survive this pass.
    for (const disconnect of [...this.connections]) disconnect();
  }
}

export const browserHeapGuard = new BrowserHeapGuard();
