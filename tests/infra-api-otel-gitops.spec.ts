import { describe, expect, it, afterEach } from "vite-plus/test";
import net from "node:net";
import {
  encodeWordLength,
  encodeSentence,
  decodeWords,
  parseSentence,
  cliToApiSentence,
  formatApiRecords,
  MikroTikApiClient,
} from "../src/api/client";
import {
  configureOtel,
  isOtelEnabled,
  recordOtelSpan,
  buildOtlpPayload,
  flushOtelSpans,
  pendingOtelSpanCount,
} from "../src/observability/otel";
import {
  configureGitMirror,
  setGitRunner,
  listGitMirrorHistory,
  diffGitMirror,
  showGitMirrorFile,
} from "../src/snapshots/git-mirror";
import { configSnapshotTools } from "../src/tools/config-snapshot";
import { createContext } from "../src/core/context";

describe("Native RouterOS API/API-SSL, OpenTelemetry OTLP, and GitOps history tools", () => {
  afterEach(() => {
    configureOtel(null);
    configureGitMirror(undefined);
    setGitRunner(undefined);
  });

  describe("worst-case & corner-case scenarios", () => {
    it("rejects negative word lengths, invalid API length bytes, and scripting syntax in CLI translation", () => {
      expect(() => encodeWordLength(-1)).toThrow("Invalid negative word length");
      expect(() => decodeWords(Buffer.from([0xf8, 0x01]))).toThrow(
        "Invalid RouterOS API length byte",
      );

      // Incomplete multi-byte length / payload stays in `remaining` without crashing
      const partial = Buffer.from([0x80]); // 2-byte length truncated
      const dec = decodeWords(partial);
      expect(dec.words).toEqual([]);
      expect(dec.remaining.length).toBe(1);

      // Scripting / injection syntax returns null so connector falls back to SSH
      expect(cliToApiSentence("/ip address print; /system reboot")).toBeNull();
      expect(cliToApiSentence("/ip address set [find comment=test] disabled=yes")).toBeNull();
      expect(cliToApiSentence("/ip address print where address~10.0")).toBeNull();
      expect(cliToApiSentence('"/unclosed')).toBeNull();
      expect(cliToApiSentence("not-a-command")).toBeNull();
    });

    it("handles unreachable RouterOS API server and rejects bad Git refs (flag injection)", async () => {
      const client = new MikroTikApiClient({
        host: "127.0.0.1",
        port: 1,
        username: "admin",
        password: "secret",
        timeoutMs: 300,
      });
      expect(await client.connect()).toBe(false);
      expect(client.lastError).toBeTruthy();

      // Git ref injection attempts must be blocked before calling git
      const cfg = { dir: "/tmp/nonexistent-git-mirror" };
      await expect(diffGitMirror(cfg, "home", "--exec=evil", "HEAD")).rejects.toThrow(
        "Invalid Git",
      );
      await expect(showGitMirrorFile(cfg, "home", "HEAD;rm -rf /")).rejects.toThrow("Invalid Git");

      // GitOps MCP tools return friendly message when mirror is unconfigured
      const histTool = configSnapshotTools.find((t) => t.name === "list_git_config_history")!;
      const msg = await histTool.handler({ limit: 10 }, createContext());
      const msgText = typeof msg === "string" ? msg : msg.text;
      expect(msgText).toContain("Git mirror is not configured");
    });

    it("is a zero-cost no-op when OpenTelemetry is disabled and tolerates OTLP export errors", async () => {
      configureOtel(null);
      expect(isOtelEnabled()).toBe(false);
      expect(recordOtelSpan({ name: "noop", startMs: 1000, endMs: 1050 })).toBeNull();
      expect(await flushOtelSpans()).toBe(0);

      // Export network failure never throws
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async () => {
        throw new Error("ECONNREFUSED");
      }) as unknown as typeof fetch;
      try {
        configureOtel({ endpoint: "http://127.0.0.1:4318", batchSize: 100 });
        recordOtelSpan({
          name: "mcp.tool.fail",
          startMs: 1000,
          endMs: 1020,
          isError: true,
          errorMessage: "boom",
        });
        expect(await flushOtelSpans()).toBe(0);
      } finally {
        globalThis.fetch = origFetch;
      }
    });
  });

  describe("happy scenarios", () => {
    it("encodes and decodes 1/2/3-byte RouterOS API words and sentences", () => {
      for (const len of [0, 1, 127, 128, 16383, 16384]) {
        const payload = "a".repeat(len);
        const encoded = encodeSentence([payload]);
        const { words, remaining } = decodeWords(encoded);
        expect(remaining.length).toBe(0);
        expect(words).toEqual([payload, ""]);
      }

      const parsed = parseSentence([
        "!re",
        "=.id=*1",
        "=address=192.168.88.1/24",
        "=interface=bridge",
      ]);
      expect(parsed.type).toBe("!re");
      expect(parsed.attributes).toEqual({
        ".id": "*1",
        address: "192.168.88.1/24",
        interface: "bridge",
      });
      expect(formatApiRecords([parsed])).toBe("0 .id=*1 address=192.168.88.1/24 interface=bridge");

      expect(
        cliToApiSentence('/ip address print where interface=ether1 comment="WAN link"'),
      ).toEqual(["/ip/address/print", "?interface=ether1", "?comment=WAN link"]);
    });

    it("rejects a legacy challenge without sending a second login", async () => {
      const requests: string[] = [];
      const server = net.createServer((socket) => {
        let pending: Buffer = Buffer.alloc(0);
        socket.on("data", (chunk: Buffer) => {
          const { words, remaining } = decodeWords(Buffer.concat([pending, chunk]));
          pending = remaining;
          requests.push(...words);
          if (words.includes(""))
            socket.write(encodeSentence(["!done", "=ret=0123456789abcdef0123456789abcdef"]));
        });
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const client = new MikroTikApiClient({
        host: "127.0.0.1",
        port: (server.address() as net.AddressInfo).port,
        username: "admin",
        password: "fixture",
      });
      try {
        expect(await client.connect()).toBe(false);
        expect(client.lastError).toContain("6.43");
        expect(requests.filter((word) => word === "/login")).toHaveLength(1);
        expect(requests.some((word) => word.startsWith("=response="))).toBe(false);
      } finally {
        client.disconnect();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it("authenticates and executes a command against a mock TCP RouterOS API server", async () => {
      const server = net.createServer((sock) => {
        let buf: Buffer = Buffer.alloc(0);
        let wordsAcc: string[] = [];
        sock.on("data", (chunk: Buffer) => {
          buf = Buffer.concat([buf, chunk]);
          const { words, remaining } = decodeWords(buf);
          buf = remaining;
          for (const w of words) {
            if (w === "") {
              const cmd = wordsAcc[0];
              wordsAcc = [];
              if (cmd === "/login") {
                sock.write(encodeSentence(["!done"]));
              } else if (cmd === "/system/identity/print") {
                sock.write(encodeSentence(["!re", "=name=home-ax3"]));
                sock.write(encodeSentence(["!done"]));
              }
            } else {
              wordsAcc.push(w);
            }
          }
        });
      });

      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const port = (server.address() as net.AddressInfo).port;

      try {
        const client = new MikroTikApiClient({
          host: "127.0.0.1",
          port,
          username: "admin",
          password: "pw",
        });
        expect(await client.connect()).toBe(true);
        const out = await client.run("/system identity print");
        expect(out).toContain("name=home-ax3");
        client.disconnect();
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it("batches and exports OTLP JSON traces and reads GitOps history/diff/revision", async () => {
      let exportedBody: Record<string, unknown> | null = null;
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
        const bodyStr = typeof init?.body === "string" ? init.body : "{}";
        exportedBody = JSON.parse(bodyStr) as Record<string, unknown>;
        return new Response("{}", { status: 200 });
      }) as unknown as typeof fetch;

      try {
        configureOtel({
          endpoint: "http://otel.local:4318",
          serviceName: "mikrotik-mcp-test",
          batchSize: 10,
        });
        const span = recordOtelSpan({
          name: "mcp.tool.list_interfaces",
          startMs: 1_700_000_000_000,
          endMs: 1_700_000_000_050,
          attributes: { "mikrotik.device": "home-ax3", "mcp.tool.risk": "READ" },
        });
        expect(span).not.toBeNull();
        expect(pendingOtelSpanCount()).toBe(1);
        const payload = buildOtlpPayload([span!], "mikrotik-mcp-test");
        expect(payload.resourceSpans[0].scopeSpans[0].spans[0].name).toBe(
          "mcp.tool.list_interfaces",
        );

        expect(await flushOtelSpans()).toBe(1);
        expect(exportedBody).not.toBeNull();
      } finally {
        globalThis.fetch = origFetch;
      }

      // Mock git runner for GitOps history/diff/show
      setGitRunner(async (args) => {
        if (args[0] === "log")
          return "abcdef1234567890\x1F2026-12-09T12:00:00Z\x1Fhome: pre-change\n";
        if (args[0] === "diff") return "--- a/home.rsc\n+++ b/home.rsc\n@@ -1 +1 @@\n-old\n+new\n";
        if (args[0] === "show") return "/system identity set name=home\n";
        return "";
      });
      configureGitMirror({ dir: "/tmp/mock-gitops" });

      const hist = await listGitMirrorHistory({ dir: "/tmp/mock-gitops" }, "home", 5);
      expect(hist).toEqual([
        { sha: "abcdef1234567890", date: "2026-12-09T12:00:00Z", subject: "home: pre-change" },
      ]);

      const diff = await diffGitMirror({ dir: "/tmp/mock-gitops" }, "home", "HEAD~1", "HEAD");
      expect(diff).toContain("+new");

      const rev = await showGitMirrorFile({ dir: "/tmp/mock-gitops" }, "home", "HEAD");
      expect(rev).toContain("/system identity");
    });
  });
});
