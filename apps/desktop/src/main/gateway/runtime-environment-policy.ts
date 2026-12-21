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

/** Only the Gateway needs bot credentials. Keep later agent-only additions out of CLI queries. */
export function gatewayChildEnvironments(source: Environment, bootId: string) {
  const lxeskillEnvironment: Environment = {};
  for (const [key, value] of Object.entries(source)) {
    const name = key.toUpperCase();
    if (name.startsWith("FEISHU_") || name === "LXE_FEISHU_GATEWAY_ENABLED" || name === "LXE_GATEWAY_ID") continue;
    lxeskillEnvironment[key] = value;
  }
  const agentEnvironment: Environment = { ...lxeskillEnvironment, LXE_GATEWAY_ID: bootId };
  return { agentEnvironment, lxeskillEnvironment };
}
