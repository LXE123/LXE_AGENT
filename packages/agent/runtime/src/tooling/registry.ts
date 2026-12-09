import { type ExecutionPolicy } from "../permissions/policy";
import { skillPathKey } from "./skill-files";
import type { JsonObject, WorkspaceContext } from "@lxe/protocol";
import type { RuntimeHandle, ToolExecutionResult, ToolSchema } from "../engine/types";
import type { WorkspaceSearchService } from "./workspace-search";
import { createToolSearchDocument, rankDocuments } from "./tool-search-ranking";
import { referenceForTool, toolReferenceKey, type ToolReference } from "./tool-reference";

export type ToolExposure = "direct" | "deferred" | "codemode" | "hidden";

export interface ToolDefinition extends ToolSchema {
  /** Host-controlled per-turn availability; never supplied by the model. */
  platforms?: readonly string[];
  /** Evaluated for each request and call, including after a host-managed service is toggled. */
  availableOn?: (platform: string | undefined) => boolean;
  source?: "native" | "mcp";
  /** Opt a native tool into scripts and declare the value its caller receives. */
  codemodeResult?: "text" | "text-or-image" | JsonObject;
  /** Add model-facing descriptions to this request's schemas while this tool is exposed. */
  describeModelTools?: (schemas: readonly ToolSchema[], exposure: ToolExposureState) => void;
  exposure?: ToolExposure;
  scriptOnly?: boolean;
  /** Explicit opt-in for calls that may overlap with adjacent safe calls. */
  supportsParallelCalls?: boolean;
  ownerSkills?: string[];
  connectorName?: string;
  connectorDescription?: string;
  connectorInstructions?: string;
  /** Structured payload declared by an MCP server, for script tool signatures. */
  outputSchema?: JsonObject;
  rawName?: string;
  execute(input: JsonObject, context: {
    executionPolicy: ExecutionPolicy;
    handle: RuntimeHandle;
    session_id: string;
    response_route_id?: string;
    turn_id?: string;
    tool_call_id?: string;
    /** Lifetime of a nested call, which can end before its parent turn. */
    signal?: AbortSignal;
    exposureState?: ToolExposureState;
    skill_names?: readonly string[];
    workspace: WorkspaceContext;
    platform?: string;
    workspaceSearch?: WorkspaceSearchService;
    publishArtifact?: (path: string) => void;
  }): Promise<ToolExecutionResult>;
}

export interface ToolExposureOptions {
  platform?: string;
  allowedSkills?: ReadonlySet<string>;
  skillLocations?: Readonly<Record<string, string>>;
  onSkillActivated?: (skillName: string) => Promise<void> | void;
  loadedTools?: readonly ToolReference[];
  onToolsLoaded?: (tools: ToolReference[]) => Promise<void>;
}

export type ToolExecutionErrorCode =
  | "environment_unavailable"
  | "permission_denied"
  | "unsupported_invocation"
  | "unclassified"
  | "invalid_argument"
  | "failed_precondition"
  | "not_found"
  | "unavailable"
  | "external_api_error";

export interface ToolFailureDetails extends JsonObject {
  type: "tool_failure";
  operation: string;
  cause_known: boolean;
  observed_message: string;
  verified_reason?: string;
  mapping_id?: string;
  provider?: string;
  http_status?: number;
  provider_code?: number | string;
  provider_subcode?: number | string;
  log_id?: string;
  retryability: "retryable" | "not_retryable" | "unknown";
  next_action: string;
  inference_policy: "verified_reason_only";
}

export interface UnclassifiedToolFailureDetails extends ToolFailureDetails {
  code: "unclassified";
}

const TOOL_ERROR_SECRET = /(token|secret|password|api[-_]?key|authorization|cookie)\s*[=:]\s*[^\s,;]+/giu;

export const redactToolFailureText = (text: string): string =>
  text
    .replace(/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+\/-]+=*/giu, "$1 [redacted]")
    .replace(TOOL_ERROR_SECRET, "$1=[redacted]");

export const safeToolFailureObservation = (value: unknown): string =>
  redactToolFailureText(String(value ?? ""))
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, 500) || "Tool execution failed without an error message";

