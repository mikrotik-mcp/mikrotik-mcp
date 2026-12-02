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
  let pauseCity = false;
  let resumeCity!: () => void;
  const resumed = new Promise<void>((resolve) => {
    resumeCity = resolve;
  });
  const request = vi.fn(async (url: string) => {
    if (url.startsWith("https://api.github.com/")) return Response.json(entries);
    if (url.endsWith("/city.mmdb") && cityFailures-- > 0) throw new Error("network unavailable");
    if (url.endsWith("/asn.mmdb") && asnFailures-- > 0) return new Response(null, { status: 503 });
    const file = entries.find(({ name }) => url.endsWith(`/${name}`));
    if (!file) throw new Error("Unexpected URL");
    const bytes = new Uint8Array(await readFile(join("assets/iplocation", file.name)));
    if (pauseCity && file.name === "city.mmdb") {
      return new Response(
        new ReadableStream({
          async start(controller) {
            controller.enqueue(bytes.subarray(0, 1024));
            await resumed;
            controller.enqueue(bytes.subarray(1024));
            controller.enqueue(new Uint8Array([0]));
            controller.close();
          },
        }),
      );
    }
    return new Response(bytes);
  });
  const cron = vi.fn((_schedule: string, _handler: () => Promise<void>, _options: object) => ({
    stop: vi.fn(),
  }));
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("Bun", {
    cron: Object.assign(cron, { parse: () => new Date("2026-12-02T09:00:00Z") }),
  });
  try {
    const {
      startIpLocationUpdates,
      lookupIpLocation,
      updateIpDatabases,
      saveIpUpdateSettings,
      ipUpdateStatus,
    } = await import("../src/core/ip-location");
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
    expect(ipUpdateStatus().files.city.phase).toBe("Current");
    request.mockClear();
    await updateIpDatabases("asn");
    expect(request).toHaveBeenCalledTimes(1);
    request.mockClear();
    pauseCity = true;
    const revised = Buffer.concat([
      await readFile(join("assets/iplocation", "city.mmdb")),
      Buffer.alloc(1),
    ]);
    entries[0].size = revised.length;
    entries[0].sha = createHash("sha1")
      .update(`blob ${revised.length}\0`)
      .update(revised)
      .digest("hex");
    const forced = updateIpDatabases("city");
    expect(ipUpdateStatus().running).toBe(true);
    expect(updateIpDatabases("city")).toBe(forced);
    try {
      await vi.waitFor(() =>
        expect(ipUpdateStatus().files.city).toMatchObject({
          phase: "Downloading",
          received: 1024,
          total: entries[0].size,
        }),
      );
      expect(ipUpdateStatus().files.city.bytesPerSecond).toBeGreaterThan(0);
      expect(ipUpdateStatus().files.city.finishesAt).toBeGreaterThan(Date.now());
    } finally {
      resumeCity();
    }
    await forced;
    expect(request).toHaveBeenCalledTimes(2);
    expect(ipUpdateStatus().files.city).toMatchObject({
      phase: "Updated",
      received: entries[0].size,
      total: entries[0].size,
    });
    const next = {
      ...ipUpdateStatus().settings,
      startup: false,
      dailyTime: "22:15",
      timeZone: "Asia/Dubai",
    };
    saveIpUpdateSettings(next);
    expect(cron.mock.calls.at(-1)?.[0]).toBe("15 22 * * *");
    expect(cron.mock.calls.at(-1)?.[2]).toEqual({ tz: "Asia/Dubai" });
    expect(
      JSON.parse(
        await readFile(join(settings.home, ".mikrotik-mcp", "iplocation", "updates.json"), "utf8"),
      ),
    ).toEqual(next);
    expect(() => saveIpUpdateSettings({ ...next, dailyTime: "25:99" })).toThrow();
    request.mockClear();
    sleep.mockClear();
    asnFailures = 20;
    entries[1].sha = "0".repeat(40);
    await refresh();
    expect(request).toHaveBeenCalledTimes(12);
    expect(ipUpdateStatus().files.asn.phase).toBe("Failed");
    expect(sleep.mock.calls.flat()).toEqual(Array.from({ length: 10 }, (_, i) => 1000 * 2 ** i));
    expect((await lookupIpLocation("8.8.8.8")).asnNumber).toBe(15169);
    const cached = await readFile(join(settings.home, ".mikrotik-mcp", "iplocation", "asn.mmdb"));
    expect(cached.equals(await readFile("assets/iplocation/asn.mmdb"))).toBe(true);
  } finally {
    vi.unstubAllGlobals();
    await rm(settings.home, { recursive: true, force: true });
  }
});
