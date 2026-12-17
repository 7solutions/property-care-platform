import { describe, expect, it } from "vitest";
import { databaseProjectRef, pnpmCommand } from "../src/jobs-cli";

const ref = "abcdefghijklmnopqrst";

describe("pnpm jobs:setup starts pnpm without a shell", () => {
  it("runs pnpm's own JavaScript entry with node when pnpm started the script", () => {
    expect(
      pnpmCommand(
        { npm_execpath: "C:\\Users\\x\\AppData\\Local\\pnpm\\pnpm.cjs" },
        "win32",
        "C:\\node\\node.exe",
      ),
    ).toEqual({
      command: "C:\\node\\node.exe",
      prefix: ["C:\\Users\\x\\AppData\\Local\\pnpm\\pnpm.cjs"],
    });
    expect(
      pnpmCommand(
        { npm_execpath: "/usr/lib/node_modules/corepack/dist/pnpm.js" },
        "linux",
        "/usr/bin/node",
      ),
    ).toEqual({
      command: "/usr/bin/node",
      prefix: ["/usr/lib/node_modules/corepack/dist/pnpm.js"],
    });
  });

  it("spawns the pnpm binary elsewhere, and refuses on Windows rather than use a shell", () => {
    expect(pnpmCommand({}, "linux", "/usr/bin/node")).toEqual({ command: "pnpm", prefix: [] });
    expect(pnpmCommand({ npm_execpath: "/usr/lib/npm-cli.js" }, "darwin", "/n")).toEqual({
      command: "pnpm",
      prefix: [],
    });
    expect(() => pnpmCommand({}, "win32", "C:\\node.exe")).toThrow(/pnpm jobs:setup/);
    expect(() =>
      pnpmCommand({ npm_execpath: "C:\\npm\\npm-cli.js" }, "win32", "C:\\node.exe"),
    ).toThrow();
  });
});

describe("the database and the deploy target are the same project", () => {
  it("reads the ref from the direct host or the pooler user", () => {
    expect(databaseProjectRef(`postgresql://postgres:pw@db.${ref}.supabase.co:5432/postgres`)).toBe(
      ref,
    );
    expect(
      databaseProjectRef(
        `postgresql://postgres.${ref}:pw@aws-0-eu-central-1.pooler.supabase.com:6543/postgres`,
      ),
    ).toBe(ref);
  });

  it("gives null for anything else", () => {
    expect(databaseProjectRef("postgresql://postgres:pw@localhost:5432/postgres")).toBeNull();
    expect(
      databaseProjectRef(`postgresql://postgres.${ref}:pw@evil.example.com/postgres`),
    ).toBeNull();
    expect(
      databaseProjectRef(`postgresql://postgres:pw@db.${ref}.supabase.co.evil.com/postgres`),
    ).toBeNull();
    expect(databaseProjectRef("not a url")).toBeNull();
  });
});
