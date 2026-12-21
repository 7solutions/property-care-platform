import { deviceSecretSchema } from "@pcp/shared";
import { describe, expect, it } from "vitest";
import { base64Url } from "./secret";

const bytes = (text: string) => new Uint8Array([...text].map((c) => c.charCodeAt(0)));

describe("base64Url", () => {
  it("RFC 4648 vectors, without padding", () => {
    expect(
      ["", "f", "fo", "foo", "foob", "fooba", "foobar"].map((text) => base64Url(bytes(text))),
    ).toEqual(["", "Zg", "Zm8", "Zm9v", "Zm9vYg", "Zm9vYmE", "Zm9vYmFy"]);
  });

  it("the URL-safe alphabet: - and _ instead of + and /", () => {
    expect(base64Url(new Uint8Array([251, 255, 191]))).toBe("-_-_");
  });

  it("32 bytes make a secret the server accepts", () => {
    const secret = base64Url(new Uint8Array(32).fill(255));
    expect(secret).toBe(`${"_".repeat(42)}8`);
    expect(deviceSecretSchema.safeParse(secret).success).toBe(true);
  });
});
