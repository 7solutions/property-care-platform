import { describe, expect, it } from "vitest";
import { createSubmitGuard } from "./submit-guard";

describe("createSubmitGuard: one submission at a time", () => {
  it("lets the first submit through and stops a second one until the action ends", () => {
    const guard = createSubmitGuard();
    expect(guard.begin()).toBe(true);
    expect(guard.begin()).toBe(false);
    expect(guard.begin()).toBe(false);
    guard.end();
    expect(guard.begin()).toBe(true);
  });

  it("wraps an action: a failing action still releases the form", async () => {
    const guard = createSubmitGuard();
    const failing = guard.wrap(async () => {
      throw new Error("network");
    });
    guard.begin();
    await expect(failing(undefined, new FormData())).rejects.toThrow("network");
    expect(guard.begin()).toBe(true);
  });

  it("wraps an action: the result is passed through and the form released", async () => {
    const guard = createSubmitGuard();
    const action = guard.wrap(async (state: number) => state + 1);
    guard.begin();
    await expect(action(1, new FormData())).resolves.toBe(2);
    expect(guard.begin()).toBe(true);
  });
});
