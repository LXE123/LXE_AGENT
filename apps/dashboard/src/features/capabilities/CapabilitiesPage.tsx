import { Inbox } from "lucide-react";
import { Notice } from "../../shared/ui/notice";
import { EmptyState, LoadingState } from "../../shared/ui/feedback";
import type { ComponentProps } from "react";
import type { DashboardRpcResult } from "@lxe/desktop-protocol";
import { queryError } from "../../api/queries";
import { useUiText } from "../../shared/i18n";
import type { CapabilityView } from "../../shared/navigation";
import { WorkspaceView } from "../../shared/workspace-view";
import { ModelsView } from "../models/view";
import { SkillsCatalogView } from "../skills/user-view";
import { AddSkillMenu } from "../skills/add-menu";
import { ToolsView } from "../tools/view";
import { McpServicesView } from "../integrations/view";
import type { DetailTarget } from "../../shared/ui/detail-target";

type QueryView<T> = Readonly<{ data: T | undefined; isPending: boolean; error: unknown }>;
type Props = Readonly<{
  capabilityView: CapabilityView;
  openCapabilityView: (view: CapabilityView) => void;
  dashboardRuntimeReady: boolean;
  modelsQuery: QueryView<DashboardRpcResult<"models.list">>;
  currentModelQuery: QueryView<DashboardRpcResult<"models.current">>;
  skillsQuery: QueryView<DashboardRpcResult<"skills.list">>;
  commandsQuery: QueryView<DashboardRpcResult<"commands.list">>;
  toolsetsQuery: QueryView<DashboardRpcResult<"toolsets.list">>;
  mcpServersQuery: QueryView<DashboardRpcResult<"mcp.servers.list">>;
  onOpenDetail: (target: DetailTarget) => void;
  startSkillConversation: ComponentProps<typeof SkillsCatalogView>["onConversation"];
  mcpSavingId: ComponentProps<typeof McpServicesView>["mcpSavingId"];
  toggleMcpServer: ComponentProps<typeof McpServicesView>["onToggleMcpServer"];
}>;

export function CapabilitiesPage({ capabilityView, openCapabilityView, dashboardRuntimeReady,
  modelsQuery, currentModelQuery, skillsQuery, commandsQuery, toolsetsQuery, mcpServersQuery,
  onOpenDetail, startSkillConversation, mcpSavingId, toggleMcpServer }: Props) {
  const t = useUiText();
  const capabilityItems: Array<{ id: CapabilityView; label: string }> = [
    { id: "skills", label: t.nav.skills },
    { id: "tools", label: t.nav.tools },
    { id: "connections", label: t.nav.connections },
    { id: "models", label: t.nav.models },
  ];

  return (
    <WorkspaceView
      activeView={capabilityView}
      items={capabilityItems}
      label={t.nav.capabilities}
      title={t.nav.capabilities}
      onSelect={openCapabilityView}
      actions={capabilityView === "skills" ? <AddSkillMenu disabled={!dashboardRuntimeReady}
        onAdd={() => startSkillConversation("create")} /> : undefined}
    >
      {capabilityView === "models" ? (
        !dashboardRuntimeReady ? <EmptyState icon={Inbox}>{t.conversation.unavailable}</EmptyState>
          : modelsQuery.isPending || currentModelQuery.isPending ? <LoadingState />
          : !modelsQuery.data || !currentModelQuery.data
            ? <Notice tone="danger">{t.common.errorPrefix(t.errors.api, queryError(modelsQuery.error || currentModelQuery.error))}</Notice>
            : <ModelsView
                models={modelsQuery.data.items}
                current={currentModelQuery.data}
              />
      ) : null}
      {capabilityView === "skills" ? (
        !dashboardRuntimeReady ? <EmptyState icon={Inbox}>{t.conversation.unavailable}</EmptyState>
          : skillsQuery.isPending || commandsQuery.isPending ? <LoadingState />
          : skillsQuery.data && commandsQuery.data
            ? <SkillsCatalogView
                skills={skillsQuery.data.items}
                commands={commandsQuery.data.items}
                onOpen={onOpenDetail}
                onConversation={startSkillConversation}
              />
            : <Notice tone="danger">{t.common.errorPrefix(t.errors.api, queryError(skillsQuery.error || commandsQuery.error))}</Notice>
      ) : null}
      {capabilityView === "tools" ? (
        !dashboardRuntimeReady ? <EmptyState icon={Inbox}>{t.conversation.unavailable}</EmptyState>
          : toolsetsQuery.isPending ? <LoadingState />
          : toolsetsQuery.data
            ? <ToolsView toolsets={toolsetsQuery.data.items} onOpen={onOpenDetail} />
            : <Notice tone="danger">{t.common.errorPrefix(t.errors.api, queryError(toolsetsQuery.error))}</Notice>
      ) : null}
      {capabilityView === "connections" ? (
        !dashboardRuntimeReady ? <EmptyState icon={Inbox}>{t.conversation.unavailable}</EmptyState>
          : mcpServersQuery.isPending ? <LoadingState />
          : <McpServicesView
              mcpError={!mcpServersQuery.data ? queryError(mcpServersQuery.error) : ""}
              mcpSavingId={mcpSavingId}
              mcpServers={mcpServersQuery.data?.items ?? []}
              onToggleMcpServer={toggleMcpServer}
            />
      ) : null}
    </WorkspaceView>
  );
}
