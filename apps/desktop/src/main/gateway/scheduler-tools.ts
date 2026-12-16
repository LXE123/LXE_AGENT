const AUTOMATION_DEFINITION_SCHEMA = {
  type: "object", additionalProperties: false, required: ["prompt", "timezone", "schedule", "target"],
  properties: {
    name: { type: "string", maxLength: 120, description: "Optional task name; omit or leave blank to generate from prompt" }, prompt: { type: "string", maxLength: 32768 }, timezone: { type: "string", description: "IANA timezone, for example Asia/Shanghai" },
    schedule: { oneOf: [
      { type: "object", additionalProperties: false, required: ["kind", "at"], properties: { kind: { const: "once" }, at: { type: "integer", description: "UTC Unix milliseconds" } } },
      { type: "object", additionalProperties: false, required: ["kind", "minutes"], properties: { kind: { const: "interval" }, minutes: { type: "integer", minimum: 1, maximum: 525600 } } },
      { type: "object", additionalProperties: false, required: ["kind", "rule", "start_at"], properties: { kind: { const: "rrule" }, rule: { type: "string", description: "Single RRULE, without DTSTART or TZID" }, start_at: { type: "integer", description: "UTC Unix milliseconds of schedule start" } } },
    ] },
    target: { oneOf: [
      { type: "object", additionalProperties: false, required: ["mode", "session_id"], properties: { mode: { const: "reuse" }, session_id: { type: "string", description: "Desktop chat ID. Use current only from a desktop chat." } } },
      { type: "object", additionalProperties: false, required: ["mode", "workspace_id"], properties: { mode: { const: "new" }, workspace_id: { type: "string", description: "Workspace ID returned by automation_list" }, model: {
        type: "object", additionalProperties: false, required: ["provider", "model", "credential_source"], properties: { provider: { type: "string" }, model: { type: "string" }, credential_source: { enum: ["local", "cloud"] } },
      }, effort: { type: "string", maxLength: 64, description: "Optional thinking level supported by the selected model; omit to inherit the model setting" } } },
    ] },
  },
};

export const schedulerTools = [
  { name: "automation_list", description: "List desktop scheduled tasks and available workspaces. Use for explicit user requests to schedule work, check back, or manage scheduled tasks. Only the desktop app runs these tasks; it must remain running.",
    inputSchema: { type: "object" as const, properties: {}, additionalProperties: false } },
  { name: "automation_update", description: "Create, view, update, pause, resume, or delete a desktop scheduled task when requested by the user. New mode starts a fresh desktop chat each run. Reuse mode requires a desktop chat ID. From Feishu, use new mode unless a desktop chat ID is specified. View first to obtain the current version before editing. Omit permissions from the definition when editing. The desktop editor manages that setting. Query the list before retrying an uncertain request.",
    inputSchema: { type: "object" as const, required: ["mode"], additionalProperties: false, properties: {
      mode: { enum: ["create", "view", "update", "pause", "resume", "delete"] }, id: { type: "string" }, version: { type: "integer", minimum: 1 }, definition: AUTOMATION_DEFINITION_SCHEMA,
    } } },
  { name: "automation_run_now", description: "Run a scheduled task once now when requested. Returns the run and chat IDs without waiting for completion. A busy reused chat is rejected; it is never interrupted. A one-time task is consumed by this run.",
    inputSchema: { type: "object" as const, required: ["id"], properties: { id: { type: "string" } }, additionalProperties: false } },
  { name: "automation_runs", description: "Read recent runs of a desktop scheduled task, including execution state and chat/turn IDs. Full results remain in the corresponding chats.",
    inputSchema: { type: "object" as const, required: ["id"], properties: { id: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 200 } }, additionalProperties: false } },
];
