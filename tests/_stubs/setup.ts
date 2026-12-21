import { expect, vi } from "vite-plus/test";

// Opt in before static imports. Other specs must never open dashboard databases.
if (expect.getState().testPath?.endsWith(".bun.test.ts")) {
  vi.doMock("bun:sqlite", () => import("./sqlite"));
}
