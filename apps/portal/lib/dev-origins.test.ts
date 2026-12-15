import { describe, expect, it } from "vitest";
import { devAllowedOrigins } from "./dev-origins";

describe("devAllowedOrigins (next.config allowedDevOrigins)", () => {
  it("reads host names from DEV_ALLOWED_ORIGINS in development", () => {
    expect(
      devAllowedOrigins({ NODE_ENV: "development", DEV_ALLOWED_ORIGINS: "192.168.88.253" }),
    ).toEqual(["192.168.88.253"]);
    expect(
      devAllowedOrigins({
        NODE_ENV: "development",
        DEV_ALLOWED_ORIGINS: " http://192.168.88.253:3000 , pc.local, *.lan ,,",
      }),
    ).toEqual(["192.168.88.253", "pc.local", "*.lan"]);
  });

  it("is empty when nothing is set", () => {
    expect(devAllowedOrigins({ NODE_ENV: "development" })).toEqual([]);
    expect(devAllowedOrigins({ NODE_ENV: "development", DEV_ALLOWED_ORIGINS: " " })).toEqual([]);
  });

  it("is never used in production", () => {
    expect(
      devAllowedOrigins({ NODE_ENV: "production", DEV_ALLOWED_ORIGINS: "192.168.88.253" }),
    ).toEqual([]);
    expect(
      devAllowedOrigins({
        NODE_ENV: "development",
        APP_ENV: "production",
        DEV_ALLOWED_ORIGINS: "192.168.88.253",
      }),
    ).toEqual([]);
  });

  it("refuses values that are not host names instead of opening everything", () => {
    expect(
      devAllowedOrigins({
        NODE_ENV: "development",
        DEV_ALLOWED_ORIGINS: "*, **, 192.168.88.253/x y",
      }),
    ).toEqual([]);
  });
});
