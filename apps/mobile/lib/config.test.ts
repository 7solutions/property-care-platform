import { describe, expect, it } from "vitest";
import { readConfig } from "./config";

const complete = {
  EXPO_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
  EXPO_PUBLIC_SUPABASE_ANON_KEY: "anon",
  EXPO_PUBLIC_API_URL: "http://192.168.1.20:3000/",
};

describe("readConfig", () => {
  it("reads the three public values and drops a trailing slash from the API URL", () => {
    expect(readConfig(complete)).toEqual({
      supabaseUrl: "https://abc.supabase.co",
      supabaseAnonKey: "anon",
      apiUrl: "http://192.168.1.20:3000",
    });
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
