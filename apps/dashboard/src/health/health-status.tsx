import { DatabaseUnreachable } from "@repo/domain";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useRef } from "react";

import { callApi } from "../api.ts";
import { useProblemToast } from "../layout/toast.tsx";

const RECHECK_WHILE_FAILING_MS = 10_000;
const HEALTH_STALE_MS = 60_000;

const healthQuery = queryOptions({
  queryFn: ({ signal }) => callApi((client) => client.health(), signal),
  queryKey: ["health"],
  refetchInterval: (query) =>
    query.state.status === "error" ? RECHECK_WHILE_FAILING_MS : false,
  refetchOnWindowFocus: false,
  retry: false,
  staleTime: HEALTH_STALE_MS,
});

const PROBLEMS = {
  api: {
    description:
      "Nothing loads or saves until it’s back. This clears by itself once it reconnects.",
    title: "Can’t reach Mailquilt",
  },
  database: {
    description:
      "Signing in and saving won’t work until service recovers. This clears by itself once it does.",
    title: "Mailquilt is temporarily unavailable",
  },
} as const;

type Problem = keyof typeof PROBLEMS;

const problemOf = (error: Error | null) => {
  if (!error) {
    return null;
  }

  const problem: Problem =
    error instanceof DatabaseUnreachable ? "database" : "api";

  return problem;
};

/**
 * Whether the API is up and can reach its Postgres database. Says nothing
 * while it is. A problem shows as a toast that stays, announced to screen
 * readers, and clears by itself once a re-check succeeds. Mounted once, on
 * every page, inside the toast provider.
 */
export const HealthStatus = () => {
  const { error, status } = useQuery(healthQuery);
  const problem = problemOf(error);
  const toast = useProblemToast("health");
  const reportedRef = useRef<Problem | null>(null);

  useEffect(
    () => () => {
      reportedRef.current = null;
    },
    []
  );

  const report = useEffectEvent(
    (currentStatus: typeof status, currentProblem: Problem | null) => {
      if (currentStatus === "success") {
        reportedRef.current = null;
        toast.clear();

        return;
      }

      if (currentStatus !== "error" || !currentProblem) {
        return;
      }

      if (reportedRef.current === currentProblem) {
        return;
      }

      reportedRef.current = currentProblem;
      toast.show(PROBLEMS[currentProblem]);
    }
  );

  useEffect(() => report(status, problem), [problem, status]);

  return null;
};
