import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DataLoadError, loadFailed } from "./load-error";

// A lookup that fails must not look like an empty result (decided 2026-12-08): the page shows the
// localised error screen (app/error.tsx) instead of an empty select, table or a 404.

describe("loadFailed", () => {
  it("logs on the server and throws a DataLoadError without the database message", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let thrown: unknown;
    try {
      loadFailed("Technician list", {
        message: "permission denied for table profiles",
        code: "42501",
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(DataLoadError);
    expect((thrown as Error).message).toBe("Technician list failed");
    expect(log).toHaveBeenCalledWith(
      "Technician list failed",
      "42501",
      "permission denied for table profiles",
    );
    log.mockRestore();
  });
});

describe("no portal lookup swallows a database error", () => {
  const root = join(import.meta.dirname, "../..");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (name === "node_modules" || name.startsWith(".")) continue;
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(path);
    }
  };
  walk(join(root, "lib"));
  walk(join(root, "app"));
  const offending = (pattern: RegExp) =>
    files
      .filter((file) => pattern.test(readFileSync(file, "utf8")))
      .map((file) => relative(root, file).replaceAll("\\", "/"));

  it("no error is logged and then answered with an empty list", () => {
    expect(offending(/console\.error\([^;]*\);\s*return \[\];/)).toEqual([]);
  });

  it("data modules never read a query's data without its error", () => {
    const dataModules = files.filter((file) =>
      /\/lib\/[^/]+\/data\.ts$/.test(file.replaceAll("\\", "/")),
    );
    const ignoring = dataModules
      .filter((file) => /const \{ data \} = await supabase/.test(readFileSync(file, "utf8")))
      .map((file) => relative(root, file).replaceAll("\\", "/"));
    expect(dataModules.length).toBeGreaterThan(4);
    expect(ignoring).toEqual([]);
  });
});
