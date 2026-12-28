import { useCallback, useEffect, useRef, useState } from "react";
import type { DesktopAccountProfile, LxeDesktopBridge } from "@lxe/desktop-protocol";

export type AccountBridge = Pick<LxeDesktopBridge["desktop"], "getAccount" | "getAccountAvatar" | "signInAccount" | "cancelAccountLogin" | "signOutAccount">;
export function useCloudAccount(desktop: AccountBridge, { interactiveOnly = false } = {}) {
  const [profile, setProfile] = useState<DesktopAccountProfile | null>(null);
  const [busy, setBusy] = useState<"read" | "login" | "logout" | null>(interactiveOnly ? null : "read");
  const [error, setError] = useState("");
  const [readFailed, setReadFailed] = useState(false);
  const sequence = useRef(0);
  const pendingLogin = useRef(false);
  const run = useCallback(async (action: "read" | "login" | "logout") => {
    const id = ++sequence.current;
    pendingLogin.current = action === "login";
    setBusy(action);
    setError("");
    setReadFailed(false);
    try {
      let result: DesktopAccountProfile | null = null;
      if (action === "read") result = await desktop.getAccount();
      else if (action === "login") result = await desktop.signInAccount();
      else await desktop.signOutAccount();
      if (id === sequence.current) {
        setProfile(result);
        return result;
      }
    } catch (cause) {
      if (id === sequence.current) {
        setReadFailed(action === "read");
        if (action === "read" || action === "logout") setProfile(null);
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (id === sequence.current) {
        pendingLogin.current = false;
        setBusy(null);
      }
    }
  }, [desktop]);
  useEffect(() => {
    if (!interactiveOnly) void run("read");
    return () => {
      ++sequence.current;
      if (interactiveOnly && pendingLogin.current) {
        void desktop.cancelAccountLogin().catch(cause => console.error("Cancel Feishu sign-in", cause));
      }
    };
  }, [desktop, interactiveOnly, run]);
  const cancel = async () => {
    const id = ++sequence.current;
    try {
      await desktop.cancelAccountLogin();
      if (id !== sequence.current) return;
      pendingLogin.current = false;
      setError("");
      if (interactiveOnly) setBusy(null);
      else void run("read");
    } catch (cause) {
      if (id === sequence.current) {
        setBusy(null);
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    }
  };
  return { profile, busy, error, readFailed, run, cancel, getAccountAvatar: desktop.getAccountAvatar };
}
