import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@/lib/supabase/server";
import { DataLoadError } from "@/lib/data/load-error";
import { listTechnicians } from "./data";

// The technician options on "Novi radni nalog", the edit form, the report start form, the list
// filter and the schedule. The tenant comes from RLS on profiles (office staff at aal2 see their
// own tenant only; packages/db/test/work-orders.test.ts, "the form's options"); this test pins
// the filters the portal adds on top, so a technician of the tenant is never dropped by them.
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

type Call = [string, ...unknown[]];

function recordingClient(result: { data: unknown; error: unknown }) {
  const calls: Call[] = [];
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "eq", "is", "order", "not", "in"]) {
    builder[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return builder;
    };
  }
  builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
  // The client itself is not thenable (createClient is awaited); its queries are.
  const client = {
    from: (table: string) => {
      calls.push(["from", table]);
      return builder;
    },
  };
  return { client, calls };
}

describe("listTechnicians (the work order forms' technician options)", () => {
  beforeEach(() => vi.mocked(createClient).mockReset());

  it("reads active technician profiles, by name, without an embed", async () => {
    const technicians = [{ id: "00000000-0000-4000-8000-000000000013", full_name: "Amar" }];
    const { client, calls } = recordingClient({ data: technicians, error: null });
    vi.mocked(createClient).mockResolvedValue(client as never);

    expect(await listTechnicians()).toEqual(technicians);
    expect(calls).toEqual([
      ["from", "profiles"],
      ["select", "id, full_name"],
      ["eq", "role", "technician"],
      ["is", "deleted_at", null],
      ["order", "full_name"],
    ]);
  });

  it("a failed lookup throws instead of returning an empty list", async () => {
    const { client } = recordingClient({ data: null, error: { message: "permission denied" } });
    vi.mocked(createClient).mockResolvedValue(client as never);
    vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(listTechnicians()).rejects.toThrow(DataLoadError);
  });
});
