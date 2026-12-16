import { accessSync, constants } from "node:fs";
import { AutomationClock, AutomationService, AutomationBlockedError, AutomationTargetMissingError, type DirectGatewayComposition, type ProcessAgentRuntime, type AutomationStore } from "@lxe/gateway/desktop";
import type { AutomationDefinition, AutomationOperation, DashboardRpcCall, AutomationRun, AutomationRunView } from "@lxe/desktop-protocol";
import { schedulerHostMcp } from "./scheduler-mcp";
import type { DesktopHostMcp } from "./host-mcp";

export class DesktopAutomations {
  readonly service: AutomationService;
  readonly hostMcp: DesktopHostMcp;
  constructor(private readonly options: {
    store: AutomationStore; composition: DirectGatewayComposition; runtime: ProcessAgentRuntime;
    timeWorker?: string; changed(): void; onError(error: unknown): void;
  }) {
    this.service = new AutomationService({ clock: new AutomationClock({ workerPath: options.timeWorker }), store: options.store, changed: options.changed, onError: options.onError,
      generateName: async definition => (await options.runtime.dashboardCall({ operation: "titles.generate", input: {
        text: definition.prompt, ...(definition.target.mode === "reuse" ? { session_id: definition.target.session_id }
          : definition.target.model ? { model: definition.target.model } : {}),
      } })).title,
      execution: {
        ready: () => options.runtime.isReady,
        validate: definition => this.validateTarget(definition),
        blockReason: async task => {
          await this.validateTarget(task);
          if (task.target.mode === "new") return null;
          if (options.composition.parts.scheduler.hasInflightWork(task.target.session_id)) return "会话正在使用中，稍后再试";
          const status = await options.composition.parts.sessionStatus!.list([task.target.session_id]);
          const current = status.items[0];
          if (current?.error) throw new Error(current.error);
          if (["queued", "running", "stopping", "unknown"].includes(current?.state ?? "unknown")) return "会话尚未空闲或执行状态待确认";
          const [questions, approvals] = await Promise.all([
            options.runtime.dashboardCall({ operation: "sessions.questions", input: {} }),
            options.runtime.dashboardCall({ operation: "sessions.approvals", input: {} }),
          ]);
          const sessionId = task.target.session_id;
          return questions.items.some(item => item.session_id === sessionId) ? "会话正在等待用户回答"
            : approvals.items.some(item => item.session_id === sessionId) ? "会话正在等待审批" : null;
        },
        submit: (run, assertCurrent) => this.submit(run, assertCurrent),
        observe: run => this.observe(run),
      } });
    this.hostMcp = schedulerHostMcp(this, options.runtime, options.store.setting("desktop_mcp_enabled") !== "0");
  }
  private async validateTarget(definition: AutomationDefinition): Promise<void> {
    if (definition.target.mode === "reuse") {
      let result;
      try { result = await this.options.runtime.dashboardCall({ operation: "sessions.detail", input: { session_id: definition.target.session_id, message_limit: 1 } }); }
      catch (error) {
        if (error && typeof error === "object" && "code" in error && error.code === "not_found") throw new AutomationTargetMissingError("绑定的会话已不存在");
        throw error;
      }
      if (result.session.source_summary.platform !== "desktop") throw new Error("定时任务只能绑定桌面对话");
      if (this.options.composition.parts.scheduler.isSessionDeletionFenced(definition.target.session_id)) throw new AutomationBlockedError("会话正在删除");
    } else {
      const workspaces = await this.options.runtime.dashboardCall({ operation: "sessions.workspaces", input: {} });
      const id = definition.target.workspace_id;
      const workspace = workspaces.items.find(item => item.workspace_id === id);
      if (!workspace) throw new AutomationTargetMissingError("任务工作区已不存在");
      accessSync(workspace.directory, constants.R_OK | constants.W_OK | constants.X_OK);
      let levels: string[] | undefined;
      if (definition.target.model) {
        const selected = definition.target.model;
        const models = await this.options.runtime.dashboardCall({ operation: "models.list", input: {} });
        const provider = models.items.find(item => item.provider === selected.provider && item.credential_source === selected.credential_source);
        if (!provider?.selectable || !provider.model_options.some(item => item.model === selected.model)) throw new Error("任务指定的模型不可用，请编辑任务选择可用模型");
        levels = provider.model_options.find(item => item.model === selected.model)!.thinking_levels;
      }
      if (definition.target.effort !== undefined) {
        levels ??= (await this.options.runtime.dashboardCall({ operation: "models.current", input: {} })).thinking_levels;
        if (!levels.includes(definition.target.effort)) throw new Error("任务指定的思考强度不受当前模型支持，请重新选择");
      }
    }
  }
  private async submit(run: AutomationRun, assertCurrent: () => void): Promise<void> {
    const target = run.definition.target;
    let directory: string | undefined;
    if (target.mode === "new") {
      const { items } = await this.options.runtime.dashboardCall({ operation: "sessions.workspaces", input: {} });
      directory = items.find(item => item.workspace_id === target.workspace_id)?.directory;
      if (!directory) throw new AutomationBlockedError("工作区已不存在");
    }
    assertCurrent();
    await this.options.composition.parts.conversations.send({
      ...(target.mode === "reuse" ? { session_id: run.session_id } : { directory: directory! }),
      text: `[定时任务：${run.definition.name}]\n\n${run.definition.prompt}`,
      client_message_id: `automation:${run.id}`,
    }, { id: run.automation_id, session_id: run.session_id, turn_id: run.turn_id, fresh: target.mode === "new", assertCurrent,
      ...(target.mode === "new" && (target.permission_mode || target.model || target.effort !== undefined) ? { prepareSession: async () => {
        if (target.permission_mode) await this.options.runtime.dashboardCall({ operation: "sessions.permission.set", input: { session_id: run.session_id, permission_mode: target.permission_mode } });
        if (target.model) await this.options.runtime.dashboardCall({ operation: "models.update", input: { ...target.model, session_id: run.session_id, remember_default: false } });
        if (target.effort !== undefined) await this.options.runtime.dashboardCall({ operation: "models.thinking.update", input: { level: target.effort, session_id: run.session_id, remember_default: false } });
      } } : {}),
    });
    await this.options.composition.parts.sessionStatus?.flush();
  }
  private async observe(run: AutomationRun): Promise<AutomationRunView["execution_state"] | "missing"> {
    const live = this.options.composition.parts.scheduler.runStatuses().find(item => item.session_id === run.session_id && item.turn_id === run.turn_id);
    const state = live?.state ?? (await this.options.runtime.dashboardCall({ operation: "sessions.turn.lookup", input: { session_id: run.session_id, turn_id: run.turn_id } })).state;
    if (state !== "running") return state;
    const [questions, approvals] = await Promise.all([
      this.options.runtime.dashboardCall({ operation: "sessions.questions", input: {} }),
      this.options.runtime.dashboardCall({ operation: "sessions.approvals", input: {} }),
    ]);
    return questions.items.some(item => item.session_id === run.session_id) ? "waiting_input"
      : approvals.items.some(item => item.session_id === run.session_id) ? "waiting_approval" : state;
  }
  async call(call: DashboardRpcCall<AutomationOperation>, assertCurrent?: () => void): Promise<unknown> {
    assertCurrent?.();
    switch (call.operation) {
      case "automations.list": return { items: this.service.list() };
      case "automations.save": return this.service.save(call.input, assertCurrent);
      case "automations.status": return this.service.setStatus(call.input.id, call.input.version, call.input.status, assertCurrent);
      case "automations.delete": this.service.delete(call.input.id, call.input.version); return { deleted: true };
      case "automations.run": return this.service.runNow(call.input.id, assertCurrent);
      case "automations.runs": return { items: await this.service.runs(call.input.id, call.input.limit) };
      case "automations.preview": return this.service.preview(call.input.definition);
      case "automations.editing": this.service.setEditing(call.input.session_id, call.input.editing); return { accepted: true };
    }
  }
}
