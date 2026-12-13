import { describe, expect, it } from "vitest";
import { apiHostWarning, describeApiFailure } from "./diagnostics";

describe("API host check (dev)", () => {
  it("warns when the API points at another LAN address than Metro", () => {
    const warning = apiHostWarning("http://192.168.88.253:3000", "192.168.88.18:8081");
    expect(warning).toContain("192.168.88.253");
    expect(warning).toContain("192.168.88.18");
    expect(warning).toContain("EXPO_PUBLIC_API_URL");
  });

  it("warns when the API is localhost on a phone that loaded the app over the network", () => {
    expect(apiHostWarning("http://localhost:3000", "192.168.88.18:8081")).toContain("localhost");
  });

  it.each([
    ["http://192.168.88.18:3000", "192.168.88.18:8081"],
    ["http://localhost:3000", "localhost:8081"],
    ["https://portal.example.com", "192.168.88.18:8081"],
    ["http://192.168.88.18:3000", "abc-anonymous-8081.exp.direct"],
    ["http://192.168.88.18:3000", undefined],
    ["not a url", "192.168.88.18:8081"],
  ])("does not warn for API %s and Metro %s", (apiUrl, hostUri) => {
    expect(apiHostWarning(apiUrl, hostUri)).toBeNull();
  });
});

describe("failure line (dev)", () => {
  it("names method, URL, kind, status, message and cause", () => {
    expect(
      describeApiFailure({
        method: "GET",
        url: "http://192.168.88.253:3000/api/v1/me",
        kind: "offline",
        status: null,
        message: "Network request failed",
        cause: { name: "TypeError", message: "Network request failed" },
      }),
    ).toBe(
      "[api] GET http://192.168.88.253:3000/api/v1/me failed: offline (no status): Network request failed [TypeError: Network request failed]",
    );
  });

  it("leaves out a missing cause", () => {
    expect(
      describeApiFailure({
        method: "GET",
        url: "http://h/x",
        kind: "server",
        status: 500,
        message: "The service is unavailable",
      }),
    ).toBe("[api] GET http://h/x failed: server (HTTP 500): The service is unavailable");
  });
});
