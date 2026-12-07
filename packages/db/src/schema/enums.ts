import { currencies, customerRoles, staffRoles } from "@pcp/shared";
import { pgEnum } from "drizzle-orm/pg-core";

export const currencyEnum = pgEnum("currency", currencies);
export const staffRoleEnum = pgEnum("staff_role", staffRoles);
export const customerMemberRoleEnum = pgEnum("customer_member_role", customerRoles);
export const languageEnum = pgEnum("language", ["bs", "de", "en"]);
export const customerStatusEnum = pgEnum("customer_status", [
  "lead",
  "active",
  "paused",
  "cancelled",
]);
export const customerSourceEnum = pgEnum("customer_source", [
  "facebook",
  "referral",
  "agency",
  "other",
]);
export const auditActionEnum = pgEnum("audit_action", ["insert", "update", "delete"]);
