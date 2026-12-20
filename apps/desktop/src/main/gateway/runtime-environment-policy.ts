type Environment = Record<string, string | undefined>;

const RETIRED_AGENT_TRACE_VARIABLES = [
  "AGENT_STREAM_TRACE_ENABLED",
  "AGENT_STREAM_TRACE_DIR",
] as const;

export function withoutRetiredAgentTraceEnvironment(source: Environment): Environment {
  const environment = { ...source };
  for (const name of RETIRED_AGENT_TRACE_VARIABLES) delete environment[name];
  return environment;
}

/** Keep bot credentials and card settings in the process that owns the channel. */
export function agentRuntimeEnvironment(source: Environment, bootId: string): Environment {
  const environment: Environment = {};
  for (const [key, value] of Object.entries(source)) {
    const name = key.toUpperCase();
    if (name.startsWith("FEISHU_") || name === "LXE_FEISHU_GATEWAY_ENABLED" || name === "LXE_GATEWAY_ID") continue;
    environment[key] = value;
  }
  environment.LXE_GATEWAY_ID = bootId;
  return environment;
}
