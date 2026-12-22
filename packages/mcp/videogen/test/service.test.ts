import { afterEach, expect, setSystemTime, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";
import { ExecutionPaths } from "@lxe/runtime/permissions/execution-paths";
import type { harnessFetch } from "@lxe/runtime/network/fetch";
import { createVideoService } from "../src/service";
import { parseRequest } from "../src/request";
import { videoTaskFilenames } from "../src/task-filenames";

const url = "https://media.example/item";
const first = { type: "first_frame", source: url };
const last = { type: "last_frame", source: url };
const image = { type: "reference_image", source: url };
const video = { type: "reference_video", source: url };
const audio = { type: "reference_audio", source: url };
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const key = "test-bailian-secret";
function fixture(send: typeof harnessFetch, apiKey = key) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "videogen-")));
  roots.push(root);
  const service = createVideoService(new ExecutionPaths(root), async () => ({ workspaceId: "ws-1", apiKey }), send, 0);
  const run = (input: unknown, mode: "workspace-write" | "read-only" = "workspace-write", signal = new AbortController().signal) =>
    service(input, { sessionId: "session", workspaceRoot: root, mode }, signal);
  return { root, run };
}
test("missing video credentials point to the current settings page before any network call", async () => {
  const { run } = fixture(async () => { throw new Error("unexpected API call"); }, "");
  await expect(run({ prompt: "手表" })).rejects.toThrow("设置 → 模型与额度 → 阿里云百炼");
});
const reply = (status: string, more = {}) => Response.json({ output: { task_id: "task-a", task_status: status, ...more } });
test.each([
  ["text", [], "auto"], ["first", [first], "auto"], ["last", [last], "auto"], ["both", [first, last], "auto"],
  ["reference", [image, video, audio], "reference"], ["edit", [video, image, audio], "edit"], ["extend", [video], "extend"],
] as const)("%s maps to the HappyWan creation contract", async (_name, media, type) => {
  let calls = 0;
  const { run } = fixture(async (endpoint, init) => {
    calls++;
    expect(endpoint).toBe("https://ws-1.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis");
    expect(init?.method).toBe("POST");
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBe("Bearer " + key);
    expect(headers.get("X-DashScope-Async")).toBe("enable");
    expect(headers.has("X-DashScope-OssResourceResolve")).toBe(false);
    expect(JSON.parse(String(init?.body))).toEqual({ model: "happywan", input: { prompt: "手表",
      ...(media.length && { media: media.map(({ type, source }) => ({ type, url: source })) }) },
      parameters: { ratio: "adaptive", duration: -1, resolution: "720P", audio: false, reference_task_type: type } });
    return reply("PENDING");
  });
  expect(await run({ prompt: "手表", filename: "手表-展示", ...(media.length && { media }), audio: false,
    ...(["edit", "extend"].includes(type) && { task_type: type }) })).toEqual({ task_id: "task-a", model: "happywan", status: "PENDING" });
  expect(calls).toBe(1);
});

test.each(["480P", "1080P"])("submits an explicitly requested %s resolution", async resolution => {
  const { run } = fixture(async (_endpoint, init) => {
    expect(JSON.parse(String(init?.body)).parameters.resolution).toBe(resolution);
    return reply("PENDING");
  });
  expect(await run({ prompt: "手表", resolution })).toMatchObject({ status: "PENDING" });
});

test("local files use a scoped OSS upload policy, with ordered and reused inputs", async () => {
  const trace: string[] = [];
  const { root, run } = fixture(async (endpoint, init) => {
    const url = String(endpoint);
    trace.push(url);
    if (url.includes("getPolicy")) {
      expect(url).toEndWith("model=happywan");
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer " + key);
      return Response.json({ data: { upload_host: "https://upload.example", upload_dir: "dashscope-instant/dir",
        oss_access_key_id: "id", signature: "sig", policy: "policy", x_oss_object_acl: "private", x_oss_forbid_overwrite: "true" } });
    }
    if (url === "https://upload.example") {
      expect(new Headers(init?.headers).has("authorization")).toBe(false);
      const form = init?.body as FormData;
      expect(form.get("policy")).toBe("policy");
      expect(form.get("key")).toMatch(/^dashscope-instant\/dir\/.+\.mp4$/u);
      expect(await (form.get("file") as Blob).text()).toBe("video fixture");
      return new Response();
    }
    expect(new Headers(init?.headers).get("X-DashScope-OssResourceResolve")).toBe("enable");
    const media = JSON.parse(String(init?.body)).input.media;
    expect(media.map((item: { type: string }) => item.type)).toEqual(["reference_video", "reference_audio", "reference_video"]);
    expect(media[0].url).toStartWith("oss://dashscope-instant/dir/");
    expect(media[1].url).toBe("oss://dashscope-instant/music");
    expect(media[2]).toEqual(media[0]);
    return reply("RUNNING");
  });
  writeFileSync(join(root, "clip.mp4"), "video fixture");
  await run({ task_type: "edit", media: [{ ...video, source: "clip.mp4" }, { ...audio, source: "oss://dashscope-instant/music" }, { ...video, source: "clip.mp4" }] });
  expect(trace).toHaveLength(3);
});

