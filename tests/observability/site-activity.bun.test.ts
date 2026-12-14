/// <reference types="bun" />
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSiteActivityStore } from "../../src/observability/site-activity";
import { siteActivityRoutes } from "../../src/observability/site-activity-routes";

test("site activity persists only exact client DNS matches and proxy hosts", async () => {
  const store = await openSiteActivityStore(":memory:");
  const now = Date.now();
  store.answer("10.0.0.2", "93.184.215.14", "example.com", now + 60000, now);
  store.identify([
    {
      client: "10.0.0.2",
      kind: "wifi",
      owner: "Living room phone",
      device: "home",
      mac: "AA:BB:CC:DD:EE:FF",
      observed: now,
    },
  ]);
  store.flows([
    {
      start: now + 1000,
      end: now + 2000,
      src: "10.0.0.2",
      dst: "93.184.215.14",
      srcPort: 50000,
      dstPort: 443,
      protocol: 6,
      bytes: 100,
      packets: 1,
      version: 9,
    },
    {
      start: now + 1000,
      end: now + 2000,
      src: "10.0.0.3",
      dst: "93.184.215.14",
      srcPort: 50001,
      dstPort: 443,
      protocol: 6,
      bytes: 200,
      packets: 1,
      version: 9,
    },
  ]);
  store.proxy("unique", "10.0.0.4", "example.org", now);
  store.proxy("unique", "10.0.0.4", "example.org", now);
  const filters = { from: now, to: now + 3000, client: "", search: "", kind: "", owner: "" };
  const rows = store.visits(filters, 0);
  expect(rows).toHaveLength(3);
  expect(rows.find((r) => r.client === "10.0.0.2")?.domain).toBe("example.com");
  expect(rows.find((r) => r.client === "10.0.0.2")?.owner).toBe("Living room phone");
  expect(store.summary({ ...filters, kind: "wifi" }).observations).toBe(1);
  expect(store.visits({ ...filters, owner: "Living room phone" }, 0)).toHaveLength(1);
  expect(store.visits({ ...filters, kind: "openvpn" }, 0)).toHaveLength(0);
  expect(store.summary({ ...filters, owner: "Living room phone" }).groups).toEqual([
    { label: "example.com", observations: 1, bytes: 100 },
  ]);
  expect(store.identities(now, now + 3000)[0]?.owner).toBe("Living room phone");
  expect(rows.find((r) => r.client === "10.0.0.3")?.domain).toBeNull();
  expect(rows.find((r) => r.client === "10.0.0.4")?.connections).toBe(1);
  store.flows([
    {
      start: now + 60_000_000,
      end: now + 60_000_100,
      src: "10.0.0.5",
      dst: "93.184.215.14",
      srcPort: 50002,
      dstPort: 443,
      protocol: 6,
      bytes: 1,
      packets: 1,
      version: 10,
    },
  ]);
  store.prune(now);
  expect(store.visits({ ...filters, to: now + 70_000_000, client: "10.0.0.5" }, 0)).toEqual([]);
  store.close();
});

