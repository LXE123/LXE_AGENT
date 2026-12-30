import { existsSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { createLogger } from "@lxe/core";
import type { AgentJob, JsonObject } from "@lxe/protocol";
import { botAppId, type OutboundRequest } from "../../state/models";
import { feishuSessionKey, type SessionBindingStore } from "../../state/session-bindings";
import type { ChannelAdapter, InboundSink } from "../registry";
import { FeishuAdapter, type FeishuAdapterOptions } from "./adapter";
import { FeishuOwnerAccess, FeishuOwnerFile } from "./owner";

export type FeishuBotOptions = Omit<FeishuAdapterOptions, "store" | "hasInflight" | "owner" | "projectRoot">;

interface Options {
  bindings: SessionBindingStore;
  projectRoot: string;
  store: FeishuAdapterOptions["store"];
  hasInflight(sessionId: string): boolean;
}

class PersonalBot {
  readonly adapter: FeishuAdapter;
  readonly owner: FeishuOwnerAccess;
  private startupError: Error | undefined;
  private generation = 0;
  private readonly ownerFile: FeishuOwnerFile;
  private readonly logger = createLogger("gateway.feishu");

  constructor(readonly settings: FeishuBotOptions, private readonly options: Options) {
    const appId = settings.config.appId;
    const dir = dirname(options.bindings.path);
    this.ownerFile = new FeishuOwnerFile(join(dir, `feishu-owner-${appId}.json`));
    this.owner = new FeishuOwnerAccess({ file: this.ownerFile, appId });
    this.adapter = new FeishuAdapter({
      ...settings, owner: this.owner, store: options.store, projectRoot: options.projectRoot,
      hasInflight: () => {
        const entry = options.bindings.get(feishuSessionKey(appId));
        return Boolean(entry && options.hasInflight(entry.session_id));
      },
    });
  }

  private migrateLegacyOwner(): void {
    if (existsSync(this.ownerFile.path)) return;
    const previous = new FeishuOwnerFile(join(dirname(this.ownerFile.path), "feishu-owner.json"));
    const appId = this.settings.config.appId;
    if (previous.read()?.app_id !== appId) return;
    this.options.bindings.migrateFeishuSession(appId);
    renameSync(previous.path, this.ownerFile.path);
  }

  async start(): Promise<void> {
    const generation = ++this.generation;
    this.startupError = undefined;
    try {
      this.migrateLegacyOwner();
      await this.adapter.start();
    } catch (error) {
      if (generation !== this.generation) return;
      // An initial SDK failure must not roll back other channels in ChannelRegistry.
      this.startupError = error instanceof Error ? error : new Error(String(error));
      this.logger.error("feishu_bot_start_failed", { app_id: this.settings.config.health().app_id_masked, error });
    }
  }

  stop(): Promise<void> {
    this.generation++;
    return this.adapter.stop();
  }

  async retry(): Promise<void> {
    if (!this.startupError) return this.adapter.retryFailedConnection();
    const generation = this.generation;
    await this.adapter.stop();
    if (generation === this.generation) await this.start();
  }

  async health(): Promise<JsonObject> {
    const status = await this.adapter.health();
    return this.startupError
      ? { ...status, ready: false, connection_state: "failed", last_error: this.startupError.message }
      : status;
  }
}

/** One registry entry, one SDK connection per app. A route without an app must never borrow another bot. */
export class FeishuChannel implements ChannelAdapter {
  readonly platform = "feishu";
  private readonly bots = new Map<string, PersonalBot>();
  private sink?: InboundSink;
  private running = false;
  private pending = Promise.resolve();

  constructor(private readonly options: Options, initial: readonly FeishuBotOptions[]) {
    this.validate(initial);
    for (const settings of initial) this.add(settings);
  }

  private validate(settings: readonly FeishuBotOptions[]): void {
    const seen = new Set<string>();
    for (const { config } of settings) {
      const key = config.appId.toLowerCase();
      if (!/^cli_[a-z0-9_-]+$/.test(key) || seen.has(key)) throw new Error("Invalid or duplicate Feishu App ID");
      seen.add(key);
    }
  }

  private add(settings: FeishuBotOptions): PersonalBot {
    const bot = new PersonalBot(settings, this.options);
    const appId = settings.config.appId;
    this.bots.set(appId, bot);
    bot.adapter.setInboundSink(async event => {
      if (!this.running || this.bots.get(appId) !== bot || !this.sink) return;
      if (botAppId(event.source) !== appId) throw new Error("Missing or mismatched Feishu bot identity");
      await this.sink(event);
    });
    return bot;
  }

  get(appId?: string): PersonalBot | undefined {
    if (appId !== undefined) return this.bots.get(appId);
    if (this.bots.size > 1) throw new Error("请选择飞书机器人");
    return this.bots.values().next().value;
  }

  streamForJob(job: AgentJob) {
    return this.bots.get(botAppId(job.source))?.adapter.responseStream;
  }

  setInboundSink(sink: InboundSink): void { this.sink = sink; }

  async handleOutbound(request: OutboundRequest): Promise<void> {
    const route = await this.options.store.getResponseRoute(request.response_route_id);
    const appId = route?.extra_data.bot_app_id;
    const bot = typeof appId === "string" && this.bots.get(appId);
    if (!route || route.platform !== this.platform || !bot) throw new Error("Feishu reply route has no configured bot");
    return bot.adapter.handleOutbound(request, route);
  }

  async health(): Promise<JsonObject> {
    const bots = await Promise.all([...this.bots.values()].map(bot => bot.health()));
    return { enabled: bots.length > 0, ready: bots.some(bot => bot.ready), running: this.running && bots.length > 0, bots };
  }

  async start(): Promise<void> {
    this.running = true;
    await Promise.all([...this.bots.values()].map(bot => bot.start()));
  }

  async stop(): Promise<void> {
    this.running = false;
    await Promise.all([...this.bots.values()].map(bot => bot.stop()));
  }

  /** Apply desktop credential edits without restarting agentcli or interrupting unchanged sockets. */
  configure(settings: readonly FeishuBotOptions[], retryAppId?: string): Promise<void> {
    this.validate(settings);
    const apply = async () => {
      if (!this.running) throw new Error("Feishu channel is stopped");
      const next = new Map(settings.map(item => [item.config.appId, item]));
      const stopping: Promise<void>[] = [];
      for (const [appId, bot] of this.bots) {
        if (next.get(appId)?.config.appSecret === bot.settings.config.appSecret) continue;
        this.bots.delete(appId);
        stopping.push(bot.stop());
      }
      await Promise.all(stopping);
      if (!this.running) return;
      const added = settings.filter(item => !this.bots.has(item.config.appId)).map(item => this.add(item));
      await Promise.all(added.map(bot => bot.start()));
      const retry = retryAppId ? this.bots.get(retryAppId) : undefined;
      if (this.running && retry && !added.includes(retry)) await retry.retry();
    };
    const task = this.pending.then(apply);
    this.pending = task.catch(() => undefined);
    return task;
  }
}
