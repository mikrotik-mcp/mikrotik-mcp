import { EventEmitter } from "node:events";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import {
  cliToApiSentence,
  parseSentence,
  encodeSentence,
  encodeWordLength,
  decodeWords,
  MikroTikApiClient,
} from "../src/api/client";
const connect = vi.hoisted(() => vi.fn());
vi.mock("node:net", () => ({ default: { connect } }));
vi.mock("node:tls", () => ({ default: { connect } }));
const options = { host: "edge.invalid", username: "tester" };
const socket = Object.assign(new EventEmitter(), {
  write: vi.fn(),
  destroy: vi.fn(),
  setTimeout: vi.fn(),
});
const reply = (...rows: string[][]) => socket.emit("data", Buffer.concat(rows.map(encodeSentence)));
beforeEach(() => {
  socket.removeAllListeners();
  vi.clearAllMocks();
  connect.mockImplementation(({ port }: { port: number }) => {
    queueMicrotask(() => socket.emit(port === 8729 ? "secureConnect" : "connect"));
    return socket;
  });
  socket.write.mockImplementation(() => reply(["!done"]));
});
test.each([
  [0x4000, 3],
  [0x200000, 4],
  [0x10000000, 5],
])("fragmented length %d keeps the entire incomplete word", (n, bytes) => {
  const header = encodeWordLength(n);
  expect(header.length).toBe(bytes);
  for (let i = 1; i <= bytes; i++) {
    const part = header.subarray(0, i);
    expect(decodeWords(part)).toEqual({ words: [], remaining: part });
  }
});
test("CLI flags and quoted words translate without treating regex or malformed input as selectors", () => {
  expect(
    cliToApiSentence(
      '/ip  route print detail terse show-ids without-paging count-only where comment="a \\"test\\""',
    ),
  ).toEqual(["/ip/route/print", "=count-only=", '?comment=a "test"']);
  expect(cliToApiSentence("/ip route add gateway=wan")).toEqual(["/ip/route/add", "=gateway=wan"]);
  expect(cliToApiSentence("/ip route where name=wan")).toEqual(["/ip/route", "?name=wan"]);
  for (const c of [
    "/name=value",
    '/ip route print comment="oops',
    "/ip route print where comment~foo",
  ])
    expect(cliToApiSentence(c)).toBeNull();
  expect(parseSentence(["!re", "bad", "=broken", "=value=good"])).toMatchObject({
    attributes: { value: "good" },
  });
  expect(parseSentence([]).type).toBe("");
});
test.each([true, false])(
  "login and queued multiline responses on the default port (TLS=%s)",
  async (tls) => {
    const client = new MikroTikApiClient({ ...options, tls, rejectUnauthorized: true });
    expect(await client.connect()).toBe(true);
    expect(connect).toHaveBeenCalledWith(
      expect.objectContaining(tls ? { port: 8729, rejectUnauthorized: true } : { port: 8728 }),
    );
    socket.write.mockImplementationOnce(() =>
      reply(["!re", "=name=hello world"], ["!re", "=name=second"], ["!done"]),
    );
    expect(await client.run("/interface print")).toContain('name="hello world"');
    socket.write.mockImplementationOnce(() => reply(["!done", "=ret=42"]));
    expect(await client.run("/interface print count-only")).toBe("42");
    expect(await client.run("/interface print")).toBe("");
    socket.write.mockImplementationOnce(() => reply(["!trap", "=message=denied"], ["!done"]));
    expect(await client.run("/interface print")).toBe("failure: denied");
    socket.write.mockImplementationOnce(() => reply(["!fatal"]));
    expect(await client.run("/interface print")).toBe("failure: RouterOS API error");
    await expect(client.run(":put 1")).rejects.toThrow("not supported");
    client.disconnect();
    await expect(client.sendSentence(["/login"])).rejects.toThrow("not connected");
  },
);
test.each([
  [["!fatal"], "rejected"],
  [["!trap", "=message=denied"], "denied"],
] as const)("login failure closes the transport (%#)", async (row, message) => {
  socket.write.mockImplementationOnce(() => reply([...row], ["!done"]));
  const client = new MikroTikApiClient({ ...options, tls: true });
  expect(await client.connect()).toBe(false);
  expect(client.lastError).toContain(message);
  expect(socket.destroy).toHaveBeenCalled();
});
test("a missing sentence times out without accepting a partial reply", async () => {
  socket.write.mockImplementationOnce(() => socket.emit("data", Buffer.from([10, 1])));
  const client = new MikroTikApiClient({ ...options, timeoutMs: 10 });
  expect(await client.connect()).toBe(false);
  expect(client.lastError).toMatch(/timed out/i);
});
