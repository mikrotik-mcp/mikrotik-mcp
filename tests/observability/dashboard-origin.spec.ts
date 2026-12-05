import { expect, test } from "vite-plus/test";
import { localDashboardOriginAllowed } from "../../src/observability/dashboard-origin";

test("the unauthenticated loopback dashboard accepts its local authority and browser origin", () => {
  function allowed(host: string, origin?: string, bind = "127.0.0.1") {
    const url = new URL(`http://${host}/api/stream`);
    return localDashboardOriginAllowed(
      new Request(url, { headers: origin ? { origin } : {} }),
      url,
      bind,
    );
  }
  expect(allowed("localhost:9091", "http://localhost:9091")).toBe(true);
  expect(allowed("[::1]:9091", undefined, "::1")).toBe(true);
  expect(allowed("rebound.example.test", "http://rebound.example.test")).toBe(false);
  expect(allowed("127.0.0.1:9091", "http://unrelated.example.test")).toBe(false);
  expect(allowed("localhost:9091", "null")).toBe(false);
});
