import { answer, detail, meta, tool, user } from "../features/sessions/conversation-fixture";
import type { DesktopInputAssetSlot, DesktopSyntheticPerformerTask, LxeDesktopBridge, PermissionMode, SessionPayload, SkillTaskField } from "@lxe/desktop-protocol";

// Local example data, opt-in only. No files are read, written or revealed.
export function createWorkbenchDetailsFixture(calls: { operation: string; input?: unknown }[]) {
  let mode: "ready" | "empty" | "error" | "hold" = "ready";
  let revealError = false;
  let release: (() => void) | undefined;
  const version = (file_name: string, date = "2026-10-18") => ({ file_name, path: "/fixture/inputs/" + file_name, size_bytes: 482304, updated_at: date });
  const slots: DesktopInputAssetSlot[] = [
    { slot: "export_tax_master", display_name: "出口退税总表", used_by: ["采购汇总", "备货工作簿"], current: version("出口退税总表_2026-10.xlsx"), previous: version("出口退税总表_2026-09.xlsx", "2026-09-20") },
    { slot: "purchase_template", display_name: "采购订单模板", used_by: ["采购订单"], current: version("采购订单模板.xlsx"), previous: null },
    { slot: "shipping_template", display_name: "发货单模板", used_by: ["发货单"], current: version("shipment-template-for-international-orders-and-regional-warehouses-2026.xlsx"), previous: null },
    { slot: "product_catalog", display_name: "商品资料表", used_by: ["商品资料同步"], current: null, previous: null },
    { slot: "stock_parameters", display_name: "备货参数表", used_by: ["备货建议"], current: null, previous: null, current_error: "FileNotFoundError: /fixture/inputs/stock-parameters.xlsx" },
  ].map(slot => ({ ...slot, management: "command", manifest_revision: null, holds: "", directory: "/fixture/inputs/" + slot.slot }));
  return {
    controls: { mode(value: typeof mode) { mode = value; }, release() { mode = "ready"; release?.(); }, revealError(value: boolean) { revealError = value; } },
    desktop: {
      selectConversationFiles: async options => {
        calls.push({ operation: "selectFiles", input: options });
        return [{ attachment_id: "selected-invoice", name: "invoice.xlsx", media_type: "application/octet-stream", size_bytes: 512 }];
      },
      stageDroppedConversationFiles: async files => {
        calls.push({ operation: "dropFiles", input: files.map(file => file.name) });
        return files.map(file => ({ attachment_id: `drop-${file.name}`, name: file.name, media_type: file.type, size_bytes: file.size }));
      },
      discardConversationFiles: async ids => { calls.push({ operation: "discardFiles", input: ids }); },
      listInputAssets: async () => {
        calls.push({ operation: "assets.list" });
        if (mode === "hold") await new Promise<void>(resolve => { release = resolve; });
        if (mode === "error") throw new Error("PermissionError: fixture asset directory denied");
        return mode === "empty" ? [] : structuredClone(slots);
      },
      revealInputAssetSlot: async slot => {
        calls.push({ operation: "assets.reveal", input: slot });
        if (revealError) throw new Error("ENOENT: fixture asset folder missing");
      },
    } satisfies Partial<LxeDesktopBridge["desktop"]>,
  };
}

export function workbenchMediaTask(mode: "scan" | "running" | "apply"): DesktopSyntheticPerformerTask {
  const apply = mode === "apply";
  return { task_id: "task-handle", action: apply ? "apply" : "scan", state: mode === "running" ? "running" : "completed",
    stage: mode === "running" ? "scan" : "done", processed: mode === "running" ? 2 : apply ? 3 : 4, total: apply ? 3 : 4,
    current_file: "campaign/autumn-product-video.mp4", selection_id: "source-handle", recursive: false, error: "",
    counts: apply ? { tagged: 1, copied: 1, failed: 1 } : { needs_tag: 1, already_tagged: 1, unsupported: 1, failed: 1 },
    items: [
      { name: "cover.jpg", relative_path: "campaign/cover.jpg", media_type: "image", size_bytes: 482304, status: apply ? "tagged" : "needs_tag" },
      { name: "video.mp4", relative_path: "campaign/autumn-product-video.mp4", media_type: "video", size_bytes: 18253200, status: apply ? "copied" : "already_tagged" },
      ...(!apply ? [{ name: "sample.gif", relative_path: "campaign/sample.gif", media_type: "image" as const, size_bytes: 98042, status: "unsupported" as const }] : []),
      { name: "broken.png", relative_path: "campaign/broken.png", media_type: "image", size_bytes: 100, status: "failed", error: "ExifToolError: File format error — campaign/broken.png" },
    ],
  };
}

