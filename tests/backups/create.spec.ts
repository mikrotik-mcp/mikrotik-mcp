/**
 * Pure-unit tests for backup filename slugging and `/export` command building.
 *
 * Guards the CRITICAL fix: a device name with a space/underscore must never land
 * raw in a backup filename (the vault's `safeName()` only permits
 * `[A-Za-z0-9._-]`, so a raw space would throw) — it is slugified to dashes.
 */
import { describe, expect, test } from "vite-plus/test";
import { buildExportCommand } from "../../src/backups/create";
import { deviceSlug } from "../../src/core/slug";
import { invalidExport } from "../../src/core/routeros";
import { safeName } from "../../src/backups/vault";

describe("deviceSlug", () => {
  test("collapses spaces, underscores and punctuation to dashes", () => {
    expect(deviceSlug("Ali Home")).toBe("Ali-Home");
    expect(deviceSlug("core_rtr")).toBe("core-rtr");
    expect(deviceSlug("DC1/edge.lab")).toBe("DC1-edge-lab");
    expect(deviceSlug("  spaced  name  ")).toBe("spaced-name");
  });
  test("trims and never returns empty", () => {
    expect(deviceSlug("___")).toBe("device");
    expect(deviceSlug("")).toBe("device");
    expect(deviceSlug(undefined)).toBe("device");
  });
  test("the slug always passes the vault's safeName guard", () => {
    for (const raw of ["Ali Home", "core_rtr.lab", "DC1/edge", "ünïcödé!!!", ""]) {
      const fname = `${deviceSlug(raw)}_2026-06-27_1430.rsc`;
      expect(() => safeName(fname)).not.toThrow();
    }
  });
});

describe("buildExportCommand", () => {
  test("plain export with no options", () => {
    expect(buildExportCommand()).toBe("/export");
    expect(buildExportCommand({})).toBe("/export");
  });
  test("show-sensitive maps the secret-reveal flag", () => {
    expect(buildExportCommand({ showSensitive: true })).toBe("/export show-sensitive");
    expect(buildExportCommand({}, { legacy: true })).toBe("/export hide-sensitive");
    expect(buildExportCommand({ showSensitive: true }, { legacy: true })).toBe("/export");
  });
  test("verbose and terse flags", () => {
    expect(buildExportCommand({ verbose: true })).toBe("/export verbose");
    expect(buildExportCommand({ terse: true })).toBe("/export terse");
  });
  test("verbose wins over compact (RouterOS rejects both together)", () => {
    expect(buildExportCommand({ verbose: true, compact: true })).toBe("/export verbose");
    expect(buildExportCommand({ compact: true })).toBe("/export compact");
  });
  test("flags combine in a stable order", () => {
    expect(buildExportCommand({ verbose: true, terse: true, showSensitive: true })).toBe(
      "/export verbose terse show-sensitive",
    );
  });
  test("filters accept menu exclusions and quote exact matches", () => {
    expect(buildExportCommand({ path: "/ip/firewall,!/ip/firewall/nat" }, { file: "fw" })).toBe(
      "/export file=fw path=/ip/firewall,!/ip/firewall/nat",
    );
    expect(
      buildExportCommand(
        {
          where: [
            { field: "list", value: "guest; test" },
            { field: "disabled", value: false },
          ],
        },
        { section: "ip firewall address-list", children: [] },
      ),
    ).toBe('/ip firewall address-list export where list="guest; test" and disabled=no');
    expect(() => buildExportCommand({ path: ["/ip;quit"] })).toThrow();
    expect(() => buildExportCommand({ where: [{ field: "name;quit", value: "x" }] })).toThrow();
  });
});

test("section exports use relative paths and scope where to one selected table", () => {
  const section = "/ip/firewall",
    where = [{ field: "list", value: "comment" }];
  expect(
    buildExportCommand({ path: ["/ip/firewall/address-list", "!/ip/firewall/nat"] }, { section }),
  ).toBe("/ip firewall export path=/address-list,!/nat");
  for (const path of ["address-list", "/ip/firewall/address-list"])
    expect(buildExportCommand({ path, where }, { section, children: [] })).toBe(
      '/ip firewall address-list export where list="comment"',
    );
  expect(buildExportCommand({ path: "/ip/firewall/address-list", where }, { children: [] })).toBe(
    '/ip firewall address-list export where list="comment"',
  );
  expect(
    buildExportCommand(
      { where: [{ field: ".id", value: "*1" }] },
      { section: "ip address", children: [] },
    ),
  ).toBe('/ip address export where .id="*1"');
  const byComment = [{ field: "comment", value: "verified" }];
  expect(
    buildExportCommand({ where: byComment }, { section: "ip firewall address-list", children: [] }),
  ).toContain('where comment="verified"');
  expect(() => buildExportCommand({ where: byComment }, { section: "ip neighbor" })).toThrow();
  expect(() => buildExportCommand({ where, path: "!/ip/firewall/address-list" })).toThrow();
  expect(() => buildExportCommand({ where }, { section: "system identity" })).toThrow();
  expect(() =>
    buildExportCommand(
      { where: [{ field: "list;quit", value: "text" }] },
      { section: "ip address" },
    ),
  ).toThrow();
});

test("filtered exports require verified child exclusions and read uppercase flags as properties", () => {
  const opts = { path: "/ip/hotspot", where: [{ field: "HTTPS", value: false }] };
  expect(() => buildExportCommand(opts)).toThrow(/Inspect/);
  expect(() => buildExportCommand(opts, { children: ["profile,/"] })).toThrow();
  expect(buildExportCommand(opts, { children: ["user", "profile"] })).toBe(
    '/ip hotspot export path=/,!/user,!/profile where !$"HTTPS"',
  );
});

test("rejects incomplete exports, not script output", () => {
  expect(invalidExport('/system script\nadd source=":put \\"Last failure: test\\""')).toBe(false);
  for (const body of [
    " ",
    "failure: denied",
    "/system script\nsyntax error (line 1 column 2)",
    "/ip address\n#error exporting /system script",
  ])
    expect(invalidExport(body)).toBe(true);
});
