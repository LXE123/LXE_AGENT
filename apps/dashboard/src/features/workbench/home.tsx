import type { DesktopCloudState, SkillPayload, TeamDestination, TeamRecommendations } from "@lxe/desktop-protocol";
import { ArrowUpRight, ChevronRight, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useUiText } from "../../shared/i18n";
import { ICON } from "../../shared/icon-size";
import type { WorkbenchView } from "../../shared/navigation";
import { BrandFamily, BrandMark } from "../../shared/ui/brand-mark";
import { Button, IconButton } from "../../shared/ui/button";
import { SegmentedControl } from "../../shared/ui/choice";
import { EmptyState, LoadingState } from "../../shared/ui/feedback";
import { Select } from "../../shared/ui/field";
import { Notice } from "../../shared/ui/notice";
import type { SessionWorkspace } from "../sessions/use-session-workspace";
import { HomeFavorites } from "./home-favorites";
import { HomeRecent } from "./home-recent";
import { HomeScenes } from "./home-scenes";
import type { DirectoryTask, DirectoryTaskGroup } from "./task-directory";
import { PickArtwork, PickTrail } from "./pick-artwork";
import { propForPick } from "./pick-prop";
import { errorText } from "./skill-task-run";
import "./home.css";
import "./home-launcher.css";

export type HomeWorkspace = Pick<SessionWorkspace, "sidebar" | "actions">;
const emptySkills: SkillPayload[] = [];

type HomeProps = {
  cloud: DesktopCloudState;
  workspace: HomeWorkspace;
  groups: DirectoryTaskGroup[];
  shortcuts: DirectoryTask[];
  skills?: SkillPayload[];
  ready: boolean;
  error: unknown;
  onOpen: (view: WorkbenchView) => void;
  onOpenTeamSkills: (destination?: TeamDestination) => void;
};

export function WorkbenchHome(props: HomeProps) {
  const { cloud } = props;
  const context = cloud.device_context;
  const identity = JSON.stringify([cloud.auth_mode, context?.server_url, context?.device?.id ?? cloud.device_id]);
  // Drop previews immediately when the Agent's active principal or grants change.
  const access = JSON.stringify([cloud.device_id, cloud.account_expired, cloud.permission_status,
    cloud.permission_version, cloud.auth_mode, context?.device?.id, context?.pending_device?.id, context?.server_capabilities]);
  return <HomeContents key={identity + access} {...props} identity={identity} />;
}

function letterAt(index: number, count: number) {
  if (count === 1) return "x";
  return index === 0 ? "l" : index === count - 1 ? "e" : "x";
}

function HomeContents({ identity, workspace, onOpenTeamSkills: open, ...props }: HomeProps & { identity: string }) {
  const insert = workspace.actions.startPromptConversation;
  const skills = props.skills ?? emptySkills;
  const { home: copy, openTeamSkills } = useUiText().workbenchIndex;
  const read = window.lxe?.desktop?.teamRecommendations;
  const [result, setResult] = useState<TeamRecommendations>();
  const [error, setError] = useState("");
  const [selected, setSelected] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!read) return;
    let active = true;
    void read().then(data => { if (active) setResult(data); })
      .catch(cause => { if (active) setError(errorText(cause)); });
    return () => { active = false; };
  }, [read, attempt]);

  const refresh = () => { setResult(undefined); setError(""); setSelected(""); setAttempt(n => n + 1); };
  const teams = result?.status === "ready" ? result.departments : [];
  const options = [{ value: "", label: copy.allDepartments }, ...teams.map(({ name }, i) => ({ value: String(i), label: name }))];
  const picks = result?.status !== "ready" ? [] : selected === "" ? result.picks : teams[Number(selected)]!.picks;
  const showAll = () => open("recommendations");
  return <div className="workbench-home">
    {picks.length > 0 && <div className="home-start">
      <div className="home-greeting"><BrandFamily title="LXE" /><h2>{copy.greeting}</h2></div>
      <HomeScenes key={selected} picks={picks} skills={skills} insert={insert} details={id => open(`skill:${id}`)} />
    </div>}
    <HomeFavorites storageKey={"lxe.workbench.favorites.v1." + identity} skills={skills} groups={props.groups}
      shortcuts={props.shortcuts} onOpen={props.onOpen} insert={insert} ready={props.ready} error={props.error} />
    <HomeRecent workspace={workspace} groups={props.groups} />
    {read && result?.status !== "unavailable" && <section aria-labelledby="home-picks-title" className="home-recommendations">
      <div className="home-section-header">
        <h2 id="home-picks-title">{copy.picks}</h2>
        {result && <IconButton size="xs" icon={RefreshCw} label={copy.refresh} onClick={refresh} />}
        {(result?.status === "ready" || error) && <Button variant="ghost" size="sm" trailingIcon={ChevronRight} onClick={showAll}>{copy.allPicks}</Button>}
      </div>
      {teams.length > 1 && <div className="home-departments">
        {options.length > 5 || options.some(item => item.label.length > 20)
          ? <Select size="sm" aria-label={copy.department} value={selected} onChange={event => setSelected(event.target.value)}>
              {options.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </Select>
          : <SegmentedControl size="sm" label={copy.department} options={options} value={selected} onChange={setSelected} />}
      </div>}
      {error ? <Notice tone="danger" title={copy.failed} action={<Button size="sm" onClick={refresh}>{copy.retry}</Button>}>{error}</Notice> :
        !result ? <LoadingState layout="inline">{copy.loading}</LoadingState> :
        result.status === "login" ? <Notice action={<Button size="sm" onClick={showAll}>{copy.loginAction}</Button>}>{copy.login}</Notice> :
        result.status === "denied" ? <Notice tone="warning" action={<Button size="sm" onClick={() => open()}>{openTeamSkills}</Button>}>{copy.denied}</Notice> :
        !picks.length ? <div className="home-no-picks">
          <BrandMark shape="pudding" />
          <EmptyState layout="inline" role="status" action={
            <Button variant="ghost" size="sm" trailingIcon={ChevronRight} onClick={() => open()}>{openTeamSkills}</Button>
          }>{copy.none}</EmptyState>
        </div> :
        <div className="home-picks" data-count={picks.length} aria-live="polite">
          {picks.map((pick, i) => <div className="home-stop" key={pick.id}>
            <Button variant="plain" className="home-pick-action" onClick={() => open(`skill:${pick.id}`)}>
              <span className="home-pick">
                <PickArtwork letter={letterAt(i, picks.length)} prop={propForPick(pick)} />
                <strong>{pick.title}<ArrowUpRight size={ICON.md} aria-hidden /></strong>
                <span className="home-pick-reason">{pick.reason}</span>
                <span className="home-pick-topic">{pick.department} <ChevronRight size={ICON.xs} aria-hidden /> {pick.scene}</span>
              </span>
            </Button>
            {i < picks.length - 1 && <PickTrail loop={i === 0} />}
          </div>)}
        </div>}
    </section>}
  </div>;
}
