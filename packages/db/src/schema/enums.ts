import {
  answerResults,
  approvalChannels,
  approvalDecisions,
  quoteLineKinds,
  quoteStatuses,
  writtenSources,
  findingUrgencies,
  meterTypes,
  meterUnits,
  meterWarnings,
  reportEntryChannels,
  assetTypes,
  contractStatuses,
  currencies,
  customerRoles,
  customerSources,
  customerStatuses,
  inspectionStatuses,
  jobNames,
  jobStatuses,
  languages,
  propertyFeatures,
  propertyStatuses,
  propertyTypes,
  roomConditions,
  serviceUnits,
  staffRoles,
  workOrderOrigins,
  workOrderPriorities,
  workOrderStatuses,
  workOrderTypes,
  pushKinds,
  pushStatuses,
} from "@pcp/shared";
import { pgEnum } from "drizzle-orm/pg-core";

export const currencyEnum = pgEnum("currency", currencies);
export const staffRoleEnum = pgEnum("staff_role", staffRoles);
export const customerMemberRoleEnum = pgEnum("customer_member_role", customerRoles);
export const languageEnum = pgEnum("language", languages);
export const customerStatusEnum = pgEnum("customer_status", customerStatuses);
export const customerSourceEnum = pgEnum("customer_source", customerSources);
export const auditActionEnum = pgEnum("audit_action", ["insert", "update", "delete", "read"]);

export const propertyTypeEnum = pgEnum("property_type", propertyTypes);
export const propertyStatusEnum = pgEnum("property_status", propertyStatuses);
export const propertyFeatureEnum = pgEnum("property_feature", propertyFeatures);
export const assetTypeEnum = pgEnum("asset_type", assetTypes);
/** Only the initial inspection for now; work orders bring visits and their reports. */
export const inspectionKindEnum = pgEnum("inspection_kind", ["initial"]);
export const inspectionStatusEnum = pgEnum("inspection_status", inspectionStatuses);
export const roomConditionEnum = pgEnum("room_condition", roomConditions);

export const contractStatusEnum = pgEnum("contract_status", contractStatuses);
export const serviceUnitEnum = pgEnum("service_unit", serviceUnits);

export const workOrderTypeEnum = pgEnum("work_order_type", workOrderTypes);
export const workOrderStatusEnum = pgEnum("work_order_status", workOrderStatuses);
export const workOrderPriorityEnum = pgEnum("work_order_priority", workOrderPriorities);
export const workOrderOriginEnum = pgEnum("work_order_origin", workOrderOrigins);

export const answerResultEnum = pgEnum("answer_result", answerResults);
export const findingUrgencyEnum = pgEnum("finding_urgency", findingUrgencies);
export const meterTypeEnum = pgEnum("meter_type", meterTypes);
export const meterUnitEnum = pgEnum("meter_unit", meterUnits);
export const meterWarningEnum = pgEnum("meter_warning", meterWarnings);
export const reportEntryChannelEnum = pgEnum("report_entry_channel", reportEntryChannels);

export const quoteStatusEnum = pgEnum("quote_status", quoteStatuses);
export const quoteLineKindEnum = pgEnum("quote_line_kind", quoteLineKinds);
export const approvalDecisionEnum = pgEnum("approval_decision", approvalDecisions);
export const approvalChannelEnum = pgEnum("approval_channel", approvalChannels);
export const writtenSourceEnum = pgEnum("written_source", writtenSources);

export const jobNameEnum = pgEnum("job_name", jobNames);
export const jobStatusEnum = pgEnum("job_status", jobStatuses);

export const pushKindEnum = pgEnum("push_kind", pushKinds);
export const pushStatusEnum = pgEnum("push_status", pushStatuses);
