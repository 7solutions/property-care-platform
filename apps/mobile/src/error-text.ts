import { problemOf, type ApiError } from "../lib/api/client";
import { t } from "./services";

/**
 * What a screen says when loading failed: "no connection" only when the phone did not reach
 * the server (or got no answer in time), server trouble as such, otherwise the screen's own
 * message.
 */
export function loadErrorText(error: ApiError | null, fallback: string = t.orders.loadError) {
  if (!error) return fallback;
  const problem = problemOf(error);
  if (problem === "connection") return t.orders.offline;
  if (problem === "server") return t.orders.serverError;
  return fallback;
}
