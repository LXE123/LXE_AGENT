import { affectsFinalGeneration, projectConversation, publicMessage, transcriptAttachment, type ConversationImageView } from "../display/conversation-projection";
import type { ConversationItem, ConversationTurnMeta, SessionArtifactPayload } from "@lxe/protocol";
import { fallbackSessionTitle, type SessionTitleState, type SessionTitleSource } from "./session-title";
import { nextForkTitle } from "./session-fork-title";
import { parseModelSelection } from "./model-selection";
import { DEFAULT_PERMISSION_MODE, parsePermissionMode, type PermissionMode } from "@lxe/protocol";
import { validContextDisplaySnapshot, type ContextDisplaySnapshot } from "@lxe/protocol";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { appendFile, mkdir, open, readFile, rename, stat, truncate, unlink } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { randomUUID } from "node:crypto";
import { Database } from "bun:sqlite";
import type { SQLQueryBindings } from "bun:sqlite";
import type { JsonObject, JsonValue, SessionWorkspaceRequest, WorkspaceContext } from "@lxe/protocol";
import type {
  RuntimeMessage,
  MessageWriteReceipt,
  ToolResultDisplay,
  RuntimeModelSelection,
  RuntimeArtifactRecord,
  RuntimeImageViewRecord,
  RuntimeAttachmentRecord,
  RuntimeSessionRecord,
  MediaUsageRecord,
  RuntimeStore,
  RuntimeTurnContextRecord,
  RuntimeTurnUsageRecord,
} from "../engine/types";
import {
  createLogger,
  sameWorkspaceContext,
  SessionWorkspaceMismatchError,
  workspaceContextFrom,
} from "@lxe/core";
import {
  TRANSCRIPT_VERSION,
  applyCodemodeStoreEvent,
  applyToolsLoadedEvent,
  applyTranscriptEvent,
  createContextPatchEvent,
  normalizeTranscriptMessage,
  legacyTranscriptMigrationHint,
  scanTranscriptBuffer,
  transcriptDisplayMarker,
  transcriptReplacementKind,
  transcriptHeader,
  tryParseTranscriptEvent,
} from "./transcript";
import { allPrepared, getPrepared, parseObject, text } from "./sql";
import { indexHistoryImages, extractHistoryImage, type HistoryImageLocation } from "./history-images";
import type { ConversationImagePreviewSource } from "./history-images";
import { transcriptImageView, indexImageView } from "./image-views";
import { transcriptExecCompletion, indexExecCompletion, type ExecCompletion } from "./exec-completions";
import { currentTurnId, headerTurnEnds, isTerminalStatus, legacyTurnEnds, publishTranscript, startsTurn, type TerminalStatus } from "./transcript-nodes";
import type { ToolReference } from "../tooling/tool-reference";
import { UsageStore } from "./usage-store";
import { SessionStatusStore } from "./session-status-store";
import type { SessionStatusRequest, SessionRunSummary } from "@lxe/protocol/session-status";

const transcriptArtifact = (event: JsonObject): RuntimeArtifactRecord | undefined => {
  if (text(event.kind) !== "artifact") return undefined;
  const artifact = {
    artifact_id: text(event.artifact_id),
    turn_id: text(event.turn_id),
    tool_call_id: text(event.tool_call_id),
    path: text(event.path),
    name: basename(text(event.path)),
    ts: Number(event.ts ?? 0),
  };
  if (
    !artifact.artifact_id || !artifact.turn_id || !artifact.tool_call_id || !artifact.path || !artifact.name
    || !isAbsolute(artifact.path) || !Number.isFinite(artifact.ts) || artifact.ts < 0
  ) {
    return undefined;
  }
  return artifact;
};

interface TranscriptTurnError {
  turn_id: string;
  message: string;
  ts: number;
}

const transcriptTurnError = (event: JsonObject): TranscriptTurnError | undefined => {
  if (text(event.kind) !== "turn_error") return undefined;
  const error = {
    turn_id: text(event.turn_id),
    message: text(event.message),
    ts: Number(event.ts ?? 0),
  };
  if (!error.turn_id || !error.message || !Number.isFinite(error.ts) || error.ts < 0) return undefined;
  return error;
};

const publicArtifact = (artifact: RuntimeArtifactRecord): SessionArtifactPayload => ({
  artifact_id: artifact.artifact_id,
  turn_id: artifact.turn_id,
  tool_call_id: artifact.tool_call_id,
  name: artifact.name,
});

const transcriptEventTimestamp = (event: JsonObject): number => {
  const timestamp = Number(event.ts ?? 0);
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : 0;
};

const mergeObjects = (base: JsonObject, patch: JsonObject): JsonObject => {
  const merged: JsonObject = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    const current = merged[key];
    merged[key] = value !== null && typeof value === "object" && !Array.isArray(value) &&
      current !== null && typeof current === "object" && !Array.isArray(current)
      ? mergeObjects(current as JsonObject, value as JsonObject)
      : value;
  }
  return merged;
};

const retiredWorkspaceColumn = ["workspace", "server", "scope"].join("_");

const humanTitleText = (message: RuntimeMessage, reason: string): string => {
  if (message.role !== "user" || !["turn_input", "user_input", "inbound"].includes(reason)) return "";
  return typeof message.content === "string" ? message.content : message.content
    .filter(block => block.type === "text" && typeof block.text === "string").map(block => String(block.text)).join(" ");
};

interface TranscriptDisplayPage {
  items: ConversationItem[];
  page: JsonObject;
  turns: ConversationTurnMeta[];
}

export class InvalidTranscriptCursorError extends Error {
  override readonly name = "InvalidTranscriptCursorError";
}

const displayGroupCursor = (sessionId: string, groupNumber: number): string =>
  `dg1_${Buffer.from(JSON.stringify([sessionId, groupNumber]), "utf8").toString("base64url")}`;

const displayGroupNumber = (sessionId: string, cursor: string): number => {
  try {
    if (!cursor.startsWith("dg1_")) throw new Error("unsupported cursor version");
    const decoded: unknown = JSON.parse(Buffer.from(cursor.slice(4), "base64url").toString("utf8"));
    if (!Array.isArray(decoded) || decoded.length !== 2 || decoded[0] !== sessionId
      || !Number.isSafeInteger(decoded[1]) || Number(decoded[1]) < 0
      || displayGroupCursor(sessionId, Number(decoded[1])) !== cursor) {
      throw new Error("cursor payload is invalid");
    }
    return Number(decoded[1]);
  } catch (cause) {
    throw new InvalidTranscriptCursorError("message cursor is invalid or belongs to another session", { cause });
  }
};

const displayWindow = (
  sessionId: string,
  total: number,
  options: DashboardSessionPageOptions,
): { limit: number; start: number; end: number } => {
  const limit = Math.max(1, Math.min(Math.trunc(options.limit), 200));
  if (options.before !== undefined && options.after !== undefined) throw new InvalidTranscriptCursorError("before and after are mutually exclusive");
  if (options.after !== undefined) {
    const start = displayGroupNumber(sessionId, options.after) + 1;
    if (start > total) throw new InvalidTranscriptCursorError("message cursor is outside the current transcript");
    return { limit, start, end: Math.min(total, start + limit) };
  }
  const end = options.before === undefined ? total : displayGroupNumber(sessionId, options.before);
  if (end < 0 || end > total || (options.before !== undefined && end === total)) {
    throw new InvalidTranscriptCursorError("message cursor is outside the current transcript");
  }
  return { limit, start: Math.max(0, end - limit), end };
};

const displayPageMetadata = (
  sessionId: string,
  total: number,
  rawMessageTotal: number,
  limit: number,
  start: number,
  end: number,
): JsonObject => ({
  total,
  raw_message_total: rawMessageTotal,
  limit,
  oldest_cursor: start < end ? displayGroupCursor(sessionId, start) : null,
  newest_cursor: start < end ? displayGroupCursor(sessionId, end - 1) : null,
  previous_cursor: start > 0 ? displayGroupCursor(sessionId, start) : null,
  has_previous: start > 0,
  has_next: end < total,
  next_cursor: end < total && end > start ? displayGroupCursor(sessionId, end - 1) : null,
  group_cursors: Array.from({ length: end - start }, (_, i) => displayGroupCursor(sessionId, start + i)),
});

interface DisplayGroup {
  number: number;
  events: JsonObject[];
  turnId: string;
  laterGeneration?: boolean;
}

const displayRole = (message: JsonObject): string =>
  message.role === "user" && Array.isArray(message.content) && message.content.length > 0
    && message.content.every(b => parseObject(b).type === "tool_result") ? "tool" : text(message.role);

const markerTurnId = (event: JsonObject, openTurnId: string): string =>
  transcriptReplacementKind(event) === "compaction" ? openTurnId : "";

/** Advance after assigning the event an owner, since a v2 end may be the compaction itself. */
function openTurnAfter(event: JsonObject, openTurnId: string, latestTurnId: string, legacyEnds: ReadonlyMap<string, string>): string {
  // Older transcripts could omit the turn_input reason on the initial user message.
  const firstInput = !latestTurnId && event.kind === "message" && (!event.reason || event.reason === "runtime")
    && displayRole(parseObject(event.message)) === "user";
  if (typeof event.turn_id === "string" && event.turn_id && (startsTurn(event) || firstInput)) openTurnId = event.turn_id;
  if (event.kind === "turn_end" && event.turn_id === openTurnId) return "";
  if (typeof event.id === "string" && legacyEnds.get(openTurnId) === event.id) return "";
  return openTurnId;
}

interface DisplayMetadata {
  imageViews: ConversationImageView[];
  completions: ExecCompletion[];
}

function projectDisplayGroups(sessionId: string, groups: DisplayGroup[], turns: ConversationTurnMeta[], revision: number, metadata: DisplayMetadata) {
  const messages: JsonObject[] = [];
  for (const group of groups) {
    const groupId = displayGroupCursor(sessionId, group.number);
    let ordinal = 0;
    for (const event of group.events) {
      const error = transcriptTurnError(event);
      const marker = transcriptDisplayMarker(event);
      const message = event.kind === "message" ? publicMessage(parseObject(event.message)) : undefined;
      if (!message && !error && !marker) continue;
      messages.push({
        ...(message ?? marker ?? { role: "assistant", content: [{ type: "text", text: error!.message }] }),
        display_id: error?.turn_id ?? `${groupId}:${ordinal}`,
        display_group_id: groupId,
        created_at: transcriptEventTimestamp(event),
        ...(event.tool_display ? { tool_display: event.tool_display } : {}),
        source_reason: error ? "turn_error" : text(event.reason),
        projection_revision: revision,
        later_generation: group.laterGeneration === true,
        turn_id: group.turnId,
      });
      ordinal++;
    }
  }
  return projectConversation(messages, turns, metadata.imageViews, metadata.completions);
}

/** Keep a paired tool at its first visible occurrence, including when its result is on another page. */
function projectWithToolNeighbors(sessionId: string, selected: DisplayGroup[], neighbors: DisplayGroup[],
  turns: ConversationTurnMeta[], revision: number, metadata: DisplayMetadata): ConversationItem[] {
  const visible = new Set(selected.map(group => displayGroupCursor(sessionId, group.number)));
  const groups = [...selected, ...neighbors].sort((left, right) => left.number - right.number);
  return projectDisplayGroups(sessionId, groups, turns, revision, metadata).items.filter(item => visible.has(item.display_group_id));
}

function addArtifacts(turns: ConversationTurnMeta[], artifacts: RuntimeArtifactRecord[]): void {
  const byTurn = new Map(turns.map(t => [t.turn_id, t]));
  const paths = new Set<string>();
  const ids = new Set<string>();
  for (const artifact of artifacts) {
    const key = JSON.stringify([artifact.turn_id, artifact.path]);
    const turn = byTurn.get(artifact.turn_id);
    if (!turn || ids.has(artifact.artifact_id) || paths.has(key)) continue;
    turn.artifacts.push(publicArtifact(artifact));
    ids.add(artifact.artifact_id);
    paths.add(key);
  }
}

export const transcriptDisplayPage = (
  sessionId: string,
  events: JsonObject[],
  options: DashboardSessionPageOptions,
): TranscriptDisplayPage => {
  const groups: DisplayGroup[] = [];
  const latestGeneration = new Map<string, number>();
  const turnEnds = new Map<string, TerminalStatus>();
  const legacyEnds = new Map<string, string>();
  const artifacts: RuntimeArtifactRecord[] = [];
  const metadata: DisplayMetadata = { imageViews: [], completions: [] };
  let pending: DisplayGroup | undefined;
  let contextTurn = "";
  let openTurnId = "";
  let rawTotal = 0;
  for (const event of events) {
    if (event.kind === "exec_finished") {
      const completion = transcriptExecCompletion(event);
      if (completion) metadata.completions.push(completion);
      continue;
    }
    if (event.kind === "turn_end" && isTerminalStatus(event.status)) turnEnds.set(text(event.turn_id), event.status);
    if (event.kind === "transcript_header") for (const end of headerTurnEnds(event)) {
      turnEnds.set(end.turn_id, end.status);
      legacyEnds.set(end.turn_id, end.id);
    }
    const turnBeforeEvent = openTurnId;
    openTurnId = openTurnAfter(event, openTurnId, contextTurn, legacyEnds);
    contextTurn = currentTurnId(event, contextTurn);
    const message = parseObject(event.message);
    const role = displayRole(message);
    const artifact = transcriptArtifact(event);
    if (artifact) artifacts.push(artifact);
    const marker = transcriptDisplayMarker(event);
    const turnId = marker ? markerTurnId(event, turnBeforeEvent) : text(event.turn_id) || contextTurn;
    const isResponse = role === "assistant" || role === "tool" || !!artifact || !!transcriptTurnError(event);
    if (event.kind === "message") rawTotal++;
    else if (event.kind === "image_view") {
      const view = transcriptImageView(event);
      if (view) {
        const { turn_id, tool_call_id, view_id, name, media_type } = view;
        metadata.imageViews.push({ turn_id, tool_call_id, view_id, name, media_type });
        if (pending && !pending.turnId) pending.turnId = view.turn_id;
      }
      continue;
    } else if (!isResponse && !marker) continue;
    if (!isResponse || !pending || turnId && pending.turnId && turnId !== pending.turnId) {
      pending = { number: groups.length, turnId, events: [] };
      groups.push(pending);
    }
    if (isResponse) pending.turnId ||= turnId;
    pending.events.push(event);
    if (affectsFinalGeneration(message, text(event.reason))) latestGeneration.set(pending.turnId, pending.number);
    if (!isResponse) pending = undefined;
  }
  const window = displayWindow(sessionId, groups.length, options);
  const target = options.turnId ? groups.find(group => group.turnId === options.turnId) : undefined;
  const { limit } = window;
  const start = target?.number ?? window.start;
  const end = target ? Math.min(groups.length, start + limit) : window.end;
  const selected = groups.slice(start, end);
  const revision = Math.max(1, events.length);
  const turns = [...new Set(selected.map(g => g.turnId).filter(Boolean))].map((turn_id): ConversationTurnMeta => ({
    turn_id, status: turnEnds.get(turn_id) ?? null, elapsed_ms: null, artifacts: [], revision, persisted_revision: revision,
    ...(turnEnds.has(turn_id) ? { forkable: true } : {}),
  }));
  for (const g of selected) g.laterGeneration = !!g.turnId && (latestGeneration.get(g.turnId) ?? -1) > g.number;
  addArtifacts(turns, artifacts);
  const projection = projectDisplayGroups(sessionId, selected, turns, revision, metadata);
  const neighbors = projection.unpairedToolTurns.size ? groups.filter(group =>
    (group.number < start || group.number >= end) && projection.unpairedToolTurns.has(group.turnId)) : [];
  const items = neighbors.length ? projectWithToolNeighbors(sessionId, selected, neighbors, turns, revision, metadata) : projection.items;
  return { items, turns,
    page: displayPageMetadata(sessionId, groups.length, rawTotal, limit, start, end) };
};

