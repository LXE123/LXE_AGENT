import { createHash } from "node:crypto";
import { contextCategories, type ContextBreakdown } from "@lxe/protocol/context-display";
import type { RuntimeMessage } from "./types";

export interface ContextTokenAnchor {
  version: 1;
  requestId: string;
  fingerprint: string;
  estimatedInput: number;
  actualInput: number;
}
export interface ContextMeasurement {
  breakdown?: ContextBreakdown;
  tokens: number;
  estimatedTokens: number;
  source: "estimated" | "usage_calibrated";
  contextWindowTokens: number;
}

/** Apply provider calibration to the total once. Rounding cumulative boundaries preserves the exact displayed sum. */
export function fitContextBreakdown(parts: ContextBreakdown, measurement: ContextMeasurement, limit: number): ContextBreakdown {
  const capacity = measurement.contextWindowTokens;
  const used = Math.min(measurement.tokens, capacity);
  const total = contextCategories.reduce((sum, key) => sum + parts[key], 0);
  let cumulative = 0, allocated = 0;
  for (const key of contextCategories) {
    cumulative += parts[key];
    const end = total ? Math.round(used * cumulative / total) : 0;
    parts[key] = end - allocated;
    allocated = end;
  }
  if (!total) parts.messages = used;
  parts.reserved = capacity - Math.max(used, limit);
  return parts;
}
export function validContextAnchor(value: unknown): value is ContextTokenAnchor {
  if (!value || typeof value !== "object") return false;
  const a = value as ContextTokenAnchor;
  return a.version === 1 && typeof a.requestId === "string" && a.requestId.length > 0 &&
    typeof a.fingerprint === "string" && /^[a-f0-9]{64}$/.test(a.fingerprint) &&
    Number.isSafeInteger(a.estimatedInput) && a.estimatedInput >= 0 &&
    Number.isSafeInteger(a.actualInput) && a.actualInput > 0;
}
export function latestContextAnchor(messages: readonly RuntimeMessage[]): ContextTokenAnchor | undefined {
  for (const message of [...messages].reverse()) {
    if ((message.role === "assistant" || message.role === "compactionSummary") &&
      validContextAnchor(message.contextTokenAnchor)) return message.contextTokenAnchor;
  }
  return undefined;
}
export function contextFingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
export function measureContext(
  messages: readonly RuntimeMessage[], estimatedTokens: number,
  fingerprint: string | undefined, contextWindowTokens: number,
): ContextMeasurement {
  const anchor = latestContextAnchor(messages);
  const calibrated = anchor !== undefined && fingerprint !== undefined && anchor.fingerprint === fingerprint;
  return {
    tokens: calibrated ? Math.max(0, anchor.actualInput + estimatedTokens - anchor.estimatedInput) : estimatedTokens,
    estimatedTokens, source: calibrated ? "usage_calibrated" : "estimated", contextWindowTokens,
  };
}