const fixtureStores = ["Amazon-XIUTAI-US", "Amazon-YYH-US", "Amazon-YRZ-US", "Amazon-HSP-US", "Amazon-LEIXIUER-US", "Amazon-Yunjian-US", "Amazon-Liansheng-US"];
const fixtureSites = [["US", "美国"], ["CA", "加拿大"], ["SA", "沙特阿拉伯"], ["AE", "阿联酋"], ["UK", "英国"], ["DE", "德国"], ["AU", "澳大利亚"], ["JP", "日本"]];

/** A team skill whose `agents/lxe.yaml` declares one task, as `skills.list` returns it after validation. */
export const fixtureTaskSkill = {
  name: "amazon-fba-capacity-report", type: "default", description: "FBA capacity", location: "/fixture/skills/amazon-fba-capacity-report/SKILL.md",
  references: [], source: "user",
  tasks: [{
    id: "capacity-report", title: "FBA 库容报告", summary: "选好店铺和站点，后台采集库容截图，生成 Excel。", icon: "warehouse", full_access: "offer",
    fields: [
      { id: "stores", label: "店铺", type: "multi-choice", required: true, options: fixtureStores.map(value => ({ value, label: value })) },
      { id: "sites", label: "站点", type: "multi-choice", required: true, default: fixtureSites.map(([value]) => value),
        options: fixtureSites.map(([value, label]) => ({ value, label })) },
      { id: "delivery_no", label: "SP 单号", type: "text", required: false, multiple: true, pattern: "^SP\\d+$", placeholder: "SP2600123456" },
    ],
  }],
};

