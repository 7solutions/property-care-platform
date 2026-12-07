import { centsToInput, defaultContractTerms } from "@pcp/shared";

/** The first day of the month after an ISO date: the usual start of a new contract. */
export function firstOfNextMonth(isoDate: string): string {
  const [year, month] = isoDate.split("-").map(Number) as [number, number];
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
}

/** Form values of a new draft: the decided defaults (in euros) and a start date. */
export function newContractValues(propertyId: string, today: string): Record<string, string> {
  const terms = defaultContractTerms("EUR");
  return {
    propertyId,
    packageId: "",
    price: "",
    startDate: firstOfNextMonth(today),
    limitWithoutApproval: centsToInput(terms.limitWithoutApprovalCents),
    emergencyLimit: centsToInput(terms.emergencyLimitCents),
    responseDeadlineHours: String(terms.responseDeadlineHours),
    noticePeriodDays: String(terms.noticePeriodDays),
    scopeOfAuthority: "",
    notes: "",
  };
}
