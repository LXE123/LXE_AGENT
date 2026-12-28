import { createLogger, sanitizeLogValue } from "@lxe/core";
import type { JsonObject } from "@lxe/protocol";
import type { UsageStream } from "../../state/usage-progress";
import { UploadError, type Payload, type UsageTransport } from "./transport";
import type { UsageSyncServiceOptions } from "./types";

const logger = createLogger("runtime.usage-sync");
const MAX_BYTES = 1024 * 1024;
const PAGE = 200;
const MAX_BATCHES = 10;
const RETENTION_SECONDS = 365 * 86_400;

export interface BatchSource {
  stream: UsageStream;
  field: "turns" | "events";
  load(cutoff: number, limit: number, owner: string): { rows: JsonObject[]; more: boolean };
  prepare(): {
    envelope: string;
    hinted?: string;
    enrich?: (row: JsonObject) => JsonObject;
    legacy?: (row: JsonObject) => JsonObject;
  };
}

export interface UploadResult {
  accepted_count: number;
  accepted_through_sequence: number;
  batches: number;
  has_more: boolean;
  quarantined: number;
}

// Serialize each item once. Include commas, envelope and any optional version in the UTF-8 budget.
function pack(source: BatchSource, rows: JsonObject[]): Payload | string {
  const { envelope, hinted, enrich, legacy } = source.prepare();
  const prefix = (header: string) => header.slice(0, -1) + ',"' + source.field + '":[';
  const plain = prefix(envelope);
  const extended = hinted ? prefix(hinted) : plain;
  const plainBytes = Buffer.byteLength(plain) + 2;
  const extendedBytes = Buffer.byteLength(extended) + 2;
  const encoded: string[] = [];
  let bytes = 0;
  let useHints = false;
  for (const row of rows) {
    if (typeof row.localError === "string") {
      if (!encoded.length) return row.localError;
      break;
    }
    const enriched = enrich?.(row) ?? row;
    let item = JSON.stringify(enriched);
    const next = bytes + Buffer.byteLength(item) + (encoded.length ? 1 : 0);
    const needsHints: boolean = useHints || enriched !== row;
    if (next + (needsHints ? extendedBytes : plainBytes) > MAX_BYTES) {
      if (encoded.length) break;
      if (needsHints && legacy) item = JSON.stringify(legacy(row));
      if (Buffer.byteLength(item) + plainBytes > MAX_BYTES) return "Usage record exceeds 1 MiB client batch limit";
      encoded.push(item);
      break;
    }
    useHints = needsHints;
    encoded.push(item);
    bytes = next;
  }
  const count = encoded.length;
  return {
    body: (useHints ? extended : plain) + encoded.join(",") + "]}",
    count, last: Number(rows[count - 1]!.sequence),
    ...(useHints && legacy ? {
      legacyBody: () => plain + rows.slice(0, count).map(row => JSON.stringify(legacy(row))).join(",") + "]}",
    } : {}),
  };
}

export async function uploadBatches(source: BatchSource, { store }: UsageSyncServiceOptions,
  transport: UsageTransport, signal: AbortSignal): Promise<UploadResult> {
  const { stream } = source;
  const owner = transport.owner;
  const cutoff = Date.now() / 1000 - RETENTION_SECONDS;
  const result = { accepted_count: 0, accepted_through_sequence: 0, batches: 0, has_more: false, quarantined: 0 };
  const quarantine = (sequence: number, reason: string) => {
    const diagnostic = String(sanitizeLogValue(reason)).slice(0, 1024);
    store.quarantineUsage(stream, sequence, owner, diagnostic);
    logger.warn("usage_row_quarantined", { stream, sequence, reason: diagnostic });
    result.quarantined++;
  };

  // A 413 lowers this round's ceiling. A 422 only narrows the next probe.
  let batchLimit = PAGE;
  let probeLimit: number | undefined;
  for (let attempt = 0; attempt < MAX_BATCHES; attempt++) {
    signal.throwIfAborted();
    const { rows, more } = source.load(cutoff, probeLimit ?? batchLimit, owner);
    probeLimit = undefined;
    if (!rows.length) { result.has_more = false; break; }
    const payload = pack(source, rows);
    result.has_more = true;
    if (typeof payload === "string") {
      quarantine(Number(rows[0]!.sequence), payload);
    } else {
      let bytes: number;
      try {
        bytes = await transport.upload(stream, payload, signal);
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof UploadError)) throw error;
        // Send a valid prefix first. Only skip an individually rejected row,
        // and never skip data on auth failure or incompatible schemas.
        if (error.status === 413 && payload.count > 1) {
          batchLimit = Math.ceil(payload.count / 2);
          continue;
        }
        const index = error.invalidRow;
        if (index === undefined || index < 0 || index >= payload.count) throw error;
        if (payload.count > 1) {
          probeLimit = Math.max(1, index);
          continue;
        }
        quarantine(payload.last, error.message);
        continue;
      }
      signal.throwIfAborted();
      store.acknowledgeUsage(stream, payload.last, owner);
      result.accepted_count += payload.count;
      result.accepted_through_sequence = payload.last;
      result.batches++;
      result.has_more = more || payload.count < rows.length;
      logger.info(stream === "turns" ? "data_sync_batch_uploaded" : "media_usage_batch_uploaded", {
        stream, accepted_count: payload.count, accepted_through_sequence: payload.last, batch_bytes: bytes,
      });
    }
    if (!result.has_more) break;
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  if (result.accepted_count) logger.info("data_sync_uploaded", { target: "cloud", stream, ...result });
  return result;
}