test("resume polls without submitting and publishes only a successfully downloaded MP4", async () => {
  let requests = 0;
  const { run } = fixture(async (url, init) => {
    if (String(url).endsWith("/tasks/task-a")) {
      requests++;
      expect(init?.method ?? "GET").toBe("GET");
      return requests < 3 ? reply("RUNNING") : reply("SUCCEEDED", { video_url: "https://video.example/result" });
    }
    expect(String(url)).toBe("https://video.example/result");
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
    return new Response(Buffer.from("0000ftypisomfixture"));
  });
  const result = await run({ task_id: "task-a" });
  expect(result.status).toBe("SUCCEEDED");
  expect(basename(result.path!)).toMatch(/^视频-\d{8}-\d{6}\.mp4$/u);
  expect(readFileSync(result.path!, "utf8")).toBe("0000ftypisomfixture");
  expect(requests).toBe(3);
});

test("a named task survives a restart and a failed download without changing its ID or replacing files", async () => {
  const { root, run } = fixture(async () => reply("PENDING"));
  const submitted = await run({ prompt: "开盒", filename: "../手表-开盒.MP4" });
  expect(submitted).toEqual({ task_id: "task-a", model: "happywan", status: "PENDING" });
  let downloads = 0;
  const resume = createVideoService(new ExecutionPaths(root), async () => ({ workspaceId: "ws-1", apiKey: key }), async url => {
    if (String(url).endsWith("/tasks/task-a")) return reply("SUCCEEDED", { video_url: "https://video.example/result" });
    expect(String(url)).toBe("https://video.example/result");
    return new Response(++downloads === 1 ? "bad download" : "0000ftypisomfixture");
  }, 0);
  const poll = () => resume({ task_id: submitted.task_id }, { sessionId: "restarted", workspaceRoot: root, mode: "workspace-write" }, new AbortController().signal);
  await expect(poll()).rejects.toThrow("MP4 file header");
  const directory = join(root, ".lxeagent", "artifacts", "videos");
  expect(readdirSync(directory)).toEqual([]);
  const original = join(directory, "手表-开盒.mp4");
  writeFileSync(original, "existing file");
  const result = await poll();
  expect(result.path).toBe(join(directory, "手表-开盒-2.mp4"));
  expect(readFileSync(original, "utf8")).toBe("existing file");
  expect(readFileSync(result.path!, "utf8")).toBe("0000ftypisomfixture");
  expect(readdirSync(directory)).toHaveLength(2);
});

test("polling waits for another process to release the video binding database", async () => {
  const { root } = fixture(async () => reply("RUNNING"));
  const names = videoTaskFilenames(root);
  const binding = "cloud:" + "b".repeat(64);
  names.bind(root, "task-a", binding);
  // The reader is synchronous, so a timer on this thread could never release the lock.
  const writer = Bun.spawn([process.execPath, "-e", `
    import { Database } from "bun:sqlite";
    using db = new Database(process.argv.at(-1));
    db.run("BEGIN EXCLUSIVE");
    console.log("locked");
    await Bun.sleep(250);
    db.run("ROLLBACK");
  `, join(root, "cache", "videogen-filenames.sqlite3")], { stdout: "pipe", stderr: "inherit" });
  try {
    const ready = await writer.stdout.getReader().read();
    expect(new TextDecoder().decode(ready.value).trim()).toBe("locked");
    expect(names.binding(root, "task-a")).toBe(binding);
  } finally {
    expect(await writer.exited).toBe(0);
  }
});

