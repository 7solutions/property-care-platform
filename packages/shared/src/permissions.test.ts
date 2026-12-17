import { describe, expect, it } from "vitest";
import { can, type Action, type PermissionContext } from "./permissions";
import type { ActorRole } from "./roles";

const actors: ActorRole[] = [
  "admin",
  "dispatcher",
  "technician",
  "owner",
  "member",
  "subcontractor",
];

/**
 * The permission matrix from docs/fsd.md, section 3, one entry per row.
 * Each row lists the actors that are allowed; every other actor must be refused.
 */
const matrix: { row: string; actions: Action[]; allowed: ActorRole[] }[] = [
  {
    row: "Create customer and property",
    actions: ["customer.create", "property.create"],
    allowed: ["admin", "dispatcher"],
  },
  // §3: package and price changes and price lists are the administrator's; that includes
  // activating a contract (it fixes the price) and changing its terms once active.
  {
    row: "Change package and price",
    actions: ["contract.changePackage", "contract.manage", "package.manage", "priceList.manage"],
    allowed: ["admin"],
  },
  // Decided 2026-12-07: the office prepares draft contracts at the package price.
  {
    row: "View contracts and prepare draft contracts",
    actions: ["contract.view", "contract.draft"],
    allowed: ["admin", "dispatcher"],
  },
  {
    row: "Plan visits, assign technician",
    actions: ["visit.plan", "workOrder.view", "workOrder.manage"],
    allowed: ["admin", "dispatcher"],
  },
  // Decided 2026-12-07: checklist templates are settings; admins edit, dispatchers read them.
  { row: "Edit checklist templates", actions: ["checklist.manage"], allowed: ["admin"] },
  {
    row: "Perform visit and submit report",
    actions: ["visit.perform"],
    allowed: ["technician"],
  },
  // Decided 2026-12-09: on site, the technician of an open order requests the access details
  // (audited). The office reads them on the property page (property.viewAccess).
  {
    row: "Request access details for an assigned open order (field app)",
    actions: ["workOrder.viewAccess"],
    allowed: ["technician"],
  },
  { row: "Publish report to owner", actions: ["report.publish"], allowed: ["admin", "dispatcher"] },
  {
    row: "Enter a visit report in the portal (pilot, before the field app)",
    actions: ["report.enter"],
    allowed: ["admin", "dispatcher"],
  },
  { row: "Manage meters", actions: ["meter.manage"], allowed: ["admin", "dispatcher"] },
  { row: "Tenant settings (auto-publish)", actions: ["settings.manage"], allowed: ["admin"] },
  { row: "Scheduled jobs (runs, failures)", actions: ["jobs.view"], allowed: ["admin"] },
  { row: "Prepare quote (Yes)", actions: ["quote.prepare"], allowed: ["admin", "dispatcher"] },
  { row: "Prepare quote (Suggest)", actions: ["quote.suggest"], allowed: ["technician"] },
  {
    row: "Record phone, written and emergency decisions",
    actions: ["quote.recordDecision"],
    allowed: ["admin", "dispatcher"],
  },
  {
    row: "Check out or return key",
    actions: ["key.checkout"],
    allowed: ["admin", "dispatcher", "technician"],
  },
  {
    row: "Acknowledge alarm (Yes)",
    actions: ["alarm.acknowledge"],
    allowed: ["admin", "dispatcher", "technician"],
  },
  {
    row: "Acknowledge alarm (View)",
    actions: ["alarm.view"],
    allowed: ["admin", "dispatcher", "technician", "owner", "member"],
  },
  { row: "Issue invoice", actions: ["invoice.issue"], allowed: ["admin", "dispatcher"] },
  { row: "View audit log", actions: ["auditLog.view"], allowed: ["admin"] },
  // §3: the administrator manages users; AP-112: portal users and two-factor login.
  {
    row: "Reset a user's two-factor login",
    actions: ["user.resetSecondFactor"],
    allowed: ["admin"],
  },
  // Decided 2026-12-08: only admins invite staff, change roles and remove staff.
  {
    row: "Invite, change the role of and remove staff",
    actions: ["staff.manage"],
    allowed: ["admin"],
  },
  // §3 role descriptions: the dispatcher works with customers; deletion is the administrator's.
  // AP-12: family members and their approval right are managed by the office.
  {
    row: "Edit a customer and its family members",
    actions: ["customer.update", "customer.manageMembers"],
    allowed: ["admin", "dispatcher"],
  },
  { row: "Delete a customer", actions: ["customer.delete"], allowed: ["admin"] },
  // AP-20 to AP-22: properties, rooms, equipment, access details and the initial inspection are
  // kept by the office until the field app exists; §12: access codes only for roles that need them.
  {
    row: "Edit a property, its access details, rooms, equipment and initial inspection",
    actions: ["property.update", "property.viewAccess", "inspection.edit", "inspection.complete"],
    allowed: ["admin", "dispatcher"],
  },
  { row: "Delete a property", actions: ["property.delete"], allowed: ["admin"] },
  // A completed inspection stays locked; an admin may add an addendum below it.
  {
    row: "Add an addendum to a completed inspection",
    actions: ["inspection.addendum"],
    allowed: ["admin"],
  },
];

describe("permission matrix (docs/fsd.md, section 3)", () => {
  for (const { row, actions, allowed } of matrix) {
    describe(row, () => {
      for (const action of actions) {
        for (const actor of actors) {
          const expected = allowed.includes(actor);
          it(`${actor} ${expected ? "may" : "may not"} ${action}`, () => {
            expect(can(actor, action)).toBe(expected);
          });
        }
      }
    });
  }

  describe("Approve or reject cost (owner Yes, member If allowed)", () => {
    const cases: [ActorRole, PermissionContext | undefined, boolean][] = [
      ["owner", undefined, true],
      ["owner", { canApprove: false }, true],
      ["member", { canApprove: true }, true],
      ["member", { canApprove: false }, false],
      ["member", undefined, false],
      ["admin", { canApprove: true }, false],
      ["dispatcher", { canApprove: true }, false],
      ["technician", { canApprove: true }, false],
      ["subcontractor", { canApprove: true }, false],
    ];
    for (const [actor, context, expected] of cases) {
      it(`${actor} with ${JSON.stringify(context ?? {})} -> ${expected}`, () => {
        expect(can(actor, "quote.approve", context)).toBe(expected);
      });
    }
  });

  describe("Announce arrival (owner and member Yes, dispatcher on owner's behalf)", () => {
    const cases: [ActorRole, PermissionContext | undefined, boolean][] = [
      ["owner", undefined, true],
      ["member", undefined, true],
      ["dispatcher", { onBehalfOfOwner: true }, true],
      ["dispatcher", { onBehalfOfOwner: false }, false],
      ["dispatcher", undefined, false],
      ["admin", { onBehalfOfOwner: true }, false],
      ["technician", { onBehalfOfOwner: true }, false],
      ["subcontractor", undefined, false],
    ];
    for (const [actor, context, expected] of cases) {
      it(`${actor} with ${JSON.stringify(context ?? {})} -> ${expected}`, () => {
        expect(can(actor, "arrival.announce", context)).toBe(expected);
      });
    }
  });

  it("refuses unknown actions", () => {
    expect(can("admin", "unknown.action" as Action)).toBe(false);
  });
});
