import { defineConfig } from "vitest/config";

// Unit tests target the pure logic in src/lib (no DOM needed).
// The Electron main process is exercised separately by scripts/smoke-test.cjs.
export default defineConfig({
  test: {
    // Default to node (fast) for pure-logic tests; component/hook tests opt into jsdom
    // per-file with `// @vitest-environment jsdom`.
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}", "cli/**/*.test.ts"],
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    coverage: {
      provider: "v8",
      include: ["src/lib/**/*.ts"],
      reporter: ["text", "html"]
    }
  }
});
