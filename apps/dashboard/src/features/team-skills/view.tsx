import { NativeCatalog } from "./native-catalog";
import type { TeamCatalogSession, TeamDestination } from "@lxe/desktop-protocol/team-skills";
import { Notice } from "../../shared/ui/notice";
import { LoadingState } from "../../shared/ui/feedback";
import { Button } from "../../shared/ui/button";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { TEAM_SKILLS_URL, type TeamSkillsBrowserState } from "@lxe/desktop-protocol/team-skills";
import { useUiText } from "../../shared/i18n";
import { navigationIcons } from "../../shared/navigation-icons";
import { BrowserToolbar } from "../../shared/ui/browser-toolbar";
import "./theme.css";

type PageProps = { visible: boolean; destination?: TeamDestination };

export function TeamSkillsPage({ visible, destination }: PageProps) {
  const copy = useUiText().teamSkills.catalog;
  const desktop = window.lxe?.desktop;
  const [state, setState] = useState<TeamCatalogSession | null>(null);
  const [openedEpoch, setOpenedEpoch] = useState<number>();
  useEffect(() => {
    if (visible && state?.mode === "account") setOpenedEpoch(state.epoch);
  }, [visible, state]);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!desktop?.teamCatalogSession) return;
    let active = true;
    const apply = (session: TeamCatalogSession) => {
      if (!active) return;
      setFailed(false);
      setState(old => !old || session.epoch >= old.epoch ? session : old);
    };
    const stop = desktop.onTeamCatalogSession(apply);
    void desktop.teamCatalogSession().then(apply).catch(() => { if (active) setFailed(true); });
    return () => { active = false; stop(); };
  }, [desktop, attempt]);
  if (!desktop?.teamCatalogSession || state?.mode === "web") return <WebCatalog visible={visible} destination={destination} />;
  if (!visible && (failed || state?.mode !== "account" || openedEpoch !== state.epoch)) return null;
  if (failed || state?.mode === "unavailable") return <Notice tone="danger" action={<Button onClick={() => {
    setFailed(false);
    setState(null);
    setAttempt(n => n + 1);
  }}>{copy.retry}</Button>}>{failed ? copy.error : copy.unknownOrganization}</Notice>;
  if (!state) return <LoadingState />;
  if (state.mode === "expired") return <Notice tone="warning">{copy.expired}</Notice>;
  return <NativeCatalog key={state.epoch} epoch={state.epoch} partner={!!state.partner} visible={visible} />;
}

function WebCatalog({ visible, destination }: PageProps) {
  const t = useUiText(), copy = t.teamSkills;
  const viewport = useRef<HTMLDivElement>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [mountSrc, setMountSrc] = useState<string | null>(null);
  const [browser, setBrowser] = useState<TeamSkillsBrowserState | null>(null);
  const [attempt, setAttempt] = useState(0);
  const previousAttempt = useRef(0);
  const [loading, setLoading] = useState(true), [error, setError] = useState("");
  const control = window.lxe?.desktop?.teamSkillsView;

  useEffect(() => {
    if (!visible || !control) { setConfirmed(false); return; }
    let current = true;
    const retry = previousAttempt.current !== attempt;
    previousAttempt.current = attempt;
    if (destination) { setError(""); setLoading(true); }
    void control(retry ? "retry" : "show", destination).then(src => {
      if (current) { setMountSrc(src); setConfirmed(true); }
    }).catch(cause => {
      if (current) { setLoading(false); setError(String(cause)); }
    });
    return () => {
      current = false;
      void control("hide").catch(cause => console.error("Failed to hide team skills", cause));
    };
  }, [visible, control, attempt, destination]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || !mountSrc) return;
    const frame = document.createElement("iframe");
    frame.title = element.getAttribute("aria-label") ?? "";
    element.appendChild(frame);
    const body = frame.contentDocument!.body;
    const guest = document.createElement("webview");
    let connected = true;
    const syncNavigation = () => {
      void window.lxe!.desktop.teamSkillsBrowser(mountSrc, "state").then(state => {
        if (connected) setBrowser(state);
      }).catch(cause => { if (connected) setError(String(cause)); });
    };
    const navigated = (event: Event) => {
      if ((event as Event & { isMainFrame?: boolean }).isMainFrame === false) return;
      setError("");
      syncNavigation();
    };
    const loaded = () => { setLoading(false); syncNavigation(); };
    const fail = (message: string) => {
      setLoading(false);
      setError(message);
    };
    const failed = (event: Event) => {
      const { isMainFrame, errorCode, errorDescription } = event as Event & {
        isMainFrame: boolean; errorCode: number; errorDescription: string;
      };
      if (isMainFrame && errorCode !== -3) fail(`${errorDescription} (${errorCode})`);
    };
    const gone = (event: Event) => fail((event as Event & { details: { reason: string } }).details.reason);
    guest.addEventListener("did-navigate", navigated);
    guest.addEventListener("did-navigate-in-page", navigated);
    guest.addEventListener("did-stop-loading", loaded);
    setBrowser(null);
    guest.addEventListener("did-fail-load", failed);
    guest.addEventListener("render-process-gone", gone);
    setError("");
    setLoading(true);
    body.style.margin = "0";
    guest.style.height = "100vh";
    guest.setAttribute("allowpopups", "");
    guest.setAttribute("src", mountSrc);
    body.appendChild(guest);
    return () => {
      connected = false;
      guest.removeEventListener("did-navigate", navigated);
      guest.removeEventListener("did-navigate-in-page", navigated);
      guest.removeEventListener("did-stop-loading", loaded);
      guest.removeEventListener("did-fail-load", failed);
      guest.removeEventListener("render-process-gone", gone);
      // Release the enclosing document together with its Electron guest.
      frame.remove();
    };
  }, [mountSrc]);

  if (!visible && !mountSrc) return null;

  return <section className="team-skills-page" hidden={!visible} aria-label={copy.name}>
    {control && <BrowserToolbar key={mountSrc} url={browser?.url || TEAM_SKILLS_URL}
      enabled={confirmed && !!mountSrc && !!browser} canGoBack={browser?.canGoBack} canGoForward={browser?.canGoForward}
      homePage={{ url: TEAM_SKILLS_URL, label: copy.backToCatalog, icon: navigationIcons["team-skills"] }}
      onAction={action => mountSrc ? window.lxe!.desktop.teamSkillsBrowser(mountSrc, action) : undefined} />}
    <div className="team-skills-viewport" ref={viewport} aria-label={copy.name} data-show-page={confirmed && !error}>
      {control && loading ? <LoadingState className="team-skills-loading" /> : null}
      {error ? <Notice tone="danger" action={<Button variant="ghost" size="sm" onClick={() => setAttempt(v => v + 1)}>{copy.retry}</Button>}>{error}</Notice> : null}
      {!control || error ? <a href={TEAM_SKILLS_URL} target="_blank" rel="noopener noreferrer">{copy.openInBrowser}</a> : null}
    </div>
  </section>;
}