export interface DashboardSessionListOptions {
  limit: number;
  offset: number;
  query?: string;
  workspace_id?: string | null;
}

export interface DashboardSessionPageOptions {
  limit: number;
  before?: string;
  after?: string;
  turnId?: string;
}

interface ReplayCacheEntry {
  path: string;
  size: number;
  mtimeMs: number;
  byteSize: number;
  messages: RuntimeMessage[];
}

interface TranscriptTip {
  size: number;
  mtimeMs: number;
  id: string | null;
  codemodeStore: Map<string, JsonValue>;
  loadedTools: Map<string, ToolReference>;
}

interface TranscriptFileState {
  file_size: number;
  mtime_ms: number;
  indexed_bytes: number;
  event_count: number;
  raw_message_count: number;
  display_group_count: number;
  last_display_kind: string;
  latest_turn_id: string;
  open_turn_id: string;
}

export interface SqliteRuntimeStoreOptions {
  replayCacheMaxEntries?: number;
  replayCacheMaxBytes?: number;
  legacyWorkspace?: WorkspaceContext;
}

interface StoredWorkspace {
  workspace_id: string;
  directory: string;
  display_name: string | null;
  created_at: number;
  session_count: number;
  last_active_at: number;
}

const DEFAULT_REPLAY_CACHE_MAX_ENTRIES = 32;
const DEFAULT_REPLAY_CACHE_MAX_BYTES = 64 * 1024 * 1024;

export class SqliteRuntimeStore implements RuntimeStore {
  private readonly logger = createLogger("runtime.storage");
  private database: Database | undefined;
  private usageStore: UsageStore | undefined;
  private readonly pendingImages = new Map<string, { sessionId: string; turnId: string; image: JsonObject }>();
  private readonly replayCache = new Map<string, ReplayCacheEntry>();
  private readonly tips = new Map<string, TranscriptTip>();
  private readonly writeQueues = new Map<string, Promise<void>>();
  private readonly indexQueues = new Map<string, Promise<void>>();
  private readonly replayCacheMaxEntries: number;
  private readonly replayCacheMaxBytes: number;
  private replayCacheBytes = 0;
  private replayHits = 0;
  private replayMisses = 0;

  constructor(readonly path: string, private readonly options: SqliteRuntimeStoreOptions = {}) {
    this.replayCacheMaxEntries = Math.max(0, Math.trunc(
      options.replayCacheMaxEntries ?? DEFAULT_REPLAY_CACHE_MAX_ENTRIES,
    ));
    this.replayCacheMaxBytes = Math.max(0, Math.trunc(
      options.replayCacheMaxBytes ?? DEFAULT_REPLAY_CACHE_MAX_BYTES,
    ));
  }

  async start(): Promise<void> {
    if (this.database) return;
    mkdirSync(dirname(this.path), { recursive: true });
    const database = new Database(this.path, { create: true, strict: true });
    database.exec("PRAGMA foreign_keys = ON");
    database.exec("PRAGMA busy_timeout = 5000");
    database.exec("PRAGMA journal_mode = WAL");
    this.database = database;
    const hadHistoryImageIndex = database.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'transcript_history_images'").get();
    this.usageStore = new UsageStore(database);
    try {
      database.exec("BEGIN IMMEDIATE");
      database.exec(`
        CREATE TABLE IF NOT EXISTS agent_workspaces (
          directory TEXT PRIMARY KEY,
          display_name TEXT,
          created_at REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS agent_sessions (
          session_id TEXT PRIMARY KEY,
          source TEXT NOT NULL DEFAULT '{}',
          permission_mode TEXT NOT NULL DEFAULT 'danger-full-access',
          workspace_directory TEXT NOT NULL DEFAULT '',
          workspace_worktree TEXT NOT NULL DEFAULT '',
          model TEXT NOT NULL DEFAULT '',
          reasoning_effort TEXT NOT NULL DEFAULT '',
          model_config TEXT NOT NULL DEFAULT '{}',
          created_at REAL NOT NULL,
          last_active_at REAL NOT NULL,
          message_count INTEGER NOT NULL DEFAULT 0,
          tool_call_count INTEGER NOT NULL DEFAULT 0,
          input_tokens INTEGER NOT NULL DEFAULT 0,
          output_tokens INTEGER NOT NULL DEFAULT 0,
          title TEXT NOT NULL DEFAULT '',
          pinned_at REAL NOT NULL DEFAULT 0,
          api_call_count INTEGER NOT NULL DEFAULT 0
        );
        DROP TABLE IF EXISTS agent_session_pending_events;
        CREATE TABLE IF NOT EXISTS transcript_turn_ends (
          session_id TEXT NOT NULL REFERENCES agent_sessions(session_id) ON DELETE CASCADE,
          turn_id TEXT NOT NULL, entry_id TEXT NOT NULL, status TEXT NOT NULL,
          PRIMARY KEY (session_id, turn_id)
        );
        CREATE TABLE IF NOT EXISTS transcript_history_images (
          session_id TEXT NOT NULL, kind TEXT NOT NULL, target_id TEXT NOT NULL, turn_id TEXT NOT NULL,
          byte_start INTEGER NOT NULL, byte_end INTEGER NOT NULL, outer_index INTEGER NOT NULL, inner_index INTEGER NOT NULL,
          PRIMARY KEY (session_id, kind, target_id, turn_id)
        );
        CREATE TABLE IF NOT EXISTS transcript_file_state (
          session_id TEXT PRIMARY KEY,
          file_size INTEGER NOT NULL DEFAULT 0,
          mtime_ms REAL NOT NULL DEFAULT 0,
          indexed_bytes INTEGER NOT NULL DEFAULT 0,
          event_count INTEGER NOT NULL DEFAULT 0,
          raw_message_count INTEGER NOT NULL DEFAULT 0,
          display_group_count INTEGER NOT NULL DEFAULT 0,
          last_display_kind TEXT NOT NULL DEFAULT '',
          latest_turn_id TEXT NOT NULL DEFAULT '',
          open_turn_id TEXT NOT NULL DEFAULT '',
          updated_at REAL NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS transcript_display_groups (
          session_id TEXT NOT NULL,
          group_number INTEGER NOT NULL,
          byte_start INTEGER NOT NULL,
          byte_end INTEGER NOT NULL,
          group_kind TEXT NOT NULL,
          turn_id TEXT NOT NULL DEFAULT '',
          PRIMARY KEY (session_id, group_number)
        );
        CREATE TABLE IF NOT EXISTS transcript_image_views (
          session_id TEXT NOT NULL, view_id TEXT NOT NULL, turn_id TEXT NOT NULL, tool_call_id TEXT NOT NULL,
          path TEXT NOT NULL, name TEXT NOT NULL, media_type TEXT NOT NULL, ts REAL NOT NULL,
          PRIMARY KEY (session_id, view_id), UNIQUE (session_id, turn_id, tool_call_id)
        );
        CREATE TABLE IF NOT EXISTS transcript_exec_completions (
          session_id TEXT NOT NULL REFERENCES agent_sessions(session_id) ON DELETE CASCADE,
          turn_id TEXT NOT NULL, tool_call_id TEXT NOT NULL, exec_id TEXT NOT NULL,
          status TEXT NOT NULL, exit_code INTEGER, duration_ms INTEGER NOT NULL, ts REAL NOT NULL,
          PRIMARY KEY (session_id, turn_id, tool_call_id, exec_id)
        );
        CREATE TABLE IF NOT EXISTS transcript_artifacts (
          session_id TEXT NOT NULL,
          artifact_id TEXT NOT NULL,
          turn_id TEXT NOT NULL,
          tool_call_id TEXT NOT NULL,
          path TEXT NOT NULL,
          name TEXT NOT NULL,
          created_at REAL NOT NULL,
          PRIMARY KEY (session_id, artifact_id)
        );
        CREATE TABLE IF NOT EXISTS transcript_attachments (
          session_id TEXT NOT NULL,
          attachment_id TEXT NOT NULL,
          turn_id TEXT NOT NULL,
          path TEXT NOT NULL,
          name TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          media_type TEXT NOT NULL,
          created_at REAL NOT NULL,
          PRIMARY KEY (session_id, attachment_id)
        );
        CREATE INDEX IF NOT EXISTS idx_transcript_display_groups_session
          ON transcript_display_groups (session_id, group_number);
        CREATE INDEX IF NOT EXISTS idx_transcript_artifacts_turn
          ON transcript_artifacts (session_id, turn_id);
        CREATE INDEX IF NOT EXISTS idx_transcript_attachments_turn
          ON transcript_attachments (session_id, turn_id);
        CREATE INDEX IF NOT EXISTS idx_transcript_attachments_path
          ON transcript_attachments (path COLLATE NOCASE);
      `);
      const fileStateColumns = this.allPrepared<{ name: string }>("PRAGMA table_info(transcript_file_state)");
      if (!fileStateColumns.some(column => column.name === "latest_turn_id")) {
        database.exec("ALTER TABLE transcript_file_state ADD COLUMN latest_turn_id TEXT NOT NULL DEFAULT ''; DELETE FROM transcript_file_state");
      }
      if (!fileStateColumns.some(column => column.name === "open_turn_id")) {
        database.exec("ALTER TABLE transcript_file_state ADD COLUMN open_turn_id TEXT NOT NULL DEFAULT ''; DELETE FROM transcript_file_state");
      }
      const columns = this.allPrepared<{ name: string }>("PRAGMA table_info(agent_sessions)");
      if (!columns.some(column => column.name === "blank")) {
        database.exec("ALTER TABLE agent_sessions ADD COLUMN blank INTEGER NOT NULL DEFAULT 0");
      }
      if (!columns.some((column) => column.name === "reasoning_effort")) {
        database.exec("ALTER TABLE agent_sessions ADD COLUMN reasoning_effort TEXT NOT NULL DEFAULT ''");
      }
      if (!columns.some((column) => column.name === "pinned_at")) {
        database.exec("ALTER TABLE agent_sessions ADD COLUMN pinned_at REAL NOT NULL DEFAULT 0");
      }
      for (const [name, declaration] of [
        ["title_source", "TEXT NOT NULL DEFAULT ''"],
        ["title_version", "INTEGER NOT NULL DEFAULT 0"],
        ["title_input", "TEXT NOT NULL DEFAULT ''"],
        ["title_attempted", "INTEGER NOT NULL DEFAULT 0"],
        // Only sessions admitted after this migration opt into automatic naming.
        ["title_automatic", "INTEGER NOT NULL DEFAULT 0"],
        ["context_display", "TEXT"],
        ["pending_model_selection", "TEXT"],
        ["model_selection_version", "INTEGER NOT NULL DEFAULT 0"],
        ["workspace_directory", "TEXT NOT NULL DEFAULT ''"],
        ["workspace_worktree", "TEXT NOT NULL DEFAULT ''"],
        ["permission_mode", "TEXT NOT NULL DEFAULT 'danger-full-access'"],
      ] as const) {
        if (!columns.some((column) => column.name === name)) {
          database.exec(`ALTER TABLE agent_sessions ADD COLUMN ${name} ${declaration}`);
        }
      }
      if (this.options.legacyWorkspace) {
        const workspace = this.options.legacyWorkspace;
        database.query(`
          UPDATE agent_sessions SET
            workspace_directory = ?, workspace_worktree = ?
          WHERE workspace_directory = '' OR workspace_worktree = ''
        `).run(workspace.directory, workspace.worktree);
      }
      if (columns.some((column) => column.name === retiredWorkspaceColumn)) {
        database.exec(`ALTER TABLE agent_sessions DROP COLUMN ${retiredWorkspaceColumn}`);
      }
      // Group membership is independent from the execution directory. Import old
      // paths once; replay and restarts must never recreate a deleted registration.
      if (!columns.some(column => column.name === "workspace_id")) {
        database.exec("ALTER TABLE agent_sessions ADD COLUMN workspace_id TEXT");
        database.exec("ALTER TABLE agent_workspaces ADD COLUMN workspace_id TEXT");
        database.exec(`
          INSERT OR IGNORE INTO agent_workspaces (directory, created_at)
          SELECT workspace_directory, MIN(created_at) FROM agent_sessions
          WHERE workspace_directory != '' GROUP BY workspace_directory
        `);
        for (const row of this.allPrepared<{ directory: string }>("SELECT directory FROM agent_workspaces")) {
          database.query("UPDATE agent_workspaces SET workspace_id = ? WHERE directory = ?").run(randomUUID(), row.directory);
        }
        if (this.options.legacyWorkspace) this.ensureWorkspace(this.options.legacyWorkspace.directory);
        database.exec(`UPDATE agent_sessions SET workspace_id =
          (SELECT workspace_id FROM agent_workspaces WHERE directory = agent_sessions.workspace_directory)`);
      }
      database.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_workspaces_id ON agent_workspaces (workspace_id)");
      database.exec("CREATE INDEX IF NOT EXISTS idx_agent_sessions_group ON agent_sessions (workspace_id)");
      UsageStore.migrate(database);
      SessionStatusStore.migrate(database);
      if (!hadHistoryImageIndex) database.exec("DELETE FROM transcript_file_state");
      const displayGroupColumns = this.allPrepared<{ name: string }>(
        "PRAGMA table_info(transcript_display_groups)",
      );
      if (!displayGroupColumns.some((column) => column.name === "turn_id")) {
        database.exec(`
          ALTER TABLE transcript_display_groups ADD COLUMN turn_id TEXT NOT NULL DEFAULT '';
          DELETE FROM transcript_display_groups;
          DELETE FROM transcript_file_state;
        `);
      }
      if (!displayGroupColumns.some(column => column.name === "has_generation")) {
        database.exec("ALTER TABLE transcript_display_groups ADD COLUMN has_generation INTEGER NOT NULL DEFAULT 0");
        database.exec("DELETE FROM transcript_file_state");
      }
      database.exec("CREATE INDEX IF NOT EXISTS idx_transcript_display_turn ON transcript_display_groups (session_id, turn_id, group_number)");
      database.exec("COMMIT");
      await this.catchUpTranscriptIndexes();
    } catch (error) {
      try { database.exec("ROLLBACK"); } catch { /* Preserve the startup failure. */ }
      this.database = undefined;
      this.usageStore = undefined;
      database.close(false);
      this.clearReplayCache();
      throw error;
    }
  }

