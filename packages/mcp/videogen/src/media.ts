import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { extname } from "node:path";
import { CodingPathPolicy } from "@lxe/runtime/tooling/coding/path-policy";
import type { harnessFetch } from "@lxe/runtime/network/fetch";
import { MODEL, type Media } from "./request";

const formats = {
  image: ["jpg", "jpeg", "png", "bmp", "webp", "heic", "heif", "tif", "tiff", "gif"],
  video: ["mov", "mp4"],
  audio: ["mp3", "wav"],
};
type UploadPolicy = Record<"upload_host" | "upload_dir" | "oss_access_key_id" | "signature" | "policy" | "x_oss_object_acl" | "x_oss_forbid_overwrite", string>;

export async function checkedResponse(response: Response, operation: string) {
  if (!response.ok) throw new Error(`${operation} HTTP ${response.status}: ${await response.text() || response.statusText}`);
  return response;
}

async function getUploadPolicy(key: string, send: typeof harnessFetch, signal: AbortSignal) {
  const response = await send("https://dashscope.aliyuncs.com/api/v1/uploads?action=getPolicy&model=" + MODEL, {
    headers: { Authorization: "Bearer " + key }, redirect: "error", signal,
  });
  const body = await (await checkedResponse(response, "Bailian upload policy")).json() as { data?: UploadPolicy; code?: string; message?: string };
  if (body.code) throw new Error(`${body.code}: ${body.message ?? ""}`);
  const policy = body.data;
  const fields = ["upload_host", "upload_dir", "oss_access_key_id", "signature", "policy", "x_oss_object_acl", "x_oss_forbid_overwrite"] as const;
  if (!policy || !fields.every(field => typeof policy[field] === "string" && policy[field])) throw new Error("Incomplete Bailian upload policy.");
  if (new URL(policy.upload_host).protocol !== "https:") throw new Error("Expected an HTTPS upload host.");
  return policy;
}

export async function prepareMedia(media: Media[], workspace: string, key: string, send: typeof harnessFetch, signal: AbortSignal) {
  const paths = new CodingPathPolicy();
  const result: { type: Media["type"]; url: string }[] = [];
  let policy: UploadPolicy | undefined;
  const uploaded = new Map<string, string>();
  for (const { type, source } of media) {
    signal.throwIfAborted();
    if (/^(?:https?|oss):\/\//iu.test(source)) {
      const url = new URL(source);
      if (!url.hostname || url.username || url.password) throw new Error("Invalid media URL.");
      result.push({ type, url: source });
      continue;
    }
    if (/^[a-z][a-z\d+.-]+:/iu.test(source)) throw new Error("Expected a local file path, HTTP(S) or OSS URL.");
    const { path } = paths.resolveReadable({ directory: workspace, worktree: workspace }, source);
    const kind = type === "reference_video" ? "video" : type === "reference_audio" ? "audio" : "image";
    const extension = extname(path).slice(1).toLowerCase();
    if (!formats[kind].includes(extension)) throw new Error(`Expected ${kind} in one of these formats: ${formats[kind].join(", ")}`);
    const info = await stat(path);
    const limit = { image: 30, video: 200, audio: 15 }[kind];
    if (!info.isFile() || !info.size || info.size > limit * 1024 * 1024) throw new Error(`Expected a nonempty ${kind} file of at most ${limit} MiB: ${path}`);
    let url = uploaded.get(path);
    if (!url) {
      policy ??= await getUploadPolicy(key, send, signal);
      const filename = randomUUID() + "." + extension;
      const objectKey = policy.upload_dir + "/" + filename;
      const form = new FormData();
      for (const [name, value] of Object.entries({ OSSAccessKeyId: policy.oss_access_key_id, Signature: policy.signature,
        policy: policy.policy, "x-oss-object-acl": policy.x_oss_object_acl, "x-oss-forbid-overwrite": policy.x_oss_forbid_overwrite,
        key: objectKey, success_action_status: "200" })) form.append(name, value);
      form.append("file", Bun.file(path), filename);
      const response = await send(policy.upload_host, { method: "POST", body: form, redirect: "error", signal });
      try { await checkedResponse(response, "Bailian temporary upload"); }
      catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error([policy.signature, policy.policy, policy.oss_access_key_id].reduce((s, secret) => s.replaceAll(secret, "***"), message));
      }
      await response.body?.cancel();
      url = "oss://" + objectKey;
      uploaded.set(path, url);
    }
    result.push({ type, url });
  }
  return result;
}
