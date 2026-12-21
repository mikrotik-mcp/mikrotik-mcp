import { test, vi, expect, afterEach } from "vite-plus/test";

const state = vi.hoisted(() => ({ read: vi.fn(), sysctl: vi.fn() }));
vi.mock("node:os", () => ({
  availableParallelism: () => 8,
  cpus: () => [],
  freemem: () => 4096,
  loadavg: () => [1],
  totalmem: () => 65536,
}));
vi.mock("node:fs", () => ({ readFileSync: state.read }));
vi.mock("bun:ffi", () => ({ dlopen: () => ({ symbols: { sysctlbyname: state.sysctl } }) }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.resetAllMocks();
});
test.each([true, false])(
  "Linux memory sampling caps available memory by cgroup limits=%s",
  async (bounded) => {
    vi.stubGlobal("process", Object.create(process, { platform: { value: "linux" } }));
    const files: Record<string, string> = {
      "/proc/meminfo": "MemAvailable: 32 kB",
      "/sys/fs/cgroup/memory.max": "30000",
      "/sys/fs/cgroup/memory.current": "20000",
      "/sys/fs/cgroup/cpu.max": "250000 100000",
    };
    state.read.mockImplementation((path: string) => {
      if (!bounded) throw new Error("not mounted");
      return files[path];
    });
    const { sampleHost } = await import("../src/embeddings/capacity");
    expect(sampleHost()).toMatchObject(
      bounded
        ? { cores: 2, total: 30000, available: 10000 }
        : { cores: 8, total: 65536, available: 4096 },
    );
  },
);
test.each([1, 2])(
  "Darwin cache pages contribute only at normal pressure (%i)",
  async (pressure) => {
    vi.stubGlobal(
      "process",
      Object.create(process, {
        platform: { value: "darwin" },
        versions: { value: { ...process.versions, bun: "1.3.0" } },
      }),
    );
    state.sysctl.mockImplementation((key: Buffer, value: BigUint64Array) => {
      value[0] = key.toString().startsWith("hw.")
        ? 4096n
        : key.toString().includes("pressure")
          ? BigInt(pressure)
          : 10n;
      return 0;
    });
    const { sampleHost } = await import("../src/embeddings/capacity");
    await vi.waitFor(() => expect(state.sysctl).toHaveBeenCalled());
    expect(sampleHost().available).toBe(pressure === 1 ? 4096 + 26624 : 4096);
  },
);
