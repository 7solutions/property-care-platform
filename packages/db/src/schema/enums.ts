import {
  currencies,
  customerRoles,
  customerSources,
  customerStatuses,
  languages,
  staffRoles,
} from "@pcp/shared";
import { pgEnum } from "drizzle-orm/pg-core";

export const currencyEnum = pgEnum("currency", currencies);
export const staffRoleEnum = pgEnum("staff_role", staffRoles);
export const customerMemberRoleEnum = pgEnum("customer_member_role", customerRoles);
export const languageEnum = pgEnum("language", languages);
export const customerStatusEnum = pgEnum("customer_status", customerStatuses);
export const customerSourceEnum = pgEnum("customer_source", customerSources);
export const auditActionEnum = pgEnum("audit_action", ["insert", "update", "delete"]);
