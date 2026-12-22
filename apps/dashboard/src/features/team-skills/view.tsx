import { NativeCatalog } from "./native-catalog";
import type { TeamCatalogSession } from "@lxe/desktop-protocol/team-skills";
import { Notice } from "../../shared/ui/notice";
import { LoadingState } from "../../shared/ui/feedback";
import { Button } from "../../shared/ui/button";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { TEAM_SKILLS_URL, type TeamSkillsBrowserState } from "@lxe/desktop-protocol/team-skills";
import { useUiText } from "../../shared/i18n";
import { navigationIcons } from "../../shared/navigation-icons";
import { BrowserToolbar } from "../../shared/ui/browser-toolbar";
import "./theme.css";

export function TeamSkillsPage({ visible }: { visible: boolean }) {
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
  if (!desktop?.teamCatalogSession || state?.mode === "device") return <WebCatalog visible={visible} />;
  if (!visible && (failed || state?.mode !== "account" || openedEpoch !== state.epoch)) return null;
  if (failed) return <Notice tone="danger" action={<Button onClick={() => setAttempt(n => n + 1)}>{copy.retry}</Button>}>{copy.error}</Notice>;
  if (!state) return <LoadingState />;
  if (state.mode === "expired") return <Notice tone="warning">{copy.expired}</Notice>;
  return <NativeCatalog key={state.epoch} epoch={state.epoch} visible={visible} />;
}

function WebCatalog({ visible }: { visible: boolean }) {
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
    void control(retry ? "retry" : "show").then(src => {
      if (current) { setMountSrc(src); setConfirmed(true); }
    }).catch(cause => {
      if (current) { setLoading(false); setError(String(cause)); }
    });
    return () => {
      current = false;
      void control("hide").catch(cause => console.error("Failed to hide team skills", cause));
    };
  }, [visible, control, attempt]);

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
    // Only the guest page should scroll. A focused Electron guest can scroll
    // its about:blank parent independently, clipping both ends of the app.
    const root = body.ownerDocument.documentElement;
    for (const node of [root, body]) {
      Object.assign(node.style, { margin: "0", width: "100%", height: "100%", overflow: "clip" });
    }
    Object.assign(body.style, { position: "fixed", inset: "0" });
    Object.assign(guest.style, {
      position: "fixed", inset: "0", display: "flex", width: "100%", height: "100%",
      minWidth: "0", minHeight: "0", border: "0",
    });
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
