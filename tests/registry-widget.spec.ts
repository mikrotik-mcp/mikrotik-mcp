/**
 * Auto-records results must fulfil the advertised view contract, even when no
 * rows were parsed. The host may already have loaded the view from tool metadata.
 */
import { decode } from "@toon-format/toon";
import { describe, expect, test } from "vite-plus/test";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { READ, defineTool } from "../src/core/registry";
import type { RegisterableTool } from "../src/core/registry";

/** Register a tool against a fake server, capturing both its config and callback. */
function register(tool: RegisterableTool): {
  cfg: { outputSchema?: unknown; _meta?: unknown };
  call: (args?: Record<string, unknown>) => Promise<CallToolResult>;
} {
  let cfg: { outputSchema?: unknown; _meta?: unknown } = {};
  let cb: ((a: Record<string, unknown>) => Promise<CallToolResult>) | undefined;
  tool.register({
    registerTool: (_name: string, config: unknown, callback: unknown) => {
      cfg = config as typeof cfg;
      cb = callback as (a: Record<string, unknown>) => Promise<CallToolResult>;
    },
  } as never);
  return { cfg, call: (args = {}) => cb!(args) };
}

/** Convenience: drive a tool's callback directly (no device). */
async function drive(tool: RegisterableTool, args: Record<string, unknown> = {}) {
  return register(tool).call(args);
}

describe("auto-records widget gating", () => {
  test("a non-tabular read supplies raw text to the already-advertised view", async () => {
    const tool = defineTool({
      name: "list_widget_probe_message",
      title: "Probe",
      description: "probe",
      annotations: READ,
      inputSchema: {},
      handler: () => "PoE input is healthy on this board.",
    });
    const res = await drive(tool);
    expect(res.structuredContent).toMatchObject({
      __mikrotikView: "records",
      rows: [],
      raw: "PoE input is healthy on this board.",
    });
    expect(res.content[0]).toMatchObject({ type: "text" });
    expect((res.content[0] as { text: string }).text).toContain("PoE input is healthy");
  });

  test("an empty read supplies an explicit empty records payload", async () => {
    const res = await drive(
      defineTool({
        name: "list_widget_probe_empty",
        title: "Probe",
        description: "probe",
        annotations: READ,
        inputSchema: {},
        handler: () => "",
      }),
    );
    expect(res.structuredContent).toMatchObject({ __mikrotikView: "records", rows: [], raw: "" });
    expect(res.isError).not.toBe(true);
  });

  test("a tabular read still attaches the records widget", async () => {
    const tool = defineTool({
      name: "list_widget_probe_rows",
      title: "Probe",
      description: "probe",
      annotations: READ,
      inputSchema: {},
      handler: () =>
        "Flags: X - disabled\n 0   name=ether1 type=ether mtu=1500\n 1 X name=ether2 type=ether mtu=1500",
    });
    const res = await drive(tool);
    expect(res.structuredContent).toBeDefined();
    expect((res.structuredContent as { __mikrotikView?: string }).__mikrotikView).toBe("records");
    expect((res.structuredContent as { rows: unknown[] }).rows.length).toBe(2);
  });
});

describe("output schema on MCP App tools (matches the ext-apps examples)", () => {
  test("an EXPLICIT app-view tool declares an outputSchema + the ui _meta", () => {
    const tool = defineTool({
      name: "show_probe_view",
      title: "Probe",
      description: "probe",
      annotations: READ,
      ui: { resourceUri: "ui://mikrotik/probe.html" },
      inputSchema: {},
      handler: () => ({ text: "ok", structuredContent: { value: 1 } }),
    });
    const { cfg } = register(tool);
    expect(cfg.outputSchema).toBeDefined();
    expect(cfg._meta).toBeDefined();
  });

  test("the AUTO-records view declares an outputSchema", () => {
    const tool = defineTool({
      name: "list_probe_auto",
      title: "Probe",
      description: "probe",
      annotations: READ,
      inputSchema: {},
      handler: () => "some rows",
    });
    const { cfg } = register(tool);
    expect(cfg.outputSchema).toBeDefined();
    expect(cfg._meta).toBeDefined(); // still advertises the auto records ui
  });

  test("a plain non-UI tool declares neither outputSchema nor ui _meta", () => {
    const tool = defineTool({
      name: "remove_probe_thing",
      title: "Probe",
      description: "probe",
      annotations: READ,
      inputSchema: {},
      handler: () => "done",
    });
    const { cfg } = register(tool);
    expect(cfg.outputSchema).toBeUndefined();
    expect(cfg._meta).toBeUndefined();
  });
});

describe("handler errors and dashboard status", () => {
  test.each([
    "Error: Inventory unavailable. Verify RouterOS version, package and access.",
    "\r\n Error: Expected one enabled test radio.",
  ])("returns an error before creating a records view for %s", async (message) => {
    const result = await drive(
      defineTool({
        name: "list_widget_probe_failed",
        title: "Inventory probe",
        description: "probe",
        annotations: READ,
        inputSchema: {},
        handler: () => message,
      }),
    );
    expect(result.isError).toBe(true);
    expect(result.content[0]).toMatchObject({ type: "text", text: message });
    expect(result.structuredContent).toBeUndefined();
  });
  test("keeps quoted diagnostics, labels and explicitly successful validation results as data", async () => {
    for (const data of [
      "Status report\nError: earlier observation",
      "Error counter: 1",
      { text: "Error: example only", isError: false },
    ]) {
      const result = await drive(
        defineTool({
          name: "list_widget_probe_diagnostics",
          title: "Diagnostic examples",
          description: "probe",
          annotations: READ,
          inputSchema: {},
          handler: () => data,
        }),
      );
      expect(result.isError).not.toBe(true);
    }
  });
});

describe("TOON output gate", () => {
  function run(text: string, isError = false, structuredContent?: Record<string, unknown>) {
    return drive(
      defineTool({
        name: "widget_json_probe",
        title: "Probe",
        description: "probe",
        annotations: READ,
        inputSchema: {},
        handler: () => ({ text, isError, structuredContent }),
      }),
    );
  }

  test("compacts library rows while keeping the widget payload", async () => {
    const data = {
      section: "page",
      rows: [
        { id: 353, title: "WireGuard", excerpt: "line one, two\nthree" },
        { id: 354, title: "Routing", excerpt: "001" },
      ],
    };
    const json = JSON.stringify(data);
    const result = await run(json, false, data);
    const { text } = result.content[0] as { text: string };
    expect(text).toContain("rows[2]{id,title,excerpt}:");
    expect(text.length).toBeLessThan(json.length);
    expect(decode(text)).toEqual(data);
    expect(result.structuredContent).toEqual(data);
  });

  test("handles root arrays and preserves errors, incomplete JSON and large counters", async () => {
    expect((await run(" [1,2] ")).content[0]).toMatchObject({ text: "[2]: 1,2" });
    for (const text of ['{"a":', "[1] rest", "[9007199254740993]", "{}"]) {
      expect((await run(text)).content[0]).toMatchObject({ text });
    }
    expect((await run('{"a":1}', true)).content[0]).toMatchObject({ text: '{"a":1}' });
  });
});
