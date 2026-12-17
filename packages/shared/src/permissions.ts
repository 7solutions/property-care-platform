import type { ActorRole } from "./roles";

/**
 * Actions from the permission matrix (docs/fsd.md, section 3).
 * The UI may use these to hide controls; the API and the database must enforce
 * the same rules (CLAUDE.md, rule 3).
 */
export const actions = [
  "customer.create",
  "customer.update",
  "customer.delete",
  "customer.manageMembers",
  "property.create",
  "property.update",
  "property.delete",
  "property.viewAccess",
  "inspection.edit",
  "inspection.complete",
  "inspection.addendum",
  "contract.view",
  "contract.draft",
  "contract.manage",
  "contract.changePackage",
  "package.manage",
  "priceList.manage",
  "visit.plan",
  "workOrder.view",
  "workOrder.manage",
  "workOrder.viewAccess",
  "checklist.manage",
  "visit.perform",
  "report.publish",
  "report.enter",
  "meter.manage",
  "settings.manage",
  "jobs.view",
  "quote.prepare",
  "quote.suggest",
  "quote.approve",
  "quote.recordDecision",
  "key.checkout",
  "alarm.acknowledge",
  "alarm.view",
  "arrival.announce",
  "invoice.issue",
  "auditLog.view",
  "user.resetSecondFactor",
  "staff.manage",
] as const;
export type Action = (typeof actions)[number];

export type PermissionContext = {
  /** customer_member.can_approve of the member acting (needed for quote.approve). */
  canApprove?: boolean;
  /** The dispatcher is announcing an arrival on the owner's behalf. */
  onBehalfOfOwner?: boolean;
};

type Rule = readonly ActorRole[] | ((actor: ActorRole, context: PermissionContext) => boolean);

const office = ["admin", "dispatcher"] as const;
const staff = ["admin", "dispatcher", "technician"] as const;

const rules: Record<Action, Rule> = {
  "customer.create": office,
  // §3: the dispatcher works with customers; deletion (soft) is the administrator's.
  "customer.update": office,
  "customer.delete": ["admin"],
  // AP-12: family members and their approval right; owners invite members later (MA-82).
  "customer.manageMembers": office,
  "property.create": office,
  // AP-20 to AP-22; deletion (soft) is the administrator's (§3).
  "property.update": office,
  "property.delete": ["admin"],
  // §12: access codes visible only to roles that need them; technicians: workOrder.viewAccess.
  "property.viewAccess": office,
  // AP-21: the office records the initial inspection until the field app exists.
  "inspection.edit": office,
  "inspection.complete": office,
  // A completed inspection stays locked; corrections go into an admin addendum below it.
  "inspection.addendum": ["admin"],
  // Decided 2026-12-07: the office prepares draft contracts at the package price; an admin
  // activates them, sets prices and changes active contracts (§3: package and price).
  "contract.view": office,
  "contract.draft": office,
  "contract.manage": ["admin"],
  "contract.changePackage": ["admin"],
  // §3: price lists are the administrator's.
  "package.manage": ["admin"],
  "priceList.manage": ["admin"],
  "visit.plan": office,
  // AP-41 to AP-43: the office creates, plans, assigns and cancels work orders.
  "workOrder.view": office,
  "workOrder.manage": office,
  // Decided 2026-12-07: checklist templates are settings; admins edit, dispatchers read them.
  "checklist.manage": ["admin"],
  "visit.perform": ["technician"],
  // Decided 2026-12-09: the technician of an open order requests the access details on site,
  // each read audited (GET /api/v1/work-orders/{id}/access).
  "workOrder.viewAccess": ["technician"],
  "report.publish": office,
  // Decided 2026-12-07: for the pilot the office enters visit reports in the portal, through
  // the same API the field app will use.
  "report.enter": office,
  "meter.manage": office,
  // Tenant settings such as auto-publishing reports without findings (AP-45).
  "settings.manage": ["admin"],
  // Scheduled jobs (decided 2026-12-17): their runs and failures, like the audit log.
  "jobs.view": ["admin"],
  "quote.prepare": office,
  // Decided 2026-12-09: the office records phone and written decisions for the owner's side and
  // emergency approvals (audited); owners decide themselves in the app.
  "quote.recordDecision": office,
  // "Suggest": a technician proposes a quote that the office then prepares.
  "quote.suggest": ["technician"],
  // Owner always; member only with the owner's permission (customer_member.can_approve).
  "quote.approve": (actor, { canApprove }) =>
    actor === "owner" || (actor === "member" && canApprove === true),
  "key.checkout": staff,
  "alarm.acknowledge": staff,
  // Owners and members see alarms but do not acknowledge them.
  "alarm.view": [...staff, "owner", "member"],
  // Owner and member; a dispatcher only on the owner's behalf.
  "arrival.announce": (actor, { onBehalfOfOwner }) =>
    actor === "owner" || actor === "member" || (actor === "dispatcher" && onBehalfOfOwner === true),
  "invoice.issue": office,
  "auditLog.view": ["admin"],
  // §3: the administrator manages users; AP-112: portal users and two-factor login.
  "user.resetSecondFactor": ["admin"],
  // Decided 2026-12-08: only admins invite staff, change roles and remove staff.
  "staff.manage": ["admin"],
};

export function can(actor: ActorRole, action: Action, context: PermissionContext = {}): boolean {
  const rule = rules[action] as Rule | undefined;
  if (!rule) return false;
  return typeof rule === "function" ? rule(actor, context) : rule.includes(actor);
}