export function unknownToolFailureDetails(operation: string, error: unknown): UnclassifiedToolFailureDetails {
  return {
    type: "tool_failure",
    code: "unclassified",
    operation: operation.trim() || "unknown_tool",
    cause_known: false,
    observed_message: safeToolFailureObservation(error instanceof Error ? error.message : error),
    retryability: "unknown",
    next_action: "Report only the observed failure. Do not infer a cause or retry unless another verified input supports it.",
    inference_policy: "verified_reason_only",
  };
}

export class ToolExecutionError extends Error {
  constructor(
    readonly code: ToolExecutionErrorCode,
    message: string,
    readonly details?: JsonObject,
  ) {
    super(message);
    this.name = "ToolExecutionError";
  }

  modelContent(): string {
    if (!this.details) return this.message;
    return JSON.stringify({
      ...structuredClone(this.details),
      code: this.code,
      message: this.message,
    }, null, 2);
  }
}

/** A failed invocation with model-visible output blocks, including any partial results. */
export class ToolOutputError extends Error {
  constructor(message: string, readonly content: JsonObject[]) {
    super(message);
    this.name = "ToolOutputError";
  }
}

const schemaOf = ({ name, description, input_schema }: ToolDefinition): ToolSchema => ({
  name,
  description,
  input_schema: structuredClone(input_schema),
});

export class ToolExposureState {
  private readonly exposed = new Set<string>();
  private readonly loaded = new Set<string>();
  private pendingSearch: Promise<void> = Promise.resolve();
  private readonly activatedSkills = new Set<string>();

  constructor(
    private readonly registry: ToolRegistry,
    private readonly options: ToolExposureOptions = {},
    readonly scope: "model" | "codemode" = "model",
    private readonly parent?: ToolExposureState,
  ) {
    if (scope === "model") {
      for (const tool of options.loadedTools ?? []) this.loaded.add(toolReferenceKey(tool));
    }
  }

  private declared(tool: NormalizedToolDefinition): boolean {
    return this.scope === "codemode" || tool.exposure === "direct" || this.exposed.has(tool.name);
  }

  callableTools(): NormalizedToolDefinition[] {
    const active: NormalizedToolDefinition[] = [];
    const indirect = new Map<string, NormalizedToolDefinition>();
    for (const tool of this.registry.definitionsSnapshot()) {
      if (!this.allowed(tool)) continue;
      if (this.declared(tool)) active.push(tool);
      else if (this.loaded.size) indirect.set(toolReferenceKey(referenceForTool(tool)), tool);
    }
    // Append newly loaded tools after existing declarations, in branch load order.
    for (const key of this.loaded) {
      const tool = indirect.get(key);
      if (tool) active.push(tool);
    }
    return active;
  }

  schemas(): ToolSchema[] {
    const declared = this.callableTools();
    const schemas = declared.map(schemaOf);
    if (this.scope === "model") {
      for (const tool of declared) tool.describeModelTools?.(schemas, this);
    }
    return schemas;
  }

  /** A script has its own callable set. Its tools never enter the parent turn's schema list. */
  forCodemode(): ToolExposureState {
    return new ToolExposureState(this.registry, this.options, "codemode", this);
  }

  find(query: string, limit = 8): ToolSchema[] {
    const candidates = this.scope === "codemode" ? this.callableTools() : this.registry.definitionsSnapshot().filter(tool =>
      (tool.exposure === "deferred" || tool.exposure === "codemode") && this.allowed(tool) && !this.active(tool));
    return rankDocuments(query, candidates.map(createToolSearchDocument), limit).map(name => schemaOf(this.registry.definition(name)!));
  }

  search(query: string, limit = 8): Promise<ToolSchema[]> {
    const result = this.pendingSearch.then(async () => {
      const matches = this.find(query, limit);
      if (!matches.length || this.scope === "codemode") return matches;
      const refs = matches.map(({ name }) => referenceForTool(this.registry.definition(name)!));
      await this.options.onToolsLoaded?.(refs);
      for (const ref of refs) this.loaded.add(toolReferenceKey(ref));
      return matches;
    });
    this.pendingSearch = result.then(() => {}, () => {});
    return result;
  }

  async activateSkillPath(path: string): Promise<void> {
    const name = this.options.skillLocations?.[skillPathKey(path)];
    if (name) await this.activateSkill(name);
  }

