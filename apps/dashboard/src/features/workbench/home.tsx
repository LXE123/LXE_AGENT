import type { DesktopCloudState, TeamDestination, TeamRecommendations } from "@lxe/desktop-protocol";
import { ArrowUpRight, ChevronRight, RefreshCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useUiText } from "../../shared/i18n";
import { ICON } from "../../shared/icon-size";
import type { WorkbenchView } from "../../shared/navigation";
import { BrandMark } from "../../shared/ui/brand-mark";
import { Button, IconButton } from "../../shared/ui/button";
import { SegmentedControl } from "../../shared/ui/choice";
import { EmptyState, LoadingState } from "../../shared/ui/feedback";
import { Select } from "../../shared/ui/field";
import { Notice } from "../../shared/ui/notice";
import { PickArtwork, PickTrail } from "./pick-artwork";
import { propForPick } from "./pick-prop";
import { errorText } from "./skill-task-run";
import "./home.css";

type HomeProps = {
  cloud: DesktopCloudState;
  shortcuts: ReactNode;
  ready: boolean;
  error: unknown;
  onOpen: (view: WorkbenchView) => void;
  onOpenTeamSkills: (destination?: TeamDestination) => void;
};

export function WorkbenchHome({ cloud, shortcuts, ready, error, onOpen, onOpenTeamSkills }: HomeProps) {
  const copy = useUiText().workbenchIndex;
  const context = cloud.device_context;
  // Drop previews immediately when the Agent's active principal or grants change.
  const access = JSON.stringify([cloud.device_id, cloud.account_expired, cloud.permission_status,
    cloud.permission_version, cloud.auth_mode, context?.device?.id, context?.pending_device?.id, context?.server_capabilities]);
  return <div className="workbench-home">
    <Recommendations key={access} open={onOpenTeamSkills} />
    <section aria-labelledby="quick-tasks-title">
      <div className="home-section-header">
        <h2 id="quick-tasks-title">{copy.home.tasks}</h2>
        <Button variant="ghost" size="sm" trailingIcon={ChevronRight} onClick={() => onOpen("tasks")}>{copy.home.allTasks}</Button>
      </div>
      {error ? <Notice tone="danger">{errorText(error)}</Notice> :
        !ready ? <LoadingState layout="inline">{copy.tasksLoading}</LoadingState> :
        !shortcuts ? <Notice action={<Button size="sm" onClick={() => onOpenTeamSkills()}>{copy.openTeamSkills}</Button>}>
          {copy.home.noTasks}</Notice> :
        <div className="home-shortcuts">{shortcuts}</div>}
    </section>
  </div>;
}

function letterAt(index: number, count: number) {
  if (count === 1) return "x";
  return index === 0 ? "l" : index === count - 1 ? "e" : "x";
}

function Recommendations({ open }: { open: HomeProps["onOpenTeamSkills"] }) {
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

  if (!read || result?.status === "unavailable") return null;
  const refresh = () => { setResult(undefined); setError(""); setSelected(""); setAttempt(n => n + 1); };
  const teams = result?.status === "ready" ? result.departments : [];
  const options = [{ value: "", label: copy.allDepartments }, ...teams.map(({ name }, i) => ({ value: String(i), label: name }))];
  const picks = result?.status !== "ready" ? [] : selected === "" ? result.picks : teams[Number(selected)]!.picks;
  const showAll = () => open("recommendations");
  return <section aria-labelledby="home-picks-title" className="home-recommendations">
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
  </section>;
}