test("collection policy gates new rows by identity and expiry without hiding history", async () => {
  const store = await openSiteActivityStore(":memory:");
  const now = Date.now();
  const flow = (client: string, start: number) => ({
    start,
    end: start + 1000,
    src: client,
    dst: "93.184.215.14",
    srcPort: 50000,
    dstPort: 443,
    protocol: 6,
    bytes: 100,
    packets: 1,
    version: 9,
  });
  const filters = {
    from: now - 1000,
    to: now + 10_000,
    client: "",
    search: "",
    kind: "",
    owner: "",
  };
  store.flows([flow("10.0.0.2", now)]);
  store.identify([
    {
      client: "10.0.0.2",
      kind: "wifi",
      owner: "Allowed phone",
      device: "home",
      mac: "AA",
      observed: now,
    },
    {
      client: "10.0.0.3",
      kind: "wifi",
      owner: "Other phone",
      device: "home",
      mac: "BB",
      observed: now,
    },
  ]);
  store.setPolicy({ enabled: true, owners: ["Allowed phone"], until: now + 5000 });
  store.flows([
    flow("10.0.0.2", now + 1000),
    flow("10.0.0.3", now + 1000),
    flow("10.0.0.4", now + 1000),
  ]);
  expect(store.summary(filters).observations).toBe(2);
  store.flows([flow("10.0.0.2", now + 6000)]);
  expect(store.summary(filters).observations).toBe(2);
  store.setPolicy({ enabled: false, owners: [], until: null });
  store.proxy("p1", "10.0.0.2", "example.org", now + 2000);
  expect(store.visits(filters, 0)).toHaveLength(1);
  expect(store.policy()).toEqual({ enabled: false, owners: [], until: null });
  store.close();
});

test("policy endpoint validates and returns collection settings", async () => {
  const store = await openSiteActivityStore(":memory:");
  const url = new URL("http://localhost/api/site-activity/policy");
  const invalid = await siteActivityRoutes(
    new Request(url, {
      method: "PUT",
      body: JSON.stringify({ enabled: true, owners: ["User"], until: 0 }),
    }),
    url,
    store,
  );
  expect(invalid?.status).toBe(400);
  const saved = await siteActivityRoutes(
    new Request(url, {
      method: "PUT",
      body: JSON.stringify({ enabled: false, owners: ["User"], until: null }),
    }),
    url,
    store,
  );
  expect(saved?.status).toBe(200);
  expect(await saved?.json()).toEqual({ enabled: false, owners: ["User"], until: null });
  expect(await (await siteActivityRoutes(new Request(url), url, store))?.json()).toEqual({
    enabled: false,
    owners: ["User"],
    until: null,
  });
  store.close();
});

