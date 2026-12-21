import { test, expect, vi } from "vite-plus/test";
import { detectWifiPath, fetchCapsmanState } from "../src/utils/wifi-query";
const fake = vi.hoisted(() => ({
  safe: vi.fn(),
  fetchKv: vi.fn(async () => ({})),
  fetchRows: vi.fn(async () => []),
}));
vi.mock("../src/utils/safe-exec", () => fake);
const ctx = { device: "lab", info: () => {}, error: () => {} };
test.each([
  ["/interface wifi", true, "/interface wifi"],
  ["/interface wifiwave2", false, "/interface wifiwave2"],
  ["/interface wireless", true, "/caps-man"],
  ["/interface wireless", false, "/interface wireless"],
  ["", true, "/caps-man"],
  ["", false, null],
] as const)(
  "selects the installed radio family %s with controller %s",
  async (root, manager, path) => {
    vi.clearAllMocks();
    fake.safe.mockImplementation(async (c: string) =>
      c.startsWith("/caps-man")
        ? manager
          ? "enabled: yes"
          : ""
        : root && c === `${root} print count-only`
          ? "0"
          : "",
    );
    expect(await detectWifiPath(ctx)).toBe(path);
    const state = await fetchCapsmanState(ctx);
    expect(state.radios).toEqual([]);
    if (!path) expect(fake.fetchRows).not.toHaveBeenCalled();
    else {
      expect(state.path).toBe(path);
      expect(fake.fetchRows).toHaveBeenCalledWith(`${path} registration-table print detail`, ctx);
    }
  },
);
