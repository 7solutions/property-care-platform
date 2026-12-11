import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../lib/api/client";
import { useSession } from "./session";

export type LoadState<T> = {
  data: T | undefined;
  /** The last failure; with data still set, the screen shows the old data and a banner. */
  error: ApiError | null;
  loading: boolean;
  refreshing: boolean;
  refresh: () => void;
};

function asApiError(error: unknown): ApiError {
  return error instanceof ApiError
    ? error
    : new ApiError("invalidResponse", null, error instanceof Error ? error.message : "Error");
}

/**
 * Loads data for a screen once it opens (and again when `load` changes); refresh() reloads it
 * (pull to refresh) and keeps the previous data meanwhile. A refused session (401) signs the
 * technician out.
 */
export function useLoad<T>(load: () => Promise<T>): LoadState<T> {
  const { signOut } = useSession();
  const [data, setData] = useState<T>();
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const generation = useRef(0);

  const fetchInto = useCallback(
    (from: () => Promise<T>) => {
      const current = ++generation.current;
      from().then(
        (value) => {
          if (current !== generation.current) return;
          setData(value);
          setError(null);
          setLoading(false);
          setRefreshing(false);
        },
        (failure: unknown) => {
          if (current !== generation.current) return;
          const apiError = asApiError(failure);
          setError(apiError);
          setLoading(false);
          setRefreshing(false);
          if (apiError.kind === "unauthorized") void signOut();
        },
      );
    },
    [signOut],
  );

  useEffect(() => {
    fetchInto(load);
    // A newer request, or leaving the screen, makes this one's answer irrelevant.
    const requests = generation;
    return () => {
      requests.current++;
    };
  }, [fetchInto, load]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    fetchInto(load);
  }, [fetchInto, load]);

  return { data, error, loading, refreshing, refresh };
}
