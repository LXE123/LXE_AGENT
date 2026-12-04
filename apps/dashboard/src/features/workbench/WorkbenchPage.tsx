import type { ComponentProps } from "react";
import { useUiText } from "../../shared/i18n";
import { parseWorkbenchTaskView, workbenchParent, type WorkbenchView } from "../../shared/navigation";
import { AmazonV2SettingsWorkbench } from "./amazon-v2-settings-view";
import { SkillTaskWorkbench } from "./skill-task-view";
import { WorkbenchIndex } from "./index-view";
import { InputAssetsWorkbench, type useInputAssetSlots } from "./input-assets-view";
import { SyntheticPerformerWorkbench } from "./view";

type Props = {
  workbenchView: WorkbenchView;
  openWorkbenchView: (view: WorkbenchView) => void;
  ready: boolean;
  assetSlots: ReturnType<typeof useInputAssetSlots>;
  defaultDirectory: string;
  onOpenSession: ComponentProps<typeof SkillTaskWorkbench>["onOpenSession"];
  onOpenTeamSkills: () => void;
};

export function WorkbenchPage({ workbenchView, openWorkbenchView, ready, assetSlots,
  defaultDirectory, onOpenSession, onOpenTeamSkills }: Props) {
  const t = useUiText();
  const onBack = () => openWorkbenchView(workbenchParent(workbenchView));

  switch (workbenchView) {
    case "tasks":
    case "tools": {
      const { slots } = assetSlots;
      const assetStatus = slots ? t.inputAssets.slotSummary(slots.filter(slot => slot.current !== null).length, slots.length) : "";
      return <WorkbenchIndex view={workbenchView} ready={ready} assetStatus={assetStatus}
        onOpen={openWorkbenchView} onOpenTeamSkills={onOpenTeamSkills} syntheticPerformerStatus="" />;
    }
    case "synthetic-performer":
      return <SyntheticPerformerWorkbench onBack={onBack} />;
    case "amazon-v2-settings":
      return <AmazonV2SettingsWorkbench onBack={onBack} />;
    case "input-assets":
      return <InputAssetsWorkbench {...assetSlots} onBack={onBack} />;
  }

  const task = parseWorkbenchTaskView(workbenchView);
  return task ? <SkillTaskWorkbench
    key={workbenchView}
    skillName={task.skill}
    taskId={task.task}
    ready={ready}
    defaultDirectory={defaultDirectory}
    onBack={onBack}
    onOpenSession={onOpenSession}
    onInstallSkill={onOpenTeamSkills}
  /> : null;
}
