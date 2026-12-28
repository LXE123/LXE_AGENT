import type { SkillCatalog } from "../../tooling/skills";
import type { SqliteRuntimeStore } from "../../state/storage";
import type { Environment, UsageFetch } from "./transport";

export interface UsageSyncClock {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(id: unknown): void;
  setInterval(callback: () => void, delayMs: number): unknown;
  clearInterval(id: unknown): void;
}

export const systemClock: UsageSyncClock = {
  setTimeout: (callback, delayMs) => {
    const timer = setTimeout(callback, delayMs);
    timer.unref?.();
    return timer;
  },
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  setInterval: (callback, delayMs) => {
    const timer = setInterval(callback, delayMs);
    timer.unref?.();
    return timer;
  },
  clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
};

export interface UsageSyncServiceOptions {
  environment: Environment;
  store: SqliteRuntimeStore;
  skillCatalog?: Pick<SkillCatalog, "bundledSkillLabels" | "teamSkillInventory" | "refreshForUse">;
  gatewayId: string;
  fetch?: UsageFetch;
  clock?: UsageSyncClock;
  stopTimeoutMs?: number;
}
