import { z } from "zod";
import { createContext } from "../core/context";
import { parseFlagLegend, parseRecords } from "../core/routeros-parse";
import { assertDeviceAccess } from "../core/scoped-access";
import { containerTools } from "../tools/container";
import { firewallMangleTools } from "../tools/firewall-mangle";
import { socksTools } from "../tools/socks";
import { DashboardInputError } from "./bounded-request";
import { riskOf } from "./event";
import { recordToolCall } from "./recorder";

const tools = new Map(
  [...containerTools, ...firewallMangleTools, ...socksTools].map((t) => [t.name, t]),
);
export function permitted(device: string, name: string) {
  try {
    assertDeviceAccess([device], name, riskOf(tools.get(name)!.annotations));
    return true;
  } catch {
    return false;
  }
}

export async function invoke(device: string, name: string, args: Record<string, unknown> = {}) {
  const tool = tools.get(name)!;
  const risk = riskOf(tool.annotations);
  if (!permitted(device, name))
    throw new DashboardInputError(403, "Outside the current device access scope.");
  const ctx = createContext(undefined, device);
  ctx.risk = risk;
  const started = Date.now();
  let ok = false;
  try {
    const result = await tool.handler(z.object(tool.inputSchema ?? {}).parse(args), ctx);
    if (typeof result !== "string" && result.isError)
      throw new TypeError("The router could not complete this operation.");
    ok = true;
    return typeof result === "string" ? result : result.text;
  } finally {
    if (risk !== "READ")
      recordToolCall({
        tool: name,
        title: tool.title,
        device,
        risk,
        ts: started,
        durationMs: Date.now() - started,
        isError: !ok,
        args: { ...args, source: "dashboard" },
        output: ok ? "Proxy container operation accepted." : "Proxy container operation failed.",
        hasStructured: false,
      });
  }
}

export async function readProxyContainer(device: string, name: string) {
  const raw = await invoke(device, "get_container", { name });
  const row = parseRecords(raw).rows.find((r) => r.name === name);
  if (!row) throw new Error("The configured proxy container could not be identified.");
  const legend = parseFlagLegend(raw);
  const state =
    row.status?.toLowerCase() ||
    (row.flags ?? "")
      .split("")
      .map((f) => legend[f]?.toLowerCase())
      .filter(Boolean)
      .join(", ") ||
    "unknown";
  return {
    name: row.name,
    state,
    startOnBoot: row["start-on-boot"] === "yes",
    logging: row.logging === "yes",
    memoryMax: row["memory-max"] ?? "",
    memoryCurrent: row["memory-current"] ?? "",
    interface: row.interface ?? "",
    comment: row.comment ?? "",
  };
}
