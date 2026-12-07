import { describe, expect, it } from "vitest";
import { parseTotpCode } from "./totp";

describe("parseTotpCode", () => {
  it("accepts six digits, ignoring spaces the user may type or paste", () => {
    expect(parseTotpCode("123456")).toBe("123456");
    expect(parseTotpCode(" 123 456 ")).toBe("123456");
  });

  it("rejects anything else", () => {
    for (const value of [
      null,
      undefined,
      123456,
      "",
      "12345",
      "1234567",
      "12a456",
      "１２３４５６",
    ]) {
      expect(parseTotpCode(value)).toBeNull();
    }
  });
});
