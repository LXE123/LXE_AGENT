import type { MediaKind, MediaSourceId, DesktopObservedDevice } from "@lxe/desktop-protocol";
import { createHash } from "node:crypto";

const mediaTargets = [
  { id: "image", kind: "image", provider: "volcengine", model: "doubao-seedream-5-5-261028" },
  { id: "openai_image", kind: "image", provider: "openai", model: "gpt-image-2.6-flare" },
  { id: "openai_image", kind: "image", provider: "openai", model: "gpt-image-2.6-sunburst" },
  { id: "video", kind: "video", provider: "bailian", model: "happywan" },
] as const satisfies readonly { id: MediaSourceId; kind: MediaKind; provider: string; model: string }[];

export type MediaTarget = typeof mediaTargets[number];

export function mediaTarget(kind: MediaKind, provider: string, model: string) {
  return mediaTargets.find(t => t.kind === kind && t.provider === provider && t.model === model);
}

// Never treat a key shared by two variants as permission to use an unlisted one.
export function publishedMedia(value: unknown): MediaTarget[] {
  if (!Array.isArray(value)) return [];
  return mediaTargets.filter(t => value.some(item =>
    item?.kind === t.kind && item.provider === t.provider && item.model === t.model));
}

// Persist only the source and a non-secret identity/workspace fingerprint for resume.
// Rotation within a workspace should not strand a submitted task.
export function videoBinding(workspaceId: string, device?: DesktopObservedDevice) {
  const owner = device ? [device.server_url, device.kind, device.id] : [];
  return (device ? "cloud:" : "local:") + createHash("sha256").update(JSON.stringify([...owner, workspaceId])).digest("hex");
}
