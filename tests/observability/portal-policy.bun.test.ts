/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { getConfig, setConfig } from "../../src/core/runtime";
import {
  commitPortalPolicy,
  confirmPortalRelayUpdate,
  detectGatewayDrift,
  discoverPortalAccounts,
  portalInventoryRevision,
  portalPolicySnapshot,
  portalRadiusAccounts,
  portalPasskeySubject,
  nativePortalDecision,
  readPortalAccess,
} from "../../src/observability/portal-access";

import * as connector from "../../src/core/connector";

const original = getConfig();
const accounts = [
  { username: "ali", globalDisabled: false },
  { username: "__proto__", globalDisabled: false },
];
const key = { device: "home", protocol: "socks5" } as const;
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "portal-policy-test-"));
  setConfig({ ...original, dashboard: { ...original.dashboard, dbPath: join(dir, "events.db") } });
});
afterEach(async () => {
  setConfig(original);
  await rm(dir, { recursive: true, force: true });
});

describe("central protocol access", () => {
  test("defaults deny, exact user identities, per-router isolation and global disable ceiling", async () => {
    expect((await readPortalAccess("home", "ali")).socks5).toBe(false);
    await commitPortalPolicy(
      "home",
      { scope: "global", protocol: "socks5", revision: 0, enabled: true, defaultAllow: false },
      accounts,
    );
    await commitPortalPolicy(
      "home",
      { scope: "user", protocol: "socks5", revision: 1, username: "__proto__", rule: "allow" },
      accounts,
    );
    expect(await nativePortalDecision("home", "wireguard", "__proto__")).toBeUndefined();
    expect(await nativePortalDecision("home", "socks5", "__proto__")).toBe(true);
    expect(await nativePortalDecision("home", "socks5", "ali")).toBe(false);
    expect((await readPortalAccess("home", "__proto__")).socks5).toBe(true);
    expect((await readPortalAccess("other", "__proto__")).socks5).toBe(false);
    expect((await readPortalAccess("home", "ali")).socks5).toBe(false);
    await commitPortalPolicy(
      "home",
      { scope: "global", protocol: "socks5", revision: 2, enabled: false, defaultAllow: true },
      accounts,
    );
    expect((await readPortalAccess("home", "__proto__")).socks5).toBe(false);
  });
  test("stale writers cannot overwrite newer policy or clear a pending reversal", async () => {
    const initial = {
      scope: "global",
      protocol: "socks5",
      revision: 0,
      enabled: true,
      defaultAllow: true,
    } as const;
    await commitPortalPolicy("home", initial, accounts);
    const conflict = await commitPortalPolicy(
      "home",
      { ...initial, enabled: false },
      accounts,
    ).then(
      () => null,
      (error: Error) => error.message,
    );
    expect(conflict).toContain("Refresh");
    await commitPortalPolicy(
      "home",
      { scope: "user", protocol: "socks5", revision: 1, username: "ali", rule: "block" },
      accounts,
    );
    await confirmPortalRelayUpdate(key, "ali", 1);
    expect((await portalPolicySnapshot(key)).pending).toContainEqual({
      username: "ali",
      enabled: 0,
      issue: null,
    });
    await confirmPortalRelayUpdate(key, "ali", 0);
    expect((await portalPolicySnapshot(key)).pending.map((r) => r.username)).not.toContain("ali");
    await detectGatewayDrift(key, new Map([["ali", true]]));
    expect((await portalPolicySnapshot(key)).pending).toContainEqual({
      username: "ali",
      enabled: 0,
      issue: null,
    });
  });
  test("an adopted policy applies to new accounts and responds to global RADIUS disable", async () => {
    await commitPortalPolicy(
      "home",
      { scope: "global", protocol: "socks5", revision: 0, enabled: true, defaultAllow: true },
      accounts,
    );
    for (const a of accounts) await confirmPortalRelayUpdate(key, a.username, 1);
    await discoverPortalAccounts(key, [
      { username: "ali", globalDisabled: true },
      { ...accounts[1]! },
      { username: "new", globalDisabled: false },
    ]);
    expect((await portalPolicySnapshot(key)).pending).toEqual([
      { username: "ali", enabled: 0, issue: null },
      { username: "new", enabled: 1, issue: null },
    ]);
  });
  test("a single override on an unmanaged router does not adopt other native accounts", async () => {
    await commitPortalPolicy(
      "home",
      { scope: "user", protocol: "socks5", revision: 0, username: "ali", rule: "block" },
      accounts,
    );
    await discoverPortalAccounts(key, [...accounts, { username: "later", globalDisabled: false }]);
    expect((await portalPolicySnapshot(key)).pending).toEqual([
      { username: "ali", enabled: 0, issue: null },
    ]);
  });

  test("bulk grants bind the confirmed directory and enable only this protocol for eligible current identities", async () => {
    const roster = [
      ...accounts,
      { username: "disabled", globalDisabled: true },
      { username: "replaced", globalDisabled: true, identityChanged: true },
    ];
    const inventoryRevision = portalInventoryRevision("home", roster);
    const grant = {
      scope: "bulk",
      protocol: "wireguard",
      rule: "allow",
      revision: 0,
      inventoryRevision,
    } as const;
    await rejects(commitPortalPolicy("home", grant, roster), { status: 409 });
    await rejects(commitPortalPolicy("home", { ...grant, enableIfOff: true }, accounts), {
      status: 409,
    });
    await rejects(commitPortalPolicy("other", { ...grant, enableIfOff: true }, roster), {
      status: 409,
    });
    expect(await portalPolicySnapshot({ device: "home", protocol: "wireguard" })).toMatchObject({
      revision: 0,
      pending: [],
      overrides: [],
    });
    const saved = await commitPortalPolicy(
      "home",
      { ...grant, enableIfOff: true },
      [...roster].reverse(),
    );
    expect(saved).toEqual({ affected: 2, skipped: 2, skippedDisabled: 1, skippedReplaced: 1 });
    const column = await portalPolicySnapshot({ device: "home", protocol: "wireguard" });
    expect(column).toMatchObject({
      enabled: true,
      adopted: false,
      defaultAllow: false,
      revision: 1,
    });
    expect(column.overrides).toHaveLength(2);
    expect(column.pending).toHaveLength(2);
    expect(await readPortalAccess("home", "ali")).toMatchObject({ wireguard: true, socks5: false });
    expect((await readPortalAccess("other", "ali")).wireguard).toBe(false);
    expect(await nativePortalDecision("home", "wireguard", "future")).toBeUndefined();
    expect((await readPortalAccess("home", "replaced")).wireguard).toBe(false);
  });

  test("bulk blocks replace old grants for disabled accounts and reconcile late native writes", async () => {
    const roster = [...accounts, { username: "disabled", globalDisabled: true }];
    const inventoryRevision = portalInventoryRevision("home", roster);
    await commitPortalPolicy(
      "home",
      { scope: "global", protocol: key.protocol, revision: 0, enabled: true, defaultAllow: true },
      roster,
    );
    await commitPortalPolicy(
      "home",
      { scope: "user", protocol: key.protocol, revision: 1, username: "disabled", rule: "allow" },
      roster,
    );
    const block = {
      scope: "bulk",
      protocol: key.protocol,
      revision: 2,
      rule: "block",
      inventoryRevision,
    } as const;
    const grant = { ...block, rule: "allow" } as const;
    await commitPortalPolicy("home", block, roster);
    await rejects(commitPortalPolicy("home", grant, roster), { status: 409 });
    const column = await portalPolicySnapshot(key);
    expect(column).toMatchObject({ revision: 3, enabled: true, defaultAllow: true, adopted: true });
    expect(column.overrides).toHaveLength(roster.length);
    for (const { username } of roster)
      expect(column.overrides).toContainEqual({ username, rule: "block" });
    expect(column.pending.every((row) => row.enabled === 0)).toBe(true);
    expect((await readPortalAccess("home", "future")).socks5).toBe(true);
    await confirmPortalRelayUpdate(key, "ali", 0);
    await confirmPortalRelayUpdate(key, "ali", 1);
    expect((await portalPolicySnapshot(key)).pending).toContainEqual({
      username: "ali",
      enabled: 0,
      issue: null,
    });
  });

  test("bulk blocking a native column queues existing identities without enabling the portal or adopting future users", async () => {
    const block = {
      scope: "bulk",
      protocol: key.protocol,
      revision: 0,
      rule: "block",
      inventoryRevision: portalInventoryRevision("home", accounts),
    } as const;
    await commitPortalPolicy("home", block, accounts);
    expect(await portalPolicySnapshot(key)).toMatchObject({ enabled: false, adopted: false });
    expect(await nativePortalDecision("home", key.protocol, "ali")).toBe(false);
    expect(await nativePortalDecision("home", key.protocol, "new")).toBeUndefined();
    expect(
      (await portalPolicySnapshot(key)).pending.filter((row) => row.enabled === 0),
    ).toHaveLength(2);
  });
});

test("the same username on a replacement RADIUS row cannot reclaim the earlier account", async () => {
  const selected = spyOn(connector, "executeMikrotikCommand");
  try {
    selected.mockResolvedValue(JSON.stringify([{ name: "alice", disabled: "false", ".id": "*8" }]));
    expect((await portalRadiusAccounts("home", "alice"))[0]?.globalDisabled).toBe(false);
    const subject = await portalPasskeySubject("home", "alice");
    expect(subject).toMatch(/^[a-f0-9]{64}$/);
    selected.mockResolvedValue(JSON.stringify([{ name: "alice", disabled: "false", ".id": "*9" }]));
    expect(await portalRadiusAccounts("home", "alice")).toEqual([
      { username: "alice", globalDisabled: true, identityChanged: true },
    ]);
    expect((await portalRadiusAccounts("other", "alice"))[0]?.globalDisabled).toBe(false);
    expect(await portalPasskeySubject("other", "alice")).not.toBe(subject);
    selected.mockResolvedValue(JSON.stringify([{ name: "alice", disabled: "false" }]));
    await expect(portalRadiusAccounts("home", "alice")).rejects.toMatchObject({ status: 502 });
  } finally {
    selected.mockRestore();
  }
});
