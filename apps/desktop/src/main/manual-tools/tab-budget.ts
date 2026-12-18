/** A window may keep more than 32 detached pages when every candidate is protected. */
export const DETACHED_PAGE_BUDGET = 32;
export const RECENT_SELECTION_MS = 30 * 60 * 1000;

export interface BudgetPage {
  id: string;
  sessionId: string;
  visible: boolean;
  busy: boolean;
  lastUsed: number;
}

/** Order idle pages by conversation priority, then least recent activation. */
export function planTabSuspension(
  live: BudgetPage[], selected: ReadonlyMap<string, { id: string; at: number }>,
  activeSession: string | undefined, now: number,
): { victims: string[]; retryAt: number | undefined } {
  const background = live.filter(tab => !tab.visible);
  const excess = background.length - DETACHED_PAGE_BUDGET;
  if (excess <= 0) return { victims: [], retryAt: undefined };
  let retryAt: number | undefined;
  const candidates: Array<{ tab: BudgetPage; rank: number }> = [];
  for (const tab of background) {
    if (tab.busy) continue;
    const last = selected.get(tab.sessionId);
    const isSelected = last?.id === tab.id;
    if (isSelected && last.at + RECENT_SELECTION_MS > now) {
      retryAt = Math.min(retryAt ?? Infinity, last.at + RECENT_SELECTION_MS);
      continue;
    }
    candidates.push({ tab, rank: tab.sessionId === activeSession ? 2 : isSelected ? 1 : 0 });
  }
  candidates.sort((a, b) => a.rank - b.rank || a.tab.lastUsed - b.tab.lastUsed);
  return { victims: candidates.slice(0, excess).map(({ tab }) => tab.id), retryAt };
}

interface LivePage {
  isLive(): boolean;
  isBusy(): boolean;
  canSuspend?(): Promise<boolean>;
  suspend(): void;
}

export interface TrackedPage {
  readonly visible: boolean;
  setVisible(visible: boolean): void;
  remove(): void;
}

/** One registry and one expiry timer for all browser surfaces in a desktop window. */
export class WindowTabBudget {
  private readonly pages = new Map<string, LivePage & { sessionId: string; visible: boolean; lastUsed: number; retryAt: number }>();
  private checking = false;
  private readonly selected = new Map<string, { id: string; at: number }>();
  private activeSession?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private sequence = 0;

  track(sessionId: string, hooks: LivePage): TrackedPage {
    const id = String(++this.sequence);
    const page = { ...hooks, sessionId, visible: false, lastUsed: 0, retryAt: 0 };
    this.pages.set(id, page);
    return {
      get visible() { return page.visible; },
      setVisible: visible => {
        if (!this.pages.has(id) || page.visible === visible) return;
        page.visible = visible;
        if (visible) {
          page.retryAt = 0;
          page.lastUsed = ++this.sequence;
          this.activeSession = sessionId;
          this.selected.set(sessionId, { id, at: Date.now() });
        } else if (this.selected.get(sessionId)?.id === id) {
          this.selected.set(sessionId, { id, at: Date.now() });
        }
        this.enforce();
      },
      remove: () => {
        this.pages.delete(id);
        if (this.selected.get(sessionId)?.id === id) this.selected.delete(sessionId);
        this.enforce();
      },
    };
  }

  private plan() {
    clearTimeout(this.timer);
    const live: BudgetPage[] = [];
    const now = Date.now();
    let retry = Infinity;
    for (const [id, page] of this.pages) {
      if (!page.isLive()) continue;
      if (page.retryAt > now) retry = Math.min(retry, page.retryAt);
      live.push({ id, sessionId: page.sessionId, visible: page.visible, lastUsed: page.lastUsed, busy: page.retryAt > now || page.isBusy() });
    }
    const { victims, retryAt } = planTabSuspension(live, this.selected, this.activeSession, now);
    const next = Math.min(retryAt ?? Infinity, retry);
    if (Number.isFinite(next) && live.filter(page => !page.visible).length > DETACHED_PAGE_BUDGET) {
      this.timer = setTimeout(() => this.enforce(), Math.max(1, next - now));
      this.timer.unref();
    }
    return victims;
  }

  enforce(): void {
    if (this.checking) return;
    for (const id of this.plan()) {
      const page = this.pages.get(id);
      if (!page?.canSuspend) { page?.suspend(); continue; }
      // Inspect only one candidate at a time. Re-plan after the asynchronous
      // check: a page may have been selected, replaced or closed in the meantime.
      this.checking = true;
      const used = page.lastUsed;
      void page.canSuspend().catch(() => false).then(safe => {
        if (this.pages.get(id) !== page || page.lastUsed !== used) return;
        if (!safe) page.retryAt = Date.now() + 60_000;
        else if (this.plan()[0] === id) page.suspend();
      }).finally(() => {
        this.checking = false;
        this.enforce();
      });
      return;
    }
  }
}
