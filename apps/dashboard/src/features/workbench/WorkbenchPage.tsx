import type { ComponentProps } from "react";
import { useUiText } from "../../shared/i18n";
import { FBA_LOGISTICS_TASK_VIEW, parseWorkbenchTaskView, workbenchParent, type Navigate, type WorkbenchView } from "../../shared/navigation";
import { AmazonV2SettingsWorkbench } from "./amazon-v2-settings-view";
import { FbaLogisticsWorkbench } from "./fba-logistics-view";
import { SkillTaskWorkbench } from "./skill-task-view";
import { WorkbenchIndex } from "./index-view";
import { InputAssetsWorkbench, type useInputAssetSlots } from "./input-assets-view";
import { SyntheticPerformerWorkbench } from "./view";

type Props = {
  view: WorkbenchView;
  navigate: Navigate;
  ready: boolean;
  assetSlots: ReturnType<typeof useInputAssetSlots>;
  defaultDirectory: string;
  onOpenSession: ComponentProps<typeof SkillTaskWorkbench>["onOpenSession"];
};

export function WorkbenchPage({ view, navigate, ready, assetSlots,
  defaultDirectory, onOpenSession }: Props) {
  const t = useUiText();
  const onBack = () => navigate("workbench", workbenchParent(view));

  switch (view) {
    case "tasks":
    case "tools": {
      const { slots } = assetSlots;
      const assetStatus = slots ? t.inputAssets.slotSummary(slots.filter(slot => slot.current !== null).length, slots.length) : "";
      return <WorkbenchIndex view={view} ready={ready} assetStatus={assetStatus}
        onOpen={next => navigate("workbench", next)} onOpenTeamSkills={() => navigate("team-skills")} syntheticPerformerStatus="" />;
    }
    case "synthetic-performer":
      return <SyntheticPerformerWorkbench onBack={onBack} />;
    case FBA_LOGISTICS_TASK_VIEW:
      return <FbaLogisticsWorkbench ready={ready} defaultDirectory={defaultDirectory} onBack={onBack} onOpenSession={onOpenSession}
        onInstallSkill={() => navigate("team-skills")} />;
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
    defaultDirectory={defaultDirectory}
    onBack={onBack}
    onOpenSession={onOpenSession}
    onInstallSkill={() => navigate("team-skills")}
  /> : null;
}
