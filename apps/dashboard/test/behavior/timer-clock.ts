// One opted-in renderer document, one timer period. Leave animation frames,
// input events, Date.now() and all other delays on the browser's real clock.
const periods = { requests: 5_000, task: 4_000, scrollbar: 800, toast: 900 };

export function installTimerClock(name: string | null) {
  if (!name) return;
  if (!Object.hasOwn(periods, name)) throw new Error(`Unknown renderer clock: ${name}`);
  const period = periods[name as keyof typeof periods];
  const repeat = name === "requests";
  const schedule = repeat ? "setInterval" : "setTimeout";
  const cancel = repeat ? "clearInterval" : "clearTimeout";
  const browser: Window = window;
  const nativeSet = browser[schedule].bind(browser);
  const nativeClear = browser[cancel].bind(browser);
  const pending = new Map<number, { due: number; run: () => void }>();
  let now = 0, nextId = -1; // Browser timer IDs are positive.
  browser[schedule] = (callback, delay, ...args) => {
    if (delay !== period || typeof callback !== "function") return nativeSet(callback, delay, ...args);
    const id = nextId--;
    pending.set(id, { due: now + period, run: () => callback.apply(browser, args) });
    return id;
  };
  browser[cancel] = id => {
    if (id !== undefined && id < 0) pending.delete(id);
    else nativeClear(id);
  };
  return {
    get pending() { return pending.size; },
    advance(ms: number) {
      if (!Number.isInteger(ms) || ms < 0 || ms > period) throw new Error(`Advance at most one ${period}ms period`);
      now += ms;
      let fired = 0;
      for (const [id, timer] of pending) {
        if (timer.due > now) continue;
        if (repeat) timer.due += period;
        else pending.delete(id);
        timer.run();
        fired++;
      }
      return fired;
    },
  };
}
