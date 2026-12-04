import { defineConfig } from "vitest/config";

// Root runner: each workspace package with tests has its own vitest.config.ts.
export default defineConfig({
  test: {
    projects: ["packages/*", "apps/alarms", "apps/portal"],
  },
});
