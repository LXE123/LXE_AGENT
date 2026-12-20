import { tool } from "./conversation-fixture";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { UnifiedConversationRow } from "../../../src/features/sessions/view";
import { conversationItemRow, conversationRows, type ConversationRow } from "../../../src/features/sessions/presentation";
import { ConversationWindow } from "../../../src/features/sessions/virtual-window";
import type { SessionDetailPayload, ToolStep } from "../../../src/api/payloads";
import "../../../src/styles.css";

function Fixture() {
  const [rows, setRows] = useState<ConversationRow[]>([]);
  const [session, setSession] = useState("image-fixture");
  const [expanded, setExpanded] = useState(new Map<string, boolean>());
  Object.assign(window, {
    fixtureLive: (steps: ToolStep[]) => setRows(steps.map(step => conversationItemRow(tool(step.id,step.name,step,{turn_id:"image-turn"})))),
    fixtureHistory: (page: SessionDetailPayload) => setRows(conversationRows(page, [], [])),
    fixtureSession: setSession,
  });
  const noop = async () => {};
  return <main style={{ display: "flex", flexDirection: "column", height: "100vh", paddingBlock: 60 }}>
    <ConversationWindow key={session} sessionId={session} rows={rows} hasOlder={false} hasNewer={false}
      loadOlder={noop} loadNewer={noop} jumpToLatest={noop} onVisibleGroups={noop} pageError=""
      renderRow={row => <UnifiedConversationRow row={row} expanded={expanded.get(row.id) ?? false}
        onToggle={id => setExpanded(old => new Map(old).set(id, !old.get(id)))}
        onOpenFile={noop} onRevealFile={noop} onOpenAttachment={noop} attachmentSessionId={session} />} />
  </main>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient()}><Fixture /></QueryClientProvider>);
