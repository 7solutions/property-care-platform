import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { answersBodySchema } from "@pcp/shared";
import { describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/access";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
const storageCalls: string[] = [];
const signedPaths: string[][] = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () =>
    new Proxy(
      {},
      {
        get(_target, property) {
          storageCalls.push(String(property));
          if (property !== "storage") throw new Error(`service role used for ${String(property)}`);
          return {
            from: () => ({
              createSignedUploadUrl: async () => ({
                data: { signedUrl: "https://upload" },
                error: null,
              }),
              info: async () => ({ data: { size: 10, contentType: "image/jpeg" }, error: null }),
              remove: async () => ({ data: [], error: null }),
              createSignedUrls: async (paths: string[]) => (
                signedPaths.push(paths),
                {
                  data: paths.map((path) => ({ path, signedUrl: `https://view/${path}` })),
                  error: null,
                }
              ),
            }),
          };
        },
      },
    ),
}));

const { assertMayUseReportApi, errorResponse, orderId, readBody } = await import("./api");
const { ReportError, fromDbError } = await import("./errors");
const { workOrderPhotoPath } = await import("./paths");
const { maxPhotoViewSeconds, reportStorage } = await import("./storage");
const { photoViewSeconds } = await import("@/lib/properties/photos");

/** A user-token client whose photo query returns the given paths (what RLS lets through). */
function userClient(visible: string[], error: { message: string } | null = null) {
  const calls: [string, ...unknown[]][] = [];
  const query = {
    select: (...args: unknown[]) => (calls.push(["select", ...args]), query),
    in: (...args: unknown[]) => (calls.push(["in", ...args]), query),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({
        data: error ? null : visible.map((storage_path) => ({ storage_path })),
        error,
      }).then(resolve),
  };
  const client = { from: (table: string) => (calls.push(["from", table]), query) };
  return { client: client as never, calls };
}

const tenant = "00000000-0000-4000-8000-000000000001";
const property = "00000000-0000-4000-8000-000000000002";
const order = "00000000-0000-4000-8000-000000000003";
const photo = "00000000-0000-4000-8000-000000000004";

const session = (overrides: Partial<Session>): Session => ({
  userId: tenant,
  email: null,
  tenantId: tenant,
  staffRole: "dispatcher",
  aal: "aal2",
  ...overrides,
});

describe("database errors as API errors", () => {
  it.each([
    ["P0002", "Work order not found", 404, "not_found"],
    ["42501", "Only office staff can publish a report", 403, "forbidden"],
    ["55000", "The work order is not in progress", 409, "conflict"],
    ["23514", "The technician must be an active technician of this tenant", 400, "invalid"],
    ["23505", "duplicate key value", 400, "invalid"],
    ["22P02", "invalid input syntax for type uuid", 400, "invalid"],
    ["XX000", "something broke", 500, "unavailable"],
  ])("%s → %i", (code, message, status, apiCode) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const error = fromDbError("test", { code, message });
    expect([error.status, error.code]).toEqual([status, apiCode]);
  });

  it("an incomplete report is 422 with what is missing", () => {
    const missing = { missingAnswers: [{ itemId: order, roomId: null }], missingPhotos: [] };
    const error = fromDbError("test", {
      code: "23514",
      message: "The report is incomplete",
      details: JSON.stringify(missing),
    });
    expect(error.status).toBe(422);
    expect(error.toJSON()).toEqual({
      code: "incomplete",
      message: "The report is incomplete",
      details: missing,
      reason: "incomplete",
    });
  });

  it("refusals carry a reason code the field app translates", () => {
    const reasonOf = (code: string, message: string) => fromDbError("test", { code, message });
    expect(reasonOf("P0002", "Photo not found").toJSON()).toEqual({
      code: "not_found",
      message: "Photo not found",
      details: null,
      reason: "photo_not_found",
    });
    // Anything else not found is the order (the database never says more).
    expect(reasonOf("P0002", "Room not found").toJSON()).toMatchObject({
      message: "Work order not found",
      reason: "work_order_not_found",
    });
    expect(reasonOf("42501", "Only your own photos can be removed").reason).toBe("not_own_photo");
    expect(reasonOf("55000", "Answer the item before adding its photo").reason).toBe(
      "answer_first",
    );
    expect(reasonOf("23514", "The item is not on this work order's checklist").reason).toBe(
      "item_not_on_checklist",
    );
    expect(reasonOf("23514", "The room is not part of this property").reason).toBe(
      "room_not_on_property",
    );
    // Without a known message: what the code alone says, or nothing.
    expect(reasonOf("42501", "Only office staff can publish a report").reason).toBe("not_allowed");
    expect(reasonOf("23505", "duplicate key value").reason).toBe("invalid_body");
    expect(reasonOf("55000", "Only a submitted report can be published").reason).toBeNull();
    expect(new ReportError("forbidden", "Two-factor login is required").reason).toBe(
      "two_factor_required",
    );
    expect(new ReportError("unauthorized", "Not signed in").reason).toBe("not_signed_in");
  });

  it("internal messages never reach the response of a 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = errorResponse(new Error("password=secret"));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      code: "unavailable",
      message: "The service is unavailable",
      details: null,
      reason: "unavailable",
    });
  });
});

