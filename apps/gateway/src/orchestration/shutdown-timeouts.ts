export const AGENT_SHUTDOWN_MS = 5_000;
export const AGENT_EXIT_GRACE_MS = 250;
export const WINDOWS_TASKKILL_MS = 3_500;
export const WINDOWS_EXIT_PROBE_MS = 4_500;

// The Windows query only starts after taskkill returns. Leave time for exit events
// and keep the Gateway's outer stop deadline longer than the entire sequence.
export const WINDOWS_TREE_TIMEOUT_MS = WINDOWS_TASKKILL_MS + WINDOWS_EXIT_PROBE_MS + 500;
export const SIGNAL_TIMEOUT_MS = 4_000;
export const RUNTIME_STOP_TIMEOUT_MS = AGENT_SHUTDOWN_MS + AGENT_EXIT_GRACE_MS
  + (process.platform === "win32" ? WINDOWS_TREE_TIMEOUT_MS : SIGNAL_TIMEOUT_MS) + 750;