  async stop(): Promise<void> {
    await Promise.all([...this.writeQueues.values(), ...this.indexQueues.values()]);
    this.tips.clear();
    this.pendingImages.clear();
    this.database?.close(false);
    this.database = undefined;
    this.usageStore = undefined;
    this.clearReplayCache();
  }

  async ensureSession(request: SessionWorkspaceRequest): Promise<void> {
    const sessionId = text(request.session_id);
    if (!sessionId) throw new Error("session_id required");
    const workspace = workspaceContextFrom(request.workspace);
    const incomingSource = parseObject(request.source);
    const current = this.getPrepared<{
      source: string;
      workspace_directory: string;
      workspace_worktree: string;
    }>(
      `SELECT source, workspace_directory, workspace_worktree
       FROM agent_sessions WHERE session_id = ?`,
      sessionId,
    );
    const currentWorkspace = current ? this.workspaceFromRow(current) : undefined;
    if (currentWorkspace && !sameWorkspaceContext(currentWorkspace, workspace)) {
      throw new SessionWorkspaceMismatchError(sessionId);
    }
    const source = mergeObjects(current ? parseObject(current.source) : {}, incomingSource);
    const now = Date.now() / 1_000;
    this.db().transaction(() => {
      this.db().query(`
        INSERT INTO agent_sessions (
          session_id, source, workspace_directory, workspace_worktree, permission_mode,
          created_at, last_active_at, title_automatic, workspace_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, (SELECT workspace_id FROM agent_workspaces WHERE directory = ?))
        ON CONFLICT(session_id) DO UPDATE SET
          source = excluded.source,
          workspace_directory = excluded.workspace_directory,
          workspace_worktree = excluded.workspace_worktree,
          last_active_at = excluded.last_active_at
      `).run(sessionId, JSON.stringify(source), workspace.directory, workspace.worktree, DEFAULT_PERMISSION_MODE, now, now, workspace.directory);
      if (request.entry_text !== undefined) {
        this.db().query("UPDATE agent_sessions SET blank = 0 WHERE session_id = ?").run(sessionId);
      }
    })();
  }

  /** Only this admission path creates blanks; legacy zero-message sessions stay visible. */
  createBlankSession(workspace: WorkspaceContext, workspaceId?: string): JsonObject {
    return this.db().transaction(() => {
      const registered = workspaceId === undefined
        ? this.getPrepared<StoredWorkspace>("SELECT * FROM agent_workspaces WHERE directory = ?", workspace.directory)
        : this.getWorkspace(workspaceId);
      if (!registered || registered.directory !== workspace.directory) throw new Error("workspace not found");
      const existing = this.getPrepared<Record<string, unknown>>(
        "SELECT * FROM agent_sessions WHERE workspace_id = ? AND blank = 1 ORDER BY created_at DESC LIMIT 1", registered.workspace_id,
      );
      if (existing) return this.sessionPayload(existing);
      const id = randomUUID().replaceAll("-", ""), now = Date.now() / 1_000;
      this.db().query(`INSERT INTO agent_sessions
        (session_id, source, workspace_directory, workspace_worktree, permission_mode, created_at, last_active_at, blank, title_automatic, workspace_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?)`).run(id, JSON.stringify({ platform: "desktop", chat_type: "dm" }), workspace.directory, workspace.worktree, DEFAULT_PERMISSION_MODE, now, now, registered.workspace_id);
      return this.sessionPayload(this.getPrepared<Record<string, unknown>>("SELECT * FROM agent_sessions WHERE session_id = ?", id)!);
    })();
  }

  async getSession(sessionId: string): Promise<RuntimeSessionRecord | undefined> {
    await this.openTranscript(sessionId);
    await this.enqueueIndexSync(sessionId, this.transcriptPath(sessionId));
    const row = this.getPrepared<{
      session_id: string;
      permission_mode: string;
      source: string;
      workspace_directory: string;
      workspace_worktree: string;
      pending_model_selection: string | null;
      model_selection_version: number;
      model: string;
      reasoning_effort: string;
      model_config: string;
    }>(
      `SELECT session_id, permission_mode, source, workspace_directory, workspace_worktree,
              pending_model_selection, model_selection_version, model, reasoning_effort, model_config
       FROM agent_sessions WHERE session_id = ?`,
      text(sessionId),
    );
    if (!row) return undefined;
    const workspace = this.workspaceFromRow(row);
    if (!workspace) throw new Error(`session workspace is missing: ${row.session_id}`);
    const config = parseObject(row.model_config);
    const selected = row.pending_model_selection ? parseModelSelection(JSON.parse(row.pending_model_selection))
      : row.model && text(config.provider) ? parseModelSelection({
        provider: text(config.provider), model: row.model, effort: row.reasoning_effort,
        credential_source: config.credential_source === "cloud" ? "cloud" : "local",
        thinking_enabled: config.thinking_enabled === true,
      }) : undefined;
    return { session_id: row.session_id, permission_mode: parsePermissionMode(row.permission_mode), source: parseObject(row.source), workspace,
      ...(selected ? { model_selection: selected } : {}), model_selection_version: row.model_selection_version };
  }

  /** Commit selection intent before publishing its rebuildable SQLite projection. */
  async setSessionModelSelection(sessionId: string, selection: RuntimeModelSelection, expectedVersion?: number): Promise<number> {
    const selected = parseModelSelection(selection);
    return this.enqueueSessionWrite(sessionId, async () => {
      const path = this.transcriptPath(sessionId);
      await this.enqueueIndexSync(sessionId, path);
      const row = this.getPrepared<{ model_selection_version: number }>(
        "SELECT model_selection_version FROM agent_sessions WHERE session_id = ?", sessionId);
      if (!row) throw new Error(`session not found: ${sessionId}`);
      if (expectedVersion !== undefined && expectedVersion !== row.model_selection_version) {
        throw new Error(`session model selection changed: expected version ${expectedVersion}, current ${row.model_selection_version}`);
      }
      const version = row.model_selection_version + 1;
      await this.appendTranscriptEvent(sessionId, { kind: "model_selection", selection: selected, version, ts: Date.now() / 1_000 });
      // Selection acknowledgements survive process exit without relying on a later turn.
      const file = await open(path, "r+");
      try { await file.sync(); } finally { await file.close(); }
      this.removeReplayCacheEntry(sessionId);
      await this.enqueueIndexSync(sessionId, path);
      return version;
    });
  }

  /** Explicit session setting; never accepted via source metadata or tool state patches. */
  setSessionPermissionMode(sessionId: string, value: PermissionMode): void {
    const mode = parsePermissionMode(value);
    const result = this.db().query("UPDATE agent_sessions SET permission_mode = ? WHERE session_id = ?")
      .run(mode, text(sessionId));
    if (result.changes === 0) throw new Error(`session not found: ${sessionId}`);
  }

  getSessionPermissionMode(sessionId: string): PermissionMode {
    const row = this.getPrepared<{ permission_mode: string }>("SELECT permission_mode FROM agent_sessions WHERE session_id = ?", text(sessionId));
    if (!row) throw new Error(`session not found: ${sessionId}`);
    return parsePermissionMode(row.permission_mode);
  }

  async appendApprovalEvent(sessionId: string, event: JsonObject): Promise<void> {
    await this.enqueueSessionWrite(sessionId, async () => {
      if (!this.sessionMetadata(sessionId)) throw new Error(`session not found: ${sessionId}`);
      await this.appendTranscriptEvent(sessionId, event);
      this.replayCache.delete(sessionId);
      await this.enqueueIndexSync(sessionId, this.transcriptPath(sessionId));
    });
  }

  clearSessionRuntimeState(sessionId: string): void {
    const safeSessionId = text(sessionId);
    this.db().transaction(() => {
      const row = this.getPrepared<{ source: string }>(
        "SELECT source FROM agent_sessions WHERE session_id = ?",
        safeSessionId,
      );
      if (!row) throw new Error(`session not found: ${safeSessionId}`);
      const source = parseObject(row.source);
      delete source.tool_state;
      this.db().query("UPDATE agent_sessions SET source = ?, last_active_at = ? WHERE session_id = ?")
        .run(JSON.stringify(source), Date.now() / 1_000, safeSessionId);
    })();
  }

  replayCacheStats(): { hits: number; misses: number; entries: number; bytes: number } {
    return {
      hits: this.replayHits,
      misses: this.replayMisses,
      entries: this.replayCache.size,
      bytes: this.replayCacheBytes,
    };
  }

  async loadMessages(sessionId: string): Promise<RuntimeMessage[]> {
    const safeSessionId = text(sessionId);
    return this.enqueueSessionWrite(safeSessionId, async () => {
      await this.prepareTranscript(safeSessionId);
      return this.loadMessagesUnqueued(safeSessionId);
    });
  }

  private async loadMessagesUnqueued(safeSessionId: string): Promise<RuntimeMessage[]> {
    const path = this.transcriptPath(safeSessionId);
    let raw: Uint8Array;
    try {
      const fileStat = await stat(path);
      const cached = this.replayCache.get(safeSessionId);
      if (cached && cached.path === path && cached.size === fileStat.size && cached.mtimeMs === fileStat.mtimeMs) {
        this.replayHits += 1;
        this.touchReplayCache(safeSessionId, cached);
        return structuredClone(cached.messages);
      }
      this.replayMisses += 1;
      raw = await readFile(path);
    } catch (error) {
      this.removeReplayCacheEntry(safeSessionId);
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return this.loadMessagesWithoutTranscript(safeSessionId);
      throw error;
    }
    if (raw.length === 0) return this.loadMessagesWithoutTranscript(safeSessionId);
    let messages: RuntimeMessage[] = [];
    const scanned = scanTranscriptBuffer(raw, 0, true);
    for (const { event } of scanned.lines) messages = applyTranscriptEvent(messages, event);
    const fileStat = await stat(path);
    this.installReplayCacheEntry(safeSessionId, path, fileStat.size, fileStat.mtimeMs, messages);
    return structuredClone(messages);
  }

  async loadTranscriptDisplayPage(
    sessionId: string,
    options: DashboardSessionPageOptions,
  ): Promise<TranscriptDisplayPage> {
    const safeSessionId = text(sessionId);
    const path = this.transcriptPath(safeSessionId);
    await this.openTranscript(safeSessionId);
    const state = await this.enqueueIndexSync(safeSessionId, path);
    if (!state) return transcriptDisplayPage(safeSessionId, [], options);
    return await this.readIndexedDisplayPage(safeSessionId, path, state, options);
  }

  async appendMessage(
    sessionId: string,
    message: RuntimeMessage,
    reason = "runtime",
    turnId = "",
    titleInput?: string,
    toolDisplay?: ToolResultDisplay,
  ): Promise<MessageWriteReceipt> {
    const safeSessionId = text(sessionId);
    return this.enqueueSessionWrite(safeSessionId, async () => {
      const path = this.transcriptPath(safeSessionId);
      // Recover any already-appended title metadata before choosing the first input.
      await this.enqueueIndexSync(safeSessionId, path);
      const cached = this.validCacheBeforeWrite(safeSessionId, path);
      const persisted = structuredClone(message);
      const originalText = titleInput ?? humanTitleText(message, reason);
      const title = fallbackSessionTitle(originalText);
      const state = title ? this.readTitleState(safeSessionId) : undefined;
      const input = state?.input ?? (title && state?.automatic ? {
        id: message.role === "user" ? message.message_id || turnId || randomUUID() : randomUUID(), text: originalText,
      } : undefined);
      const createdAt = Date.now();
      await this.appendTranscriptEvent(safeSessionId, {
        kind: "message",
        ...(toolDisplay ? { tool_display: toolDisplay } : {}),
        message: persisted as unknown as JsonObject,
        reason,
        // This travels with the original input, so a crash before the title append
        // cannot make a later prompt become the first source or include injections.
        ...(input && !state?.input ? { title_input: input } : {}),
        ...(text(turnId) ? { turn_id: text(turnId) } : {}),
        ts: createdAt / 1_000,
      });
      this.db().query("UPDATE agent_sessions SET last_active_at = ?, message_count = message_count + 1 WHERE session_id = ?")
        .run(Date.now() / 1_000, safeSessionId);
      if (input && state?.automatic && !state.title && state.version === 0) {
        await this.appendTranscriptEvent(safeSessionId, {
          kind: "session_title", title: fallbackSessionTitle(input.text), source: "fallback", version: 1,
          input, message_ids: [input.id], ts: Date.now() / 1_000,
        });
      }
      if (cached) await this.appendReplayCacheMessage(safeSessionId, path, cached, persisted);
      else this.removeReplayCacheEntry(safeSessionId);
      const receipt = await this.indexedWriteReceipt(safeSessionId, path, createdAt);
      if (persisted.role === "tool" && Array.isArray(persisted.content)) {
        for (const block of persisted.content) if (block.type === "tool_result") {
          this.pendingImages.delete(JSON.stringify([safeSessionId, turnId, block.tool_call_id]));
        }
      }
      return receipt;
    });
  }

  private async indexedWriteReceipt(sessionId: string, path: string, createdAt: number): Promise<MessageWriteReceipt> {
    const indexed = await this.enqueueIndexSync(sessionId, path);
    if (!indexed) throw new Error(`Transcript index missing after append: ${sessionId}`);
    return { display_group_id: displayGroupCursor(sessionId, indexed.display_group_count - 1),
      created_at: createdAt, persisted_revision: indexed.event_count };
  }

  async appendTurnContext(sessionId: string, context: RuntimeTurnContextRecord): Promise<void> {
    const safeSessionId = text(sessionId);
    await this.enqueueSessionWrite(safeSessionId, async () => {
      const path = this.transcriptPath(safeSessionId);
      const cached = this.validCacheBeforeWrite(safeSessionId, path);
      await this.appendTranscriptEvent(safeSessionId, {
        kind: "turn_context",
        turn_id: text(context.turn_id),
        job_kind: context.job_kind,
        provider: text(context.provider),
        model: text(context.model),
        credential_source: context.credential_source === "cloud" ? "cloud" : "local",
        effort: text(context.effort),
        thinking_enabled: context.thinking_enabled === true,
        provider_generation: Math.max(0, Math.trunc(Number(context.provider_generation ?? 0))),
        ...(context.model_selection_version === undefined ? {} : { model_selection_version: context.model_selection_version }),
        context_window_tokens: Math.max(0, Math.trunc(Number(context.context_window_tokens ?? 0))),
        ts: Number(context.ts ?? Date.now() / 1_000),
      });
      if (cached) await this.refreshReplayCacheMetadata(safeSessionId, path, cached);
      await this.enqueueIndexSync(safeSessionId, path);
    });
  }

