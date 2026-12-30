import { useEffect, useState, type ReactNode } from "react";
import type { AccountBridge } from "./use-cloud-account";

interface AvatarProps {
  id: string;
  load: AccountBridge["getAccountAvatar"];
  fallback: ReactNode;
  /** Refreshing the account card should retry even when the avatar ID did not change. */
  retryKey?: object;
}

export function AccountAvatar({ id, load, fallback, retryKey }: AvatarProps) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void load(id).catch(() => null).then(image => { if (active) setSrc(image); });
    return () => { active = false; };
  }, [id, load, retryKey]);
  return src ? <img src={src} alt="" onError={() => setSrc(null)} /> : fallback;
}
