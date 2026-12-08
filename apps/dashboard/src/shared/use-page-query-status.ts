import { useCallback, useLayoutEffect, useState } from "react";
import { queryError } from "../api/queries";
import type { DashboardSection } from "./navigation";

export type QueryStatus = Readonly<{
  isFetching: boolean;
  isPending: boolean;
  isRefetchError: boolean;
  error: unknown;
}>;

type PageQueryStatus = { refreshing: boolean; refetchError: string };
export type ReportPageQueryStatus = (section: DashboardSection, status?: PageQueryStatus) => void;

export function usePageQueryReports() {
  const [reports, setReports] = useState<Partial<Record<DashboardSection, PageQueryStatus>>>({});
  const reportPageQueryStatus: ReportPageQueryStatus = useCallback((section, status) => {
    setReports(previous => {
      if (!previous[section] && !status) return previous;
      return { ...previous, [section]: status };
    });
  }, []);
  return { reports, reportPageQueryStatus };
}

export function usePageQueryStatus(section: DashboardSection, report: ReportPageQueryStatus, queries: readonly QueryStatus[]) {
  const refreshing = queries.some(query => query.isFetching && !query.isPending);
  const refetchError = queryError(queries.find(query => query.isRefetchError)?.error);
  useLayoutEffect(() => {
    if (refreshing || refetchError) {
      report(section, { refreshing, refetchError });
      return () => report(section, undefined);
    }
  }, [section, report, refreshing, refetchError]);
}
