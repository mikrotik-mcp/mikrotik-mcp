/// <reference types="bun" />
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { getConfig, setConfig } from "../../src/core/runtime";
import {
  portalAtlasGateway,
  portalGatewayEdit,
  savePortalAtlasGateway,
} from "../../src/observability/portal-atlas-gateway";

const original = getConfig();
let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "portal-atlas-gateway-"));
  setConfig({
    ...original,
    dashboard: { ...original.dashboard, dbPath: join(directory, "events.db") },
  });
});
afterEach(async () => {
  setConfig(original);
  await rm(directory, { recursive: true, force: true });
});

test("the launch link is scoped, versioned and clearable without changing a bridge", async () => {
  const binding = { device: "router-a", port: 9444, transport: "https" } as const;
  const edit = portalGatewayEdit.parse({ publicUrl: "https://portal.example.org/", revision: 0 });
  await savePortalAtlasGateway("router-a", edit);
  expect(await portalAtlasGateway("router-a", binding)).toMatchObject({
    revision: 1,
    publicUrl: "https://portal.example.org",
    bridge: { listening: true, port: 9444 },
  });
  expect(await portalAtlasGateway("router-b", binding)).toMatchObject({
    revision: 0,
    publicUrl: null,
    bridge: { listening: false, port: null },
  });
  await expect(savePortalAtlasGateway("router-a", edit)).rejects.toMatchObject({ status: 409 });
  await savePortalAtlasGateway("router-a", { publicUrl: null, revision: 1 });
  expect(await portalAtlasGateway("router-a", binding)).toMatchObject({
    revision: 2,
    publicUrl: null,
  });
});

test("the portal link only accepts HTTPS origins", () => {
  for (const publicUrl of [
    "http://portal.example.org",
    "https://u:p@portal.example.org",
    "https://portal.example.org/token",
    "https://portal.example.org/?code=one",
    "https://portal.example.org/#account",
    "javascript:void(0)",
  ]) {
    expect(portalGatewayEdit.safeParse({ revision: 1, publicUrl }).success).toBe(false);
  }
});
