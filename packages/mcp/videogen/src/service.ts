import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { harnessFetch } from "@lxe/runtime/network/fetch";
import type { ExecutionPaths } from "@lxe/runtime/permissions/execution-paths";
import { inspectFileWriteTarget, recheckFileWriteTarget } from "@lxe/runtime/permissions/file-write-policy";
import type { ExecutionPolicy } from "@lxe/runtime/permissions/policy";
import { providerErrorText, safeProviderErrorText } from "@lxe/runtime/providers/provider-error-details";
import { saveMediaFile } from "../../shared/media-output";
import { checkedResponse, prepareMedia } from "./media";
import { MODEL, parseRequest } from "./request";
import { videoTaskFilenames } from "./task-filenames";

export type BailianCredentials = { apiKey: string; workspaceId: string; binding?: string };
type Reply = { request_id?: string; code?: string; message?: string; output?: {
  task_id?: string; task_status?: string; video_url?: string; code?: string; message?: string;
} };

export function createVideoService(paths: ExecutionPaths, credentials: (signal: AbortSignal, resume?: string | null) => Promise<BailianCredentials>,
  send = harnessFetch, pollIntervalMs = 15_000) {
  const filenames = videoTaskFilenames(paths.dataRoot);
  return async (input: unknown, policy: ExecutionPolicy, signal: AbortSignal) => {
    const request = parseRequest(input);
    // Verify write authority before uploading user media or submitting a billable task.
    const temporary = join(paths.artifactRoot(policy), "videos", randomUUID() + ".part");
    const checked = inspectFileWriteTarget(policy, temporary, true, paths);
    const resume = request.kind === "poll" ? filenames.binding(policy.workspaceRoot, request.id) : undefined;
    const { apiKey, workspaceId, binding } = await credentials(signal, resume);
    if (resume && binding !== resume) throw new Error("Video task credential source changed.");
    if (!apiKey || !workspaceId) throw new Error("请在「设置 → 模型设置 → 本地模型密钥 → 阿里云百炼」填写北京地域的 API Key 和业务空间 ID。");
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu.test(workspaceId)) throw new Error("Invalid Bailian workspace ID.");
    const base = `https://${workspaceId}.cn-beijing.maas.aliyuncs.com/api/v1`;
    const auth = { Authorization: "Bearer " + apiKey };
    let taskId = request.kind === "poll" ? request.id : "";
    const readReply = async (response: Response) => {
      const body = await (await checkedResponse(response, "HappyWan")).json() as Reply;
      if (body.code || body.output?.code) {
        throw new Error([body.request_id, body.code || body.output?.code, body.message || body.output?.message].filter(Boolean).join(" "));
      }
      if (!body.output?.task_id || !body.output.task_status) throw new Error("Missing HappyWan task ID or status.");
      if (taskId && taskId !== body.output.task_id) throw new Error("HappyWan returned a different task ID.");
      taskId = body.output.task_id;
      return body.output;
    };
    try {
      signal.throwIfAborted();
      let state;
      if (request.kind === "submit") {
        const media = await prepareMedia(request.media, policy.workspaceRoot, apiKey, send, signal);
        state = await readReply(await send(base + "/services/aigc/video-generation/video-synthesis", {
          method: "POST", redirect: "error", signal,
          headers: { ...auth, "Content-Type": "application/json", "X-DashScope-Async": "enable",
            ...(media.some(item => item.url.startsWith("oss://")) && { "X-DashScope-OssResourceResolve": "enable" }) },
          body: JSON.stringify({ model: MODEL, input: { ...(request.prompt && { prompt: request.prompt }), ...(media.length && { media }) },
            parameters: request.parameters }),
        }));
      } else {
        // Each bounded wait can be resumed from the visible task ID, including after a process restart.
        for (let attempt = 0; attempt < 4; attempt++) {
          if (attempt) await sleep(pollIntervalMs, undefined, { signal });
          state = await readReply(await send(base + "/tasks/" + encodeURIComponent(taskId), { headers: auth, redirect: "error", signal }));
          if (state.task_status !== "PENDING" && state.task_status !== "RUNNING") break;
        }
      }
      const status = state?.task_status;
      const pending = status === "PENDING" || status === "RUNNING";
      if (!pending && status !== "SUCCEEDED") throw new Error(`HappyWan task status ${status}: ${state?.message ?? ""}`.trim());
      const task = { workspace: policy.workspaceRoot, workspaceId, taskId };
      if (request.kind === "submit" && binding) filenames.bind(policy.workspaceRoot, taskId, binding);
      if (request.kind === "submit" && request.filename) filenames.set(task, request.filename);
      if (pending) return { model: MODEL, task_id: taskId, status };
      if (!state?.video_url || new URL(state.video_url).protocol !== "https:") throw new Error("Missing HTTPS video URL in successful HappyWan response.");
      const filename = request.kind === "submit" ? request.filename : filenames.get(task);
      const response = await checkedResponse(await send(state.video_url, { signal }), "HappyWan MP4 download");
      const body = response.body;
      if (!body) throw new Error("Empty HappyWan video download.");
      const target = () => recheckFileWriteTarget(policy, temporary, checked, paths).path;
      const path = await saveMediaFile(target, filename, "mp4", signal, async file => {
        const reader = body.getReader();
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            await file.writeFile(value, { signal });
          }
        } finally { await reader.cancel(); }
        const header = Buffer.alloc(12);
        const { bytesRead } = await file.read(header, 0, header.length, 0);
        if (bytesRead < 12 || header.toString("ascii", 4, 8) !== "ftyp") throw new Error("Downloaded video has no MP4 file header.");
      });
      return { model: MODEL, task_id: taskId, status, path };
    } catch (error) {
      signal.throwIfAborted();
      const detail = providerErrorText(error).replace(/(https?:\/\/[^\s?"']+)\?[^\s"']+/giu, "$1?[redacted]");
      throw new Error((taskId ? `HappyWan task ${taskId}: ` : "") + safeProviderErrorText(detail, [apiKey]));
    }
  };
}
