import { useRef, useState } from "react";
import { LanguageSwitch } from "../../src/shared/ui/language-switch";
import { SettingsActions, SectionSaveButton } from "../../src/desktop/settings-section-form";
import { DesktopAppearancePanel } from "../../src/desktop/appearance-panel";
import type { DashboardFontSize, DashboardTheme } from "../../src/shared/appearance";
import { settingsSaveAction } from "../../src/desktop/settings-input";
import { desktopSettingsForm, type DesktopSettingsSection } from "../../src/desktop/settings-model";
import { DesktopSettingsNavigation } from "../../src/desktop/settings-navigation";
import { DesktopSectionHeading } from "../../src/desktop/settings-section-heading";
import { ModelsView } from "../../src/features/models/view";
import { UsageChartSection } from "../../src/features/stats/UsageDailyChart";
import { fillDailyRange } from "../../src/features/stats/usage-chart-model";
import { TaskField } from "../../src/features/workbench/skill-task-field";
import { I18nContext, UI_TEXT, useUiText, type Language } from "../../src/shared/i18n";
import { SegmentedControl, Switch } from "../../src/shared/ui/choice";
import { cloudState, setupState } from "../desktop/settings-fixture-data";
import { sourceFixtureModels } from "../features/models/source-fixtures";
import "../../src/features/stats/activity.css";
import "../../src/features/workbench/detail-theme.css";
import "../../src/features/workbench/skill-task.css";

const setup = setupState();
const baseline = desktopSettingsForm(setup);
const cloud = cloudState();
const models = sourceFixtureModels().filter(row => row.provider === "deepseek");
const current = models.find(row => row.credential_source === "cloud")!;
const daily = fillDailyRange([], 7, "2026-01-07").map((row, index) => ({ ...row, turns: [4, 7, 2, 0, 5, 8, 6][index]! }));

function SettingsSample() {
  const [language, setLanguage] = useState<Language>("zh");
  const [theme, setTheme] = useState<DashboardTheme>("system");
  const [fontSize, setFontSize] = useState<DashboardFontSize>("standard");
  const [section, setSection] = useState<DesktopSettingsSection>("general");
  const [dirty, setDirty] = useState(true);
  const [credentialBusy, setBusy] = useState(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const form = dirty ? { ...baseline, workspaceRoot: "/draft" } : baseline;
  const saveAction = settingsSaveAction({ section: "general", baseline, form, pending: credentialBusy ? "credential" : null });
  const text = UI_TEXT[language];
  // Exercise a translation that cannot fit the rail, without changing production copy.
  const sectionTitles = { ...text.desktop.sectionTitles,
    general: language === "zh" ? "通用设置与默认工作区文件夹" : "General settings and default workspace folder" };
  return <I18nContext.Provider value={{ ...text, desktop: { ...text.desktop, sectionTitles } }}>
    <div className="gallery-settings desktop-settings-modal desktop-settings-theme">
      <div className="desktop-settings-workspace">
        <DesktopSettingsNavigation activeSection={section} baseline={baseline} form={form} health={null}
          fontSize={fontSize} setup={setup} cloud={cloud} onSelect={setSection} />
        <div className="desktop-settings-content">
          {section === "appearance" ? <DesktopAppearancePanel headingRef={heading} theme={theme} onThemeChange={setTheme}
            fontSize={fontSize} onFontSizeChange={setFontSize} /> :
          <form className="desktop-settings-section" onSubmit={event => { event.preventDefault(); if (saveAction === "save") setDirty(false); }}>
            <DesktopSectionHeading title={sectionTitles[section]} headingRef={heading}
              description={language === "zh" ? "切换下面的状态，观察导航圆点和工作区保存按钮。" : "Check the navigation dot and Save button."} />
            {section === "general" && <div className="desktop-setting-row">
              <div className="desktop-setting-copy"><strong>{text.desktop.interfaceLanguage}</strong></div>
              <LanguageSwitch language={language} onLanguageChange={setLanguage} />
            </div>}
            <Switch checked={dirty} onChange={event => setDirty(event.target.checked)}>
              {language === "zh" ? "工作区有未保存的修改" : "Unsaved workspace changes"}
            </Switch>
            <Switch checked={credentialBusy} onChange={event => setBusy(event.target.checked)}>
              {language === "zh" ? "正在保存模型凭据" : "Saving model credentials"}
            </Switch>
            {section === "general" && saveAction !== "hidden" && (
              <SettingsActions onCancel={() => setDirty(false)}><SectionSaveButton action={saveAction} workspace /></SettingsActions>
            )}
          </form>}
        </div>
      </div>
    </div>
  </I18nContext.Provider>;
}

function TaskSample() {
  const copy = useUiText().skillTask;
  const [stores, setStores] = useState(["US"]);
  const [preview, setPreview] = useState(true);
  return <div className="workbench-theme">
    <div className="workbench-detail skill-task">
      <article className="workbench-settings-card skill-task-form">
        <TaskField copy={copy} today="" field={{ id: "stores", label: "店铺", type: "multi-choice", required: true,
          options: [{ value: "US", label: "美国站" }, { value: "DE", label: "德国站" }, { value: "UK", label: "英国站" }] }}
          value={stores} disabled={false} problem={stores.length ? undefined : { kind: "required" }}
          onChange={value => { if (Array.isArray(value)) setStores(value); }} />
        <TaskField copy={copy} today="" field={{ id: "preview", label: "只生成预览", type: "switch", required: false }}
          value={preview} disabled={false} problem={undefined} onChange={value => setPreview(value === true)} />
      </article>
    </div>
  </div>;
}

export function DashboardSample() {
  const [page, setPage] = useState<"settings" | "models" | "task" | "activity">("settings");
  const [mode, setMode] = useState<"bars" | "line">("bars");
  const { usage } = useUiText();
  const [metric, setMetric] = useState("turns");
  return <div className="gallery-dashboard">
    <SegmentedControl label="页面示例" size="sm" value={page} onChange={setPage}
      options={[{ value: "settings", label: "设置" }, { value: "models", label: "模型" },
        { value: "task", label: "技能任务" }, { value: "activity", label: "活动" }]} />
    {page === "settings" ? <SettingsSample />
      : page === "models" ? <ModelsView models={models} current={current} />
      : page === "task" ? <TaskSample />
      : <div className="activity-theme"><div className="workspace-view-content">
          <UsageChartSection data={{ daily, days: 7, start_day: daily[0]!.day, end_day: daily[6]!.day }}
            metrics={[{ value: "turns", label: usage.totalsTurns }]} selected={metric} onSelect={setMetric} mode={mode} onModeChange={setMode} />
        </div></div>}
  </div>;
}