describe("who may call the report API", () => {
  it("office staff and technicians with two-factor login", () => {
    for (const role of ["admin", "dispatcher", "technician"] as const) {
      expect(() => assertMayUseReportApi(session({ staffRole: role }))).not.toThrow();
    }
  });

  it("not owners and members, users without a tenant, or one-factor sessions", () => {
    for (const s of [
      session({ staffRole: null }),
      session({ tenantId: null }),
      session({ aal: "aal1" }),
    ]) {
      expect(() => assertMayUseReportApi(s)).toThrow(ReportError);
      try {
        assertMayUseReportApi(s);
      } catch (error) {
        expect((error as InstanceType<typeof ReportError>).status).toBe(403);
      }
    }
  });
});

describe("request parsing", () => {
  const request = (body: string) => new Request("http://x", { method: "PUT", body });

  it("parses with the endpoint's schema", async () => {
    const parsed = await readBody(
      request(JSON.stringify({ answers: [{ itemId: order, result: "ok" }] })),
      answersBodySchema,
    );
    expect(parsed.answers[0]).toMatchObject({ itemId: order, result: "ok" });
  });

  it("400 with field errors, or for broken JSON", async () => {
    await expect(readBody(request("{"), answersBodySchema)).rejects.toMatchObject({
      code: "invalid",
    });
    await expect(
      readBody(request(JSON.stringify({ answers: [] })), answersBodySchema),
    ).rejects.toMatchObject({
      code: "invalid",
      details: { fields: { answers: "required" } },
    });
  });

  it("an id that is not a uuid is not found", () => {
    expect(orderId(order)).toBe(order);
    expect(() => orderId("1 or 1=1")).toThrow(/Work order not found/);
  });
});

describe("photo paths", () => {
  it("are built from checked ids only", () => {
    expect(
      workOrderPhotoPath({
        tenantId: tenant,
        propertyId: property,
        workOrderId: order,
        photoId: photo,
      }),
    ).toBe(`${tenant}/${property}/work-orders/${order}/${photo}.jpg`);
    expect(() =>
      workOrderPhotoPath({
        tenantId: tenant,
        propertyId: property,
        workOrderId: order,
        photoId: "../x",
      }),
    ).toThrow();
  });
});

describe("the service role is used for Storage only (decided 2026-12-07)", () => {
  it("the storage helper exposes the four Storage calls and touches nothing but storage", async () => {
    const storage = reportStorage();
    expect(Object.keys(storage).sort()).toEqual([
      "createSignedUploadUrl",
      "info",
      "remove",
      "viewUrls",
    ]);
    await storage.createSignedUploadUrl("a.jpg");
    await storage.info("a.jpg");
    await storage.remove("a.jpg");
    expect(await storage.viewUrls(userClient(["a.jpg"]).client, ["a.jpg"], 60)).toEqual(
      new Map([["a.jpg", "https://view/a.jpg"]]),
    );
    expect(new Set(storageCalls)).toEqual(new Set(["storage"]));
  });

  it("view links: only for paths the user's own photo query returns", async () => {
    const user = userClient(["t/p/a.jpg"]);
    const urls = await reportStorage().viewUrls(
      user.client,
      ["t/p/a.jpg", "other-tenant/x/b.jpg", "t/p/a.jpg"],
      600,
    );
    expect(urls).toEqual(new Map([["t/p/a.jpg", "https://view/t/p/a.jpg"]]));
    expect(signedPaths.at(-1)).toEqual(["t/p/a.jpg"]);
    expect(user.calls).toEqual([
      ["from", "photo"],
      ["select", "storage_path"],
      ["in", "storage_path", ["t/p/a.jpg", "other-tenant/x/b.jpg"]],
    ]);
  });

  it("view links: nothing is signed when the user's query returns nothing or fails", async () => {
    const before = signedPaths.length;
    expect(await reportStorage().viewUrls(userClient([]).client, ["x.jpg"], 600)).toEqual(
      new Map(),
    );
    expect(
      await reportStorage().viewUrls(userClient([], { message: "denied" }).client, ["x.jpg"], 600),
    ).toEqual(new Map());
    expect(signedPaths.length).toBe(before);
  });

  it("view links: at most one hour", async () => {
    const storage = reportStorage();
    const user = userClient(["a.jpg"]).client;
    expect(maxPhotoViewSeconds).toBe(3600);
    expect((await storage.viewUrls(user, ["a.jpg"], 3600)).size).toBe(1);
    for (const seconds of [3601, 86_400, 0, -1, 1.5, Number.NaN]) {
      await expect(storage.viewUrls(user, ["a.jpg"], seconds), String(seconds)).rejects.toThrow(
        RangeError,
      );
    }
    expect(photoViewSeconds).toBeLessThanOrEqual(maxPhotoViewSeconds);
  });

  it("no report code or API route imports the service-role client, except the storage helper", () => {
    const root = join(import.meta.dirname, "../..");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name) && !name.endsWith(".test.ts")) files.push(path);
      }
    };
    walk(join(root, "lib/reports"));
    walk(join(root, "app/api"));
    walk(join(root, "app/work-orders/[id]/report"));
    const importing = files
      .filter((file) =>
        /supabase\/admin|SUPABASE_SERVICE_ROLE_KEY|serviceRoleKey/.test(readFileSync(file, "utf8")),
      )
      .map((file) => relative(root, file).replaceAll("\\", "/"));
    expect(importing).toEqual(["lib/reports/storage.ts"]);
  });
});