  async appendTurnEnd(sessionId: string, turnId: string, status: TerminalStatus): Promise<void> {
    await this.enqueueSessionWrite(sessionId, async () => {
      const path = this.transcriptPath(sessionId);
      const cached = this.validCacheBeforeWrite(sessionId, path);
      await this.appendTranscriptEvent(sessionId, { kind: "turn_end", turn_id: turnId, status, ts: Date.now() / 1_000 });
      if (cached) await this.refreshReplayCacheMetadata(sessionId, path, cached);
      await this.enqueueIndexSync(sessionId, path);
    });
  }

  async readCodemodeStore(sessionId: string): Promise<JsonObject> {
    return this.enqueueSessionWrite(sessionId, async () => {
      const tip = await this.prepareTranscript(sessionId);
      return tip ? structuredClone(Object.fromEntries(tip.codemodeStore)) : {};
    });
  }

  async appendCodemodeStore(
    sessionId: string, turnId: string | undefined, writes: { set: JsonObject; delete: string[] }, signal: AbortSignal,
  ): Promise<void> {
    if (!Object.keys(writes.set).length && !writes.delete.length) return;
    await this.appendToolState(sessionId, { kind: "codemode_store", ...writes }, turnId, signal);
  }

  async readLoadedTools(sessionId: string): Promise<ToolReference[]> {
    return this.enqueueSessionWrite(sessionId, async () => {
      const tip = await this.prepareTranscript(sessionId);
      return tip ? structuredClone([...tip.loadedTools.values()]) : [];
    });
  }

  async appendLoadedTools(sessionId: string, turnId: string, tools: ToolReference[], signal: AbortSignal): Promise<void> {
    if (tools.length) await this.appendToolState(sessionId, { kind: "tools_loaded", tools }, turnId, signal);
  }

  private async appendToolState(sessionId: string, event: JsonObject, turnId: string | undefined, signal: AbortSignal): Promise<void> {
    await this.enqueueSessionWrite(sessionId, async () => {
      const path = this.transcriptPath(sessionId);
      const cached = this.validCacheBeforeWrite(sessionId, path);
      await this.appendTranscriptEvent(sessionId, {
        ...event, ...(turnId ? { turn_id: turnId } : {}), ts: Date.now() / 1_000,
      }, signal);
      if (cached) await this.refreshReplayCacheMetadata(sessionId, path, cached);
      await this.enqueueIndexSync(sessionId, path);
    });
  }

  async appendTurnError(sessionId: string, turnId: string, message: string): Promise<MessageWriteReceipt> {
    const safeSessionId = text(sessionId);
    const safeTurnId = text(turnId);
    const safeMessage = text(message);
    if (!safeSessionId || !safeTurnId || !safeMessage) throw new Error("invalid transcript turn error");
    return this.enqueueSessionWrite(safeSessionId, async () => {
      const path = this.transcriptPath(safeSessionId);
      const cached = this.validCacheBeforeWrite(safeSessionId, path);
      const createdAt = Date.now();
      await this.appendTranscriptEvent(safeSessionId, {
        kind: "turn_error",
        turn_id: safeTurnId,
        message: safeMessage,
        ts: createdAt / 1_000,
      });
      this.db().query("UPDATE agent_sessions SET last_active_at = ? WHERE session_id = ?")
        .run(Date.now() / 1_000, safeSessionId);
      if (cached) await this.refreshReplayCacheMetadata(safeSessionId, path, cached);
      return this.indexedWriteReceipt(safeSessionId, path, createdAt);
    });
  }

  async appendExecCompletion(snapshot: JsonObject): Promise<void> {
    const sessionId = text(snapshot.session_id);
    const completion = transcriptExecCompletion({
      kind: "exec_finished", turn_id: snapshot.origin_turn_id, tool_call_id: snapshot.tool_call_id,
      exec_id: snapshot.exec_id, status: snapshot.status, exit_code: snapshot.exit_code,
      duration_ms: typeof snapshot.duration_sec === "number" ? Math.round(snapshot.duration_sec * 1000) : undefined, ts: snapshot.ended_at,
    });
    if (!sessionId || !completion) throw new Error("invalid exec completion");
    await this.enqueueSessionWrite(sessionId, async () => {
      // The process can finish after a later turn has started, or race session deletion.
      if (!this.getPrepared("SELECT 1 FROM agent_sessions WHERE session_id=?", sessionId)) return;
      const path = this.transcriptPath(sessionId);
      await this.enqueueIndexSync(sessionId, path);
      if (this.getPrepared(`SELECT 1 FROM transcript_exec_completions
        WHERE session_id=? AND turn_id=? AND tool_call_id=? AND exec_id=?`,
        sessionId, completion.turn_id, completion.tool_call_id, completion.exec_id)) return;
      const cached = this.validCacheBeforeWrite(sessionId, path);
      await this.appendTranscriptEvent(sessionId, { kind: "exec_finished", ...completion });
      if (cached) await this.refreshReplayCacheMetadata(sessionId, path, cached);
      await this.enqueueIndexSync(sessionId, path);
    });
  }

  async appendImageView(sessionId: string, candidate: RuntimeImageViewRecord, image?: JsonObject): Promise<void> {
    const view = transcriptImageView({ ...candidate, kind: "image_view" });
    if (!text(sessionId) || !view) throw new Error("invalid transcript image view");
    await this.enqueueSessionWrite(sessionId, async () => {
      const path = this.transcriptPath(sessionId);
      await this.enqueueIndexSync(sessionId, path);
      const existing = this.getPrepared<{ view_id: string }>(
        "SELECT view_id FROM transcript_image_views WHERE session_id = ? AND turn_id = ? AND tool_call_id = ?",
        sessionId, view.turn_id, view.tool_call_id);
      if (existing) {
        if (existing.view_id !== view.view_id) throw new Error("image view identity mismatch");
        return;
      }
      const cached = this.validCacheBeforeWrite(sessionId, path);
      await this.appendTranscriptEvent(sessionId, { kind: "image_view", ...view });
      if (cached) await this.refreshReplayCacheMetadata(sessionId, path, cached);
      await this.enqueueIndexSync(sessionId, path);
      if (image) this.pendingImages.set(JSON.stringify([sessionId, view.turn_id, view.tool_call_id]), { sessionId, turnId: view.turn_id, image });
    });
  }

  clearPendingImageViews(sessionId: string, turnId?: string): void {
    for (const [key, value] of this.pendingImages) {
      if (value.sessionId === sessionId && (turnId === undefined || value.turnId === turnId)) this.pendingImages.delete(key);
    }
  }

  async resolveImagePreview(sessionId: string, kind: "attachment" | "image_view", id: string): Promise<ConversationImagePreviewSource | undefined> {
    const reference = kind === "attachment" ? await this.resolveAttachment(sessionId, id) : await this.resolveImageView(sessionId, id);
    if (!reference) return undefined;
    const targetId = kind === "attachment" ? id : String(reference.tool_call_id);
    const turnId = kind === "attachment" ? "" : reference.turn_id;
    const location = this.getPrepared<HistoryImageLocation>(`SELECT byte_start, byte_end, outer_index, inner_index
      FROM transcript_history_images WHERE session_id = ? AND kind = ? AND target_id = ? AND turn_id = ?`,
      sessionId, kind, targetId, turnId);
    if (location) {
      const bytes = await this.readByteRange(this.transcriptPath(sessionId), location.byte_start, location.byte_end);
      const lines = scanTranscriptBuffer(bytes, location.byte_start, true).lines;
      if (lines.length !== 1) throw new Error("Historical image record is missing or incomplete");
      this.pendingImages.delete(JSON.stringify([sessionId, turnId, targetId]));
      return { source: "history", image: extractHistoryImage(lines[0]!.event, location) };
    }
    const pending = this.pendingImages.get(JSON.stringify([sessionId, turnId, targetId]));
    return pending ? { source: "history", image: pending.image } : { source: "current_file", path: reference.path };
  }

  async resolveImageView(sessionId: string, viewId: string): Promise<RuntimeImageViewRecord | undefined> {
    if (!text(sessionId) || !text(viewId)) return undefined;
    await this.waitForSessionWrites(sessionId);
    await this.enqueueIndexSync(sessionId, this.transcriptPath(sessionId));
    const view = this.getPrepared<RuntimeImageViewRecord>(
      "SELECT view_id, turn_id, tool_call_id, path, name, media_type, ts FROM transcript_image_views WHERE session_id = ? AND view_id = ?",
      sessionId, viewId);
    return view ? transcriptImageView({ kind: "image_view", ...view }) : undefined;
  }

  async appendArtifact(sessionId: string, artifact: RuntimeArtifactRecord): Promise<void> {
    const safeSessionId = text(sessionId);
    const safePath = text(artifact.path);
    if (!safeSessionId || !text(artifact.artifact_id) || !text(artifact.turn_id) || !text(artifact.tool_call_id)) {
      throw new Error("invalid transcript artifact identity");
    }
    if (!isAbsolute(safePath)) throw new Error("transcript artifact path must be absolute");
    const timestamp = Number(artifact.ts);
    if (!Number.isFinite(timestamp) || timestamp < 0) throw new Error("invalid transcript artifact timestamp");
    const persisted: RuntimeArtifactRecord = {
      artifact_id: text(artifact.artifact_id),
      turn_id: text(artifact.turn_id),
      tool_call_id: text(artifact.tool_call_id),
      path: safePath,
      name: basename(safePath),
      ts: timestamp,
    };
    await this.enqueueSessionWrite(safeSessionId, async () => {
      const path = this.transcriptPath(safeSessionId);
      await this.enqueueIndexSync(safeSessionId, path);
      const duplicate = this.getPrepared<{ artifact_id: string }>(`
        SELECT artifact_id FROM transcript_artifacts
        WHERE session_id = ? AND turn_id = ? AND path = ? LIMIT 1
      `, safeSessionId, persisted.turn_id, persisted.path);
      if (duplicate) return;
      const cached = this.validCacheBeforeWrite(safeSessionId, path);
      await this.appendTranscriptEvent(safeSessionId, { kind: "artifact", ...persisted });
      if (cached) await this.refreshReplayCacheMetadata(safeSessionId, path, cached);
      await this.enqueueIndexSync(safeSessionId, path);
    });
  }

  async resolveArtifact(sessionId: string, artifactId: string): Promise<RuntimeArtifactRecord | undefined> {
    const safeSessionId = text(sessionId);
    const safeArtifactId = text(artifactId);
    if (!safeSessionId || !safeArtifactId) return undefined;
    await this.waitForSessionWrites(safeSessionId);
    await this.enqueueIndexSync(safeSessionId, this.transcriptPath(safeSessionId));
    const row = this.getPrepared<Record<string, unknown>>(`
      SELECT artifact_id, turn_id, tool_call_id, path, name, created_at
      FROM transcript_artifacts WHERE session_id = ? AND artifact_id = ?
    `, safeSessionId, safeArtifactId);
    if (!row) return undefined;
    return transcriptArtifact({
      kind: "artifact",
      artifact_id: text(row.artifact_id),
      turn_id: text(row.turn_id),
      tool_call_id: text(row.tool_call_id),
      path: text(row.path),
      name: text(row.name),
      ts: Number(row.created_at ?? 0),
    });
  }

  async resolveAttachment(sessionId: string, attachmentId: string): Promise<RuntimeAttachmentRecord | undefined> {
    const safeSessionId = text(sessionId);
    const safeAttachmentId = text(attachmentId);
    if (!safeSessionId || !safeAttachmentId) return undefined;
    await this.waitForSessionWrites(safeSessionId);
    await this.enqueueIndexSync(safeSessionId, this.transcriptPath(safeSessionId));
    const row = this.getPrepared<Record<string, unknown>>(`
      SELECT attachment_id, turn_id, path, name, size_bytes, media_type, created_at
      FROM transcript_attachments WHERE session_id = ? AND attachment_id = ?
    `, safeSessionId, safeAttachmentId);
    if (!row) return undefined;
    return transcriptAttachment({
      type: "local_file",
      attachment_id: text(row.attachment_id),
      turn_id: text(row.turn_id),
      path: text(row.path),
      name: text(row.name),
      size_bytes: Number(row.size_bytes ?? 0),
      media_type: text(row.media_type),
      ts: Number(row.created_at ?? 0),
    });
  }

  async attachmentPaths(sessionId: string): Promise<string[]> {
    const safeSessionId = text(sessionId);
    if (!safeSessionId) return [];
    await this.waitForSessionWrites(safeSessionId);
    await this.enqueueIndexSync(safeSessionId, this.transcriptPath(safeSessionId));
    return this.allPrepared<{ path: string }>(`
      SELECT DISTINCT path FROM transcript_attachments WHERE session_id = ? ORDER BY path
    `, safeSessionId).map((row) => text(row.path)).filter(Boolean);
  }

  /** A desktop admission may precede its transcript entry. Forks retain only their indexed prefix. */
  unusedAttachmentPaths(candidates: { path: string; session_ids: string[] }[]): string[] {
    return this.allPrepared<{ path: string }>(`
      SELECT json_extract(candidate.value, '$.path') AS path FROM json_each(?) AS candidate
      WHERE NOT EXISTS (SELECT 1 FROM transcript_attachments a
        WHERE a.path = json_extract(candidate.value, '$.path') COLLATE NOCASE)
      AND NOT EXISTS (SELECT 1 FROM json_each(candidate.value, '$.session_ids') AS owner
        JOIN agent_sessions s ON s.session_id = owner.value)
    `, JSON.stringify(candidates)).map(row => row.path);
  }

  async replaceMessages(
    sessionId: string,
    messages: RuntimeMessage[],
    replacementKind: "compaction" | "repair" | "history_limit" | "context_replacement",
    metadata: JsonObject = {},
  ): Promise<void> {
    const safeSessionId = text(sessionId);
    await this.enqueueSessionWrite(safeSessionId, async () => {
      const path = this.transcriptPath(safeSessionId);
      const previous = await this.loadMessagesUnqueued(safeSessionId);
      this.validCacheBeforeWrite(safeSessionId, path);
      const persisted = structuredClone(messages);
      await this.appendTranscriptEvent(
        safeSessionId,
        createContextPatchEvent(previous, persisted, replacementKind, metadata),
      );
      this.db().query("UPDATE agent_sessions SET last_active_at = ? WHERE session_id = ?")
        .run(Date.now() / 1_000, safeSessionId);
      await this.updateCacheAfterWrite(safeSessionId, path, persisted);
      await this.enqueueIndexSync(safeSessionId, path);
    });
  }

