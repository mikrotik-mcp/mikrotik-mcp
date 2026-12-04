import { beforeEach, expect, test, vi } from "vite-plus/test";
import { createContext } from "../src/core/context";
import { ipServiceTools } from "../src/tools/ip-service";

const { run } = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: run }));
const tool = ipServiceTools.find((entry) => entry.name === "list_reverse_proxy_records")!;
const ctx = createContext(undefined, "r");
const invoke = (input: Record<string, unknown> = {}) => tool.handler(input, ctx);

beforeEach(() => run.mockReset());

test.each([
  [false, " where disabled=no"],
  [true, " where disabled=yes"],
  [undefined, ""],
])(
  "counts with the selected disabled state (%s), including a verified zero",
  async (disabled, clause) => {
    run.mockResolvedValue("0\r\n");
    expect(await invoke({ disabled, count_only: true })).toMatchObject({
      structuredContent: { count: 0 },
    });
    expect(run).toHaveBeenCalledExactlyOnceWith(
      `/ip/reverse-proxy/print count-only${clause}`,
      ctx,
      { maxMs: 6000 },
    );
  },
);

test("projects only SNI, state and stable ID from a bounded filtered page", async () => {
  const rows = Array.from({ length: 50 }, (_, i) => ({
    id: `*${(i + 1).toString(16)}`,
    disabled: false,
    sni: "www.example.net",
    comment: "PRIVATE_DATA",
    certificate: "PRIVATE_DATA",
    "ip-address": "PRIVATE_DATA",
  }));
  run.mockResolvedValue(JSON.stringify({ rows, total: 130, secret: "PRIVATE_DATA" }));
  const reply = await invoke({ offset: 50, disabled: false });
  expect(reply).toMatchObject({
    structuredContent: {
      total: 130,
      nextOffset: 100,
      rows: rows.map(({ id, sni, disabled }) => ({ id, sni, disabled })),
    },
  });
  expect(JSON.stringify(reply)).not.toContain("PRIVATE_DATA");
  const command = run.mock.calls[0][0];
  expect(command).toContain("[/ip/reverse-proxy/find where disabled=no]");
  expect(command).toContain("[:pick $ids 50 100]");
  expect(command).toContain("[/ip/reverse-proxy/get $id sni]");
  expect(command).toContain("[/ip/reverse-proxy/get $id disabled]");
  expect(command).not.toMatch(/certificate|ip-address|comment|print detail/);
  expect(command.match(/\/ip\/reverse-proxy\/[a-z-]+/g)).toEqual([
    "/ip/reverse-proxy/find",
    "/ip/reverse-proxy/get",
    "/ip/reverse-proxy/get",
  ]);
});

test("supports an empty page and the final record in an inventory", async () => {
  run
    .mockResolvedValueOnce('{"rows":[],"total":0}')
    .mockResolvedValueOnce('{"rows":[{"id":"*A","sni":"","disabled":true}],"total":51}');
  expect(await invoke()).toMatchObject({
    structuredContent: { total: 0, rows: [], nextOffset: null },
  });
  expect(await invoke({ offset: 50 })).toMatchObject({
    structuredContent: { total: 51, nextOffset: null },
  });
});

test("distinguishes unsupported menus and unreadable replies from a zero count", async () => {
  run
    .mockResolvedValueOnce("bad command name reverse-proxy (line 1 column 5)")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("failure: PRIVATE_DATA")
    .mockResolvedValueOnce('{"rows":[],"total":2}')
    .mockRejectedValueOnce(new Error("PRIVATE_DATA"));
  await expect(invoke({ count_only: true })).rejects.toThrow("menu is unavailable");
  await expect(invoke({ count_only: true })).rejects.toThrow("Invalid reverse proxy count.");
  await expect(invoke()).rejects.toThrow("Could not read the reverse proxy page.");
  await expect(invoke()).rejects.toThrow("Could not read the reverse proxy page.");
  await expect(invoke()).rejects.toThrow("Cannot read reverse proxy records on this router.");
});

test("rejects invalid page inputs before any RouterOS command", async () => {
  for (const offset of [-1, 0.5, 1_000_001, "0; unexpected"]) {
    await expect(invoke({ offset })).rejects.toThrow("Invalid reverse proxy offset");
  }
  expect(run).not.toHaveBeenCalled();
});
