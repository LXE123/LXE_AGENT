import { createLogger, sanitizeLogValue } from "@lxe/core";
import { normalizeUsageOwner } from "../../statistics/usage-owner";
import { nativeCloudFetch, readCloudReceipt } from "../../tooling/cloud-http";

export type Environment = Record<string, string | undefined>;

function rejectsSkillHints(text: string): boolean {
  try {
    const { detail } = JSON.parse(text);
    return Array.isArray(detail) && detail.length > 0 && detail.every(error =>
      error?.type === "extra_forbidden" && Array.isArray(error.loc) &&
      ["client_version", "name_zh", "team_skill_id", "team_skill_version"].includes(error.loc.at(-1)));
  } catch {
    return false;
  }
}

export class UploadError extends Error {
  constructor(message: string, readonly status?: number, readonly retryMs?: number, readonly invalidRow?: number) {
    super(message);
  }
}

const logger = createLogger("runtime.usage-sync");
const MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;

function retryAfter(value: string | null, stream: keyof typeof endpoints): number | undefined {
  if (!value) return;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  if (ms > MAX_RETRY_AFTER_MS) {
    logger.warn("usage_retry_after_capped", { stream, delay_ms: MAX_RETRY_AFTER_MS });
    return MAX_RETRY_AFTER_MS;
  }
  if (Number.isFinite(ms)) return Math.max(1000, ms);
}

// Only an indexed value error is evidence against a row. Missing fields, new
// enum values and unknown keys may indicate incompatible versions. Keep those queued.
function invalidRow(text: string, key: string): number | undefined {
  try {
    const errors = JSON.parse(text).detail;
    if (!Array.isArray(errors)) return;
    if (errors.length && errors.every(e => Array.isArray(e.loc) && e.loc.includes(key) && [
      "greater_than", "greater_than_equal", "less_than", "less_than_equal",
      "string_too_short", "string_too_long", "string_pattern_mismatch", "finite_number",
    ].includes(e.type) && Number.isSafeInteger(e.loc[e.loc.indexOf(key) + 1]))) {
      return Math.min(...errors.map(e => e.loc[e.loc.indexOf(key) + 1]));
    }
  } catch { /* An unrecognized rejection never permits skipping a record. */ }
}

export const envText = (env: Environment, name: string, fallback = ""): string => String(env[name] ?? fallback).trim();
export const envBoolean = (env: Environment, name: string, fallback = false): boolean => {
  const value = envText(env, name).toLowerCase();
  if (["1", "true", "yes", "on"].includes(value)) return true;
  if (["0", "false", "no", "off"].includes(value)) return false;
  return fallback;
};
function uploadTransport(environment: Environment, serverUrl: string) {
  const proxy = environment.LXE_CLOUD_PROXY_URL ?? "";
  const port = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/?$/u.exec(proxy)?.[1];
  const token = envText(environment, "LXE_CLOUD_PROXY_TOKEN");
  const upstream = envText(environment, "LXE_CLOUD_PROXY_UPSTREAM").replace(/\/+$/u, "");
  const headers = new Headers({ "X-LXE-Client": "cli", "content-type": "application/json" });
  if (port && Number(port) <= 65535 && upstream === serverUrl && token) {
    headers.set("X-LXE-Proxy-Token", token);
    return { url: "http://127.0.0.1:" + port, headers };
  }
  return { url: serverUrl, headers };
}

export type UsageFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
export type Payload = {
  body: string; count: number; last: number; legacyBody?: () => string;
};

const endpoints = {
  turns: ["POST", "turn-usage/batches"],
  media: ["POST", "media-usage/batches"],
  inventory: ["PUT", "team-skill-inventory"],
} as const;

export class UsageTransport {
  constructor(
    private readonly env: Environment,
    private readonly send: UsageFetch = (url, init) => nativeCloudFetch(String(url))(url, init),
  ) {}

  get serverUrl() { return envText(this.env, "LXE_DATA_SERVER_URL").replace(/\/+$/, ""); }
  get owner() { return normalizeUsageOwner(this.env.LXE_USAGE_OWNER); }
  get enabled() {
    return envBoolean(this.env, "LXE_DATA_SERVER_ENABLED") && !!this.serverUrl && this.owner !== "unattributed";
  }

  async upload(kind: keyof typeof endpoints, payload: Payload, signal: AbortSignal): Promise<number> {
    const [method, path] = endpoints[kind];
    const transport = uploadTransport(this.env, this.serverUrl);
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
    let body = payload.body;
    const request = async () => {
      try {
        deadline.throwIfAborted();
        const response = await this.send(transport.url + "/api/v1/agent-data/" + path, {
          method, headers: transport.headers, redirect: "error", body, signal: deadline,
        });
        const raw = await readCloudReceipt(response);
        deadline.throwIfAborted();
        return { response, raw };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new UploadError("cloud data server request failed: " + sanitizeLogValue(message));
      }
    };
    let { response, raw } = await request();
    if (response.status === 422 && payload.legacyBody && !raw.truncated && rejectsSkillHints(raw.text)) {
      body = payload.legacyBody();
      ({ response, raw } = await request());
    }
    if (!response.ok) {
      throw new UploadError(
        "cloud data server returned HTTP " + response.status + ": " + sanitizeLogValue(raw.text),
        response.status,
        response.status === 429 ? retryAfter(response.headers.get("Retry-After"), kind) : undefined,
        response.status === 422 && !raw.truncated ? invalidRow(raw.text, kind === "turns" ? "turns" : "events") : undefined,
      );
    }
    try {
      if (raw.truncated) throw Error("response exceeded 1 MiB [truncated]");
      const ack = JSON.parse(raw.text);
      if (!ack || typeof ack !== "object" || Array.isArray(ack)) throw Error("ACK must be an object");
      if ((ack.status !== undefined && ack.status !== "ok") ||
          ack.accepted_count !== payload.count || ack.accepted_through_sequence !== payload.last) {
        throw Error("unexpected count or sequence");
      }
    } catch (error) {
      throw new UploadError("cloud data server returned an invalid ACK: " +
        sanitizeLogValue(String(error)) + "; response=" + sanitizeLogValue(raw.text));
    }
    return Buffer.byteLength(body);
  }
}
