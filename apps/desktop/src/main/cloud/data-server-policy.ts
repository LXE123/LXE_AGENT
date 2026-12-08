type Environment = Readonly<Record<string, string | undefined>>;

const DATA_SERVER_RUNTIME_KEYS = [
  "LXE_USAGE_OWNER",
  "LXE_DATA_SERVER_ENABLED",
  "LXE_DATA_SERVER_URL",
  "LXE_CLOUD_PROXY_URL",
  "LXE_CLOUD_PROXY_TOKEN",
  "LXE_CLOUD_PROXY_UPSTREAM",
] as const;

export interface DataServerRuntimeEnvironmentOptions {
  packaged: boolean;
  sourceEnvironment: Environment;
  managedEnvironment: Environment;
}

export function withoutDataServerEnvironment(environment: Environment): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(environment).filter(([key]) => {
    const name = key.toUpperCase();
    return !name.startsWith("LXE_DATA_SERVER_") && !name.startsWith("LXE_CLOUD_PROXY_")
      && !name.startsWith("LXE_IDENTITY_") && name !== "LXE_USAGE_OWNER" && name !== "LXE_ERP_API_KEY" && name !== "LXE_SAIHU_MCP_API_KEY";
  }));
}

export function resolveDataServerRuntimeEnvironment(
  options: DataServerRuntimeEnvironmentOptions,
): Record<string, string> {
  // Launch mode never selects credentials. Only desktop's scoped configuration is inherited.
  const selected = options.managedEnvironment;
  const environment: Record<string, string> = {};
  for (const name of DATA_SERVER_RUNTIME_KEYS) {
    const value = selected[name];
    if (value !== undefined) environment[name] = value;
  }
  return environment;
}
