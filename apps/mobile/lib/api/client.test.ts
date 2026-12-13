import { z } from "zod";
import { describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient, problemOf, type ApiFailure, type FetchLike } from "./client";

const schema = z.object({ ok: z.boolean() });

function client(
  fetch: FetchLike,
  token: string | null = "tok",
  onError?: (failure: ApiFailure) => void,
) {
  return createApiClient({
    baseUrl: "http://api.test",
    getAccessToken: async () => token,
    fetch,
    timeoutMs: 50,
    onError,
  });
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function failure(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error("expected an ApiError");
}

describe("api client", () => {
  it("sends the bearer token and validates the response", async () => {
    const fetch = vi.fn<FetchLike>(async () => json(200, { ok: true, extra: 1 }));
    await expect(client(fetch).get("/api/v1/me", schema)).resolves.toEqual({ ok: true });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("http://api.test/api/v1/me");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer tok");
    expect(new Headers(init?.headers).get("accept")).toBe("application/json");
  });

  it("does not call the API without a session", async () => {
    const fetch = vi.fn<FetchLike>();
    const error = await failure(client(fetch, null).get("/api/v1/me", schema));
    expect(error.kind).toBe("unauthorized");
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    [401, "unauthorized", false],
    [403, "forbidden", false],
    [404, "notFound", false],
    [400, "badRequest", false],
    [409, "conflict", false],
    [422, "badRequest", false],
    [408, "server", true],
    [429, "server", true],
    [500, "server", true],
    [503, "server", true],
  ] as const)("classifies HTTP %i as %s (retryable: %s)", async (status, kind, retryable) => {
    const fetch: FetchLike = async () =>
      json(status, { code: "x", message: "Work order not found", details: null });
    const error = await failure(client(fetch).get("/x", schema));
    expect(error).toMatchObject({ kind, retryable, status });
    if (status === 404) expect(error.message).toBe("Work order not found");
  });

  it("treats a network failure as offline and retryable", async () => {
    const fetch: FetchLike = async () => {
      throw new TypeError("Network request failed");
    };
    expect(await failure(client(fetch).get("/x", schema))).toMatchObject({
      kind: "offline",
      retryable: true,
      status: null,
    });
  });

  it("gives up after the timeout, retryable", async () => {
    const fetch: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
        );
      });
    expect(await failure(client(fetch).get("/x", schema))).toMatchObject({
      kind: "timeout",
      retryable: true,
    });
  });

  it("refuses a response that does not match the schema, permanently", async () => {
    const fetch: FetchLike = async () => json(200, { ok: "yes" });
    expect(await failure(client(fetch).get("/x", schema))).toMatchObject({
      kind: "invalidResponse",
      retryable: false,
    });
  });

  it("refuses a body that is not JSON", async () => {
    const fetch: FetchLike = async () => new Response("<html>", { status: 200 });
    expect(await failure(client(fetch).get("/x", schema))).toMatchObject({
      kind: "invalidResponse",
    });
  });

  describe("failure report (dev log)", () => {
    it("names the URL and the underlying network error", async () => {
      const onError = vi.fn<(failure: ApiFailure) => void>();
      const fetch: FetchLike = async () => {
        throw new TypeError("Network request failed");
      };
      await failure(client(fetch, "tok", onError).get("/api/v1/me", schema));
      expect(onError).toHaveBeenCalledWith({
        method: "GET",
        url: "http://api.test/api/v1/me",
        kind: "offline",
        status: null,
        message: "Network request failed",
        cause: { name: "TypeError", message: "Network request failed" },
      });
    });

    it("names the status and the server's message", async () => {
      const onError = vi.fn<(failure: ApiFailure) => void>();
      const fetch: FetchLike = async () =>
        json(500, { code: "unavailable", message: "The service is unavailable" });
      await failure(client(fetch, "tok", onError).get("/x", schema));
      expect(onError).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "server",
          status: 500,
          message: "The service is unavailable",
        }),
      );
    });

    it("names the fields that do not match the schema", async () => {
      const onError = vi.fn<(failure: ApiFailure) => void>();
      const fetch: FetchLike = async () => json(200, { ok: "yes" });
      await failure(client(fetch, "tok", onError).get("/x", schema));
      const reported = onError.mock.calls[0]![0];
      expect(reported).toMatchObject({ kind: "invalidResponse", status: 200 });
      expect(reported.message).toMatch(/^Unexpected response shape: ok: /);
    });

    it("reports a timeout with its limit", async () => {
      const onError = vi.fn<(failure: ApiFailure) => void>();
      const fetch: FetchLike = (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
          );
        });
      await failure(client(fetch, "tok", onError).get("/x", schema));
      expect(onError).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "timeout", message: "Request timed out after 50 ms" }),
      );
    });

    it("never contains the access token", async () => {
      const onError = vi.fn<(failure: ApiFailure) => void>();
      const fetch: FetchLike = async () => {
        throw new TypeError("Network request failed");
      };
      await failure(client(fetch, "secret-token", onError).get("/x", schema));
      expect(JSON.stringify(onError.mock.calls)).not.toContain("secret-token");
    });
  });

  it.each([
    ["offline", "connection"],
    ["timeout", "connection"],
    ["server", "server"],
    ["invalidResponse", "other"],
    ["badRequest", "other"],
    ["notFound", "other"],
  ] as const)("shows a %s failure as a %s problem", (kind, problem) => {
    expect(problemOf(new ApiError(kind, null, "x"))).toBe(problem);
  });

  describe("writes (visit commands)", () => {
    it("sends JSON with the token and the Idempotency-Key, and validates the answer", async () => {
      const fetch = vi.fn<FetchLike>(async () => json(200, { ok: true }));
      await expect(
        client(fetch).send("PUT", "/api/v1/work-orders/x/answers", schema, {
          body: { answers: [] },
          idempotencyKey: "cmd-1",
        }),
      ).resolves.toEqual({ ok: true });
      const [url, init] = fetch.mock.calls[0]!;
      expect(url).toBe("http://api.test/api/v1/work-orders/x/answers");
      expect(init?.method).toBe("PUT");
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe("Bearer tok");
      expect(headers.get("idempotency-key")).toBe("cmd-1");
      expect(headers.get("content-type")).toBe("application/json");
      expect(init?.body).toBe(JSON.stringify({ answers: [] }));
    });

    it("keeps the server's error code and details (an incomplete report lists what is missing)", async () => {
      const details = { missingAnswers: [{ itemId: "i", roomId: null }], missingPhotos: [] };
      const fetch: FetchLike = async () =>
        json(422, { code: "incomplete", message: "The report is incomplete", details });
      const error = await failure(client(fetch).send("POST", "/submit", schema, { body: {} }));
      expect(error).toMatchObject({
        kind: "badRequest",
        status: 422,
        code: "incomplete",
        details,
        message: "The report is incomplete",
        retryable: false,
      });
    });

    it("reports a failed write with its method", async () => {
      const onError = vi.fn<(failure: ApiFailure) => void>();
      const fetch: FetchLike = async () => json(503, { message: "down" });
      await failure(client(fetch, "tok", onError).send("POST", "/x", schema, { body: {} }));
      expect(onError).toHaveBeenCalledWith(
        expect.objectContaining({ method: "POST", status: 503 }),
      );
    });
  });
});
