import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";

/**
 * Vitest config for the test suite (run via `vp test`, the vite-plus toolchain).
 * The portable Bun suites listed below also run under Vitest against node:sqlite.
 * Keep runtime-specific suites in test:bun and the server APIs in "bun" inert.
 */
const here = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      bun: resolve(here, "tests/_stubs/bun.ts"),
      "bun:test": resolve(here, "tests/_stubs/bun-test.ts"),
      "@": resolve(here, "ui/observability"),
    },
  },
  test: {
    include: [
      "tests/**/*.spec.ts",
      "tests/{atlas,atlas-settings,capsman-store,feedback-store,memory-store,observability-store,openvpn-history,proxy-portal-account,proxy-portal-resources,rosetta,task-sessions,usage-store}.bun.test.ts",
      "tests/**/store-deep.bun.test.ts",
      "tests/flows/store.bun.test.ts",
      "tests/memory/{indexer,journal,dashboard,rosetta-index,vector-integrity}.bun.test.ts",
      "tests/observability/*.bun.test.ts",
    ],
    environment: "node",
    // The HTTP retention test measures live heap before and after 1,000 requests.
    execArgv: ["--expose-gc"],
    setupFiles: ["./tests/_stubs/setup.ts"],
    globals: false,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["**/*.d.ts"],
      reporter: ["text-summary", "json-summary", "json", "html", "lcov"],
    },
    // `@tikoci/centrs` ships raw TypeScript (Bun-native). Inline it so Vitest
    // transpiles the package instead of handing its `.ts` to Node, which can't
    // load it.
    server: { deps: { inline: [/@tikoci\/centrs/] } },
  },
});
