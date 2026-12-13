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

/**
 * How a screen describes a failure: "connection" (the phone did not reach the server, or got
 * no answer in time), "server" (the server answered with trouble) or "other". Only the first is
 * shown as "no internet connection".
 */
export function problemOf(error: ApiError): "connection" | "server" | "other" {
  if (error.kind === "offline" || error.kind === "timeout") return "connection";
  if (error.kind === "server") return "server";
  return "other";
}

/**
 * One failed request, for the development log: what was called and what really went wrong.
 * Never contains the access token or the response body beyond the server's error message.
 */
export type ApiFailure = {
  method: "GET";
  url: string;
  kind: ApiErrorKind;
  status: number | null;
  message: string;
  /** The underlying exception (fetch's own error), when there was one. */
  cause?: { name: string; message: string };
};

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
  /** Called with every failure before it is thrown (the app logs it in development). */
  onError?: (failure: ApiFailure) => void;
}): ApiClient {
  const doFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = options.timeoutMs ?? 15_000;

  return {
    async get(path, schema) {
      const url = `${options.baseUrl}${path}`;
      const fail = (
        kind: ApiErrorKind,
        status: number | null,
        message: string,
        cause?: unknown,
      ): ApiError => {
        const failure: ApiFailure = { method: "GET", url, kind, status, message };
        if (cause !== undefined) {
          failure.cause =
            cause instanceof Error
              ? { name: cause.name, message: cause.message }
              : { name: typeof cause, message: String(cause) };
        }
        try {
          options.onError?.(failure);
        } catch {
          // a broken logger must not change what the caller sees
        }
        return new ApiError(kind, status, message);
      };

      const token = await options.getAccessToken();
      if (!token) throw fail("unauthorized", null, "Not signed in");

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let response: Response;
      try {
        response = await doFetch(url, {
          method: "GET",
          headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
      } catch (error) {
        if (controller.signal.aborted) {
          throw fail("timeout", null, `Request timed out after ${timeoutMs} ms`, error);
        }
        throw fail("offline", null, error instanceof Error ? error.message : "Offline", error);
      } finally {
        clearTimeout(timer);
      }

      if (!response.ok) {
        throw fail(kindOf(response.status), response.status, await errorMessage(response));
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch (error) {
        throw fail("invalidResponse", response.status, "The response is not JSON", error);
      }
      const parsed = schema.safeParse(body);
      if (!parsed.success) {
        // Field paths only, never values: the log must not echo personal data.
        const fields = parsed.error.issues
          .slice(0, 5)
          .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.code}`)
          .join(", ");
        throw fail("invalidResponse", response.status, `Unexpected response shape: ${fields}`);
      }
      return parsed.data;
    },
  };
}