test("task names are scoped to the workspace and Bailian workspace and expire after 24 hours", async () => {
  const { root, run } = fixture(async () => reply("RUNNING"));
  await run({ prompt: "watch", filename: "手表-开盒" });
  const names = videoTaskFilenames(root);
  const task = { workspace: root, workspaceId: "ws-1", taskId: "task-a" };
  expect(names.get(task)).toBe("手表-开盒");
  expect(names.get({ ...task, workspace: join(root, "other") })).toBeUndefined();
  expect(names.get({ ...task, workspaceId: "ws-2" })).toBeUndefined();
  expect(names.get({ ...task, taskId: "task-b" })).toBeUndefined();
  try {
    setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
    expect(names.get(task)).toBeUndefined();
  } finally { setSystemTime(); }
});

test("an immediately successful submission saves the chosen MP4 name without a separate poll", async () => {
  const { run } = fixture(async url => String(url).endsWith("video-synthesis")
    ? reply("SUCCEEDED", { video_url: "https://video.example/result" }) : new Response("0000ftypisomfixture"));
  const result = await run({ prompt: "watch", filename: "watch-demo.mp4" });
  expect(basename(result.path!)).toBe("watch-demo.mp4");
});

test("bounded waits return the original task ID; errors preserve the provider detail and redact secrets", async () => {
  let polls = 0;
  const { run } = fixture(async () => ++polls <= 4 ? reply("PENDING") : reply("FAILED", { code: "InvalidParameter", message: "invalid source " + key }));
  expect(await run({ task_id: "task-a" })).toMatchObject({ task_id: "task-a", status: "PENDING" });
  expect(polls).toBe(4);
  const error = await run({ task_id: "task-a" }).catch(e => String(e));
  expect(error).toContain("task-a: InvalidParameter invalid source ***");
  expect(error).not.toContain(key);
});

test("invalid input, read-only and aborted calls cannot reach the provider", async () => {
  let calls = 0;
  const { run } = fixture(async () => { calls++; return reply("PENDING"); });
  for (const bad of [{}, { media: [first, first] }, { media: [last, audio] }, { task_type: "edit", media: [image] },
    { prompt: "x", filename: 123 }, { task_id: "task-a", filename: "new" },
    { task_type: "extend", media: [video, image] }, { task_type: "edit", media: [video], duration: 5 },
    { prompt: "x", duration: 1 }, { prompt: "x", task_id: "task-a" }, { task_id: "../unsafe" }]) expect(() => parseRequest(bad)).toThrow();
  await expect(run({ prompt: "x" }, "read-only")).rejects.toThrow("read-only");
  await expect(run({ prompt: "x" }, "workspace-write", AbortSignal.abort())).rejects.toThrow();
  expect(calls).toBe(0);
});

test("failed downloads leave no final or partial artifact; the original task can be queried again", async () => {
  const { root, run } = fixture(async url => String(url).endsWith("/tasks/task-a")
    ? reply("SUCCEEDED", { video_url: "https://video.example/result" }) : new Response("<html>error</html>"));
  await expect(run({ task_id: "task-a" })).rejects.toThrow("task-a");
  const dir = join(root, ".lxeagent/artifacts/videos");
  expect(existsSync(dir)).toBe(true);
  expect(readdirSync(dir)).toEqual([]);
});

test("an unnamed task remembers the original credential source without storing the key", async () => {
  const { root } = fixture(async () => reply("PENDING"));
  const binding = "cloud:" + "a".repeat(64);
  const policy = { sessionId: "s", workspaceRoot: root, mode: "workspace-write" as const };
  const signal = new AbortController().signal;
  const make = () => createVideoService(new ExecutionPaths(root), async (_signal, resume) => ({
    apiKey: key, workspaceId: "ws-test", binding: resume ?? binding,
  }), async () => reply("PENDING"), 0);
  await make()({prompt:"hello"}, policy, signal);
  expect(videoTaskFilenames(root).binding(root, "task-a")).toBe(binding);
  expect(readFileSync(join(root, "cache", "videogen-filenames.sqlite3")).includes(key)).toBe(false);
  const wrong = createVideoService(new ExecutionPaths(root), async (_signal, resume) => {
    expect(resume).toBe(binding);
    return { apiKey: key, workspaceId: "ws-other", binding: "local:" + "b".repeat(64) };
  }, async () => { throw new Error("must not contact provider"); });
  await expect(wrong({task_id:"task-a"}, policy, signal)).rejects.toThrow("source changed");
  expect((await make()({task_id:"task-a"}, policy, signal)).task_id).toBe("task-a");
});
