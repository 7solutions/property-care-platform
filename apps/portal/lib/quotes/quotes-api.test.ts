import { describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/access";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
const signedPaths: string[][] = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () =>
    new Proxy(
      {},
      {
        get(_target, property) {
          if (property !== "storage") throw new Error(`service role used for ${String(property)}`);
          return {
            from: (bucket: string) => {
              if (bucket !== "approval-evidence") throw new Error(`wrong bucket ${bucket}`);
              return {
                createSignedUrls: async (paths: string[]) => (
                  signedPaths.push(paths),
                  {
                    data: paths.map((path) => ({ path, signedUrl: `https://view/${path}` })),
                    error: null,
                  }
                ),
              };
            },
          };
        },
      },
    ),
}));

const { assertMayUseQuoteApi, deviceFrom, quoteId } = await import("./owner-api");
const { quoteEvidencePath } = await import("./paths");
const { evidenceStorage } = await import("./storage");

const tenant = "00000000-0000-4000-8000-000000000001";
const property = "00000000-0000-4000-8000-000000000002";
const quote = "00000000-0000-4000-8000-000000000003";
const evidence = "00000000-0000-4000-8000-000000000004";

const session = (overrides: Partial<Session>): Session => ({
  userId: tenant,
  email: null,
  tenantId: tenant,
  staffRole: null,
  aal: "aal1",
  ...overrides,
});

/** A user-token client whose evidence query returns the given paths (what RLS lets through). */
function userClient(visible: string[]) {
  const tables: string[] = [];
  const query = {
    select: () => query,
    in: () => query,
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({
        data: visible.map((storage_path) => ({ storage_path })),
        error: null,
      }).then(resolve),
  };
  return { client: { from: (table: string) => (tables.push(table), query) } as never, tables };
}

describe("the owners' quote API", () => {
  it("is for owners and members of a tenant, at aal1, never staff", () => {
    expect(() => assertMayUseQuoteApi(session({}))).not.toThrow();
    expect(() => assertMayUseQuoteApi(session({ staffRole: "admin", aal: "aal2" }))).toThrow(
      /Not allowed/,
    );
    expect(() => assertMayUseQuoteApi(session({ staffRole: "dispatcher" }))).toThrow();
    expect(() => assertMayUseQuoteApi(session({ tenantId: null }))).toThrow();
  });

  it("treats an invalid id as not found", () => {
    expect(quoteId(quote)).toBe(quote);
    expect(() => quoteId("nope")).toThrow(/Quote not found/);
  });

  it("takes the device from X-Device, at most 200 characters", () => {
    const request = (value?: string) =>
      new Request("https://portal/api/v1/quotes/x/approve", {
        method: "POST",
        headers: value === undefined ? {} : { "x-device": value },
      });
    expect(deviceFrom(request("Pixel 8 / app 1.0"))).toBe("Pixel 8 / app 1.0");
    expect(deviceFrom(request("  "))).toBeNull();
    expect(deviceFrom(request())).toBeNull();
    expect(deviceFrom(request("x".repeat(300)))?.length).toBe(200);
  });
});

describe("evidence of written decisions", () => {
  it("lives under the quote's own path, with the extension of its type", () => {
    const parts = { tenantId: tenant, propertyId: property, quoteId: quote, evidenceId: evidence };
    expect(quoteEvidencePath({ ...parts, contentType: "application/pdf" })).toBe(
      `${tenant}/${property}/quotes/${quote}/${evidence}.pdf`,
    );
    expect(quoteEvidencePath({ ...parts, contentType: "image/jpeg" })).toMatch(/\.jpg$/);
    expect(() =>
      quoteEvidencePath({ ...parts, quoteId: "../x", contentType: "image/png" }),
    ).toThrow();
  });

  it("signs view links only for paths the caller's own token reads", async () => {
    const visible = `${tenant}/${property}/quotes/${quote}/${evidence}.pdf`;
    const hidden = `${tenant}/${property}/quotes/${quote}/other.pdf`;
    const { client, tables } = userClient([visible]);
    const urls = await evidenceStorage().viewUrls(client, "owner_approval_evidence", [
      visible,
      hidden,
    ]);
    expect(tables).toEqual(["owner_approval_evidence"]);
    expect(signedPaths.at(-1)).toEqual([visible]);
    expect([...urls.keys()]).toEqual([visible]);
  });

  it("signs nothing when the caller sees none of them", async () => {
    const before = signedPaths.length;
    const { client } = userClient([]);
    const urls = await evidenceStorage().viewUrls(client, "approval_evidence", ["a/b.pdf"]);
    expect(urls.size).toBe(0);
    expect(signedPaths.length).toBe(before);
  });
});
