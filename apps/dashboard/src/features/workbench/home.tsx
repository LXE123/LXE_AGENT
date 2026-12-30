import type { DesktopCloudState, SkillPayload, TeamDestination, TeamRecommendations } from "@lxe/desktop-protocol";
import { Badge } from "../../shared/ui/badge";
import { ChevronRight, Pin, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { useUiText } from "../../shared/i18n";
import { Card, CardLink } from "../../shared/ui/surface";
import type { WorkbenchView } from "../../shared/navigation";
import { BrandFamily, BrandMark } from "../../shared/ui/brand-mark";
import { Button } from "../../shared/ui/button";
import { SegmentedControl } from "../../shared/ui/choice";
import { EmptyState, LoadingState } from "../../shared/ui/feedback";
import { Select } from "../../shared/ui/field";
import { Notice } from "../../shared/ui/notice";
import type { SessionWorkspace } from "../sessions/use-session-workspace";
import { HomeFavorites } from "./home-favorites";
import { HomeRecent } from "./home-recent";
import type { DirectoryTask, DirectoryTaskGroup } from "./task-directory";
import { PickArtwork } from "./pick-artwork";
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
  const skills = props.skills ?? emptySkills;
  const { home: copy, openTeamSkills } = useUiText().workbenchIndex;
  const read = window.lxe?.desktop?.teamRecommendations;
  const [result, setResult] = useState<TeamRecommendations>();
  const [error, setError] = useState("");
  const [selected, setSelected] = useState("");
  const [request, setRequest] = useState<{ batch: number; index: number; name?: string }>({ batch: 0, index: -1 });
  const [pending, setPending] = useState(false);
  useEffect(() => window.lxe?.desktop?.onTeamCatalogSession?.(() => {
    setResult(undefined);
    setError("");
    setSelected("");
    setRequest({ batch: 0, index: -1 });
  }), []);
  useEffect(() => {
    if (!read) return;
    let active = true;
    void read(request.batch, request.index).then(data => {
      if (!active) return;
      setResult(data);
      // Membership can change between two requests. Fall back to the combined view.
      if (data.status !== "ready" || data.departments[request.index]?.name !== request.name) setSelected("");
    }).catch(cause => {
      if (!active) return;
      setResult(undefined);
      setSelected("");
      setError(errorText(cause));
    }).finally(() => { if (active) setPending(false); });
    return () => { active = false; };
  }, [read, request]);

  const teams = result?.status === "ready" ? result.departments : [];
  const options = [{ value: "", label: copy.allDepartments }, ...teams.map(({ name }, i) => ({ value: String(i), label: name }))];
  const index = selected === "" ? -1 : Number(selected);
  const preview = result?.status === "ready" ? teams[index] ?? result : undefined;
  const picks = preview?.picks ?? [];
  const expiry = picks.find(pick => pick.spotlight === "pin")?.expiresAt;
  const departmentName = teams[index]?.name;
  useEffect(() => {
    if (expiry === undefined || pending) return;
    let timer: number;
    const check = () => {
      const delay = expiry - Date.now();
      if (delay > 0) timer = window.setTimeout(check, Math.min(delay, 86_400_000));
      else {
        setPending(true);
        setResult(undefined);
        setRequest({ batch: 0, index, name: departmentName });
      }
    };
    check();
    return () => window.clearTimeout(timer);
  }, [expiry, pending, index, departmentName]);
  const refresh = () => {
    setPending(true);
    setError("");
    setRequest({ batch: preview?.nextBatch ?? 0, index, name: teams[index]?.name });
  };
  const showAll = () => open("recommendations");
  return <div className="workbench-home">
    <div className="home-greeting"><BrandFamily title="LXE" /><h2>{copy.greeting}</h2></div>
    <HomeFavorites storageKey={"lxe.workbench.favorites.v1." + identity} skills={skills} groups={props.groups}
      shortcuts={props.shortcuts} onOpen={props.onOpen} insert={workspace.actions.startDraftConversation} ready={props.ready} error={props.error} />
    <HomeRecent workspace={workspace} groups={props.groups} />
    {read && result?.status !== "unavailable" && <section aria-labelledby="home-picks-title" className="home-recommendations">
      <div className="home-section-header">
        <h2 id="home-picks-title">{copy.picks}</h2>
        {result && <Button className="home-refresh" size="sm" variant="ghost" disabled={pending} onClick={refresh}>
          {preview?.nextBatch !== undefined ? copy.next : copy.refresh}
        </Button>}
        {(result?.status === "ready" || error) && <Button variant="ghost" size="sm" onClick={showAll}>{copy.allPicks}</Button>}
      </div>
      {teams.length > 1 && <div className="home-departments">
        {options.length > 5 || options.some(item => item.label.length > 20)
          ? <Select size="sm" disabled={pending} aria-label={copy.department} value={selected} onChange={event => setSelected(event.target.value)}>
              {options.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </Select>
          : <SegmentedControl size="sm" variant="flat" disabled={pending} label={copy.department} options={options} value={selected} onChange={setSelected} />}
      </div>}
      {error ? <Notice tone="danger" title={copy.failed} action={<Button size="sm" onClick={refresh}>{copy.retry}</Button>}>{error}</Notice> :
        !result ? <LoadingState layout="inline">{copy.loading}</LoadingState> :
        result.status === "login" ? <Notice action={<Button size="sm" onClick={showAll}>{copy.loginAction}</Button>}>{copy.login}</Notice> :
        result.status === "csrf" || result.status === "denied" ?
          <Notice tone="warning" action={<Button size="sm" onClick={() => open()}>{openTeamSkills}</Button>}>{copy[result.status]}</Notice> :
        !picks.length ? <div className="home-no-picks">
          <BrandMark shape="pudding" />
          <EmptyState layout="inline" role="status" action={
            <Button variant="ghost" size="sm" trailingIcon={ChevronRight} onClick={() => open()}>{openTeamSkills}</Button>
          }>{copy.none}</EmptyState>
        </div> :
        <div className="home-picks" data-count={picks.length} aria-live="polite">
          {picks.map((pick, i) => <Card variant="surface" key={pick.id} padding="sm">
            <CardLink className="home-pick-action" onClick={() => open(`skill:${pick.id}`)}
              title={[pick.title, pick.department, pick.scene].filter(Boolean).join(" · ")}>
              <span className="home-pick">
                <PickArtwork letter={letterAt(i, picks.length)} prop={propForPick(pick)} />
                <span className="home-pick-heading">
                  <strong>{pick.title}</strong>
                  {pick.spotlight && <Badge tone={pick.spotlight === "pin" ? "accent" : "warning"}
                    icon={pick.spotlight === "pin" ? Pin : Star}>{copy[pick.spotlight]}</Badge>}
                </span>
                <span className="home-pick-reason">{pick.reason}</span>
              </span>
            </CardLink>
          </Card>)}
        </div>}
    </section>}
  </div>;
}
