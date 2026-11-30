import { z } from "zod";
import { Cmd, looksLikeError } from "../core/routeros";
import { createContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { getConfig, listDevices } from "../core/runtime";
import { DashboardInputError, readOperationBody } from "./bounded-request";
import { readAddressListRows, invalidateAddressLists } from "./site-address-lists";
import { recordToolCall } from "./recorder";

const name = z.string().min(1).max(255);
const fields = z.object({
  list: name,
  address: name,
  comment: z.string().max(4096),
  disabled: z.boolean(),
  timeout: z.string().max(64).optional(),
});
const id = z.string().regex(/^\*[0-9a-f]+$/i);
const operation = z.discriminatedUnion("action", [
  fields.extend({ action: z.literal("add") }),
  fields.extend({ action: z.literal("edit"), id }),
  z.object({ action: z.enum(["enable", "disable", "delete"]), id }),
  z.object({
    action: z.literal("copy"),
    target: name,
    lists: z.array(name).min(1),
    includeDynamic: z.boolean().default(false),
  }),
]);
const yes = (v: unknown) => v === true || v === "true" || v === "yes";
export async function addressListRoutes(req: Request, url: URL) {
  if (url.pathname !== "/api/address-lists") return null;
  const device = url.searchParams.get("device") ?? "";
  const family = url.searchParams.get("family") ?? "4";
  const devices = listDevices();
  const started = Date.now();
  let action = "",
    target = device,
    outcome = "Saved",
    failed = false;
  try {
    if (req.method === "GET" && !device)
      return Response.json({ ...devices, readOnly: getConfig().readOnly });
    if (!devices.names.includes(device) || !["4", "6"].includes(family))
      throw new DashboardInputError(400, "Unknown router or address family");
    if (req.method === "GET")
      return Response.json({ rows: await readAddressListRows(device, Number(family)) });
    if (req.method !== "POST") throw new DashboardInputError(405, "Method not allowed");
    if (getConfig().readOnly) throw new DashboardInputError(403, "Server is read-only");
    const body = operation.parse(JSON.parse(await readOperationBody(req, 65536)));
    action = body.action;
    const scope = `${family === "4" ? "/ip" : "/ipv6"} firewall address-list`;
    async function run(command: string) {
      const result = await executeMikrotikCommand(command, createContext(undefined, target), {
        maxMs: 30000,
      });
      if (looksLikeError(result)) throw new Error(result);
      return result;
    }

    if (body.action === "copy") {
      if (!devices.names.includes(body.target) || body.target === device)
        throw new DashboardInputError(400, "Choose a different destination router");
      target = body.target;
      const [source, dest] = await Promise.all([
        readAddressListRows(device, Number(family)),
        readAddressListRows(target, Number(family)),
      ]);
      const selected = new Set(body.lists);
      const existing = new Set(dest.map((row) => JSON.stringify([row.list, row.address])));
      const commands: string[] = [];
      let duplicates = 0,
        dynamic = 0,
        added = 0;
      for (const row of source) {
        if (!selected.has(row.list)) continue;
        if (yes(row.dynamic) && !body.includeDynamic) {
          dynamic++;
          continue;
        }
        const key = JSON.stringify([row.list, row.address]);
        if (existing.has(key)) {
          duplicates++;
          continue;
        }
        existing.add(key);
        commands.push(
          new Cmd(`${scope} add`)
            .set("list", row.list)
            .set("address", row.address)
            .set("comment", row.comment ?? "")
            .opt("timeout", row.timeout)
            .bool("disabled", yes(row.disabled))
            .build(),
        );
      }
      // Keep RouterOS command lengths bounded. Re-reading destination rows makes retries safe.
      let batch = "",
        count = 0;
      async function flush() {
        if (!count) return;
        try {
          const result = await run(`{ ${batch} :put "copy-complete" }`);
          if (result.trim() !== "copy-complete")
            throw new Error("Router did not confirm the batch");
        } catch (error) {
          throw new Error(
            `Copy interrupted after ${added} confirmed entries; retry to skip entries already present. ${String(error)}`,
          );
        }
        added += count;
        batch = "";
        count = 0;
      }
      for (const cmd of commands) {
        if (batch.length + cmd.length > 5000) await flush();
        batch += `${cmd}; `;
        count++;
      }
      await flush();
      outcome = `Copied ${added} entries to ${target}. Already present: ${duplicates}. Dynamic entries skipped: ${dynamic}.`;
    } else {
      const verb =
        body.action === "delete" ? "remove" : body.action === "edit" ? "set" : body.action;
      const cmd = new Cmd(`${scope} ${verb}`);
      if ("id" in body) cmd.raw(body.id);
      if ("list" in body)
        cmd
          .set("list", body.list)
          .set("address", body.address)
          .set("comment", body.comment)
          .bool("disabled", body.disabled)
          .opt("timeout", body.timeout);
      const result = await run(`{ ${cmd.build()}; :put "entry-saved" }`);
      if (result.trim() !== "entry-saved")
        throw new Error("Router did not confirm the address-list change");
    }
    return Response.json({ message: outcome });
  } catch (error) {
    failed = true;
    outcome = error instanceof Error ? error.message : "Address list operation failed";
    const status =
      error instanceof DashboardInputError
        ? error.status
        : error instanceof z.ZodError || error instanceof SyntaxError
          ? 400
          : 502;
    return Response.json(
      { error: error instanceof Error ? error.message : "Address list operation failed" },
      { status },
    );
  } finally {
    if (action) {
      invalidateAddressLists(target, Number(family));
      recordToolCall({
        tool: "dashboard_address_lists",
        title: "Dashboard Address Lists",
        device: target,
        ts: started,
        durationMs: Date.now() - started,
        risk: action === "delete" ? "DESTRUCTIVE" : "WRITE",
        isError: failed,
        args: { action, source: device, family },
        output: outcome,
        hasStructured: false,
      });
    }
  }
}
