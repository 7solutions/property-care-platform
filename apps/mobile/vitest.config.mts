import { defineProject } from "vitest/config";

// Only plain TypeScript tests run here (no React Native runtime).
// Component tests will need jest-expo when the first screens are built.
export default defineProject({
  test: { name: "mobile", include: ["lib/**/*.test.ts"] },
});
