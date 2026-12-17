import { describe, expect, it } from "vitest";
import {
  authorized,
  defaultOptions,
  parseOptions,
  removeBatch,
  runStorageCleanup,
  type Candidate,
  type CleanupApi,
} from "../../../supabase/functions/jobs-storage-cleanup/cleanup";

// The Storage cleanup Edge Function's logic (supabase/functions/jobs-storage-cleanup), with the
// database and Storage calls faked. The database side is in scheduled-jobs.test.ts.

type Call = { name: string; args: unknown[] };

function fakeApi(
  runs: { run_id: string; tenant_id: string }[],
  candidates: Record<string, Candidate[] | Error>,
  refuse: (bucket: string, paths: string[]) => boolean = () => false,
) {
  const calls: Call[] = [];
  const api: CleanupApi = {
    async begin() {
      calls.push({ name: "begin", args: [] });
      return runs;
    },
    async candidates(runId, options) {
      calls.push({ name: "candidates", args: [runId, options] });
      const result = candidates[runId] ?? [];
      if (result instanceof Error) throw result;
      return result;
    },
    async remove(bucket, paths) {
      calls.push({ name: "remove", args: [bucket, paths.length] });
      if (refuse(bucket, paths)) throw new Error("503 Service Unavailable");
    },
    async finish(runId, removed, counts, error) {
      calls.push({ name: "finish", args: [runId, removed, counts, error] });
    },
  };
  return { api, calls };
}

const photo = (n: number): Candidate => ({
  bucket: "property-photos",
  path: `t/p/${n}.jpg`,
  photo_id: null,
});

describe("runStorageCleanup", () => {
  it("removes each tenant's candidates per bucket in batches and records the run", async () => {
    const many = Array.from({ length: removeBatch + 1 }, (_, i) => photo(i));
    const evidence: Candidate = { bucket: "approval-evidence", path: "t/p/q.pdf", photo_id: null };
    const { api, calls } = fakeApi(
      [
        { run_id: "run-a", tenant_id: "a" },
        { run_id: "run-b", tenant_id: "b" },
      ],
      { "run-a": [...many, evidence], "run-b": [] },
    );
    const summary = await runStorageCleanup(api);
    expect(summary).toEqual([
      { tenantId: "a", removed: removeBatch + 2, failed: 0, error: null },
      { tenantId: "b", removed: 0, failed: 0, error: null },
    ]);
    expect(calls.filter((c) => c.name === "remove").map((c) => c.args)).toEqual([
      ["property-photos", removeBatch],
      ["property-photos", 1],
      ["approval-evidence", 1],
    ]);
    const finishA = calls.find((c) => c.name === "finish" && c.args[0] === "run-a")!;
    expect(finishA.args[2]).toEqual({ removed: removeBatch + 2, failed: 0 });
    expect(finishA.args[3]).toBeNull();
    expect((finishA.args[1] as string[]).length).toBe(removeBatch + 2);
    expect(calls.find((c) => c.name === "candidates")!.args[1]).toEqual(defaultOptions);
  });

  it("a refused batch fails the run but not the other batches; its objects are not reported", async () => {
    const { api, calls } = fakeApi(
      [{ run_id: "run-a", tenant_id: "a" }],
      {
        "run-a": [photo(1), { bucket: "approval-evidence", path: "t/p/q.pdf", photo_id: null }],
      },
      (bucket) => bucket === "property-photos",
    );
    const summary = await runStorageCleanup(api);
    expect(summary).toEqual([
      { tenantId: "a", removed: 1, failed: 1, error: "Storage API: 503 Service Unavailable" },
    ]);
    expect(calls.find((c) => c.name === "finish")!.args).toEqual([
      "run-a",
      ["t/p/q.pdf"],
      { removed: 1, failed: 1 },
      "Storage API: 503 Service Unavailable",
    ]);
  });

  it("a tenant whose candidates cannot be read is recorded as failed; the next one still runs", async () => {
    const { api, calls } = fakeApi(
      [
        { run_id: "run-a", tenant_id: "a" },
        { run_id: "run-b", tenant_id: "b" },
      ],
      { "run-a": new Error("This is not a running storage cleanup"), "run-b": [photo(1)] },
    );
    const summary = await runStorageCleanup(api);
    expect(summary.map((s) => [s.tenantId, s.removed, s.error])).toEqual([
      ["a", 0, "This is not a running storage cleanup"],
      ["b", 1, null],
    ]);
    expect(calls.filter((c) => c.name === "finish").length).toBe(2);
  });

  it("nothing to do when every tenant's cleanup is still running (begin returns none)", async () => {
    const { api, calls } = fakeApi([], {});
    expect(await runStorageCleanup(api)).toEqual([]);
    expect(calls.map((c) => c.name)).toEqual(["begin"]);
  });
});

describe("parseOptions", () => {
  it("defaults for a missing or odd body", () => {
    expect(parseOptions(undefined)).toEqual(defaultOptions);
    expect(parseOptions("x")).toEqual(defaultOptions);
    expect(parseOptions({ limit: -1, orphanAgeSeconds: 1.5, deletedAgeSeconds: "60" })).toEqual(
      defaultOptions,
    );
  });

  it("takes whole numbers; the limit is capped at 1000", () => {
    expect(parseOptions({ limit: 5000, orphanAgeSeconds: 60, deletedAgeSeconds: 0 })).toEqual({
      limit: 1000,
      orphanAgeSeconds: 60,
      deletedAgeSeconds: 0,
    });
  });
});

describe("authorized", () => {
  it("only the exact secret, and never without one", () => {
    expect(authorized("s3cret-value", "s3cret-value")).toBe(true);
    expect(authorized("s3cret-valuE", "s3cret-value")).toBe(false);
    expect(authorized("s3cret", "s3cret-value")).toBe(false);
    expect(authorized("s3cret-value-and-more", "s3cret-value")).toBe(false);
    expect(authorized(null, "s3cret-value")).toBe(false);
    expect(authorized("", "")).toBe(false);
    expect(authorized("anything", undefined)).toBe(false);
  });
});
