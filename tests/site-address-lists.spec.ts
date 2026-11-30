import { expect, test, vi } from "vite-plus/test";
import { siteAddressMatches } from "../src/observability/site-address-lists";

const run = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: run }));
const device = {};
vi.mock("../src/core/runtime", () => ({ getDevice: () => device }));
test("returns full overlapping entries and inclusive bounds separately per router and IP family", async () => {
  const rows = [
    {
      ".id": "*1",
      list: "range",
      address: "192.0.2.250-192.0.3.2",
      comment: "across octets",
      timeout: "2m",
    },
    { ".id": "*2", list: "prefix", address: "192.0.3.0/24", disabled: "true" },
    { ".id": "*3", list: "host", address: "192.0.3.2" },
  ];
  const v6 = { list: "v6", address: "2001:db8::/127", comment: "IPv6 prefix" };
  const overlap = { list: "v6 range", address: "2001:db8::1-2001:db8::2" };
  run.mockImplementation(async (cmd: string) =>
    [
      ...(cmd.includes("/ipv6") ? [v6, overlap] : rows).map((r) => JSON.stringify(r)),
      "address-list-complete",
    ].join("\r\n"),
  );
  const result = await siteAddressMatches("home", [
    "192.0.2.249",
    "192.0.2.250",
    "192.0.3.2",
    "2001:db8::1",
  ]);
  expect(result).toEqual({
    "192.0.2.249": [],
    "192.0.2.250": [rows[0]],
    "192.0.3.2": rows,
    "2001:db8::1": [v6, overlap],
  });
  await siteAddressMatches("home", ["192.0.3.2"]);
  expect(run).toHaveBeenCalledTimes(2);
  run.mockResolvedValue("partial output");
  expect(await siteAddressMatches("office", ["192.0.3.2"])).toEqual({ "192.0.3.2": null });
});
