import { useState } from "react";
import type { SessionRunSummary } from "@lxe/protocol/session-status";
import type { SessionPayload } from "../../src/api/payloads";
import { SessionsIndex } from "../../src/features/sessions/SessionsIndex";
import { sessionWaitingStates } from "../../src/features/sessions/session-waiting";
import { Button } from "../../src/shared/ui/button";
import { SegmentedControl } from "../../src/shared/ui/choice";

const noAction = () => {};
function session(id: string, title: string, parent?: string): SessionPayload {
  return { session_id: id, title, permission_mode: "workspace-write", workspace_id: "cds-gallery",
    workspace: { directory: "/fixture/cds-gallery", worktree: "/fixture/cds-gallery" },
    pinned_at: 0, created_at: 1, last_active_at: 1, source: { platform: "desktop", ...(parent ? { fork: { session_id: parent } } : {}) }, source_summary: { platform: "desktop", chat_type: "p2p" },
    model: "fixture-model", reasoning_effort: "", model_config: {}, message_count: 0, tool_call_count: 0, input_tokens: 0, output_tokens: 0, api_call_count: 0 };
}

const examples = [
  { ...session("nav-default", "整理本周销售数据"), pinned_at: 1 },
  session("nav-selected", "检查多店铺的退货率和退款金额"),
  session("nav-approval", "导出各店铺本月退货明细并发送核对邮件", "nav-selected"),
  session("nav-answer", "先确认统计时间和需要排除的订单类型", "nav-approval"),
  session("nav-long", "汇总各仓库的库存记录，按商品销量生成下一季度的备货计划", "nav-selected"),
  session("nav-stop", "停止下载历史订单"),
  session("nav-error", "核对物流异常记录"),
];
const statuses = new Map<string, SessionRunSummary>(examples.map(({ session_id }) => [session_id, {
  session_id, version: 1,
  state: session_id === "nav-stop" ? "stopping" : session_id === "nav-error" ? "error"
    : session_id === "nav-default" ? "idle" : "running",
}]));
const waiting = sessionWaitingStates(
  [{ session_id: "nav-answer" }, { session_id: "nav-stop" }], [{ session_id: "nav-approval" }],
);

export function Navigation({ compact = false }: { compact?: boolean }) {
  const [selected, setSelected] = useState("nav-selected");
  const [items, setItems] = useState(() => compact ? examples.slice(0, 2) : examples);
  const [width, setWidth] = useState("narrow");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  return <div>
    {!compact && <div className="gallery-navigation-options">
      <SegmentedControl label="会话栏宽度" size="sm" value={width} onChange={setWidth}
        options={[{ value: "narrow", label: "窄栏", title: "260 px" }, { value: "auto", label: "自适应" }]} />
      <Button size="sm" variant="ghost" onClick={() => setSearchOpen(true)}>搜索会话</Button>
    </div>}
    <aside className="app-sidebar conversation-chrome-theme gallery-sidebar" aria-label="会话导航样本"
      data-width={compact ? undefined : width}>
      <div className="sidebar-session-section">
        <SessionsIndex embedded sessions={items.filter(item => item.title.includes(query.trim()))}
          query={query} searchOpen={searchOpen} statuses={statuses} waitingStates={waiting}
          initialLoading={false} loadingMore={false} error="" hasMore={false} loadMoreError=""
          selectedSessionId={selected} onQueryChange={setQuery} onSearchClose={() => { setSearchOpen(false); setQuery(""); }}
          onLoadMore={noAction} onNew={noAction} onOpen={item => setSelected(item.session_id)}
          onPin={async (item, pinned) => setItems(value => value.map(row => row.session_id === item.session_id ? { ...row, pinned_at: pinned ? 1 : 0 } : row))}
          onDelete={async item => setItems(value => value.filter(row => row.session_id !== item.session_id))} />
      </div>
    </aside>
  </div>;
}
