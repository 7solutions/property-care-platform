import { z } from "zod";
import { describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient, type FetchLike } from "./client";

const schema = z.object({ ok: z.boolean() });

function client(fetch: FetchLike, token: string | null = "tok") {
  return createApiClient({
    baseUrl: "http://api.test",
    getAccessToken: async () => token,
    fetch,
    timeoutMs: 50,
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
});