/** Skill task runs in memory: the session and its delivered files exist only in this fixture. */
export function createSkillTaskFixture(calls: { operation: string; input?: unknown }[]) {
  let phase: "queued" | "running" | "completed" | "cancelled" = "running";
  let extraFields: SkillTaskField[] = [];
  let extraSkills: unknown[] = [];
  let sendError = "";
  const permissionErrors = new Map<PermissionMode, string>();
  const sessions: Pick<SessionPayload, "session_id" | "workspace_id" | "blank" | "permission_mode">[] = [];
  let heldTurn: string | undefined;
  const pendingOutcomes: ((error?: string) => void)[] = [];
  // Each send makes a new turn; turns sent before the newest one have already completed.
  let sent = 0, newest = "";
  const deleted = new Set<string>();
  const turn = (prefix: string) => (newest = `${prefix}-${++sent}`);
  const turnPhase = (id: unknown) => !newest || id === newest ? phase : "completed";
  const delivered = (turnId: string) => detail([
    user("input", "task", {turn_id:turnId, display_group_id:"g1"}), tool("send","send_files",{}, {turn_id:turnId,display_group_id:"g2"}),
    answer("reply","两个店铺都已完成，**没有**使用率超过 90% 的站点。",{turn_id:turnId,display_group_id:"g3"}),
  ], [meta(turnId, {artifacts:[
      { artifact_id: `${turnId}-a1`, turn_id: turnId, tool_call_id: "send", name: "Amazon-XIUTAI-US-库容截图-20261118.xlsx" },
      { artifact_id: `${turnId}-a2`, turn_id: turnId, tool_call_id: "send", name: "Amazon-YYH-US-库容截图-20261118.xlsx" },
    ]})]);
  return {
    controls: {
      phase(value: typeof phase) { phase = value; },
      deleteSession(id: string) { deleted.add(id); },
      extraFields(fields: SkillTaskField[]) { extraFields = fields; },
      dateFields() {
        extraFields = [
          { id: "ship_date", label: "Ship date", type: "date", required: false,
            min: "2026-12-01", max: "2026-12-31", default: "2026-12-08" },
          { id: "period", label: "Period", type: "date-range", required: true,
            min: "2026-12-01", max: "2026-12-31", max_days: 3 },
        ];
      },
      /** More installed skills with tasks, listed after the fixture skill on the next `skills.list`. */
      extraSkills(skills: unknown[]) { extraSkills = skills; },
      sendError(message: string) { sendError = message; },
      permissionError(mode: PermissionMode, message: string) { permissionErrors.set(mode, message); },
      holdOutcomes(turnId: string) { heldTurn = turnId; },
      releaseOutcome(error?: string) {
        const release = pendingOutcomes.shift();
        if (!release) throw new Error("No pending outcome");
        release(error);
        if (!pendingOutcomes.length) heldTurn = undefined;
      },
    },
    rpc(call: { operation: string; input: Record<string, unknown> }): unknown {
      if (call.operation === "skills.list") {
        const tasks = fixtureTaskSkill.tasks.map(task => ({ ...task, fields: [...task.fields, ...extraFields] }));
        return { items: [{ ...fixtureTaskSkill, tasks }, ...extraSkills], total: 1 + extraSkills.length };
      }
      if (call.operation === "sessions.send" && sendError) throw new Error(sendError);
      if (call.operation === "sessions.send" && !call.input.session_id) return { session_id: "task-session", turn_id: turn("task-turn"), message_id: "task-message", created: true, state: "queued" };
      if (call.operation === "workspaces.register") return { workspace_id: "task-workspace", directory: call.input.directory, display_name: null, created_at: 1, session_count: 0, last_active_at: 1 };
      if (call.operation === "sessions.create" && call.input.workspace_id === "task-workspace") {
        const workspace_id = call.input.workspace_id;
        const blank = sessions.find(row => row.workspace_id === workspace_id && row.blank);
        if (blank) return { ...blank };
        const session = { session_id: `task-full-session-${sessions.length + 1}`, workspace_id, blank: true, permission_mode: "workspace-write" as const };
        sessions.push(session);
        return { ...session };
      }
      const session = sessions.find(row => row.session_id === call.input.session_id);
      if (call.operation === "sessions.permission.set" && session) {
        const mode = call.input.permission_mode as PermissionMode;
        const error = permissionErrors.get(mode);
        if (error) throw new Error(error);
        session.permission_mode = mode;
        return { session_id: session.session_id, permission_mode: mode };
      }
      if (call.operation === "sessions.send" && session) {
        session.blank = false;
        return { session_id: session.session_id, turn_id: turn("task-full-turn"), message_id: "task-full-message", created: false, state: "queued" };
      }
      // The same message the runtime gives once a conversation is deleted.
      if (call.operation === "sessions.detail" && deleted.has(String(call.input.session_id))) throw new Error("session not found");
      if (call.operation === "sessions.detail" && String(call.input.session_id).startsWith("task-")) {
        const directory = "/fixture/default";
        const turnId = typeof call.input.message_turn_id === "string" ? call.input.message_turn_id : "";
        const page = { ...(turnId && turnPhase(turnId) !== "cancelled" ? delivered(turnId) : detail()), session: { session_id: call.input.session_id, title: "Task", permission_mode: "workspace-write", workspace_id: "task-workspace", ...session, workspace: { directory, worktree: directory } } };
        if (turnId === heldTurn) return new Promise((resolve, reject) => {
          pendingOutcomes.push(error => error ? reject(new Error(error)) : resolve(page));
        });
        return page;
      }
      if (call.operation === "sessions.turn.lookup") return { state: turnPhase(call.input.turn_id) };
      if (call.operation === "sessions.stop") {
        // Same rule as the Gateway: a turn id only matches the turn that is executing.
        if (call.input.turn_id && phase !== "running") throw new Error("This task is no longer active; its question cannot stop another task");
        phase = "cancelled";
        return { session_id: call.input.session_id, stopped_turn_id: call.input.turn_id ?? null, cleared: 1 };
      }
      if (call.operation === "sessions.questions" || call.operation === "sessions.approvals") return { items: [] };
      return undefined;
    },
    file(call: { operation: string; input: any }): unknown {
      if (call.operation === "applications" && call.input.ref?.kind === "artifact") return { ok: true, value: [] };
      return undefined;
    },
  };
}
