import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "db",
    // Each test file runs every migration in its own PGlite instance; one worker peaks near 1 GB.
    // With Vitest's default (CPU count minus one) a developer machine runs out of memory and
    // workers die (seen on Windows, 8 cores, 8 GB). Two workers take about as long as three or more:
    // the largest files set the pace. Other projects keep the default when run from the root.
    maxWorkers: 2,
    // Vitest requires a project with its own worker limit to run in its own group: from the
    // root, the other packages run first, then these files.
    sequence: { groupOrder: 1 },
  },
});
