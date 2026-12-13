import { describe, expect, it } from "vitest";
import {
  canAct,
  canResetSecondFactor,
  parseClaims,
  portalAccess,
  routeRequest,
  secondFactorStep,
  type Session,
} from "./access";

const sub = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000003";
const tenant = "00000000-0000-4000-8000-000000000002";

const session = (
  staffRole: string | null,
  aal: string | undefined = "aal2",
  tenantId: string | null = tenant,
): Session | null =>
  parseClaims({
    sub,
    tenant_id: tenantId ?? undefined,
    staff_role: staffRole ?? undefined,
    aal,
  });

describe("parseClaims", () => {
  it("reads user, tenant, staff role and assurance level from verified claims", () => {
    expect(
      parseClaims({
        sub,
        email: "a@example.test",
        tenant_id: tenant,
        staff_role: "dispatcher",
        aal: "aal2",
      }),
    ).toEqual({
      userId: sub,
      email: "a@example.test",
      tenantId: tenant,
      staffRole: "dispatcher",
      aal: "aal2",
    });
  });

  it("treats a missing or unknown assurance level as aal1", () => {
    expect(parseClaims({ sub, tenant_id: tenant })).toMatchObject({ aal: "aal1" });
    expect(parseClaims({ sub, tenant_id: tenant, aal: "aal3" })).toMatchObject({ aal: "aal1" });
  });

  it("treats owners and members as having no staff role", () => {
    expect(parseClaims({ sub, tenant_id: tenant })).toMatchObject({ staffRole: null });
  });

  it("ignores unknown staff roles", () => {
    expect(parseClaims({ sub, tenant_id: tenant, staff_role: "superuser" })).toMatchObject({
      staffRole: null,
    });
  });

  it("returns null without a session", () => {
    expect(parseClaims(null)).toBeNull();
    expect(parseClaims(undefined)).toBeNull();
    expect(parseClaims({})).toBeNull();
  });
});

describe("portalAccess", () => {
  it("requires login", () => {
    expect(portalAccess(null)).toBe("login");
  });

  it("allows admin and dispatcher after two-factor verification (aal2)", () => {
    expect(portalAccess(session("admin", "aal2"))).toBe("allowed");
    expect(portalAccess(session("dispatcher", "aal2"))).toBe("allowed");
  });

  it("asks admin and dispatcher for the second factor at aal1", () => {
    expect(portalAccess(session("admin", "aal1"))).toBe("secondFactor");
    expect(portalAccess(session("dispatcher", "aal1"))).toBe("secondFactor");
    // A token without aal (e.g. issued before two-factor login existed).
    expect(portalAccess(parseClaims({ sub, tenant_id: tenant, staff_role: "admin" }))).toBe(
      "secondFactor",
    );
  });

  it("denies owners and members at any level (they use the mobile app)", () => {
    for (const aal of ["aal1", "aal2"]) {
      expect(portalAccess(session(null, aal))).toBe("denied");
    }
  });

  it("technicians set up two-factor login on the web, then are sent to the field app (decided 2026-12-09)", () => {
    expect(portalAccess(session("technician", "aal1"))).toBe("secondFactor");
    expect(portalAccess(session("technician", "aal2"))).toBe("fieldApp");
    expect(portalAccess(session("technician", "aal2", null))).toBe("denied");
  });

  it("technicians never get portal actions", () => {
    expect(canAct(session("technician", "aal2"), "visit.perform")).toBe(false);
    expect(canAct(session("technician", "aal2"), "workOrder.viewAccess")).toBe(false);
  });

  it("denies staff whose token has no tenant", () => {
    expect(portalAccess(session("admin", "aal2", null))).toBe("denied");
    expect(portalAccess(session("admin", "aal1", null))).toBe("denied");
  });
});

describe("secondFactorStep", () => {
  it("enrolls when the user has no verified factor, otherwise verifies", () => {
    expect(secondFactorStep(0)).toBe("enroll");
    expect(secondFactorStep(1)).toBe("verify");
    expect(secondFactorStep(2)).toBe("verify");
  });
});

