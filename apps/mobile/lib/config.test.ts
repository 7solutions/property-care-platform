import { describe, expect, it } from "vitest";
import { readConfig } from "./config";

const complete = {
  EXPO_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
  EXPO_PUBLIC_SUPABASE_ANON_KEY: "anon",
  EXPO_PUBLIC_API_URL: "http://192.168.1.20:3000/",
};
const { EXPO_PUBLIC_API_URL: _api, ...withoutApi } = complete;

describe("readConfig", () => {
  it("reads the three public values and drops a trailing slash from the API URL", () => {
    expect(readConfig(complete)).toEqual({
      supabaseUrl: "https://abc.supabase.co",
      supabaseAnonKey: "anon",
      apiUrl: "http://192.168.1.20:3000",
      apiUrlSource: "env",
      mapStyleUrl: "https://tiles.openfreemap.org/styles/liberty",
    });
  });

  it("takes the map's style from EXPO_PUBLIC_MAP_STYLE_URL; blank is OpenFreeMap's", () => {
    expect(
      readConfig({
        ...complete,
        EXPO_PUBLIC_MAP_STYLE_URL: " https://maps.example.com/style.json ",
      }).mapStyleUrl,
    ).toBe("https://maps.example.com/style.json");
    expect(readConfig({ ...complete, EXPO_PUBLIC_MAP_STYLE_URL: "  " }).mapStyleUrl).toBe(
      "https://tiles.openfreemap.org/styles/liberty",
    );
  });

  it("refuses a map style that is not http(s)", () => {
    expect(() => readConfig({ ...complete, EXPO_PUBLIC_MAP_STYLE_URL: "liberty" })).toThrow(
      "EXPO_PUBLIC_MAP_STYLE_URL",
    );
  });

  it("names every missing value", () => {
    expect(() => readConfig({ EXPO_PUBLIC_SUPABASE_URL: "https://abc.supabase.co" })).toThrow(
      "EXPO_PUBLIC_SUPABASE_ANON_KEY, EXPO_PUBLIC_API_URL",
    );
  });

  it("refuses a URL that is not http(s)", () => {
    expect(() => readConfig({ ...complete, EXPO_PUBLIC_API_URL: "localhost:3000" })).toThrow(
      "EXPO_PUBLIC_API_URL",
    );
  });
});

describe("readConfig: the API on Metro's computer (development)", () => {
  it.each([
    ["192.168.88.18:8081", "http://192.168.88.18:3000"],
    ["192.168.88.253:8081", "http://192.168.88.253:3000"],
    ["10.0.2.2:8081", "http://10.0.2.2:3000"],
    ["172.20.1.5:8081/--/home", "http://172.20.1.5:3000"],
  ])("takes the host of Metro %s when EXPO_PUBLIC_API_URL is not set", (hostUri, apiUrl) => {
    for (const env of [withoutApi, { ...withoutApi, EXPO_PUBLIC_API_URL: "  " }]) {
      expect(readConfig(env, { dev: true, hostUri })).toMatchObject({
        apiUrl,
        apiUrlSource: "metro",
      });
    }
  });

  it("keeps an explicit EXPO_PUBLIC_API_URL in development", () => {
    expect(readConfig(complete, { dev: true, hostUri: "192.168.88.18:8081" })).toMatchObject({
      apiUrl: "http://192.168.1.20:3000",
      apiUrlSource: "env",
    });
  });

  it("never derives the API in a release build", () => {
    expect(() => readConfig(withoutApi, { dev: false, hostUri: "192.168.88.18:8081" })).toThrow(
      "Missing EXPO_PUBLIC_API_URL",
    );
    expect(() => readConfig(withoutApi)).toThrow("Missing EXPO_PUBLIC_API_URL");
  });

  it.each([
    ["a tunnel", "abc-anonymous-8081.exp.direct"],
    ["a public address", "203.0.113.7:8081"],
    ["localhost (the phone itself)", "localhost:8081"],
    ["no Metro", undefined],
    ["a lookalike", "192.168.1.300.example.com:8081"],
  ])("asks for EXPO_PUBLIC_API_URL when Metro is %s", (_case, hostUri) => {
    expect(() => readConfig(withoutApi, { dev: true, hostUri })).toThrow(
      /Missing EXPO_PUBLIC_API_URL .*not through a tunnel/,
    );
  });
});
