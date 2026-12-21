import { isCsrfOriginAllowed } from "next/dist/server/app-render/csrf-protection";
import { describe, expect, it } from "vitest";
import { devAllowedOrigins, privateLanOrigins } from "./dev-origins";

const dev = { NODE_ENV: "development" };

describe("devAllowedOrigins (next.config allowedDevOrigins)", () => {
  it("allows every private LAN address in development without any setting", () => {
    expect(devAllowedOrigins(dev)).toEqual([...privateLanOrigins]);
    expect(devAllowedOrigins({ ...dev, DEV_ALLOWED_ORIGINS: " " })).toEqual([...privateLanOrigins]);
  });

  it("adds host names from DEV_ALLOWED_ORIGINS", () => {
    expect(
      devAllowedOrigins({
        ...dev,
        DEV_ALLOWED_ORIGINS: " http://my-pc.local:3000 , pc.lan, *.lan ,, 192.168.88.253",
      }),
    ).toEqual([...privateLanOrigins, "my-pc.local", "pc.lan", "*.lan", "192.168.88.253"]);
  });

  it("is never used in production", () => {
    expect(devAllowedOrigins({ NODE_ENV: "production", DEV_ALLOWED_ORIGINS: "pc.lan" })).toEqual(
      [],
    );
    expect(
      devAllowedOrigins({ ...dev, APP_ENV: "production", DEV_ALLOWED_ORIGINS: "pc.lan" }),
    ).toEqual([]);
  });

  it("refuses values that are not host names instead of opening everything", () => {
    expect(devAllowedOrigins({ ...dev, DEV_ALLOWED_ORIGINS: "*, **, pc.lan/x y" })).toEqual([
      ...privateLanOrigins,
    ]);
  });
});

// Next.js' own matcher (the one its dev server uses for allowedDevOrigins).
describe("private LAN origins as Next.js matches them", () => {
  const allowed = devAllowedOrigins(dev);

  it.each([
    "192.168.88.18",
    "192.168.88.253",
    "10.0.2.2",
    "10.10.0.1",
    "172.16.0.1",
    "172.31.255.254",
  ])("allows %s", (host) => {
    expect(isCsrfOriginAllowed(host, allowed)).toBe(true);
  });

  it.each([
    "172.15.0.1",
    "172.32.0.1",
    "8.8.8.8",
    "192.169.1.1",
    "192.168.88.18.evil.example",
    "evil.192.168.1.1",
    "example.com",
  ])("refuses %s", (host) => {
    expect(isCsrfOriginAllowed(host, allowed)).toBe(false);
  });
});
