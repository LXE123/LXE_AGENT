import { tool } from "./conversation-fixture";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { UnifiedConversationRow } from "../../../src/features/sessions/view";
import { conversationItemRow, conversationRows, type ConversationRow } from "../../../src/features/sessions/presentation";
import { groupImageViewRows } from "../../../src/features/sessions/image-view-groups";
import type { SessionDetailPayload, ToolStep } from "../../../src/api/payloads";
import "../../../src/styles.css";

function Fixture() {
  const [rows, setRows] = useState<ConversationRow[]>([]);
  const [session, setSession] = useState("image-fixture");
  Object.assign(window, {
    fixtureLive: (steps: ToolStep[]) => setRows(steps.map(step => conversationItemRow(tool(step.id,step.name,step,{turn_id:"image-turn"})))),
    fixtureHistory: (page: SessionDetailPayload) => setRows(conversationRows(page, [], [])),
    fixtureSession: setSession,
  });
  const noop = async () => {};
  return <main className="conversation-feed" style={{ paddingTop: 60 }}>{groupImageViewRows(rows).map(row =>
    <UnifiedConversationRow key={row.id} row={row} expanded={false} onToggle={() => {}}
      onOpenFile={noop} onRevealFile={noop} onOpenAttachment={noop} attachmentSessionId={session} />)}</main>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient()}><Fixture /></QueryClientProvider>);
