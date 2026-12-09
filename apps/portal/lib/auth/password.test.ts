import { describe, expect, it } from "vitest";
import { newPasswordErrorKey, newPasswordSchema } from "./password";

describe("choosing a password after an invite", () => {
  it("at least 12 characters, at most 72, typed twice the same", () => {
    expect(
      newPasswordSchema.safeParse({ password: "a".repeat(12), confirmation: "a".repeat(12) })
        .success,
    ).toBe(true);
    const cases: [unknown, string][] = [
      [{ password: "short", confirmation: "short" }, "tooShort"],
      [{ password: "a".repeat(73), confirmation: "a".repeat(73) }, "tooLong"],
      [{ password: "a".repeat(12), confirmation: "b".repeat(12) }, "mismatch"],
      [{}, "tooShort"],
    ];
    for (const [input, key] of cases) {
      const result = newPasswordSchema.safeParse(input);
      expect(result.success, key).toBe(false);
      expect(newPasswordErrorKey(result.error!), key).toBe(key);
    }
  });
});
