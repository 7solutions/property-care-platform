import { describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/access";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("the service role is not used here");
  },
}));

const { submitReport } = await import("./service");
const { ReportError } = await import("./errors");

// POST /work-orders/{id}/submit. With "publish clean reports at once" (AP-45) the order goes
// straight to reviewed, which a technician no longer reads. The submit itself succeeded, so the
// field app gets the order's state instead of a 404 (which it would take for "reassigned").

const order = "00000000-0000-4000-8000-000000000003";
const session: Session = {
  userId: "00000000-0000-4000-8000-000000000008",
  email: null,
  tenantId: "00000000-0000-4000-8000-000000000001",
  staffRole: "technician",
  aal: "aal2",
};

/** submit_work_order answers `status`; the order is then hidden from the caller (RLS). */
function hiddenAfterSubmit(status: string) {
  const query = () => {
    const builder: Record<string, unknown> = new Proxy(
      {},
      {
        get(_target, name) {
          if (name === "maybeSingle" || name === "single") {
            return () => Promise.resolve({ data: null, error: null });
          }
          if (name === "then") {
            return (resolve: (value: unknown) => unknown) =>
              Promise.resolve({ data: [], error: null }).then(resolve);
          }
          return () => builder;
        },
      },
    );
    return builder;
  };
  const rpc = vi.fn(async () => ({ data: status, error: null }));
  return { supabase: { from: query, rpc } as never, session };
}

describe("submit (AP-45 publishes at once)", () => {
  it("answers with the state when the published report is no longer readable", async () => {
    for (const status of ["reviewed", "invoiced"]) {
      expect(await submitReport(hiddenAfterSubmit(status), order, 45)).toEqual({
        workOrder: { id: order, status },
      });
    }
  });

  it("still says not found when the order was not published (nothing to hide it)", async () => {
    await expect(submitReport(hiddenAfterSubmit("completed"), order, 45)).rejects.toBeInstanceOf(
      ReportError,
    );
  });
});
