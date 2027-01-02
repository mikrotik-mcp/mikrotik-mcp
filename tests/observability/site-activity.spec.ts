import { expect, test } from "vite-plus/test";
import { dnsAnswers, proxyVisit, validSiteHost } from "../../src/observability/site-activity";
import { parseProxyLogRows } from "../../src/observability/site-activity-collector";

function response() {
  const q = [7, ...Buffer.from("example"), 3, ...Buffer.from("com"), 0];
  const dns = [
    0,
    1,
    0x81,
    0x80,
    0,
    1,
    0,
    1,
    0,
    0,
    0,
    0,
    ...q,
    0,
    1,
    0,
    1,
    0xc0,
    0x0c,
    0,
    1,
    0,
    1,
    0,
    0,
    0,
    60,
    0,
    4,
    93,
    184,
    215,
    14,
  ];
  const udp = [0, 53, 0x85, 0, 0, 8 + dns.length, 0, 0, ...dns];
  const ip = [0x45, 0, 0, 20 + udp.length, 0, 0, 0, 0, 64, 17, 0, 0, 10, 0, 0, 1, 10, 0, 0, 7];
  return Uint8Array.from([...Array.from({ length: 12 }, () => 0), 0x08, 0x00, ...ip, ...udp]);
}

test("DNS response attributes an A answer to its client only within TTL", () => {
  expect(dnsAnswers(response(), 1000)).toEqual([
    {
      client: "10.0.0.7",
      destination: "93.184.215.14",
      domain: "example.com",
      seen: 1000,
      expires: 61000,
    },
  ]);
  const query = response();
  query[14 + 20 + 8 + 2] = 1;
  expect(dnsAnswers(query, 1000)).toEqual([]);
  const truncated = response().subarray(0, 40);
  expect(dnsAnswers(truncated, 1000)).toEqual([]);
});

test("proxy parser keeps host only and rejects unsafe/malformed hosts", () => {
  expect(proxyVisit("from 10.10.6.3 CONNECT example.org:443 /secret?token=abc")).toEqual({
    client: "10.10.6.3",
    host: "example.org",
  });
  expect(proxyVisit("from 10.10.6.3 GET http://example.org/private?token=abc")).toEqual({
    client: "10.10.6.3",
    host: "example.org",
  });
  expect(proxyVisit("CONNECT example.org:443")).toBeNull();
  expect(proxyVisit("192.168.77.102 GET http://media.lab.test/  action=allow cache=MISS")).toEqual({
    client: "192.168.77.102",
    host: "media.lab.test",
  });
  expect(validSiteHost("bad..host")).toBeNull();
  expect(
    parseProxyLogRows(
      '[{".id":"*A","message":"from 10.10.6.3 CONNECT example.org:443 /secret"}]',
      "home",
    )[0].id,
  ).not.toContain("secret");
});
test("VLAN and IPv6 frames retain the public DNS record without attributing unrelated addresses", () => {
  const frame = response();
  const tagged = Uint8Array.from([...frame.slice(0, 12), 0x81, 0, 0, 42, ...frame.slice(12)]);
  expect(dnsAnswers(tagged, 1)).toEqual(dnsAnswers(frame, 1));
  const header = new Uint8Array(54);
  header.set([0x86, 0xdd, 0x60], 12);
  header[20] = 17;
  header[53] = 1;
  const udp = frame.slice(34, -4);
  udp[5]! += 12;
  udp[udp.length - 9] = 28;
  udp[udp.length - 1] = 16;
  const data = Uint8Array.from([
    ...header,
    ...udp,
    ...Buffer.from("26064700470000000000000000001111", "hex"),
  ]);
  expect(dnsAnswers(data, 1)).toMatchObject([{ domain: "example.com" }]);
  data[20] = 6;
  expect(dnsAnswers(data, 1)).toEqual([]);
  expect(dnsAnswers(data.slice(0, 42), 1)).toEqual([]);
});
test("ignores incomplete names, malformed answer lengths, wrong transports and unusable hosts", () => {
  const frame = response();
  for (let n = 0; n < frame.length; n++) expect(dnsAnswers(frame.slice(0, n), 1)).toEqual([]);
  for (const [offset, value] of [
    [12, 1],
    [23, 6],
    [20, 1],
    [35, 54],
    [54, 64],
    [54, 59],
    [55, 36],
    [72, 255],
    [74, 15],
    [76, 2],
    [80, 0],
    [83, 10],
  ] as const) {
    const malformed = response();
    malformed[offset] = value;
    expect(dnsAnswers(malformed, 1), String(offset)).toEqual([]);
  }
  for (const host of ["127.0.0.1", "a".repeat(256), "#bad!"])
    expect(validSiteHost(host)).toBeNull();
  expect(proxyVisit("from 10.10.6.3 CONNECT 127.0.0.1:443 /foo")).toBeNull();
});
