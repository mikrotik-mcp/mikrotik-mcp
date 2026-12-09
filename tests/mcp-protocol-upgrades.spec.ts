import { describe, expect, it, vi, beforeEach, afterEach } from "vite-plus/test";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { defineTool, READ, DESTRUCTIVE } from "../src/core/registry";
import {
  LIVE_RESOURCE_URIS,
  registerLiveResources,
  notifyResourceUpdated,
  getSubscribedResources,
  clearResourceSubscriptions,
} from "../src/core/live-resources";
import { getConfig, setConfig } from "../src/core/runtime";
import { createServer } from "../src/server";

describe("MCP protocol upgrades: progress, elicitation, and live resource subscriptions", () => {
  const originalConfig = structuredClone(getConfig());

  beforeEach(() => {
    setConfig(structuredClone(originalConfig));
  });

  afterEach(() => {
    setConfig(structuredClone(originalConfig));
    vi.restoreAllMocks();
  });

  describe("worst-case & corner-case handling", () => {
    it("swallows progress notification failures and no-ops without progressToken", async () => {
      const server = new McpServer({ name: "test", version: "1.0.0" });
      const tool = defineTool({
        name: "test_progress_tool",
        title: "Test Progress",
        description: "Emits progress",
        annotations: READ,
        noDevice: true,
        async handler(_args, ctx) {
          ctx.reportProgress?.(50, 100, "Halfway");
          return "done";
        },
      });
      tool.register(server, { appViews: false });

      // Access registered handler via low-level request handler map
      const sendNotification = vi.fn().mockRejectedValue(new Error("transport closed"));
      const low = server.server as unknown as {
        _requestHandlers: Map<string, (req: unknown, extra: unknown) => Promise<unknown>>;
      };
      const callHandler = low._requestHandlers.get("tools/call")!;

      // Without progressToken: sendNotification must never be called
      const r1 = (await callHandler(
        { method: "tools/call", params: { name: "test_progress_tool", arguments: {} } },
        { sendNotification },
      )) as { isError?: boolean };
      expect(r1.isError).not.toBe(true);
      expect(sendNotification).not.toHaveBeenCalled();

      // With progressToken + rejecting transport: tool still succeeds
      const r2 = (await callHandler(
        {
          method: "tools/call",
          params: {
            name: "test_progress_tool",
            arguments: {},
            _meta: { progressToken: "tok-err" },
          },
        },
        { _meta: { progressToken: "tok-err" }, sendNotification },
      )) as { isError?: boolean };
      expect(r2.isError).not.toBe(true);
      expect(sendNotification).toHaveBeenCalled();
    });

    it("falls back cleanly when client does not support elicitation or declines", async () => {
      const cfg = structuredClone(getConfig());
      cfg.approvals = {
        ttlMinutes: 15,
        notify: [],
        ...cfg.approvals,
        enabled: true,
        minRisk: "DESTRUCTIVE",
      };
      setConfig(cfg);

      const server = new McpServer({ name: "test", version: "1.0.0" });
      const handlerSpy = vi.fn(async () => "deleted");
      const tool = defineTool({
        name: "test_destructive_elicit",
        title: "Test Destructive",
        description: "Needs approval",
        annotations: DESTRUCTIVE,
        noDevice: true,
        handler: handlerSpy,
      });
      tool.register(server, { appViews: false });

      const low = server.server as unknown as {
        _requestHandlers: Map<string, (req: unknown, extra: unknown) => Promise<unknown>>;
      };
      const callHandler = low._requestHandlers.get("tools/call")!;

      // Client does not advertise elicitation -> denied cleanly
      vi.spyOn(server.server, "getClientCapabilities").mockReturnValue({});
      const r1 = (await callHandler(
        { method: "tools/call", params: { name: "test_destructive_elicit", arguments: {} } },
        {},
      )) as { isError?: boolean };
      expect(r1.isError).toBe(true);
      expect(handlerSpy).not.toHaveBeenCalled();

      // Client advertises elicitation but user declines -> still denied
      vi.spyOn(server.server, "getClientCapabilities").mockReturnValue({ elicitation: {} });
      vi.spyOn(server.server, "elicitInput").mockResolvedValue({ action: "decline" });
      const r2 = (await callHandler(
        { method: "tools/call", params: { name: "test_destructive_elicit", arguments: {} } },
        {},
      )) as { isError?: boolean };
      expect(r2.isError).toBe(true);
      expect(handlerSpy).not.toHaveBeenCalled();
    });

    it("rejects subscribing to unknown or non-subscribable resource URIs", async () => {
      const server = new McpServer(
        { name: "test", version: "1.0.0" },
        { capabilities: { resources: { subscribe: true } } },
      );
      registerLiveResources(server);

      const low = server.server as unknown as {
        _requestHandlers: Map<string, (req: unknown, extra: unknown) => Promise<unknown>>;
      };
      const subHandler = low._requestHandlers.get("resources/subscribe")!;
      await expect(
        subHandler({ method: "resources/subscribe", params: { uri: "mikrotik://unknown" } }, {}),
      ).rejects.toThrow("does not support subscriptions");

      clearResourceSubscriptions(server);
    });
  });

  describe("happy scenarios", () => {
    it("emits start, mid-flight, and completion progress notifications", async () => {
      const server = new McpServer({ name: "test", version: "1.0.0" });
      const tool = defineTool({
        name: "test_progress_happy",
        title: "Test Progress Happy",
        description: "Emits progress",
        annotations: READ,
        noDevice: true,
        async handler(_args, ctx) {
          ctx.reportProgress?.(40, 100, "Scanning");
          return "ok";
        },
      });
      tool.register(server, { appViews: false });

      const notifications: Array<{ method: string; params?: Record<string, unknown> }> = [];
      const sendNotification = vi.fn(
        async (n: { method: string; params?: Record<string, unknown> }) => {
          notifications.push(n);
        },
      );

      const low = server.server as unknown as {
        _requestHandlers: Map<string, (req: unknown, extra: unknown) => Promise<unknown>>;
      };
      const callHandler = low._requestHandlers.get("tools/call")!;
      await callHandler(
        { method: "tools/call", params: { name: "test_progress_happy", arguments: {} } },
        { _meta: { progressToken: 42 }, sendNotification },
      );

      expect(notifications.length).toBe(3);
      expect(notifications[0]).toMatchObject({
        method: "notifications/progress",
        params: { progressToken: 42, progress: 0, total: 100 },
      });
      expect(notifications[1]).toMatchObject({
        method: "notifications/progress",
        params: { progressToken: 42, progress: 40, total: 100, message: "Scanning" },
      });
      expect(notifications[2]).toMatchObject({
        method: "notifications/progress",
        params: { progressToken: 42, progress: 100, total: 100 },
      });
    });

    it("authorizes approval-gated tool when MCP Elicitation is accepted", async () => {
      const cfg = structuredClone(getConfig());
      cfg.approvals = {
        ttlMinutes: 15,
        notify: [],
        ...cfg.approvals,
        enabled: true,
        minRisk: "DESTRUCTIVE",
      };
      setConfig(cfg);

      const server = new McpServer({ name: "test", version: "1.0.0" });
      const handlerSpy = vi.fn(async () => "removed-ok");
      const tool = defineTool({
        name: "test_destructive_accept",
        title: "Test Destructive Accept",
        description: "Needs approval",
        annotations: DESTRUCTIVE,
        noDevice: true,
        handler: handlerSpy,
      });
      tool.register(server, { appViews: false });

      vi.spyOn(server.server, "getClientCapabilities").mockReturnValue({ elicitation: {} });
      vi.spyOn(server.server, "elicitInput").mockResolvedValue({
        action: "accept",
        content: { approved: true },
      });

      const low = server.server as unknown as {
        _requestHandlers: Map<string, (req: unknown, extra: unknown) => Promise<unknown>>;
      };
      const callHandler = low._requestHandlers.get("tools/call")!;
      const res = (await callHandler(
        { method: "tools/call", params: { name: "test_destructive_accept", arguments: {} } },
        {},
      )) as { isError?: boolean; content: Array<{ type: string; text: string }> };

      expect(res.isError).not.toBe(true);
      expect(handlerSpy).toHaveBeenCalledTimes(1);
      expect(res.content[0].text).toContain("removed-ok");
    });

    it("subscribes, pushes update notifications, and unsubscribes on live resources", async () => {
      const { server } = createServer();
      const sendUpdated = vi.spyOn(server.server, "sendResourceUpdated").mockResolvedValue();

      const low = server.server as unknown as {
        _requestHandlers: Map<string, (req: unknown, extra: unknown) => Promise<unknown>>;
      };
      const subHandler = low._requestHandlers.get("resources/subscribe")!;
      const unsubHandler = low._requestHandlers.get("resources/unsubscribe")!;

      await subHandler(
        { method: "resources/subscribe", params: { uri: LIVE_RESOURCE_URIS.safeMode } },
        {},
      );
      expect(getSubscribedResources(server)).toContain(LIVE_RESOURCE_URIS.safeMode);

      notifyResourceUpdated(LIVE_RESOURCE_URIS.safeMode);
      expect(sendUpdated).toHaveBeenCalledWith({ uri: LIVE_RESOURCE_URIS.safeMode });

      sendUpdated.mockClear();
      await unsubHandler(
        { method: "resources/unsubscribe", params: { uri: LIVE_RESOURCE_URIS.safeMode } },
        {},
      );
      expect(getSubscribedResources(server)).not.toContain(LIVE_RESOURCE_URIS.safeMode);

      notifyResourceUpdated(LIVE_RESOURCE_URIS.safeMode);
      expect(sendUpdated).not.toHaveBeenCalled();
      clearResourceSubscriptions(server);
    });
  });
});
