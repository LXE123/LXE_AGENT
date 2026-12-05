import { Inbox } from "lucide-react";
import { Notice } from "../../shared/ui/notice";
import { EmptyState, LoadingState } from "../../shared/ui/feedback";
import type { ComponentProps } from "react";
import { queryError, useCommandsQuery, useCurrentModelQuery, useMcpServersQuery, useModelsQuery, useSkillsQuery, useToolsetsQuery } from "../../api/queries";
import { useMcpActions } from "../../api/mcp-actions";
import { usePageQueryStatus, type ReportPageQueryStatus } from "../../shared/use-page-query-status";
import { useUiText } from "../../shared/i18n";
import type { CapabilityView } from "../../shared/navigation";
import { WorkspaceView } from "../../shared/workspace-view";
import { ModelsView } from "../models/view";
import { SkillsCatalogView } from "../skills/user-view";
import { AddSkillMenu } from "../skills/add-menu";
import { ToolsView } from "../tools/view";
import { McpServicesView } from "../integrations/view";
import type { DetailTarget } from "../../shared/ui/detail-target";

type Props = Readonly<{
  view: CapabilityView | undefined;
  onViewChange: (view: CapabilityView) => void;
  dashboardRuntimeReady: boolean;
  reportPageQueryStatus: ReportPageQueryStatus;
  setError: (message: string) => void;
  onOpenDetail: (target: DetailTarget) => void;
  startSkillConversation: ComponentProps<typeof SkillsCatalogView>["onConversation"];
}>;

export function CapabilitiesPage({ view, onViewChange, dashboardRuntimeReady, setError, reportPageQueryStatus,
  onOpenDetail, startSkillConversation }: Props) {
  const t = useUiText();
  const modelsOpen = dashboardRuntimeReady && view === "models";
  const skillsOpen = dashboardRuntimeReady && view === "skills";
  const modelsQuery = useModelsQuery(modelsOpen);
  const currentModelQuery = useCurrentModelQuery(modelsOpen);
  const skillsQuery = useSkillsQuery(skillsOpen);
  const commandsQuery = useCommandsQuery(skillsOpen);
  const toolsetsQuery = useToolsetsQuery(dashboardRuntimeReady && view === "tools");
  const mcpServersQuery = useMcpServersQuery(dashboardRuntimeReady && view === "connections");
  const { toggleMcpServer, savingId: mcpSavingId } = useMcpActions(setError);
  const queries = {
    models: [modelsQuery, currentModelQuery],
    skills: [skillsQuery, commandsQuery],
    tools: [toolsetsQuery],
    connections: [mcpServersQuery],
  };
  usePageQueryStatus("capabilities", reportPageQueryStatus, view ? queries[view] : []);
  if (!view) return null;

  const capabilityItems: Array<{ id: CapabilityView; label: string }> = [
    { id: "skills", label: t.nav.skills },
    { id: "tools", label: t.nav.tools },
    { id: "connections", label: t.nav.connections },
    { id: "models", label: t.nav.models },
  ];

  return (
    <WorkspaceView
      activeView={view}
      items={capabilityItems}
      label={t.nav.capabilities}
      title={t.nav.capabilities}
      onSelect={onViewChange}
      actions={view === "skills" ? <AddSkillMenu disabled={!dashboardRuntimeReady}
        onAdd={() => startSkillConversation("create")} /> : undefined}
    >
      {view === "models" ? (
        !dashboardRuntimeReady ? <EmptyState icon={Inbox}>{t.conversation.unavailable}</EmptyState>
          : modelsQuery.isPending || currentModelQuery.isPending ? <LoadingState />
          : !modelsQuery.data || !currentModelQuery.data
            ? <Notice tone="danger">{t.common.errorPrefix(t.errors.api, queryError(modelsQuery.error || currentModelQuery.error))}</Notice>
            : <ModelsView
                models={modelsQuery.data.items}
                current={currentModelQuery.data}
              />
      ) : null}
      {view === "skills" ? (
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
      {view === "tools" ? (
        !dashboardRuntimeReady ? <EmptyState icon={Inbox}>{t.conversation.unavailable}</EmptyState>
          : toolsetsQuery.isPending ? <LoadingState />
          : toolsetsQuery.data
            ? <ToolsView toolsets={toolsetsQuery.data.items} onOpen={onOpenDetail} />
            : <Notice tone="danger">{t.common.errorPrefix(t.errors.api, queryError(toolsetsQuery.error))}</Notice>
      ) : null}
      {view === "connections" ? (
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
