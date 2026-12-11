import type { z } from "zod";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Why a request failed. `retryable` says whether trying the same request again later can
 * succeed (offline, timeout, server trouble); the outbox (field app PR 3) retries only those
 * and shows the others to the technician.
 */
export type ApiErrorKind =
  | "offline"
  | "timeout"
  | "server"
  | "unauthorized"
  | "forbidden"
  | "notFound"
  | "conflict"
  | "badRequest"
  | "invalidResponse";

export class ApiError extends Error {
  constructor(
    readonly kind: ApiErrorKind,
    readonly status: number | null,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }

  get retryable(): boolean {
    return this.kind === "offline" || this.kind === "timeout" || this.kind === "server";
  }
}

function kindOf(status: number): ApiErrorKind {
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "notFound";
  if (status === 409) return "conflict";
  if (status === 408 || status === 429 || status >= 500) return "server";
  return "badRequest";
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === "object" && "message" in body && typeof body.message === "string") {
      return body.message;
    }
  } catch {
    // not JSON: the status says enough
  }
  return `HTTP ${response.status}`;
}

export type ApiClient = {
  get<T extends z.ZodType>(path: string, schema: T): Promise<z.output<T>>;
};

/**
 * The portal's /api/v1 with the signed-in user's access token. Every response is validated
 * against the schema shared with the portal (@pcp/shared), so a mismatch fails loudly.
 */
export function createApiClient(options: {
  baseUrl: string;
  getAccessToken: () => Promise<string | null>;
  fetch?: FetchLike;
  timeoutMs?: number;
}): ApiClient {
  const doFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = options.timeoutMs ?? 15_000;

  return {
    async get(path, schema) {
      const token = await options.getAccessToken();
      if (!token) throw new ApiError("unauthorized", null, "Not signed in");

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let response: Response;
      try {
        response = await doFetch(`${options.baseUrl}${path}`, {
          method: "GET",
          headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
      } catch (error) {
        if (controller.signal.aborted) throw new ApiError("timeout", null, "Request timed out");
        throw new ApiError("offline", null, error instanceof Error ? error.message : "Offline");
      } finally {
        clearTimeout(timer);
      }

      if (!response.ok) {
        throw new ApiError(kindOf(response.status), response.status, await errorMessage(response));
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new ApiError("invalidResponse", response.status, "The response is not JSON");
      }
      const parsed = schema.safeParse(body);
      if (!parsed.success) {
        throw new ApiError("invalidResponse", response.status, "Unexpected response shape");
      }
      return parsed.data;
    },
  };
}
