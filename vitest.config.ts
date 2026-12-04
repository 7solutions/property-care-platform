import { defineConfig } from "vitest/config";

// Root runner: every workspace package with its own vitest.config.ts is a test project.
export default defineConfig({
  test: {
    projects: ["{apps,packages}/*/vitest.config.{ts,mts}"],
  },
});
