/// <reference types="node" />
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";

const sleep = vi.hoisted(() => vi.fn(async (_ms: number) => {}));
vi.mock("node:timers/promises", async (original) => ({
  ...(await original<typeof import("node:timers/promises")>()),
  setTimeout: sleep,
}));

const settings = vi.hoisted(() => ({ home: "" }));
vi.mock("node:os", async (original) => ({
  ...(await original<typeof import("node:os")>()),
  homedir: () => settings.home,
}));
vi.mock("../src/paths", () => ({ PROJECT_ROOT: settings.home }));

test("installs GitHub blobs on first start, skips unchanged files and retains a valid reader on failure", async () => {
  settings.home = await mkdtemp(join(tmpdir(), "mcp-mmdb-"));
  const entries = await Promise.all(
    ["city.mmdb", "asn.mmdb"].map(async (name) => {
      const bytes = await readFile(join("assets/iplocation", name));
      const sha = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
      return { name, size: bytes.length, sha };
    }),
  );
  let cityFailures = 2;
  let asnFailures = 0;
  const request = vi.fn(async (url: string) => {
    if (url.startsWith("https://api.github.com/")) return Response.json(entries);
    if (url.endsWith("/city.mmdb") && cityFailures-- > 0) throw new Error("network unavailable");
    if (url.endsWith("/asn.mmdb") && asnFailures-- > 0) return new Response(null, { status: 503 });
    const file = entries.find(({ name }) => url.endsWith(`/${name}`));
    if (!file) throw new Error("Unexpected URL");
    return new Response(new Uint8Array(await readFile(join("assets/iplocation", file.name))));
  });
  const cron = vi.fn((_schedule: string, _handler: () => Promise<void>, _options: object) => ({
    stop: vi.fn(),
  }));
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("Bun", { cron });
  try {
    const { startIpLocationUpdates, lookupIpLocation } = await import("../src/core/ip-location");
    startIpLocationUpdates();
    expect(await lookupIpLocation("8.8.8.8")).toMatchObject({
      country_code: "US",
      asnNumber: 15169,
    });
    expect(request).toHaveBeenCalledTimes(5);
    expect(sleep.mock.calls.flat()).toEqual([1000, 2000]);
    const [schedule, refresh, options] = cron.mock.calls[0];
    expect([schedule, options]).toEqual(["0 3 * * *", { tz: "UTC" }]);
    request.mockClear();
    await refresh();
    expect(request).toHaveBeenCalledTimes(1);
    sleep.mockClear();
    asnFailures = 20;
    entries[1].sha = "0".repeat(40);
    await refresh();
    expect(request).toHaveBeenCalledTimes(13);
    expect(sleep.mock.calls.flat()).toEqual(Array.from({ length: 10 }, (_, i) => 1000 * 2 ** i));
    expect((await lookupIpLocation("8.8.8.8")).asnNumber).toBe(15169);
    const cached = await readFile(join(settings.home, ".mikrotik-mcp", "iplocation", "asn.mmdb"));
    expect(cached.equals(await readFile("assets/iplocation/asn.mmdb"))).toBe(true);
  } finally {
    vi.unstubAllGlobals();
    await rm(settings.home, { recursive: true, force: true });
  }
});
