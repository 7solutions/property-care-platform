import { describe, expect, it } from "vitest";
import { authenticatorUri, parseTotpCode } from "./totp";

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

describe("authenticatorUri", () => {
  it("passes on an otpauth TOTP link", () => {
    const uri = "otpauth://totp/Briga:tech%40example.com?secret=ABC&issuer=Briga";
    expect(authenticatorUri(uri)).toBe(uri);
  });

  it("refuses anything else, so the page never renders another kind of link", () => {
    for (const value of [
      "javascript:alert(1)",
      "https://example.com",
      "otpauth://hotp/x",
      "",
      null,
      42,
    ]) {
      expect(authenticatorUri(value)).toBeNull();
    }
  });
});
