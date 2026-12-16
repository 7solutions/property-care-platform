import { describe, expect, it, vi } from "vitest";
import { attemptSave } from "./save";

describe("a save started by a screen", () => {
  it("stored: true, nothing reported", async () => {
    const onFailed = vi.fn();
    await expect(attemptSave(async () => {}, onFailed)).resolves.toBe(true);
    expect(onFailed).not.toHaveBeenCalled();
  });

  it("failed: never rejects, reports the error with a retry of the same save", async () => {
    let tries = 0;
    const action = async () => {
      tries++;
      if (tries === 1) throw new Error("database is locked");
    };
    let retry: (() => Promise<boolean>) | null = null;
    const result = await attemptSave(action, (again, error) => {
      retry = again;
      expect(error).toBeInstanceOf(Error);
    });
    expect(result).toBe(false);
    await expect(retry!()).resolves.toBe(true);
    expect(tries).toBe(2);
  });

  it("a retry that fails again is reported again", async () => {
    const onFailed = vi.fn((retry: () => Promise<boolean>) => {
      if (onFailed.mock.calls.length < 3) void retry();
    });
    await attemptSave(() => Promise.reject(new Error("disk full")), onFailed);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(onFailed).toHaveBeenCalledTimes(3);
  });
});