describe("routeRequest (proxy)", () => {
  const route = (path: string, s: Session | null, search = "") => routeRequest(path, search, s);

  describe("without a session", () => {
    it("shows /login", () => {
      expect(route("/login", null)).toBeNull();
    });

    it("sends every other page to /login, remembering where the user wanted to go", () => {
      expect(route("/", null)).toBe("/login");
      expect(route("/users", null)).toBe("/login?next=%2Fusers");
      expect(route("/users", null, "?page=2")).toBe("/login?next=%2Fusers%3Fpage%3D2");
    });

    it("sends the two-factor pages to /login", () => {
      expect(route("/login/verify", null)).toBe("/login");
      expect(route("/login/enroll", null)).toBe("/login");
    });
  });

  describe("office staff at aal1", () => {
    const s = session("admin", "aal1");

    it("may open the two-factor pages", () => {
      expect(route("/login/verify", s)).toBeNull();
      expect(route("/login/enroll", s)).toBeNull();
    });

    it("are sent to the second factor from every other page", () => {
      expect(route("/", s)).toBe("/login/verify");
      expect(route("/login", s)).toBe("/login/verify");
      expect(route("/users", s)).toBe("/login/verify?next=%2Fusers");
    });
  });

  describe("office staff at aal2", () => {
    const s = session("dispatcher", "aal2");

    it("may open portal pages", () => {
      expect(route("/", s)).toBeNull();
      expect(route("/users", s)).toBeNull();
    });

    it("are sent home from the login and two-factor pages", () => {
      expect(route("/login", s)).toBe("/");
      expect(route("/login/verify", s)).toBe("/");
      expect(route("/login/enroll", s)).toBe("/");
    });
  });

  describe("accepting an invite (decided 2026-12-08)", () => {
    it("the invite link (/auth/confirm) opens with or without a session", () => {
      for (const s of [
        null,
        session("admin", "aal1"),
        session("dispatcher", "aal2"),
        session(null, "aal1"),
      ]) {
        expect(route("/auth/confirm", s, "?token_hash=x&type=invite")).toBeNull();
      }
    });

    it("setting a password needs a session, at any level", () => {
      expect(route("/login/set-password", null)).toBe("/login");
      expect(route("/login/set-password", session("dispatcher", "aal1"))).toBeNull();
      expect(route("/login/set-password", session("admin", "aal2"))).toBeNull();
    });

    it("other /auth paths are not public", () => {
      expect(route("/auth/other", null)).toBe("/login?next=%2Fauth%2Fother");
    });
  });

  describe("users without portal access", () => {
    it("see the no-access page and are never asked to enroll", () => {
      const s = session(null, "aal1");
      expect(route("/", s)).toBeNull();
      expect(route("/login", s)).toBe("/");
      expect(route("/login/verify", s)).toBe("/");
      expect(route("/login/enroll", s)).toBe("/");
      expect(route("/login/field-app", s)).toBe("/");
    });
  });

  describe("technicians", () => {
    it("at aal1 go through the two-factor pages like office staff", () => {
      const s = session("technician", "aal1");
      expect(route("/login/enroll", s)).toBeNull();
      expect(route("/login/verify", s)).toBeNull();
      expect(route("/", s)).toBe("/login/verify");
      expect(route("/work-orders", s)).toBe("/login/verify?next=%2Fwork-orders");
      expect(route("/login/field-app", s)).toBe("/login/verify");
    });

    it("at aal2 see only the setup-complete page, from anywhere", () => {
      const s = session("technician", "aal2");
      expect(route("/login/field-app", s)).toBeNull();
      for (const path of [
        "/",
        "/work-orders",
        "/users",
        "/login",
        "/login/verify",
        "/login/enroll",
      ]) {
        expect(route(path, s), path).toBe("/login/field-app");
      }
    });

    it("may still set a password and open the invite link", () => {
      expect(route("/login/set-password", session("technician", "aal1"))).toBeNull();
      expect(route("/auth/confirm", session("technician", "aal2"))).toBeNull();
    });

    it("office staff never see the setup-complete page", () => {
      expect(route("/login/field-app", session("dispatcher", "aal2"))).toBe("/");
      expect(route("/login/field-app", session("admin", "aal1"))).toBe("/login/verify");
    });
  });
});

describe("canResetSecondFactor", () => {
  it("lets an admin at aal2 reset another user", () => {
    expect(canResetSecondFactor(session("admin", "aal2"), other)).toBe(true);
  });

  it("never lets an admin reset themselves", () => {
    expect(canResetSecondFactor(session("admin", "aal2"), sub)).toBe(false);
  });

  it("refuses an admin at aal1, a dispatcher and users without portal access", () => {
    expect(canResetSecondFactor(session("admin", "aal1"), other)).toBe(false);
    expect(canResetSecondFactor(session("dispatcher", "aal2"), other)).toBe(false);
    expect(canResetSecondFactor(session("technician", "aal2"), other)).toBe(false);
    expect(canResetSecondFactor(session("admin", "aal2", null), other)).toBe(false);
    expect(canResetSecondFactor(null, other)).toBe(false);
  });
});

describe("canAct (server actions: portal access plus the permission)", () => {
  it("lets office staff with a two-factor session edit customers", () => {
    expect(canAct(session("dispatcher"), "customer.update")).toBe(true);
    expect(canAct(session("admin"), "customer.manageMembers")).toBe(true);
  });

  it("keeps deletion for admins", () => {
    expect(canAct(session("admin"), "customer.delete")).toBe(true);
    expect(canAct(session("dispatcher"), "customer.delete")).toBe(false);
  });

  it("refuses without two-factor login, without a tenant, or outside the office", () => {
    expect(canAct(session("admin", "aal1"), "customer.update")).toBe(false);
    expect(canAct(session("admin", "aal2", null), "customer.update")).toBe(false);
    expect(canAct(session("technician"), "customer.update")).toBe(false);
    expect(canAct(session(null), "customer.update")).toBe(false);
    expect(canAct(null, "customer.update")).toBe(false);
  });
});
