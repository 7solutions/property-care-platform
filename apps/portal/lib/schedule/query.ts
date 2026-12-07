import { weekStart } from "@pcp/shared";
import { z } from "zod";

/** The schedule's week, from ?week= (any date of the week; AP-41). */
export type ScheduleQuery = { weekStart: string };

type SearchParams = Record<string, string | string[] | undefined>;

const isoDate = z.iso.date();
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function parseScheduleQuery(params: SearchParams, today: string): ScheduleQuery {
  const parsed = isoDate.safeParse(first(params.week) ?? "");
  return { weekStart: weekStart(parsed.success ? parsed.data : today) };
}

export const scheduleHref = (week: string) => `/schedule?week=${week}`;
