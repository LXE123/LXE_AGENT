import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { DesktopAccountProfile, LxeDesktopBridge } from "@lxe/desktop-protocol";
import { useUiText } from "../shared/i18n";
import { Button } from "../shared/ui/button";
import { Notice } from "../shared/ui/notice";

type AccountBridge = Pick<LxeDesktopBridge["desktop"], "getAccount" | "signInAccount" | "cancelAccountLogin" | "signOutAccount">;
export function AccountPanel({ desktop, headingRef }: { desktop: AccountBridge; headingRef: RefObject<HTMLHeadingElement | null> }) {
  const t = useUiText().desktop;
  const [profile, setProfile] = useState<DesktopAccountProfile | null>(null);
  const [busy, setBusy] = useState<"read" | "login" | "logout" | null>("read");
  const [error, setError] = useState("");
  const [readFailed, setReadFailed] = useState(false);
  const sequence = useRef(0);
  const run = useCallback(async (action: "read" | "login" | "logout") => {
    const id = ++sequence.current;
    setBusy(action);
    setError("");
    setReadFailed(false);
    try {
      let result: DesktopAccountProfile | null = null;
      if (action === "read") result = await desktop.getAccount();
      else if (action === "login") result = await desktop.signInAccount();
      else await desktop.signOutAccount();
      if (id === sequence.current) setProfile(result);
    } catch (cause) {
      if (id === sequence.current) {
        setReadFailed(action === "read");
        if (action === "read" || action === "logout") setProfile(null);
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (id === sequence.current) setBusy(null);
    }
  }, [desktop]);
  useEffect(() => {
    void run("read");
    return () => { ++sequence.current; };
  }, [run]);
  const cancel = async () => {
    ++sequence.current;
    try { await desktop.cancelAccountLogin(); }
    finally { void run("read"); }
  };
  return <section className="desktop-settings-section">
    <div className="desktop-section-heading"><h3 ref={headingRef} tabIndex={-1}>{t.sectionTitles.account}</h3></div>
    {profile && <div className="desktop-account-identity">
      <h4>{profile.name}</h4>
      <div role="group" aria-label={t.account.department}>{profile.department_sync_status === "failed" ? t.account.syncFailed
        : profile.departments.join(" · ") || t.account.missing}</div>
    </div>}
    {profile?.offline && <Notice>{t.account.offline}</Notice>}
    {error && <Notice tone="danger">{error}</Notice>}
    <div className="desktop-account-actions">
      {busy === "login" || busy === "read" ? <>
        <span role="status">{busy === "login" ? t.account.waiting : t.account.loading}</span>
        {busy === "login" && <Button onClick={() => void cancel()}>{t.account.cancel}</Button>}
      </> : profile ? <Button disabled={!!busy} onClick={() => void run("logout")}>{t.account.signOut}</Button>
      : <Button variant="primary" disabled={!!busy} onClick={() => void run("login")}>{t.account.signIn}</Button>}
      {readFailed && !profile && !busy && <Button onClick={() => void run("logout")}>{t.account.signOut}</Button>}
      {(profile?.offline || error) && !busy && <Button onClick={() => void run("read")}>{t.account.retry}</Button>}
    </div>
  </section>;
}
