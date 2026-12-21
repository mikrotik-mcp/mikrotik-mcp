// Run portable store contracts in Vitest and still exercise the real Bun driver in test:bun.
import { vi } from "vite-plus/test";
export { afterEach, afterAll, beforeEach, describe, expect, test } from "vite-plus/test";
export const spyOn = vi.spyOn;
export const mock = { restore: () => vi.restoreAllMocks() };

// Node ESM namespace exports are immutable. Rosetta fixtures need an isolated home.
vi.mock("node:os", { spy: true });
