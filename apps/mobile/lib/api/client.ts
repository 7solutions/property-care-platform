import type { z } from "zod";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Why a request failed. `retryable` says whether trying the same request again later can
 * succeed (offline, timeout, server trouble); the outbox (lib/visit/runner.ts) retries only those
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
    /** The API's error code ("incomplete", "conflict", …), when the server sent one. */
    readonly code: string | null = null,
    /** The API's error details (an incomplete report lists what is missing). */
    readonly details: unknown = null,
    /** Why the server refused (rejectionReasons in @pcp/shared), for the translated message. */
    readonly reason: string | null = null,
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

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * One failed request, for the development log: what was called and what really went wrong.
 * Never contains the access token or the response body beyond the server's error message.
 */
export type ApiFailure = {
  method: HttpMethod;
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

/** The API's error body { code, message, details, reason }, as far as it is there. */
async function errorBody(
  response: Response,
): Promise<{ message: string; code: string | null; details: unknown; reason: string | null }> {
  const fallback = {
    message: `HTTP ${response.status}`,
    code: null,
    details: null,
    reason: null,
  };
  try {
    const body: unknown = await response.json();
    if (!body || typeof body !== "object") return fallback;
    const record = body as Record<string, unknown>;
    return {
      message: typeof record.message === "string" ? record.message : fallback.message,
      code: typeof record.code === "string" ? record.code : null,
      details: record.details ?? null,
      reason: typeof record.reason === "string" ? record.reason : null,
    };
  } catch {
    // not JSON: the status says enough
    return fallback;
  }
}

export type SendOptions = { body?: unknown; idempotencyKey?: string };

export type ApiClient = {
  get<T extends z.ZodType>(path: string, schema: T): Promise<z.output<T>>;
  /** A write (field app commands): JSON body, and the command's id as Idempotency-Key. */
  send<T extends z.ZodType>(
    method: "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    schema: T,
    options?: SendOptions,
  ): Promise<z.output<T>>;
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

  async function request<T extends z.ZodType>(
    method: HttpMethod,
    path: string,
    schema: T,
    send: SendOptions = {},
  ): Promise<z.output<T>> {
    const url = `${options.baseUrl}${path}`;
    const fail = (
      kind: ApiErrorKind,
      status: number | null,
      message: string,
      cause?: unknown,
      body: { code: string | null; details: unknown; reason: string | null } = {
        code: null,
        details: null,
        reason: null,
      },
    ): ApiError => {
      const failure: ApiFailure = { method, url, kind, status, message };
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
      return new ApiError(kind, status, message, body.code, body.details, body.reason);
    };

    const token = await options.getAccessToken();
    if (!token) throw fail("unauthorized", null, "Not signed in");

    const headers: Record<string, string> = {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    };
    if (method !== "GET") headers["Content-Type"] = "application/json";
    if (send.idempotencyKey) headers["Idempotency-Key"] = send.idempotencyKey;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await doFetch(url, {
        method,
        headers,
        body: method === "GET" ? undefined : JSON.stringify(send.body ?? {}),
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
      const body = await errorBody(response);
      throw fail(kindOf(response.status), response.status, body.message, undefined, body);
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
  }

  return {
    get: (path, schema) => request("GET", path, schema),
    send: (method, path, schema, sendOptions) => request(method, path, schema, sendOptions),
  };
}
