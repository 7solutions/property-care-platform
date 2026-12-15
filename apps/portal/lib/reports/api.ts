import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { can, fieldErrors } from "@pcp/shared";
import { z } from "zod";
import { parseClaims, type Session } from "@/lib/auth/access";
import { supabaseEnv } from "@/lib/env";
import { createClient as createCookieClient } from "@/lib/supabase/server";
import { ReportError } from "./errors";
import type { ReportCaller } from "./service";

// The report REST API (/api/v1, decided 2026-12-07). A request carries the user's access token
// (Authorization: Bearer, the field app later) or the portal's session cookie. Either way the
// Supabase client is created with that user's token, so RLS and the report functions check
// every read and write; these routes never use the service role (Storage aside, see
// lib/reports/storage.ts).
//
// Idempotency-Key (rule 8, field app PR 3a): every write of a visit report runs through
// lib/reports/commands.ts, which keeps its successful answer per user and key for 30 days
// (public.save_idempotent_response, migration 0031) and gives it back for the same request;
// the same key with another request is refused (422). The writes are also idempotent by design
// (answers by item and room, readings and photos by the client's id, steps return the state).

/** The calling user and a Supabase client acting as that user, for report staff. */
export async function callerFrom(request: Request): Promise<ReportCaller> {
  const caller = await signedInCaller(request);
  assertMayUseReportApi(caller.session);
  return caller;
}

/**
 * The calling user (bearer token or session cookie) and a Supabase client acting as that user;
 * 401 without a valid session. Each API checks who may use it on top of this.
 */
export async function signedInCaller(request: Request): Promise<ReportCaller> {
  const header = request.headers.get("authorization");
  let supabase;
  let claims: unknown;
  if (header !== null) {
    const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
    if (!match) throw new ReportError("unauthorized", "Invalid authorization header");
    const token = match[1]!;
    const { url, anonKey } = supabaseEnv();
    supabase = createSupabaseClient(url, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data, error } = await supabase.auth.getClaims(token);
    claims = error ? null : data?.claims;
  } else {
    supabase = await createCookieClient();
    const { data, error } = await supabase.auth.getClaims();
    claims = error ? null : data?.claims;
  }
  const session = parseClaims(claims);
  if (!session) throw new ReportError("unauthorized", "Not signed in");
  return { supabase, session };
}

/**
 * Staff who enter reports: office staff (pilot, report.enter) and technicians (visit.perform,
 * whose database access stays switched off until the field app has two-factor login). Always
 * with two-factor login. Owners and members have no report API (they read owner_report).
 */
export function assertMayUseReportApi(session: Session) {
  if (!session.tenantId || !session.staffRole) {
    throw new ReportError("forbidden", "Not allowed");
  }
  if (!can(session.staffRole, "report.enter") && !can(session.staffRole, "visit.perform")) {
    throw new ReportError("forbidden", "Not allowed");
  }
  if (session.aal !== "aal2") {
    throw new ReportError("forbidden", "Two-factor login is required");
  }
}

/** The request body as JSON ({} when empty); 400 when it is not JSON. */
export async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ReportError("invalid", "The body is not valid JSON");
  }
}

/** The request body, parsed with the endpoint's schema; 400 with field errors otherwise. */
export async function readBody<T extends z.ZodType>(
  request: Request,
  schema: T,
): Promise<z.output<T>> {
  return parseBody(await readJson(request), schema);
}

/** A body (already JSON) checked with the endpoint's schema; 400 with field errors otherwise. */
export function parseBody<T extends z.ZodType>(raw: unknown, schema: T): z.output<T> {
  const parsed = schema.safeParse(raw === undefined ? {} : raw);
  if (!parsed.success) {
    throw new ReportError("invalid", "The body is not valid", {
      fields: fieldErrors(parsed.error),
    });
  }
  return parsed.data;
}

const uuid = z.uuid();

/** A work order id from the path; an invalid one is simply not found. */
export function orderId(value: string): string {
  const parsed = uuid.safeParse(value);
  if (!parsed.success) throw new ReportError("not_found", "Work order not found");
  return parsed.data;
}

/** A photo id from the path; an invalid one is simply not found. */
export function photoIdOf(value: string): string {
  const parsed = uuid.safeParse(value);
  if (!parsed.success) throw new ReportError("not_found", "Photo not found");
  return parsed.data;
}

export function errorResponse(error: unknown): Response {
  const reportError =
    error instanceof ReportError
      ? error
      : (console.error("Report API failed", error),
        new ReportError("unavailable", "The service is unavailable"));
  return Response.json(reportError.toJSON(), { status: reportError.status });
}

/** Runs an endpoint: the caller, then the handler; errors in the API's shape. */
export async function handle(
  request: Request,
  handler: (caller: ReportCaller) => Promise<unknown>,
  caller: (request: Request) => Promise<ReportCaller> = callerFrom,
): Promise<Response> {
  try {
    const signedIn = await caller(request);
    return Response.json(await handler(signedIn), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