  async activateSkill(skillName: string): Promise<void> {
    if (this.parent) return this.parent.activateSkill(skillName);
    const name = skillName.trim();
    if (!name || this.activatedSkills.has(name)) return;
    if (this.options.allowedSkills && !this.options.allowedSkills.has(name)) {
      throw new Error(`skill is not allowed in this turn: ${name}`);
    }
    this.activatedSkills.add(name);
    for (const definition of this.registry.definitionsSnapshot()) {
      if (definition.ownerSkills.includes(name) && this.allowed(definition)) this.exposed.add(definition.name);
    }
    await this.options.onSkillActivated?.(name);
  }

  isExposed(name: string): boolean {
    const definition = this.registry.definition(name);
    return Boolean(definition && this.allowed(definition) && this.active(definition));
  }

  private active(tool: NormalizedToolDefinition): boolean {
    return this.declared(tool) || this.loaded.has(toolReferenceKey(referenceForTool(tool)));
  }

  allowsSkill(name: string): boolean {
    const skillName = name.trim();
    return Boolean(skillName) && (!this.options.allowedSkills || this.options.allowedSkills.has(skillName));
  }

  private allowed(definition: NormalizedToolDefinition): boolean {
    if (definition.exposure === "hidden" || (definition.scriptOnly && this.scope !== "codemode")) return false;
    if (this.scope === "codemode" && definition.source !== "mcp"
      && !(definition.codemodeResult && this.parent?.isExposed(definition.name))) return false;
    if (definition.availableOn && !definition.availableOn(this.options.platform)) return false;
    if (definition.platforms && !definition.platforms.includes(this.options.platform ?? "")) return false;
    if (definition.ownerSkills.length > 0 && this.options.allowedSkills) {
      return definition.ownerSkills.some((skill) => this.options.allowedSkills?.has(skill));
    }
    return true;
  }
}

export interface NormalizedToolDefinition extends ToolDefinition {
  source: "native" | "mcp";
  exposure: ToolExposure;
  ownerSkills: string[];
}

export class ToolRegistry {
  private readonly definitions = new Map<string, NormalizedToolDefinition>();

  register(definition: ToolDefinition): void {
    const name = definition.name.trim();
    if (!name) throw new Error("tool name is required");
    if (this.definitions.has(name)) throw new Error(`duplicate tool name: ${name}`);
    const source = definition.source ?? "native";
    this.definitions.set(name, {
      ...definition,
      name,
      source,
      exposure: definition.exposure ?? (source === "native" ? "direct" : "codemode"),
      ownerSkills: [...new Set((definition.ownerSkills ?? []).map((item) => item.trim()).filter(Boolean))],
    });
  }

  schemas(): ToolSchema[] {
    return [...this.definitions.values()].map(schemaOf);
  }

  definitionsSnapshot(): NormalizedToolDefinition[] {
    return [...this.definitions.values()];
  }

  definition(name: string): NormalizedToolDefinition | undefined {
    return this.definitions.get(name.trim());
  }

  createExposureState(options: ToolExposureOptions = {}): ToolExposureState {
    return new ToolExposureState(this, options);
  }

  unregisterWhere(predicate: (name: string) => boolean): void {
    for (const name of this.definitions.keys()) {
      if (predicate(name)) this.definitions.delete(name);
    }
  }

  async execute(
    name: string,
    input: JsonObject,
    context: Parameters<ToolDefinition["execute"]>[1],
  ): Promise<ToolExecutionResult> {
    const definition = this.definitions.get(name.trim());
    if (!definition) throw new Error(`unknown tool: ${name}`);
    if (definition.exposure === "hidden" || (definition.scriptOnly && context.exposureState?.scope !== "codemode") || (definition.availableOn && !definition.availableOn(context.platform))) {
      throw new ToolExecutionError("unavailable", `tool is not available for this turn: ${name}`);
    }
    if (definition.platforms && !definition.platforms.includes(context.platform ?? "")) {
      throw new ToolExecutionError("unavailable", `tool is not available on this platform: ${name}`);
    }
    if (context.exposureState && !context.exposureState.isExposed(name)) {
      throw new Error(`tool is not exposed for this turn: ${name}`);
    }
    // Command-level authorization belongs to the called program.
    // The registry only gates tool exposure.
    if (context.handle.signal.aborted) throw new DOMException("Turn cancelled", "AbortError");
    context.signal?.throwIfAborted();
    return definition.execute(input, context);
  }
}
