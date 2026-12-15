import { useLayoutEffect, useRef, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { DashboardRpcCall, DesktopConversationActivityPayload, LxeDesktopBridge, PermissionMode } from "@lxe/desktop-protocol";
import { ConversationComposer } from "../../src/features/sessions/view";
import { SelectionQuote } from "../../src/features/sessions/SelectionQuote";
import type { ComposerQuoteAction } from "../../src/features/sessions/composer-quotes";
import { composerMode } from "../../src/features/sessions/composer/composer-state";
import { Button } from "../../src/shared/ui/button";
import { SegmentedControl } from "../../src/shared/ui/choice";
import { Select } from "../../src/shared/ui/field";
import type { DashboardFontSize } from "../../src/shared/appearance";
import { modelOption, modelRow } from "../features/models/source-fixtures";

const scenarios = {
  idle: "空闲", running: "运行中", queued: "排队中", stopping: "停止中", question: "等待回答",
  approval: "等待审批", setup: "未配置模型", offline: "未就绪",
};
type Scenario = keyof typeof scenarios;
const summary = "上周共售出 1,248 件商品，比前一周增长 12%。周五销量最高，建议优先补齐热销商品的库存，再按店铺核对退货情况。";
const models = ["deepseek-v4-flash", "deepseek-v4-pro"].map(name =>
  modelRow("deepseek", "local", "DeepSeek", [modelOption(name, { supports_vision: true })]));
const chart = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120"><rect width="160" height="120" fill="#e6efff"/>' +
  '<path d="M14 87L36 73 58 78 80 48 102 22 124 45 146 38" fill="none" stroke="#2460bd" stroke-width="7" stroke-linejoin="round"/></svg>';

// Each sample has its own browsing context. Never forward a gallery action to the desktop.
function sampleBridge(change: (state: Scenario, notice: string) => void) {
  let permission: PermissionMode = "workspace-write";
  const images = new Map<string, string>();
  const stage = async (files: File[]) => files.map(file => {
    const attachment_id = crypto.randomUUID();
    if (file.type.startsWith("image/")) images.set(attachment_id, URL.createObjectURL(file));
    return { attachment_id, name: file.name, size_bytes: file.size, media_type: file.type || "application/octet-stream" };
  });
  const desktop = {
    selectConversationFiles: () => stage([new File([chart], "销量趋势.svg", { type: "image/svg+xml" }),
      new File(["商品,销量\n旅行杯,1248"], "商品销量.csv", { type: "text/csv" })]),
    stageDroppedConversationFiles: stage,
    stagePastedConversationFiles: stage,
    stagePastedConversationText: async (text, name) => (await stage([new File([text], name, { type: "text/plain" })]))[0]!,
    previewDraftConversationFile: async id => ({ data_url: images.get(id) ?? "" }),
    discardConversationFiles: async ids => {
      for (const id of ids) {
        const url = images.get(id);
        if (url) URL.revokeObjectURL(url);
        images.delete(id);
      }
    },
  } satisfies Partial<LxeDesktopBridge["desktop"]>;
  async function call(request: DashboardRpcCall) {
    switch (request.operation) {
      case "sessions.detail": return { session: { session_id: request.input.session_id, permission_mode: permission } };
      case "sessions.permission.set":
        permission = request.input.permission_mode;
        return { session_id: request.input.session_id, permission_mode: permission };
      case "sessions.answer":
        change("running", "已回答，继续整理周报");
        return { accepted: true, request_id: request.input.request_id };
      case "sessions.approval.decide":
        change("running", request.input.decision === "allow" ? "已允许写入" : "已拒绝写入");
        return { accepted: true, request_id: request.input.request_id };
      case "sessions.stop":
        change("idle", "任务已停止");
        return { stopped: true };
      case "skills.list": return { items: [{ name: "weekly-report", description: "整理销售周报", type: "default",
        references: [], location: "/skills/weekly-report/SKILL.md" }], total: 1 };
      case "sessions.files.candidates": return { items: [] };
      default: throw new Error("Unsupported gallery operation: " + request.operation);
    }
  }
  return { desktop, dashboard: { call } };
}

function activity(session_id: string, state: Scenario): DesktopConversationActivityPayload {
  const turn = { turn_id: "turn", message_id: "message", text: "整理销售周报", started_at: 1, user_persisted_at: 1, settled_at: 0 };
  return {
    session_id, latest: null,
    active: state === "running" || state === "stopping" ? { ...turn, state } : null,
    queued: state === "queued" ? [{ ...turn, state: "queued", started_at: 0 }] : [],
  };
}

export function ComposerSample({ theme }: { theme: string }) {
  const [client] = useState(() => new QueryClient());
  const [bridge] = useState(() => sampleBridge(change));
  const [state, setState] = useState<Scenario>("idle");
  const [notice, setNotice] = useState("");
  const [width, setWidth] = useState("auto");
  const [size, setSize] = useState<DashboardFontSize>("standard");
  const [model, setModel] = useState(models[0]!);
  const [level, setLevel] = useState("low");
  const quoteRef = useRef<ComposerQuoteAction>(null);
  const feed = useRef<HTMLDivElement>(null);
  const runtimeReady = state !== "offline";
  const setup = state === "setup";
  const editable = composerMode({ runtimeReady, hasQuestion: state === "question", hasApproval: state === "approval" }) === "compose";
  const [session] = useState(() => "gallery-" + theme + "-" + crypto.randomUUID());
  const request = { session_id: session, turn_id: "turn", request_id: session, tool_call_id: "task" };

  function change(next: Scenario, message = "") {
    setState(next);
    setNotice(message);
  }
  useLayoutEffect(() => {
    if (window.lxe) throw new Error("The composer sample needs an isolated gallery frame");
    window.lxe = bridge as unknown as LxeDesktopBridge;
    return () => { delete window.lxe; };
  }, [bridge]);
  useLayoutEffect(() => { document.documentElement.dataset.fontSize = size; }, [size]);

  return <QueryClientProvider client={client}>
    <div className="gallery-composer-options">
      <Select size="sm" aria-label="会话状态" value={state} onChange={event => change(event.target.value as Scenario)}>
        {Object.entries(scenarios).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </Select>
      <SegmentedControl label="输入框宽度" size="sm" value={width} onChange={setWidth}
        options={[{ value: "auto", label: "自适应" }, { value: "narrow", label: "窄栏", title: "300 px" }]} />
      <SegmentedControl<DashboardFontSize> label="字号" size="sm" value={size} onChange={setSize}
        options={[{ value: "small", label: "小" }, { value: "standard", label: "标准" }, { value: "large", label: "大" }]} />
    </div>
    <div className="gallery-composer" data-width={width}>
      <div className="conversation-feed gallery-composer-feed" ref={feed}>
        <div className="message-card role-assistant"><div className="message-markdown">{summary}</div></div>
        {editable && <SelectionQuote root={feed} quoteRef={quoteRef} />}
      </div>
      <div className="gallery-composer-actions">
        <Button id="quote-summary" variant="ghost" size="sm" disabled={!editable} onClick={() => quoteRef.current?.(summary)}>引用整段</Button>
        <span role="status">{notice}</span>
      </div>
      <ConversationComposer conversationKey={session} quoteRef={quoteRef} contextDetail={null} activity={activity(session, state)}
        question={state === "question" ? { ...request, questions: [{ id: "period", question: "周报需要汇总哪个时间段？",
          options: [{ label: "最近 7 天" }, { label: "本月截至今天" }] }] } : undefined}
        approvals={state === "approval" ? [{ ...request, tool: "write", target_mode: "workspace-write",
          justification: "保存本周的销售汇总表", arguments: { file_path: "销售周报.csv" },
          preview: { path: "销售周报.csv", content: "商品,销量\n旅行杯,1248" } }] : []}
        runtimeReady={runtimeReady} runtimeUnavailableMessage="Gateway 或 Agent 尚未就绪"
        currentModel={runtimeReady && !setup ? { ...model, thinking_state: { ...model.thinking_state, level } } : null}
        models={runtimeReady && !setup ? models : []} modelLoading={false} modelSaving={false} thinkingSaving={false}
        modelSetup={setup ? { signedIn: false, mediaKeysOnly: false, openSettings: () => change("idle", "已模拟配置模型") } : undefined}
        onModelChange={(_, name) => setModel(models.find(row => row.model === name)!)} onThinkingLevelChange={setLevel}
        onStop={async () => change("idle", "任务已停止")}
        onSend={async (_, files) => {
          await bridge.desktop.discardConversationFiles(files.map(file => file.attachment_id));
          change("running", "已模拟发送");
        }} />
    </div>
  </QueryClientProvider>;
}