  /** Capture the reset fence before model work; stale tasks may not restore cleared displays. */
  async beginContextDisplay(sessionId: string, startedAt = Date.now()): Promise<string | undefined> {
    const id = text(sessionId);
    let epoch: string | undefined;
    await this.enqueueSessionWrite(id, async () => {
      const row = this.getPrepared<{ context_display: string | null }>("SELECT context_display FROM agent_sessions WHERE session_id = ?", id);
      if (!row) return;
      const envelope = parseObject(row.context_display);
      if (Number(envelope.reset_at ?? 0) >= startedAt) return;
      epoch = text(envelope.epoch) || randomUUID();
      if (!envelope.epoch) this.db().query("UPDATE agent_sessions SET context_display = ? WHERE session_id = ?")
        .run(JSON.stringify({ ...envelope, epoch }), id);
    });
    return epoch;
  }

  async saveContextDisplay(sessionId: string, epoch: string, snapshot: ContextDisplaySnapshot): Promise<void> {
    if (!validContextDisplaySnapshot(snapshot)) throw new Error("invalid context display snapshot");
    const id = text(sessionId);
    const incoming = structuredClone(snapshot);
    await this.enqueueSessionWrite(id, async () => {
      const row = this.getPrepared<{ context_display: string | null }>("SELECT context_display FROM agent_sessions WHERE session_id = ?", id);
      if (!row) return;
      const envelope = parseObject(row.context_display);
      if (envelope.epoch !== epoch) return;
      const previous = validContextDisplaySnapshot(envelope.snapshot) ? envelope.snapshot : undefined;
      if (previous && previous.updated_at > incoming.updated_at) return;
      const { updated_at: _incomingTime, ...data } = incoming;
      if (previous) {
        const { updated_at: _previousTime, ...oldData } = previous;
        if (JSON.stringify(data) === JSON.stringify(oldData)) return;
      }
      this.db().query("UPDATE agent_sessions SET context_display = ? WHERE session_id = ?")
        .run(JSON.stringify({ ...envelope, snapshot: incoming }), id);
    });
  }

  async patchSessionState(sessionId: string, patch: JsonObject): Promise<void> {
    const safeSessionId = text(sessionId);
    const transaction = this.db().transaction(() => {
      const row = this.getPrepared<{ source: string }>(
        "SELECT source FROM agent_sessions WHERE session_id = ?",
        safeSessionId,
      );
      if (!row) throw new Error(`session not found: ${safeSessionId}`);
      const source = parseObject(row.source);
      source.tool_state = mergeObjects(parseObject(source.tool_state), patch);
      this.db().query("UPDATE agent_sessions SET source = ?, last_active_at = ? WHERE session_id = ?")
        .run(JSON.stringify(source), Date.now() / 1_000, safeSessionId);
    });
    transaction();
  }

  async recordTurn(sessionId: string, metrics: RuntimeTurnUsageRecord): Promise<void> {
    const safeSessionId = text(sessionId);
    this.db().transaction(() => {
      const previous = this.db().query(`
        SELECT session_id, upload_owner, input_tokens, output_tokens, tool_calls, llm_calls
        FROM turn_usage WHERE turn_id = ?
      `).get(metrics.turn_id ?? "") as {
        session_id: string; upload_owner: string; input_tokens: number; output_tokens: number; tool_calls: number; llm_calls: number;
      } | null;
      if (previous && (previous.session_id !== safeSessionId || previous.upload_owner !== (metrics.upload_owner || "device"))) {
        throw new Error("Cannot change the identity of a recorded turn");
      }
      this.db().query(`
        UPDATE agent_sessions SET
          last_active_at = ?, input_tokens = input_tokens + ?, output_tokens = output_tokens + ?,
          tool_call_count = tool_call_count + ?, api_call_count = api_call_count + ?
        WHERE session_id = ?
      `).run(
        Date.now() / 1_000,
        Number(metrics.input_tokens ?? 0) - (previous?.input_tokens ?? 0),
        Number(metrics.output_tokens ?? 0) - (previous?.output_tokens ?? 0),
        Number(metrics.tool_calls ?? 0) - (previous?.tool_calls ?? 0),
        Number(metrics.api_calls ?? metrics.llm_calls ?? 0) - (previous?.llm_calls ?? 0), safeSessionId,
      );
      this.usage().recordTurn(safeSessionId, metrics);
    })();
  }

  recordMediaUsage(record: MediaUsageRecord): void {
    this.usage().recordMediaUsage(record);
  }

  usageOverview(days: number): JsonObject {
    return this.usage().usageOverview(days);
  }

  activitySummary(days: number) {
    return this.usage().activitySummary(days);
  }

  modelUsageStats(days: number, source?: RuntimeTurnUsageRecord["credential_source"]): JsonObject {
    return this.usage().modelUsageStats(days, source);
  }

  imageUsageStats(days: number, source?: RuntimeTurnUsageRecord["credential_source"]): JsonObject {
    return this.usage().imageUsageStats(days, source);
  }

  toolActivity(days: number) {
    return this.usage().toolActivity(days);
  }

  skillActivity(days: number) {
    return this.usage().skillActivity(days);
  }

  toolUsageStats(days: number): JsonObject[] {
    return this.usage().toolUsageStats(days);
  }

  skillUsageStats(days: number, name = ""): JsonObject[] {
    return this.usage().skillUsageStats(days, name);
  }

  skillUsageDetail(name: string, days: number): JsonObject {
    return this.usage().skillUsageDetail(name, days);
  }

  exportTurnUsage(days: number, limit = 5_000): JsonObject[] {
    return this.usage().exportTurnUsage(days, limit);
  }

  nextInventoryRevision(): { installation_id: string; revision: number } {
    return this.usage().nextInventoryRevision();
  }

  exportMediaUsageBatch(cutoff: number, limit: number, owner: string) {
    return this.usage().exportMediaUsageBatch(cutoff, limit, owner);
  }

  exportTurnUsageBatch(cutoff: number, limit = 200, owner = "device") {
    return this.usage().exportTurnUsageBatch(cutoff, limit, owner);
  }

  acknowledgeUsage(...args: Parameters<UsageStore["acknowledgeUsage"]>): void {
    this.usage().acknowledgeUsage(...args);
  }

  quarantineUsage(...args: Parameters<UsageStore["quarantineUsage"]>): void {
    this.usage().quarantineUsage(...args);
  }

  turnUsageAcknowledgedSequence(owner = "device") {
    return this.usage().turnUsageAcknowledgedSequence(owner);
  }

  private ensureWorkspace(directory: string): void {
    this.db().query("INSERT OR IGNORE INTO agent_workspaces (directory, created_at, workspace_id) VALUES (?, ?, ?)")
      .run(directory, Date.now() / 1_000, randomUUID());
  }

  /** Receives an already canonical directory from the host or session creation path. */
  registerWorkspace(directory: string): StoredWorkspace {
    this.ensureWorkspace(directory);
    return this.workspaceSummary(directory)!;
  }

  renameWorkspace(workspaceId: string, displayName: string): StoredWorkspace | undefined {
    this.db().query("UPDATE agent_workspaces SET display_name = ? WHERE workspace_id = ?")
      .run(displayName.trim() || null, workspaceId);
    const workspace = this.getWorkspace(workspaceId);
    return workspace ? this.workspaceSummary(workspace.directory) : undefined;
  }

  getWorkspace(workspaceId: string): Pick<StoredWorkspace, "workspace_id" | "directory" | "display_name" | "created_at"> | undefined {
    return this.getPrepared<Pick<StoredWorkspace, "workspace_id" | "directory" | "display_name" | "created_at">>("SELECT * FROM agent_workspaces WHERE workspace_id = ?", workspaceId) ?? undefined;
  }

  deleteWorkspace(workspaceId: string): boolean {
    return this.db().transaction(() => {
      if (!this.getWorkspace(workspaceId)) return false;
      this.db().query("UPDATE agent_sessions SET workspace_id = NULL WHERE workspace_id = ?").run(workspaceId);
      this.db().query("DELETE FROM agent_workspaces WHERE workspace_id = ?").run(workspaceId);
      return true;
    })();
  }

  private workspaceSummary(directory: string): StoredWorkspace | undefined {
    return this.getPrepared<StoredWorkspace>(`
      SELECT w.workspace_id, w.directory, w.display_name, w.created_at, COUNT(CASE WHEN s.blank = 0 THEN s.session_id END) AS session_count,
             COALESCE(MAX(s.last_active_at), 0) AS last_active_at
      FROM agent_workspaces w LEFT JOIN agent_sessions s ON s.workspace_id = w.workspace_id
      WHERE w.directory = ? GROUP BY w.directory
    `, directory) ?? undefined;
  }

  listSessionWorkspaces(): { items: StoredWorkspace[] } {
    return { items: this.allPrepared<StoredWorkspace>(`
      SELECT w.workspace_id, w.directory, w.display_name, w.created_at, COUNT(CASE WHEN s.blank = 0 THEN s.session_id END) AS session_count,
             COALESCE(MAX(s.last_active_at), 0) AS last_active_at
      FROM agent_workspaces w LEFT JOIN agent_sessions s ON s.workspace_id = w.workspace_id
      GROUP BY w.directory ORDER BY COALESCE(MAX(s.last_active_at), w.created_at) DESC, w.directory ASC
    `) };
  }

