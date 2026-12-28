import { createLogger } from "@lxe/core";
import type { UsageTransport } from "./usage-sync/transport";
import type { UsageSyncClock, UsageSyncServiceOptions } from "./usage-sync/types";

// Installation snapshots replace prior state. They never consume an event cursor.
export class TeamSkillInventorySyncService {
  private readonly logger = createLogger("runtime.team-skill-inventory");
  private timer?: unknown;
  private hourly?: unknown;
  private controller: AbortController | undefined;
  private last: string | undefined;
  private revision = 0;

  constructor(private readonly options: UsageSyncServiceOptions, private readonly clock: UsageSyncClock,
    private readonly transport: UsageTransport) {}

  start() {
    if (!this.options.skillCatalog || !this.transport.enabled || this.controller) return;
    this.controller = new AbortController();
    this.changed();
    this.hourly = this.clock.setInterval(() => this.sync(true), 3_600_000);
  }

  changed() {
    if (!this.controller || this.timer !== undefined) return;
    this.timer = this.clock.setTimeout(() => {
      this.timer = undefined;
      this.sync(false);
    }, 2_000);
  }

  private sync(periodic: boolean) {
    const signal = this.controller?.signal;
    const { skillCatalog, store } = this.options;
    if (!signal || !skillCatalog || !this.transport.enabled) return;
    const run = async () => {
      if (periodic) await skillCatalog.refreshForUse();
      if (signal.aborted) return;
      const skills = skillCatalog.teamSkillInventory();
      if (!skills || skills.length > 2000) return;
      const signature = JSON.stringify(skills);
      if (!periodic && signature === this.last) return;
      this.last = undefined;
      const snapshot = { ...store.nextInventoryRevision(), skills };
      this.revision = snapshot.revision;
      const body = JSON.stringify({ protocol_version: 1, team_skill_inventory: snapshot });
      await this.transport.upload("inventory", { body, count: 0, last: 0 }, signal);
      if (!signal.aborted && this.revision === snapshot.revision) this.last = signature;
    };
    void run().catch(error => {
      if (!signal.aborted) this.logger.warn("team_inventory_sync_failed", { error });
    });
  }

  stop() {
    this.controller?.abort();
    this.controller = undefined;
    if (this.timer !== undefined) this.clock.clearTimeout(this.timer);
    if (this.hourly !== undefined) this.clock.clearInterval(this.hourly);
    this.timer = this.hourly = this.last = undefined;
  }
}
