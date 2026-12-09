import { useCallback, useEffect, useRef, useState } from "react";
import type { DesktopAccountProfile, DesktopCloudState, LxeDesktopBridge } from "@lxe/desktop-protocol";

export type AccountBridge = Pick<LxeDesktopBridge["desktop"], "getAccount" | "signInAccount" | "cancelAccountLogin" | "signOutAccount">;
export function useCloudAccount(desktop: AccountBridge) {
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
  return { profile, busy, error, readFailed, run, cancel };
}

export function cloudIdentityKind(cloud: DesktopCloudState, profile: DesktopAccountProfile | null) {
  if (cloud.auth_mode === "account" || profile) return "account";
  if (cloud.device_context?.device || cloud.configured || cloud.native_access?.status === "connected") return "device";
  return "disconnected";
}
