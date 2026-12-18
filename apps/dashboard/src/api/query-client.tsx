import { useEffect, type ReactNode } from "react";
import {
  QueryClient,
  QueryClientProvider,
  type QueryKey,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  DesktopDashboardDataDomain,
  DesktopDashboardInvalidation,
} from "@lxe/desktop-protocol";

import { dashboardQueryKeys } from "./query-keys";

export const DEFAULT_STALE_TIME_MS = 30_000;
export const DEFAULT_GC_TIME_MS = 10 * 60_000;

export function createDashboardQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: DEFAULT_STALE_TIME_MS,
        gcTime: DEFAULT_GC_TIME_MS,
        retry: 1,
        refetchOnWindowFocus: true,
        refetchOnReconnect: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

const domainKeys: Record<Exclude<DesktopDashboardDataDomain, "sessions">, readonly unknown[]> = {
  automations: ["automations"],
  stats: dashboardQueryKeys.stats.all,
  channels: dashboardQueryKeys.channelHealth.all,
  models: dashboardQueryKeys.models.all,
  skills: dashboardQueryKeys.skills.all,
  tools: dashboardQueryKeys.tools.all,
};

const allDomains = new Set<DesktopDashboardDataDomain>([
  "automations",
  "sessions",
  "stats",
  "channels",
  "models",
  "skills",
  "tools",
]);

async function refreshSessionDetails(client: QueryClient, queryKey: QueryKey) {
  // invalidateQueries replaces background reads but reuses a pending first
  // read. That snapshot can predate the event, with no later poll to fix it.
  await client.cancelQueries({ queryKey, fetchStatus: "fetching", predicate: query => query.state.data === undefined });
  await client.invalidateQueries({ queryKey });
}

export async function applyDashboardInvalidation(
  queryClient: QueryClient,
  invalidation: DesktopDashboardInvalidation,
): Promise<void> {
  const receivedDomains = new Set(invalidation.domains);
  if (
    invalidation.session_ids.length === 0
    && receivedDomains.size === allDomains.size
    && [...allDomains].every((domain) => receivedDomains.has(domain))
  ) {
    queryClient.removeQueries({ type: "inactive" });
    await queryClient.resetQueries({ type: "active" });
    return;
  }
  const tasks: Array<Promise<unknown>> = [];
  for (const domain of new Set(invalidation.domains)) {
    if (domain === "sessions") {
      tasks.push(queryClient.invalidateQueries({ predicate: query => {
        const [domainKey, kind, sessionId] = query.queryKey;
        const data = query.state.data as { source?: string } | undefined;
        return domainKey === "sessions" && (kind === "attachment-preview" || kind === "image-view-preview")
          && (!invalidation.session_ids.length || invalidation.session_ids.includes(String(sessionId)))
          && (data?.source !== "history" || query.state.status === "error");
      } }));
      tasks.push(queryClient.invalidateQueries({ queryKey: dashboardQueryKeys.sessions.questions }));
      tasks.push(queryClient.invalidateQueries({ queryKey: dashboardQueryKeys.sessions.lists }));
      if (invalidation.session_ids.length) {
        for (const sessionId of new Set(invalidation.session_ids)) {
          tasks.push(refreshSessionDetails(queryClient, dashboardQueryKeys.sessions.detailSession(sessionId)));
        }
      } else {
        tasks.push(refreshSessionDetails(queryClient, dashboardQueryKeys.sessions.details));
      }
      continue;
    }
    tasks.push(queryClient.invalidateQueries({ queryKey: domainKeys[domain],
      ...(domain === "skills" ? { refetchType: "none" as const } : {}),
    }));
  }
  await Promise.all(tasks);
}

function DashboardInvalidationListener(): null {
  const queryClient = useQueryClient();
  const desktop = window.lxe?.desktop;
  useEffect(() => {
    if (!desktop) return;
    return desktop.onDashboardInvalidated((invalidation) => {
      void applyDashboardInvalidation(queryClient, invalidation);
    });
  }, [desktop, queryClient]);
  return null;
}

const dashboardQueryClient = createDashboardQueryClient();

export function DashboardQueryProvider({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={dashboardQueryClient}>
      <DashboardInvalidationListener />
      {children}
    </QueryClientProvider>
  );
}
