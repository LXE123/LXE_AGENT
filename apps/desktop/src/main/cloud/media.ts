import type { MediaKind, DesktopObservedDevice } from "@lxe/desktop-protocol";
import { createHash } from "node:crypto";

export const mediaTargets = {
  image: { provider: "volcengine", model: "doubao-seedream-5-5-261028" },
  video: { provider: "bailian", model: "happywan" },
} as const;

export function publishedMedia(value: unknown): MediaKind[] {
  if (!Array.isArray(value)) return [];
  return (["image", "video"] as const).filter(kind => value.some(item =>
    item?.kind === kind && item.provider === mediaTargets[kind].provider && item.model === mediaTargets[kind].model));
}

// Persist only the source and a non-secret identity/workspace fingerprint for resume.
// Rotation within a workspace should not strand a submitted task.
export function videoBinding(workspaceId: string, device?: DesktopObservedDevice) {
  const owner = device ? [device.server_url, device.kind, device.id] : [];
  return (device ? "cloud:" : "local:") + createHash("sha256").update(JSON.stringify([...owner, workspaceId])).digest("hex");
}
