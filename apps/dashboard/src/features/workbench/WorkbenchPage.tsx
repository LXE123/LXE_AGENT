import type { DesktopCloudState } from "@lxe/desktop-protocol";
import { useRef, useState } from "react";
import { useUiText } from "../../shared/i18n";
import { parseWorkbenchTaskView, workbenchParent, type Navigate, type WorkbenchView } from "../../shared/navigation";
import { AmazonV2SettingsWorkbench } from "./amazon-v2-settings-view";
import { SkillTaskWorkbench } from "./skill-task-view";
import { WorkbenchIndex } from "./index-view";
import type { HomeWorkspace } from "./home";
import { InputAssetsWorkbench, type useInputAssetSlots } from "./input-assets-view";

type Props = {
  view: WorkbenchView | undefined;
  navigate: Navigate;
  ready: boolean;
  workspace: HomeWorkspace;
  cloud: DesktopCloudState;
  assetSlots: ReturnType<typeof useInputAssetSlots>;
};

export function WorkbenchPage({ view, navigate, ready, assetSlots, cloud, workspace }: Props) {
  const t = useUiText();
  // Remember the directory within this window, without retaining hidden tasks or subscriptions.
  const [query, setQuery] = useState("");
  const scrollPositions = useRef({ home: 0, tasks: 0, tools: 0 });
  if (!view) return null;
  const onBack = () => navigate("workbench", workbenchParent(view));

  switch (view) {
    case "home":
    case "tasks":
    case "tools": {
      const { slots } = assetSlots;
      const assetStatus = slots ? t.inputAssets.slotSummary(slots.filter(slot => slot.current !== null).length, slots.length) : "";
      return <WorkbenchIndex key={view} cloud={cloud} workspace={workspace} view={view} ready={ready} assetStatus={assetStatus}
        query={query} setQuery={setQuery} scrollPositions={scrollPositions}
        onOpen={next => navigate("workbench", next)} onOpenTeamSkills={destination => navigate("team-skills", destination)} />;
    }
    case "amazon-v2-settings":
      return <AmazonV2SettingsWorkbench onBack={onBack} />;
    case "input-assets":
      return <InputAssetsWorkbench {...assetSlots} onBack={onBack} />;
  }

  const task = parseWorkbenchTaskView(view);
  return task ? <SkillTaskWorkbench
    key={view}
    skillName={task.skill}
    taskId={task.task}
    ready={ready}
    defaultDirectory={workspace.sidebar.defaultDirectory}
    onBack={onBack}
    onOpenSession={workspace.actions.openSessionRun}
    onInstallSkill={() => navigate("team-skills")}
  /> : null;
}