  listSessions(options: DashboardSessionListOptions): {
    items: JsonObject[];
    limit: number;
    offset: number;
    total: number;
    summary: JsonObject;
  } {
    const limit = Math.max(1, Math.min(Math.trunc(options.limit), 200));
    const offset = Math.max(0, Math.trunc(options.offset));
    const needle = text(options.query).toLowerCase();
    const clauses: string[] = ["blank = 0"];
    const whereArgs: string[] = [];
    if (needle) {
      clauses.push("(lower(coalesce(session_id, '')) LIKE ? OR lower(coalesce(title, '')) LIKE ? OR lower(coalesce(model, '')) LIKE ? OR lower(coalesce(source, '')) LIKE ?)");
      whereArgs.push(...Array<string>(4).fill(`%${needle}%`));
    }
    if (options.workspace_id === null) clauses.push("workspace_id IS NULL");
    else if (options.workspace_id !== undefined) {
      clauses.push("workspace_id = ?");
      whereArgs.push(options.workspace_id);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const totalRow = this.getPrepared<{ count: number }>(
      `SELECT COUNT(*) AS count FROM agent_sessions ${where}`,
      ...whereArgs,
    );
    const rows = this.allPrepared<Record<string, unknown>>(`
      SELECT session_id, permission_mode, source, workspace_id, workspace_directory, workspace_worktree,
             model, reasoning_effort, model_config, created_at, last_active_at,
             blank, message_count, tool_call_count, input_tokens, output_tokens, title, title_source, title_version, pinned_at, api_call_count
      FROM agent_sessions ${where}
      ORDER BY CASE WHEN pinned_at > 0 THEN 0 ELSE 1 END ASC,
               CASE WHEN pinned_at > 0 THEN pinned_at ELSE last_active_at END DESC,
               created_at DESC, session_id ASC LIMIT ? OFFSET ?
    `, ...whereArgs, limit, offset);
    const summary = this.getPrepared<Record<string, number>>(`
      SELECT COUNT(*) AS total_sessions, COALESCE(SUM(tool_call_count), 0) AS tool_call_count,
             COALESCE(SUM(input_tokens + output_tokens), 0) AS token_count FROM agent_sessions WHERE blank = 0
    `);
    return {
      items: rows.map((row) => this.sessionPayload(row)),
      limit,
      offset,
      total: Number(totalRow?.count ?? 0),
      summary: {
        total_sessions: Number(summary?.total_sessions ?? 0),
        tool_call_count: Number(summary?.tool_call_count ?? 0),
        token_count: Number(summary?.token_count ?? 0),
      },
    };
  }

  pinSession(sessionId: string, pinned: boolean): JsonObject | undefined {
    const safeSessionId = text(sessionId);
    const result = this.db().query(
      "UPDATE agent_sessions SET pinned_at = ? WHERE session_id = ?",
    ).run(pinned ? Date.now() / 1_000 : 0, safeSessionId);
    if (Number(result.changes ?? 0) !== 1) return undefined;
    const row = this.getPrepared<Record<string, unknown>>(`
      SELECT session_id, permission_mode, source, workspace_id, workspace_directory, workspace_worktree,
             model, reasoning_effort, model_config, created_at, last_active_at,
             blank, message_count, tool_call_count, input_tokens, output_tokens, title, title_source, title_version, pinned_at, api_call_count
      FROM agent_sessions WHERE session_id = ?
    `, safeSessionId);
    return row ? this.sessionPayload(row) : undefined;
  }

  sessionMetadata(sessionId: string): JsonObject | undefined {
    const row = this.getPrepared<Record<string, unknown>>("SELECT * FROM agent_sessions WHERE session_id = ?", text(sessionId));
    return row ? this.sessionPayload(row) : undefined;
  }

  private readTitleState(sessionId: string): SessionTitleState | undefined {
    const row = this.getPrepared<Record<string, unknown>>("SELECT title, title_source, title_version, title_input, title_attempted, title_automatic, blank FROM agent_sessions WHERE session_id = ?", sessionId);
    if (!row) return undefined;
    const input = parseObject(row.title_input);
    return { title: text(row.title), source: text(row.title_source), version: Number(row.title_version ?? 0),
      attempted: row.title_attempted === 1, automatic: row.title_automatic === 1, blank: row.blank === 1,
      ...(typeof input.id === "string" && typeof input.text === "string" ? { input: { id: input.id, text: input.text } } : {}) };
  }

  async titleState(sessionId: string): Promise<SessionTitleState | undefined> {
    await this.waitForSessionWrites(sessionId);
    await this.enqueueIndexSync(sessionId, this.transcriptPath(sessionId));
    return this.readTitleState(sessionId);
  }

  async acceptTitle(sessionId: string, title: string, source: SessionTitleSource, options: {
    expectedVersion?: number; signal?: AbortSignal; provider?: string; model?: string;
  } = {}): Promise<boolean> {
    return this.enqueueSessionWrite(sessionId, async () => {
      const path = this.transcriptPath(sessionId);
      await this.enqueueIndexSync(sessionId, path);
      const state = this.readTitleState(sessionId);
      if (!state) { if (options.expectedVersion !== undefined) return false; throw new Error(`session not found: ${sessionId}`); }
      if (options.signal?.aborted || (options.expectedVersion !== undefined && state.version !== options.expectedVersion)) return false;
      await this.appendTranscriptEvent(sessionId, { kind: "session_title", title, source, version: state.version + 1,
        message_ids: source === "user" ? [] : state.input ? [state.input.id] : [],
        ...(options.provider ? { provider: options.provider, model: options.model ?? "" } : {}), ts: Date.now() / 1_000 });
      this.removeReplayCacheEntry(sessionId);
      await this.enqueueIndexSync(sessionId, path);
      return true;
    });
  }

  async recordTitleRequest(sessionId: string, version: number, request: JsonObject, signal: AbortSignal): Promise<boolean> {
    return this.enqueueSessionWrite(sessionId, async () => {
      const path = this.transcriptPath(sessionId);
      await this.enqueueIndexSync(sessionId, path);
      const state = this.readTitleState(sessionId);
      if (!state || state.version !== version || signal.aborted) return false;
      await this.appendTranscriptEvent(sessionId, { kind: "session_title_request", version, ...request, ts: Date.now() / 1_000 });
      this.removeReplayCacheEntry(sessionId);
      await this.enqueueIndexSync(sessionId, path);
      return true;
    });
  }

  /** Snapshot one terminal turn under the same queue used by transcript writers. */
  async forkSession(sessionId: string, turnId?: string): Promise<JsonObject> {
    return this.enqueueSessionWrite(sessionId, async () => {
      const source = this.sessionMetadata(sessionId);
      if (!source) throw new Error("Session not found");
      await this.prepareTranscript(sessionId);
      const path = this.transcriptPath(sessionId);
      const state = await this.enqueueIndexSync(sessionId, path);
      if (!state) throw new Error("No turn to fork");
      const [header, ...entries] = scanTranscriptBuffer(await readFile(path), 0, true).lines.map(line => line.event);
      const target = turnId ?? state.latest_turn_id;
      if (!header || !target) throw new Error("No turn to fork");
      const end = this.getPrepared<{ entry_id: string }>(
        "SELECT entry_id FROM transcript_turn_ends WHERE session_id = ? AND turn_id = ?", sessionId, target);
      if (!end) throw new Error("This turn has not finished");
      // The title bar snapshots the current leaf, including maintenance after the last turn.
      // A footer identifies the exact turn boundary even when it belongs to the latest turn.
      const boundary = turnId === undefined ? entries.length - 1 : entries.findIndex(entry => entry.id === end.entry_id);
      if (boundary < 0) throw new Error("Transcript turn boundary is missing");
      const history = entries.slice(0, boundary + 1);
      const ids = new Set(history.map(entry => entry.id));
      const child = randomUUID().replaceAll("-", "");
      const fork = { session_id: sessionId, turn_id: target, entry_id: String(entries[boundary]!.id) };
      const childHeader = { ...transcriptHeader(child), fork, legacy_turn_ends: headerTurnEnds(header).filter(end => ids.has(end.id)) };
      const childPath = this.transcriptPath(child);
      await publishTranscript(childPath, [childHeader, ...history]);
      let forkTitle: string;
      try {
        forkTitle = nextForkTitle(sessionId, this.allPrepared<{ session_id: string; title: string; source: string }>(
          "SELECT session_id, title, source FROM agent_sessions WHERE workspace_directory = ?",
          text(parseObject(source.workspace).directory),
        ).map(row => ({ ...row, parentId: text(parseObject(parseObject(row.source).fork).session_id) || undefined })));
        const now = Date.now() / 1_000;
        this.db().query(`INSERT INTO agent_sessions
          (session_id, source, workspace_directory, workspace_worktree, workspace_id, permission_mode,
           created_at, last_active_at, message_count, title, blank, title_automatic)
          SELECT ?, ?, workspace_directory, workspace_worktree, workspace_id, permission_mode,
                 ?, ?, ?, ?, 0, 0 FROM agent_sessions WHERE session_id = ?`).run(child,
          JSON.stringify({ platform: "desktop", chat_type: "dm", fork }), now, now,
          history.filter(entry => entry.kind === "message").length, forkTitle, sessionId);
      } catch (error) {
        await unlink(childPath);
        throw error;
      }
      try {
        await this.enqueueIndexSync(child, childPath);
        // Copied title events belong to the source. Record the new title after
        // that prefix so rebuilding the index cannot restore the source title.
        await this.appendTranscriptEvent(child, { kind: "session_title", title: forkTitle, source: "fallback",
          version: (this.readTitleState(child)?.version ?? 0) + 1, message_ids: [], ts: Date.now() / 1_000 });
        await this.enqueueIndexSync(child, childPath);
        return this.sessionMetadata(child)!;
      } catch (error) {
        await this.deleteSession(child);
        throw error;
      }
    });
  }

  async deleteSession(sessionId: string): Promise<boolean> {
    const safeSessionId = text(sessionId);
    if (!safeSessionId) return false;
    let deleted = false;
    await this.enqueueSessionWrite(safeSessionId, async () => {
      const exists = this.getPrepared<{ present: number }>(
        "SELECT 1 AS present FROM agent_sessions WHERE session_id = ?",
        safeSessionId,
      );
      if (!exists) return;
      const path = this.transcriptPath(safeSessionId);
      const tombstone = `${path}.deleting-${randomUUID().replaceAll("-", "")}`;
      let movedTranscript = false;
      try {
        await rename(path, tombstone);
        movedTranscript = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      try {
        this.db().transaction(() => {
          new SessionStatusStore(this.db()).delete(safeSessionId);
          this.db().query("DELETE FROM transcript_turn_ends WHERE session_id = ?").run(safeSessionId);
          this.db().query("DELETE FROM transcript_display_groups WHERE session_id = ?").run(safeSessionId);
          this.db().query("DELETE FROM transcript_history_images WHERE session_id = ?").run(safeSessionId);
          this.clearPendingImageViews(safeSessionId);
          this.db().query("DELETE FROM transcript_image_views WHERE session_id = ?").run(safeSessionId);
          this.db().query("DELETE FROM transcript_artifacts WHERE session_id = ?").run(safeSessionId);
          this.db().query("DELETE FROM transcript_attachments WHERE session_id = ?").run(safeSessionId);
          this.db().query("DELETE FROM transcript_file_state WHERE session_id = ?").run(safeSessionId);
          this.db().query("DELETE FROM agent_sessions WHERE session_id = ?").run(safeSessionId);
          const remaining = this.getPrepared<{ present: number }>(
            "SELECT 1 AS present FROM agent_sessions WHERE session_id = ?",
            safeSessionId,
          );
          if (remaining) throw new Error(`session delete did not complete: ${safeSessionId}`);
        })();
      } catch (error) {
        if (movedTranscript) {
          try {
            await rename(tombstone, path);
          } catch (restoreError) {
            this.logger.error("transcript_delete_rollback_failed", {
              session_id: safeSessionId,
              error: restoreError,
            });
          }
        }
        throw error;
      }
      this.removeReplayCacheEntry(safeSessionId);
      this.tips.delete(safeSessionId);
      if (movedTranscript) {
        try {
          await unlink(tombstone);
        } catch (error) {
          this.logger.warn("transcript_tombstone_cleanup_failed", {
            session_id: safeSessionId,
            error,
          });
        }
      }
      deleted = true;
    });
    return deleted;
  }

  async sessionDetail(sessionId: string, options: DashboardSessionPageOptions): Promise<(JsonObject & { items: ConversationItem[]; turns: ConversationTurnMeta[] }) | undefined> {
    const safeSessionId = text(sessionId);
    const exists = this.getPrepared<{ present: number }>(
      "SELECT 1 AS present FROM agent_sessions WHERE session_id = ?",
      safeSessionId,
    );
    if (!exists) return undefined;
    const display = await this.loadTranscriptDisplayPage(safeSessionId, options);
    const row = this.getPrepared<Record<string, unknown>>(`
      SELECT session_id, permission_mode, source, workspace_id, workspace_directory, workspace_worktree,
             model, reasoning_effort, model_config, created_at, last_active_at,
             blank, message_count, tool_call_count, input_tokens, output_tokens, title, title_source, title_version, pinned_at, api_call_count, context_display
      FROM agent_sessions WHERE session_id = ?
    `, safeSessionId);
    if (!row) return undefined;
    const envelope = parseObject(row.context_display);
    const snapshot = envelope.snapshot;
    const displaySnapshot = validContextDisplaySnapshot(snapshot) ? snapshot : null;
    const resetAt = Math.max(0, Number(envelope.reset_at ?? 0) || 0);
    return {
      session: this.sessionPayload(row),
      has_forkable_turn: Boolean(this.getPrepared(`SELECT 1 FROM transcript_file_state s JOIN transcript_turn_ends e
        ON e.session_id = s.session_id AND e.turn_id = s.latest_turn_id WHERE s.session_id = ?`, safeSessionId)),
      context_display: displaySnapshot,
      context_reset_at: resetAt,
      latest_turn_usage: displaySnapshot ? null : this.usage().latestSessionUsage(safeSessionId, resetAt),
      items: display.items,
      turns: display.turns,
      messages_page: display.page,
    };
  }

  private db(): Database {
    if (!this.database) throw new Error("runtime store is not started");
    return this.database;
  }

  private usage(): UsageStore {
    if (!this.usageStore) throw new Error("runtime store is not started");
    return this.usageStore;
  }
  lookupTurn(sessionId: string, turnId: string): { state: import("@lxe/protocol/session-status").SessionRunPhase | "missing" } {
    const terminal = this.getPrepared<{status: string}>("SELECT status FROM turn_usage WHERE session_id=? AND turn_id=?", sessionId, turnId);
    if (terminal && (terminal.status === "completed" || terminal.status === "cancelled" || terminal.status === "error")) return { state: terminal.status };
    const run = this.getPrepared<{state: import("@lxe/protocol/session-status").SessionRunPhase}>("SELECT state FROM agent_session_runs WHERE session_id=? AND turn_id=?", sessionId, turnId);
    return { state: run?.state ?? "missing" };
  }

  sessionStatus(request: SessionStatusRequest): SessionRunSummary[] {
    return new SessionStatusStore(this.db()).request(request);
  }

  private allPrepared<T>(sql: string, ...bindings: SQLQueryBindings[]): T[] {
    return allPrepared<T>(this.db(), sql, ...bindings);
  }

  private getPrepared<T>(sql: string, ...bindings: SQLQueryBindings[]): T | null {
    return getPrepared<T>(this.db(), sql, ...bindings);
  }

  private sessionPayload(row: Record<string, unknown>): JsonObject {
    const source = parseObject(row.source);
    const workspace = this.workspaceFromRow(row);
    if (!workspace) throw new Error(`session workspace is missing: ${text(row.session_id)}`);
    return {
      session_id: text(row.session_id),
      permission_mode: parsePermissionMode(row.permission_mode),
      blank: row.blank === 1,
      title: text(row.title),
      title_source: text(row.title_source),
      title_version: Number(row.title_version ?? 0),
      pinned_at: Math.max(0, Number(row.pinned_at ?? 0)),
      source,
      workspace,
      workspace_id: text(row.workspace_id) || null,
      source_summary: {
        platform: text(source.platform) || "unknown",
        chat_type: text(source.chat_type),
      },
      model: text(row.model),
      reasoning_effort: text(row.reasoning_effort),
      model_config: parseObject(row.model_config),
      created_at: Number(row.created_at ?? 0),
      last_active_at: Number(row.last_active_at ?? 0),
      message_count: Number(row.message_count ?? 0),
      tool_call_count: Number(row.tool_call_count ?? 0),
      input_tokens: Number(row.input_tokens ?? 0),
      output_tokens: Number(row.output_tokens ?? 0),
      api_call_count: Number(row.api_call_count ?? 0),
    };
  }

  private workspaceFromRow(row: Record<string, unknown>): WorkspaceContext | undefined {
    const directory = text(row.workspace_directory);
    const worktree = text(row.workspace_worktree);
    if (!directory && !worktree) return undefined;
    return workspaceContextFrom({ directory, worktree });
  }

  private validCacheBeforeWrite(
    sessionId: string,
    path: string,
  ): ReplayCacheEntry | undefined {
    const cached = this.replayCache.get(sessionId);
    if (!cached || cached.path !== path) return undefined;
    try {
      const fileStat = statSync(path);
      if (cached.size === fileStat.size && cached.mtimeMs === fileStat.mtimeMs) return cached;
    } catch {
      // External deletion invalidates the replay cache.
    }
    this.removeReplayCacheEntry(sessionId);
    return undefined;
  }

  private async updateCacheAfterWrite(sessionId: string, path: string, messages: RuntimeMessage[]): Promise<void> {
    const fileStat = await stat(path);
    this.installReplayCacheEntry(sessionId, path, fileStat.size, fileStat.mtimeMs, messages);
  }

  private async appendReplayCacheMessage(
    sessionId: string,
    path: string,
    cached: ReplayCacheEntry,
    message: RuntimeMessage,
  ): Promise<void> {
    const current = this.replayCache.get(sessionId);
    if (current !== cached) return;
    const messageBytes = Buffer.byteLength(JSON.stringify(message));
    const delta = cached.messages.length === 0 ? messageBytes : messageBytes + 1;
    cached.messages.push(message);
    cached.byteSize += delta;
    this.replayCacheBytes += delta;
    const fileStat = await stat(path);
    cached.size = fileStat.size;
    cached.mtimeMs = fileStat.mtimeMs;
    this.touchReplayCache(sessionId, cached);
    this.evictReplayCache();
  }

  private async refreshReplayCacheMetadata(
    sessionId: string,
    path: string,
    cached: ReplayCacheEntry,
  ): Promise<void> {
    if (this.replayCache.get(sessionId) !== cached) return;
    const fileStat = await stat(path);
    cached.size = fileStat.size;
    cached.mtimeMs = fileStat.mtimeMs;
    this.touchReplayCache(sessionId, cached);
  }

  private installReplayCacheEntry(
    sessionId: string,
    path: string,
    size: number,
    mtimeMs: number,
    messages: RuntimeMessage[],
  ): void {
    this.removeReplayCacheEntry(sessionId);
    const byteSize = Buffer.byteLength(JSON.stringify(messages));
    if (
      this.replayCacheMaxEntries === 0 ||
      this.replayCacheMaxBytes === 0 ||
      byteSize > this.replayCacheMaxBytes
    ) return;
    this.replayCache.set(sessionId, { path, size, mtimeMs, byteSize, messages });
    this.replayCacheBytes += byteSize;
    this.evictReplayCache();
  }

  private touchReplayCache(sessionId: string, entry: ReplayCacheEntry): void {
    this.replayCache.delete(sessionId);
    this.replayCache.set(sessionId, entry);
  }

  private removeReplayCacheEntry(sessionId: string): void {
    const entry = this.replayCache.get(sessionId);
    if (!entry) return;
    this.replayCache.delete(sessionId);
    this.replayCacheBytes = Math.max(0, this.replayCacheBytes - entry.byteSize);
  }

  private clearReplayCache(): void {
    this.replayCache.clear();
    this.replayCacheBytes = 0;
  }

  private evictReplayCache(): void {
    while (
      this.replayCache.size > this.replayCacheMaxEntries ||
      this.replayCacheBytes > this.replayCacheMaxBytes
    ) {
      const oldest = this.replayCache.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.removeReplayCacheEntry(oldest);
    }
  }

  private enqueueKeyed<T>(
    queues: Map<string, Promise<void>>,
    key: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const previous = queues.get(key) ?? Promise.resolve();
    const result = previous.catch(() => undefined).then(operation);
    const barrier = result.then(() => undefined, () => undefined);
    queues.set(key, barrier);
    void barrier.then(() => {
      if (queues.get(key) === barrier) queues.delete(key);
    });
    return result;
  }

  private enqueueSessionWrite<T>(sessionId: string, operation: () => Promise<T>): Promise<T> {
    return this.enqueueKeyed(this.writeQueues, sessionId, operation);
  }

  private async waitForSessionWrites(sessionId: string): Promise<void> {
    await this.writeQueues.get(sessionId);
  }

  private enqueueIndexSync(sessionId: string, path: string): Promise<TranscriptFileState | undefined> {
    return this.enqueueKeyed(this.indexQueues, sessionId, () => this.syncTranscriptIndex(sessionId, path));
  }

  private openTranscript(sessionId: string): Promise<unknown> {
    return this.enqueueSessionWrite(sessionId, () => this.prepareTranscript(sessionId));
  }

  // Called under the session write queue. Merely listing sessions never upgrades their files.
  private async prepareTranscript(sessionId: string): Promise<TranscriptTip | null> {
    const path = this.transcriptPath(sessionId);
    let info;
    try { info = await stat(path); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    if (!info.size) return null;
    const cached = this.tips.get(sessionId);
    if (cached && cached.size === info.size && cached.mtimeMs === info.mtimeMs) return cached;
    const { lines } = scanTranscriptBuffer(await readFile(path), 0, true);
    const events = lines.map(line => line.event);
    const hasHeader = events[0]?.kind === "transcript_header";
    const header = hasHeader ? events.shift()! : { ...transcriptHeader(sessionId), version: 2 };
    if (header.version !== 2 && header.version !== TRANSCRIPT_VERSION) throw new Error("Unsupported transcript version");
    let parent: string | null = null;
    let upgrade = header.version === 2;
    const ids = new Set<string>();
    const codemodeStore = new Map<string, JsonValue>();
    const loadedTools = new Map<string, ToolReference>();
    for (const event of events) {
      applyCodemodeStoreEvent(codemodeStore, event);
      applyToolsLoadedEvent(loadedTools, event);
      if (!hasHeader) {
        // Headerless v2-shaped logs exist. Older replacement-history/tool encodings still need the offline converter.
        if (event.kind === "message") normalizeTranscriptMessage(event.message);
        else if (event.kind !== "context_patch") applyTranscriptEvent([], event);
      }
      if (header.version === 2 || (event.id === undefined && event.parent_id === undefined)) {
        event.id = randomUUID();
        event.parent_id = parent;
        upgrade = true;
      }
      if (typeof event.id !== "string" || !event.id || ids.has(event.id) || event.parent_id !== parent) {
        throw new Error("Invalid transcript node chain");
      }
      parent = event.id;
      ids.add(parent);
    }
    if (upgrade) {
      const ends = header.version === 2 ? legacyTurnEnds(events, id => this.lookupTurn(sessionId, id).state) : headerTurnEnds(header);
      await this.enqueueKeyed(this.indexQueues, sessionId, async () => {
        this.clearTranscriptIndex(sessionId);
        this.removeReplayCacheEntry(sessionId);
        await publishTranscript(path, [{ ...header, version: TRANSCRIPT_VERSION, legacy_turn_ends: ends }, ...events]);
        await this.syncTranscriptIndex(sessionId, path);
      });
      info = await stat(path);
    }
    const tip = { size: info.size, mtimeMs: info.mtimeMs, id: parent, codemodeStore, loadedTools };
    this.cacheTranscriptTip(sessionId, tip);
    return tip;
  }

  private cacheTranscriptTip(sessionId: string, tip: TranscriptTip): void {
    this.tips.delete(sessionId);
    this.tips.set(sessionId, tip);
    // Evicted branch snapshots are rebuilt from the transcript on demand.
    if (this.tips.size > DEFAULT_REPLAY_CACHE_MAX_ENTRIES) this.tips.delete(this.tips.keys().next().value!);
  }

  private async appendTranscriptEvent(sessionId: string, event: JsonObject, signal?: AbortSignal): Promise<void> {
    const previous = await this.prepareTranscript(sessionId);
    const path = this.transcriptPath(sessionId);
    await mkdir(dirname(path), { recursive: true });
    let size = 0;
    try {
      size = (await stat(path)).size;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    let separator = "";
    if (size > 0) {
      const lastByte = await this.readByteRange(path, size - 1, size);
      if (lastByte[0] !== 0x0a) {
        const repaired = await this.repairUnterminatedTail(sessionId, path, size);
        size = repaired.size;
        separator = repaired.separator;
      }
    }
    const prefix = size === 0 ? `${JSON.stringify(transcriptHeader(sessionId))}\n` : "";
    const id = randomUUID();
    signal?.throwIfAborted();
    await appendFile(path, `${separator}${prefix}${JSON.stringify({ ...event, id, parent_id: previous?.id ?? null })}\n`, "utf8");
    const info = await stat(path);
    const codemodeStore = previous?.codemodeStore ?? new Map<string, JsonValue>();
    const loadedTools = previous?.loadedTools ?? new Map<string, ToolReference>();
    applyCodemodeStoreEvent(codemodeStore, event);
    applyToolsLoadedEvent(loadedTools, event);
    this.cacheTranscriptTip(sessionId, { size: info.size, mtimeMs: info.mtimeMs, id, codemodeStore, loadedTools });
  }

  /**
   * An interrupted append can leave the file without a trailing newline. A
   * parseable tail only lost its newline, so seal it with a separator; an
   * unparseable tail is torn, unacknowledged data and must be truncated
   * before the next event would fuse with it into one permanently corrupt
   * line.
   */
  private async repairUnterminatedTail(
    sessionId: string,
    path: string,
    size: number,
  ): Promise<{ size: number; separator: string }> {
    const tailStart = await this.lastNewlineOffset(path, size);
    const tailRaw = new TextDecoder().decode(await this.readByteRange(path, tailStart, size)).trim();
    if (tailRaw && tryParseTranscriptEvent(tailRaw)) return { size, separator: "\n" };
    await truncate(path, tailStart);
    this.logger.warn("transcript_torn_tail_truncated", {
      session_id: sessionId,
      truncated_bytes: size - tailStart,
    });
    return { size: tailStart, separator: "" };
  }

  private async lastNewlineOffset(path: string, size: number): Promise<number> {
    const chunkSize = 64 * 1024;
    let end = size;
    while (end > 0) {
      const start = Math.max(0, end - chunkSize);
      const chunk = await this.readByteRange(path, start, end);
      for (let index = chunk.length - 1; index >= 0; index -= 1) {
        if (chunk[index] === 0x0a) return start + index + 1;
      }
      end = start;
    }
    return 0;
  }

  private async catchUpTranscriptIndexes(): Promise<void> {
    const rows = this.allPrepared<{ session_id: string }>(
      "SELECT session_id FROM agent_sessions ORDER BY session_id",
    );
    for (const row of rows) {
      const sessionId = text(row.session_id);
      if (sessionId) await this.enqueueIndexSync(sessionId, this.transcriptPath(sessionId));
    }
  }

  private clearTranscriptIndex(sessionId: string): void {
    this.db().transaction(() => {
      this.db().query("DELETE FROM transcript_exec_completions WHERE session_id = ?").run(sessionId);
      this.db().query("DELETE FROM transcript_turn_ends WHERE session_id = ?").run(sessionId);
      this.db().query("DELETE FROM transcript_display_groups WHERE session_id = ?").run(sessionId);
      this.db().query("DELETE FROM transcript_history_images WHERE session_id = ?").run(sessionId);
      this.db().query("DELETE FROM transcript_image_views WHERE session_id = ?").run(sessionId);
      this.db().query("DELETE FROM transcript_artifacts WHERE session_id = ?").run(sessionId);
      this.db().query("DELETE FROM transcript_attachments WHERE session_id = ?").run(sessionId);
      this.db().query("DELETE FROM transcript_file_state WHERE session_id = ?").run(sessionId);
      this.db().query(`
        UPDATE agent_sessions SET model = '', reasoning_effort = '', model_config = '{}',
          pending_model_selection = NULL, model_selection_version = 0
        WHERE session_id = ?
      `).run(sessionId);
    })();
  }

  private async readByteRange(path: string, start: number, end: number): Promise<Uint8Array> {
    const length = Math.max(0, end - start);
    const buffer = Buffer.alloc(length);
    const handle = await open(path, "r");
    try {
      let offset = 0;
      while (offset < length) {
        const result = await handle.read(buffer, offset, length - offset, start + offset);
        if (result.bytesRead === 0) break;
        offset += result.bytesRead;
      }
      return buffer.subarray(0, offset);
    } finally {
      await handle.close();
    }
  }

  private async syncTranscriptIndex(
    sessionId: string,
    path: string,
  ): Promise<TranscriptFileState | undefined> {
    let fileStat: Awaited<ReturnType<typeof stat>>;
    try {
      fileStat = await stat(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      this.clearTranscriptIndex(sessionId);
      this.removeReplayCacheEntry(sessionId);
      return undefined;
    }
    const rawState = this.getPrepared<Record<string, unknown>>(`
      SELECT file_size, mtime_ms, indexed_bytes, event_count, raw_message_count,
             display_group_count, last_display_kind, latest_turn_id, open_turn_id
      FROM transcript_file_state WHERE session_id = ?
    `, sessionId);
    const state: TranscriptFileState | undefined = rawState ? {
      file_size: Number(rawState.file_size ?? 0),
      mtime_ms: Number(rawState.mtime_ms ?? 0),
      indexed_bytes: Number(rawState.indexed_bytes ?? 0),
      event_count: Number(rawState.event_count ?? 0),
      raw_message_count: Number(rawState.raw_message_count ?? 0),
      display_group_count: Number(rawState.display_group_count ?? 0),
      last_display_kind: text(rawState.last_display_kind),
      latest_turn_id: text(rawState.latest_turn_id),
      open_turn_id: text(rawState.open_turn_id),
    } : undefined;
    if (
      state &&
      state.indexed_bytes === fileStat.size &&
      state.file_size === fileStat.size &&
      state.mtime_ms === fileStat.mtimeMs
    ) return state;

    const rebuild = !state || state.indexed_bytes > fileStat.size || (
      state.indexed_bytes === fileStat.size && state.mtime_ms !== fileStat.mtimeMs
    );
    const start = rebuild ? 0 : state.indexed_bytes;
    const bytes = await this.readByteRange(path, start, fileStat.size);
    const scanned = scanTranscriptBuffer(bytes, start, false);
    let eventCount = rebuild ? 0 : state.event_count;
    let rawMessageCount = rebuild ? 0 : state.raw_message_count;
    let displayGroupCount = rebuild ? 0 : state.display_group_count;
    let latestTurnId = rebuild ? "" : state.latest_turn_id;
    let openTurnId = rebuild ? "" : state.open_turn_id;
    const legacyEnds = new Map<string, string>();
    let lastDisplayKind = rebuild ? "" : state.last_display_kind;
    let groupTurnId = displayGroupCount ? this.getPrepared<{ turn_id: string }>(
      "SELECT turn_id FROM transcript_display_groups WHERE session_id=? AND group_number=?", sessionId, displayGroupCount - 1)?.turn_id ?? "" : "";
    const extendsResponse = (turnId: string) => lastDisplayKind === "assistant_tool" && (!turnId || !groupTurnId || groupTurnId === turnId);
    let latestContext: JsonObject | undefined;

    const transaction = this.db().transaction(() => {
      if (rebuild) {
        this.db().query("DELETE FROM transcript_exec_completions WHERE session_id = ?").run(sessionId);
        this.db().query("DELETE FROM transcript_turn_ends WHERE session_id = ?").run(sessionId);
        this.db().query("DELETE FROM transcript_display_groups WHERE session_id = ?").run(sessionId);
        this.db().query("DELETE FROM transcript_history_images WHERE session_id = ?").run(sessionId);
        this.db().query("DELETE FROM transcript_image_views WHERE session_id = ?").run(sessionId);
        this.db().query("DELETE FROM transcript_artifacts WHERE session_id = ?").run(sessionId);
        this.db().query("DELETE FROM transcript_attachments WHERE session_id = ?").run(sessionId);
        this.db().query(`
          UPDATE agent_sessions SET model = '', reasoning_effort = '', model_config = '{}',
            pending_model_selection = NULL, model_selection_version = 0
          WHERE session_id = ?
        `).run(sessionId);
      }
      for (const line of scanned.lines) {
        const event = line.event;
        eventCount += 1;
        if (event.kind === "exec_finished") {
          const completion = transcriptExecCompletion(event);
          if (completion) indexExecCompletion(this.db(), sessionId, completion);
          continue;
        }
        const ends = event.kind === "transcript_header" ? headerTurnEnds(event)
          : event.kind === "turn_end" && isTerminalStatus(event.status)
            ? [{ turn_id: text(event.turn_id), id: text(event.id), status: event.status }] : [];
        for (const end of ends) {
          if (event.kind === "transcript_header") legacyEnds.set(end.turn_id, end.id);
          this.db().query("INSERT OR REPLACE INTO transcript_turn_ends (session_id, turn_id, entry_id, status) VALUES (?, ?, ?, ?)")
            .run(sessionId, end.turn_id, end.id, end.status);
        }
        const turnBeforeEvent = openTurnId;
        openTurnId = openTurnAfter(event, openTurnId, latestTurnId, legacyEnds);
        latestTurnId = currentTurnId(event, latestTurnId);
        if (text(event.kind) === "turn_context") latestContext = event;
        if (event.kind === "model_selection") {
          if (!Number.isSafeInteger(event.version) || Number(event.version) < 1) throw new Error("invalid session model selection version");
          const selected = parseModelSelection(event.selection);
          this.db().query(`UPDATE agent_sessions SET pending_model_selection = ?, model_selection_version = ?
            WHERE session_id = ?`).run(JSON.stringify(selected), Number(event.version), sessionId);
        }
        if (event.kind === "turn_context" && Number.isSafeInteger(event.model_selection_version)) {
          this.db().query(`UPDATE agent_sessions SET pending_model_selection = NULL
            WHERE session_id = ? AND model_selection_version = ?`).run(sessionId, Number(event.model_selection_version));
        }
        if (event.kind === "session_title" && typeof event.title === "string" && Number.isSafeInteger(event.version)) {
          this.db().query(`UPDATE agent_sessions SET title = ?, title_source = ?, title_version = ?,
            title_input = CASE WHEN ? <> '' THEN ? ELSE title_input END
            WHERE session_id = ?`).run(event.title, text(event.source), Number(event.version),
              event.input ? JSON.stringify(event.input) : "", event.input ? JSON.stringify(event.input) : "", sessionId);
        }
        if (event.kind === "session_title_request") {
          this.db().query("UPDATE agent_sessions SET title_attempted = 1 WHERE session_id = ?").run(sessionId);
        }
        indexHistoryImages(this.db(), sessionId, line, text(event.turn_id) || text(latestContext?.turn_id));
        if (text(event.kind) === "message") {
          const originalInput = parseObject(event.title_input);
          if (typeof originalInput.id === "string" && typeof originalInput.text === "string") {
            this.db().query("UPDATE agent_sessions SET title_input = ? WHERE session_id = ? AND title_input = ''")
              .run(JSON.stringify(originalInput), sessionId);
          }
          rawMessageCount += 1;
          const message = parseObject(event.message);
          if (Array.isArray(message.content)) {
            for (const block of message.content) {
              const attachment = transcriptAttachment(block);
              if (!attachment) continue;
              this.db().query(`
                INSERT OR REPLACE INTO transcript_attachments
                  (session_id, attachment_id, turn_id, path, name, size_bytes, media_type, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              `).run(
                sessionId,
                attachment.attachment_id,
                attachment.turn_id,
                attachment.path,
                attachment.name,
                attachment.size_bytes,
                attachment.media_type,
                attachment.ts,
              );
            }
          }
          const role = displayRole(message);
          const turnId = text(event.turn_id) || text(latestContext?.turn_id) || latestTurnId;
          if (role === "assistant" || role === "tool") {
            if (extendsResponse(turnId)) {
              this.db().query(`
                UPDATE transcript_display_groups SET
                  byte_end = ?, turn_id = CASE WHEN turn_id = '' THEN ? ELSE turn_id END
                WHERE session_id = ? AND group_number = ?
              `).run(line.byteEnd, turnId, sessionId, displayGroupCount - 1);
            } else {
              this.db().query(`
                INSERT INTO transcript_display_groups
                  (session_id, group_number, byte_start, byte_end, group_kind, turn_id)
                VALUES (?, ?, ?, ?, 'assistant_tool', ?)
              `).run(sessionId, displayGroupCount, line.byteStart, line.byteEnd, turnId);
              displayGroupCount += 1;
            }
            groupTurnId = turnId || groupTurnId;
            lastDisplayKind = "assistant_tool";
          } else if (role) {
            this.db().query(`
              INSERT INTO transcript_display_groups
                (session_id, group_number, byte_start, byte_end, group_kind, turn_id)
              VALUES (?, ?, ?, ?, 'message', ?)
            `).run(sessionId, displayGroupCount, line.byteStart, line.byteEnd, turnId);
            displayGroupCount += 1;
            groupTurnId = turnId;
            lastDisplayKind = "message";
          }
          if (affectsFinalGeneration(message, text(event.reason))) {
            this.db().query("UPDATE transcript_display_groups SET has_generation=1 WHERE session_id=? AND group_number=?")
              .run(sessionId, displayGroupCount - 1);
          }
          continue;
        }
        const view = transcriptImageView(event);
        if (view) {
          indexImageView(this.db(), sessionId, view);
          if (extendsResponse(view.turn_id)) {
            this.db().query("UPDATE transcript_display_groups SET byte_end=?, turn_id=CASE WHEN turn_id='' THEN ? ELSE turn_id END WHERE session_id=? AND group_number=?")
              .run(line.byteEnd, view.turn_id, sessionId, displayGroupCount - 1);
            groupTurnId ||= view.turn_id;
          }
          continue;
        }
        const artifact = transcriptArtifact(event);
        if (artifact) {
          this.db().query(`
            INSERT OR REPLACE INTO transcript_artifacts
              (session_id, artifact_id, turn_id, tool_call_id, path, name, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `).run(
            sessionId,
            artifact.artifact_id,
            artifact.turn_id,
            artifact.tool_call_id,
            artifact.path,
            artifact.name,
            artifact.ts,
          );
          if (extendsResponse(artifact.turn_id)) {
            this.db().query(`
              UPDATE transcript_display_groups SET
                byte_end = ?, turn_id = CASE WHEN turn_id = '' THEN ? ELSE turn_id END
              WHERE session_id = ? AND group_number = ?
            `).run(line.byteEnd, artifact.turn_id, sessionId, displayGroupCount - 1);
          } else {
            this.db().query(`
              INSERT INTO transcript_display_groups
                (session_id, group_number, byte_start, byte_end, group_kind, turn_id)
              VALUES (?, ?, ?, ?, 'artifact', ?)
            `).run(sessionId, displayGroupCount, line.byteStart, line.byteEnd, artifact.turn_id);
            displayGroupCount += 1;
          }
          groupTurnId = artifact.turn_id;
          lastDisplayKind = "assistant_tool";
          continue;
        }
        const turnError = transcriptTurnError(event);
        if (turnError) {
          if (extendsResponse(turnError.turn_id)) {
            this.db().query(`
              UPDATE transcript_display_groups SET
                byte_end = ?, turn_id = CASE WHEN turn_id = '' THEN ? ELSE turn_id END
              WHERE session_id = ? AND group_number = ?
            `).run(line.byteEnd, turnError.turn_id, sessionId, displayGroupCount - 1);
          } else {
            this.db().query(`
              INSERT INTO transcript_display_groups
                (session_id, group_number, byte_start, byte_end, group_kind, turn_id)
              VALUES (?, ?, ?, ?, 'assistant_tool', ?)
            `).run(sessionId, displayGroupCount, line.byteStart, line.byteEnd, turnError.turn_id);
            displayGroupCount += 1;
          }
          groupTurnId = turnError.turn_id;
          lastDisplayKind = "assistant_tool";
          continue;
        }
        if (transcriptDisplayMarker(event)) {
          groupTurnId = markerTurnId(event, turnBeforeEvent);
          this.db().query(`
            INSERT INTO transcript_display_groups
              (session_id, group_number, byte_start, byte_end, group_kind, turn_id)
            VALUES (?, ?, ?, ?, 'marker', ?)
          `).run(sessionId, displayGroupCount, line.byteStart, line.byteEnd, groupTurnId);
          displayGroupCount += 1;
          lastDisplayKind = "marker";
        }
      }
      if (latestContext) {
        const modelConfig: JsonObject = {
          provider: text(latestContext.provider),
          credential_source: latestContext.credential_source === "cloud" ? "cloud" : "local",
          thinking_enabled: latestContext.thinking_enabled === true,
          provider_generation: Math.max(0, Math.trunc(Number(latestContext.provider_generation ?? 0))),
          context_window_tokens: Math.max(0, Math.trunc(Number(latestContext.context_window_tokens ?? 0))),
        };
        this.db().query(`
          UPDATE agent_sessions SET model = ?, reasoning_effort = ?, model_config = ?
          WHERE session_id = ?
        `).run(
          text(latestContext.model),
          text(latestContext.effort),
          JSON.stringify(modelConfig),
          sessionId,
        );
      }
      this.db().query(`
        INSERT INTO transcript_file_state (
          session_id, file_size, mtime_ms, indexed_bytes, event_count,
          raw_message_count, display_group_count, last_display_kind, latest_turn_id, open_turn_id, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          file_size = excluded.file_size,
          mtime_ms = excluded.mtime_ms,
          indexed_bytes = excluded.indexed_bytes,
          event_count = excluded.event_count,
          raw_message_count = excluded.raw_message_count,
          display_group_count = excluded.display_group_count,
          last_display_kind = excluded.last_display_kind,
          latest_turn_id = excluded.latest_turn_id,
          open_turn_id = excluded.open_turn_id,
          updated_at = excluded.updated_at
      `).run(
        sessionId,
        fileStat.size,
        fileStat.mtimeMs,
        scanned.completeBytes,
        eventCount,
        rawMessageCount,
        displayGroupCount,
        lastDisplayKind,
        latestTurnId,
        openTurnId,
        Date.now() / 1_000,
      );
    });
    transaction();
    return {
      file_size: fileStat.size,
      mtime_ms: fileStat.mtimeMs,
      indexed_bytes: scanned.completeBytes,
      event_count: eventCount,
      raw_message_count: rawMessageCount,
      display_group_count: displayGroupCount,
      last_display_kind: lastDisplayKind,
      latest_turn_id: latestTurnId,
      open_turn_id: openTurnId,
    };
  }

  private async readIndexedDisplayPage(
    sessionId: string,
    path: string,
    state: TranscriptFileState,
    options: DashboardSessionPageOptions,
  ): Promise<TranscriptDisplayPage> {
    const total = state.display_group_count;
    const target = options.turnId ? this.getPrepared<{ first_group: number | null }>(
      "SELECT MIN(group_number) AS first_group FROM transcript_display_groups WHERE session_id=? AND turn_id=?", sessionId, options.turnId)?.first_group : null;
    const window = displayWindow(sessionId, total, options);
    const { limit } = window;
    const start = target ?? window.start, end = target === null || target === undefined ? window.end : Math.min(total, start + limit);
    const groups = this.allPrepared<{
      group_number: number; byte_start: number; byte_end: number; turn_id: string;
      later_generation: number; turn_status: ConversationTurnMeta["status"]; elapsed_ms: number | null;
      started_at: number | null; forkable: number;
    }>(`
      SELECT g.*, ends.entry_id IS NOT NULL AS forkable, COALESCE(ends.status, NULLIF(usage.status, ''), NULLIF(runs.state, 'unknown')) AS turn_status,
             usage.started_at, usage.elapsed_ms, EXISTS (
               SELECT 1 FROM transcript_display_groups later WHERE g.turn_id<>'' AND later.session_id=g.session_id
                 AND later.turn_id=g.turn_id AND later.group_number>g.group_number AND later.has_generation=1
             ) AS later_generation
      FROM transcript_display_groups g
      LEFT JOIN transcript_turn_ends ends ON ends.session_id=g.session_id AND ends.turn_id=g.turn_id
      LEFT JOIN turn_usage usage ON usage.session_id=g.session_id AND usage.turn_id=g.turn_id
      LEFT JOIN agent_session_runs runs ON runs.session_id=g.session_id AND runs.turn_id=g.turn_id
      WHERE g.session_id=? AND g.group_number>=? AND g.group_number<? ORDER BY g.group_number
    `, sessionId, start, end);
    const revision = Math.max(1, state.event_count);
    const byTurn = new Map<string, ConversationTurnMeta>();
    const selected: DisplayGroup[] = [];
    if (groups.length) {
      const first = groups[0]!.byte_start;
      const bytes = await this.readByteRange(path, first, groups.at(-1)!.byte_end);
      for (const g of groups) {
        if (g.turn_id && !byTurn.has(g.turn_id)) byTurn.set(g.turn_id, {
          turn_id: g.turn_id, status: g.turn_status, elapsed_ms: g.elapsed_ms, artifacts: [], revision, persisted_revision: revision,
          ...(g.forkable ? { forkable: true } : {}),
          ...(g.started_at !== null ? { started_at: Math.round(g.started_at * 1000) } : {}),
        });
        const range = bytes.subarray(g.byte_start - first, g.byte_end - first);
        selected.push({ number: g.group_number, turnId: g.turn_id, laterGeneration: !!g.turn_id && !!g.later_generation,
          events: scanTranscriptBuffer(range, g.byte_start, true).lines.map(line => line.event) });
      }
    }
    const turns = [...byTurn.values()];
    const metadata: DisplayMetadata = { imageViews: [], completions: [] };
    if (turns.length) {
      const ids = turns.map(t => t.turn_id);
      metadata.completions = this.allPrepared<ExecCompletion>(`
        SELECT turn_id, tool_call_id, exec_id, status, exit_code, duration_ms, ts FROM transcript_exec_completions
        WHERE session_id=? AND turn_id IN (${ids.map(() => "?").join(",")})
      `, sessionId, ...ids);
      metadata.imageViews = this.allPrepared<ConversationImageView>(`
        SELECT turn_id, tool_call_id, view_id, name, media_type FROM transcript_image_views WHERE session_id=? AND turn_id IN
          (${ids.map(() => "?").join(",")})
      `, sessionId, ...ids);
      addArtifacts(turns, this.allPrepared<RuntimeArtifactRecord>(`
        SELECT *, created_at AS ts FROM transcript_artifacts WHERE session_id=? AND turn_id IN
          (${ids.map(() => "?").join(",")}) ORDER BY rowid
      `, sessionId, ...ids));
    }
    const projection = projectDisplayGroups(sessionId, selected, turns, revision, metadata);
    const unpaired = [...projection.unpairedToolTurns];
    const neighbors: DisplayGroup[] = [];
    if (unpaired.length && (start > 0 || end < total)) {
      const rows = this.allPrepared<{ group_number: number; turn_id: string; byte_start: number; byte_end: number }>(`
        SELECT group_number, turn_id, byte_start, byte_end FROM transcript_display_groups
        WHERE session_id=? AND turn_id IN (${unpaired.map(() => "?").join(",")}) AND group_kind='assistant_tool'
          AND (group_number<? OR group_number>=?) ORDER BY group_number
      `, sessionId, ...unpaired, start, end);
      for (const row of rows) {
        const bytes = await this.readByteRange(path, row.byte_start, row.byte_end);
        neighbors.push({ number: row.group_number, turnId: row.turn_id,
          events: scanTranscriptBuffer(bytes, row.byte_start, true).lines.map(line => line.event) });
      }
    }
    const items = neighbors.length ? projectWithToolNeighbors(sessionId, selected, neighbors, turns, revision, metadata) : projection.items;
    return { items, turns,
      page: displayPageMetadata(sessionId, total, state.raw_message_count, limit, start, end) };
  }

  private transcriptPath(sessionId: string): string {
    const safe = text(sessionId).replaceAll(/[^A-Za-z0-9_.-]/g, "_");
    return join(dirname(this.path), "session_transcripts", `${safe}.jsonl`);
  }

  private loadMessagesWithoutTranscript(safeSessionId: string): RuntimeMessage[] {
    const safe = text(safeSessionId).replaceAll(/[^A-Za-z0-9_.-]/g, "_");
    const legacyPath = join(dirname(this.path), "session_messages", `${safe}.jsonl`);
    if (existsSync(legacyPath)) {
      throw new Error(`session ${safe} still uses the legacy session_messages format; ${legacyTranscriptMigrationHint}`);
    }
    return [];
  }
}