test("collection policy survives reopening the local database", async () => {
  const dir = mkdtempSync(join(tmpdir(), "site-policy-"));
  try {
    const path = join(dir, "activity.db");
    const first = await openSiteActivityStore(path);
    first.setPolicy({ device: "home", enabled: false, owners: ["VPN user"], until: null });
    first.close();
    const reopened = await openSiteActivityStore(path);
    expect(reopened.policy()).toEqual({
      device: "home",
      enabled: false,
      owners: ["VPN user"],
      until: null,
    });
    reopened.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("overlapping client addresses remain separate after changing the recording router", async () => {
  const store = await openSiteActivityStore(":memory:");
  const now = Date.now();
  for (const device of ["office", "home"]) {
    store.setPolicy({ device, enabled: true, owners: [], until: null });
    store.proxyDestination("10.0.0.2", "1.1.1.1", now, 100);
  }
  const visits = store.visits(
    { from: now, to: now + 1, client: "", kind: "", owner: "", search: "" },
    0,
  );
  expect(visits.map((row) => row.device).sort()).toEqual(["home", "office"]);
  store.close();
});

test("site activity reports local city and ASN for destination and client IPs", async () => {
  const store = await openSiteActivityStore(":memory:");
  try {
    const now = Date.now();
    store.proxyDestination("10.0.0.2", "8.8.8.8", now, 10);
    store.proxyDestination("8.8.8.8", "8.8.8.8", now, 20);
    const url = new URL(`http://localhost/api/site-activity?from=${now - 1000}&to=${now + 1}`);
    const response = await siteActivityRoutes(new Request(url), url, store);
    expect((await response?.json()).locations).toEqual({
      "10.0.0.2": { public: false },
      "8.8.8.8": {
        public: true,
        code: "US",
        country: "United States",
        city: expect.any(String),
        // The bundled and refreshed ASN datasets differ in their operator prefix.
        organization: expect.stringMatching(/^(?:GOOGLE - )?Google LLC$/),
      },
    });
  } finally {
    store.close();
  }
});

test("selected router VPN samples retain the peer and deduplicate repeated destinations", async () => {
  const store = await openSiteActivityStore(":memory:");
  try {
    const at = Date.now();
    store.setPolicy({ enabled: true, device: "home", owners: ["Phone"], until: null });
    for (const kind of ["openvpn", "wireguard"]) {
      const client = kind === "openvpn" ? "10.0.0.2" : "10.1.0.2";
      store.identify([{ client, owner: "Phone", device: "home", kind, mac: "", observed: at }]);
      for (let i = 0; i < 2; i++)
        store.sampleDestination(client, "1.1.1.1", at, 0, "home", "vpn-sample");
      const visits = store.visits(
        { from: at - 1, to: at + 1, client, owner: "Phone", kind, search: "" },
        0,
      );
      expect(visits).toHaveLength(1);
      expect(visits[0]).toMatchObject({
        router: "home",
        kind,
        source: "vpn-sample",
        bytes: 0,
        connections: 1,
      });
    }
  } finally {
    store.close();
  }
});

test("proxy evidence preserves router-specific client identity and leaves unmatched clients unknown", async () => {
  const store = await openSiteActivityStore(":memory:");
  try {
    const at = Date.now();
    const client = "10.0.0.7";
    store.identify(
      ["home", "office"].map((device) => ({
        client,
        device,
        owner: device === "home" ? "Phone" : "Laptop",
        mac: "",
        kind: device === "home" ? "wifi" : "lan",
        observed: at,
      })),
    );
    store.proxy("one", client, "example.org", at, "home");
    store.proxy("two", "10.0.0.8", "example.org", at, "home");
    const filters = { from: at, to: at + 1, client: "", owner: "", kind: "proxy", search: "" };
    const visits = store.visits(filters, 0);
    expect(visits.find((row) => row.client === client)).toMatchObject({
      kind: "wifi",
      owner: "Phone",
      source: "proxy",
    });
    expect(visits.find((row) => row.client !== client)).toMatchObject({
      kind: "unknown",
      owner: "",
      source: "proxy",
    });
  } finally {
    store.close();
  }
});

test("address-list endpoint pairs intersect by router before aggregation and pagination", async () => {
  const store = await openSiteActivityStore(":memory:");
  try {
    const at = Date.now();
    for (const router of ["home", "office"])
      for (const client of ["10.0.0.2", "10.0.0.3"])
        for (const destination of ["1.1.1.1", "8.8.8.8"])
          store.proxyDestination(client, destination, at, 100, router);
    const filters = {
      from: at,
      to: at + 1,
      client: "",
      search: "",
      owner: "",
      kind: "",
      sourceMatches: [
        ["home", "10.0.0.2"],
        ["home", "10.0.0.3"],
      ] as [string, string][],
      destinationMatches: [
        ["home", "1.1.1.1"],
        ["office", "8.8.8.8"],
      ] as [string, string][],
    };
    expect(store.summary(filters)).toMatchObject({ observations: 2, destinations: 1, clients: 2 });
    const rows = store.visits(filters, 1, 1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ router: "home", destination: "1.1.1.1" });
    expect(store.summary({ ...filters, sourceMatches: [] }).observations).toBe(0);
  } finally {
    store.close();
  }
});

test("site activity stream notifies clients after a stored observation", async () => {
  const store = await openSiteActivityStore(":memory:");
  const url = new URL("http://localhost/api/site-activity/live");
  const response = await siteActivityRoutes(new Request(url), url, store);
  const reader = response!.body!.getReader();
  try {
    expect(response!.headers.get("content-type")).toContain("text/event-stream");
    await reader.read();
    store.proxy("live-1", "10.0.0.2", "example.org", Date.now(), "home");
    const result = await reader.read();
    expect(new TextDecoder().decode(result.value)).toContain("data: changed");
  } finally {
    await reader.cancel();
    store.close();
  }
});
