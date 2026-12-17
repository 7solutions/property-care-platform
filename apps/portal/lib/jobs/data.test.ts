import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { jobsNeedingAttention, listVisitsAfterContractEnd, loadJobOverview, summarizeJobs } =
  await import("./data");

// Scheduled jobs in the portal (decided 2026-12-17): the runs are recorded by the database
// (migration 0033, packages/db/test/scheduled-jobs.test.ts); these check the summary admins see.

const now = new Date("2030-01-25T12:00:00Z");

const row = (
  job: string,
  status: string,
  startedAt: string,
  extra: Record<string, unknown> = {},
) => ({
  job,
  status,
  period: null,
  started_at: startedAt,
  finished_at: status === "running" ? null : startedAt,
  counts: {},
  error: null,
  ...extra,
});

describe("summarizeJobs", () => {
  it("every job, in a fixed order, with its health, latest run and last success", () => {
    const overview = summarizeJobs(
      [
        row("contract_end", "succeeded", "2030-01-24T00:30:00Z", { counts: { ended: 1 } }),
        row("contract_end", "failed", "2030-01-25T00:30:00Z", { error: "disk full" }),
        row("quote_reminders", "succeeded", "2030-01-25T11:45:00Z"),
        row("monthly_visits", "succeeded", "2030-01-20T01:00:00Z", { period: "2030-02" }),
        row("idempotency_expiry", "succeeded", "2030-01-23T00:35:00Z"),
      ] as never,
      now,
    );
    expect(overview.map((job) => [job.job, job.health])).toEqual([
      ["monthly_visits", "ok"],
      ["storage_cleanup", "never"],
      ["idempotency_expiry", "late"],
      ["quote_reminders", "ok"],
      ["contract_end", "failed"],
    ]);
    const contractEnd = overview.find((job) => job.job === "contract_end")!;
    expect(contractEnd.latest).toEqual(
      expect.objectContaining({ status: "failed", error: "disk full" }),
    );
    expect(contractEnd.lastSuccessAt).toBe("2030-01-24T00:30:00Z");
    expect(contractEnd.recent.map((run) => run.status)).toEqual(["failed", "succeeded"]);
  });

  it("attention: late and failed jobs only", () => {
    const overview = summarizeJobs(
      [
        row("contract_end", "failed", "2030-01-25T00:30:00Z"),
        row("idempotency_expiry", "succeeded", "2030-01-20T00:35:00Z"),
        row("quote_reminders", "succeeded", "2030-01-25T11:45:00Z"),
      ] as never,
      now,
    );
    expect(jobsNeedingAttention(overview).map((job) => job.job)).toEqual([
      "idempotency_expiry",
      "contract_end",
    ]);
  });

  it("keeps the 30 latest runs per job", () => {
    const rows = Array.from({ length: 40 }, (_, i) =>
      row("quote_reminders", "succeeded", new Date(now.getTime() - i * 900_000).toISOString()),
    );
    const reminders = summarizeJobs(rows as never, now).find(
      (job) => job.job === "quote_reminders",
    )!;
    expect(reminders.recent).toHaveLength(30);
    expect(reminders.recent[0]!.startedAt).toBe(now.toISOString());
  });
});

describe("reads", () => {
  it("job runs of the last 35 days, newest first", async () => {
    const calls: [string, unknown[]][] = [];
    const builder: Record<string, unknown> = new Proxy(
      {},
      {
        get(_t, name) {
          if (name === "then") {
            return (resolve: (v: unknown) => unknown) =>
              Promise.resolve({ data: [], error: null }).then(resolve);
          }
          return (...args: unknown[]) => {
            calls.push([String(name), args]);
            return builder;
          };
        },
      },
    );
    const supabase = { from: (table: string) => (calls.push(["from", [table]]), builder) };
    const overview = await loadJobOverview(supabase as never, now);
    expect(overview).toHaveLength(5);
    expect(calls).toEqual(
      expect.arrayContaining([
        ["from", ["job_run"]],
        ["gte", ["started_at", "2029-12-21T12:00:00.000Z"]],
        ["order", ["started_at", { ascending: false }]],
      ]),
    );
  });

  it("visits after their contract's end, through the office's function", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          work_order_id: "w1",
          property_name: "Kuća Jovanović",
          contract_end: "2026-12-01",
          status: "scheduled",
          technician_id: "t1",
          window_from: "2027-01-20T08:00:00Z",
          visit_month: "2027-01-01",
        },
      ],
      error: null,
    });
    expect(await listVisitsAfterContractEnd({ rpc } as never)).toEqual([
      {
        workOrderId: "w1",
        propertyName: "Kuća Jovanović",
        contractEnd: "2026-12-01",
        status: "scheduled",
        windowFrom: "2027-01-20T08:00:00Z",
        visitMonth: "2027-01-01",
        assigned: true,
      },
    ]);
    expect(rpc).toHaveBeenCalledWith("visits_after_contract_end");
  });

  it("a failed read is reported as unavailable", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: "boom" } });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(listVisitsAfterContractEnd({ rpc } as never)).rejects.toThrow("unavailable");
    error.mockRestore();
  });
});
