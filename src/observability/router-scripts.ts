import { z } from "zod";
import { Cmd, quoted, looksLikeError } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { createContext } from "../core/context";
import { getConfig, listDevices } from "../core/runtime";
import { readOperationBody, DashboardInputError } from "./bounded-request";
import { recordToolCall } from "./recorder";

const sections = {
  // RouterOS returns .id implicitly and rejects it in print proplist.
  scripts: [
    "/system script",
    "name,owner,comment,policy,dont-require-permissions,run-count,last-started,invalid",
  ],
  jobs: ["/system script job", "script,owner,started,policy"],
  environment: ["/system script environment", "name,value"],
} as const;
const id = z.string().regex(/^\*[0-9a-f]+$/i);
const name = z.string().min(1).max(255);
const script = z.object({
  name,
  source: z.string().max(512 * 1024),
  comment: z.string().max(4096),
  policy: z.string().regex(/^[a-z,-]*$/),
  skipPermissions: z.boolean(),
});
const operation = z.discriminatedUnion("action", [
  script.extend({ action: z.literal("create") }),
  script.extend({ action: z.literal("edit"), id }),
  z.object({ action: z.enum(["run", "launch", "delete", "stop", "unset"]), id }),
  z.object({ action: z.literal("variable"), name, value: z.string().max(65536) }),
  z.object({ action: z.literal("set-variable"), id, value: z.string().max(65536) }),
]);
export function scriptCommand(body: z.infer<typeof operation>) {
  switch (body.action) {
    case "create":
    case "edit": {
      const cmd = new Cmd(body.action === "create" ? "/system script add" : "/system script set");
      if (body.action === "edit") cmd.raw(body.id);
      cmd
        .set("name", body.name)
        .set("source", body.source)
        .set("comment", body.comment)
        .bool("dont-require-permissions", body.skipPermissions);
      if (body.action === "edit" || body.policy) cmd.set("policy", body.policy);
      return cmd.build();
    }
    case "launch":
      return `:put [:execute { ${new Cmd("/system script run").raw(body.id).build()} }]`;
    case "run":
      return new Cmd("/system script run").raw(body.id).build();
    case "delete":
      return new Cmd("/system script remove").raw(body.id).build();
    case "stop":
      return new Cmd("/system script job remove").raw(body.id).build();
    case "unset":
      return new Cmd("/system script environment remove").raw(body.id).build();
    case "set-variable":
      return new Cmd("/system script environment set")
        .raw(body.id)
        .raw(`value=${quoted(body.value)}`)
        .build();
    case "variable":
      return new Cmd(":global").raw(quoted(body.name)).raw(quoted(body.value)).build();
  }
}
export async function routerScriptRoutes(req: Request, url: URL) {
  if (url.pathname !== "/api/router-scripts") return null;
  const device = url.searchParams.get("device") ?? "";
  const config = getConfig(),
    devices = listDevices();
  let action = "",
    failed = false;
  const ts = Date.now();
  try {
    if (config.dashboard.terminal === false)
      throw new DashboardInputError(
        403,
        "Router scripting is disabled with the dashboard terminal",
      );
    if (req.method === "GET" && !device)
      return Response.json({ ...devices, readOnly: config.readOnly });
    if (!devices.names.includes(device)) throw new DashboardInputError(400, "Unknown router");
    const run = (cmd: string) =>
      executeMikrotikCommand(cmd, createContext(undefined, device), { maxMs: 30000 });
    if (req.method === "GET") {
      const section = z
        .enum(["scripts", "jobs", "environment"])
        .parse(url.searchParams.get("section") ?? "scripts");
      const [scope, fields] = sections[section];
      const key = url.searchParams.get("id");
      const query = new Cmd(`${scope} print`)
        .raw("as-value")
        .raw(`proplist=${fields}${section === "scripts" && key ? ",source" : ""}`);
      if (key) query.raw("where").set(".id", id.parse(key));
      const data = await run(
        `:foreach row in=[${query.build()}] do={ :put [:serialize to=json options=json.no-string-conversion value=$row] }; :put "scripts-complete"`,
      );
      const lines = data.trim().split(/\r?\n/);
      if (lines.pop() !== "scripts-complete")
        throw new Error(
          `RouterOS did not finish reading ${section}. ${looksLikeError(data) && !data.includes("{") ? data.trim().slice(0, 180) : "Refresh to try again."}`,
        );
      return Response.json(
        { rows: lines.filter(Boolean).map((line) => JSON.parse(line)) },
        { headers: { "cache-control": "no-store" } },
      );
    }
    if (req.method !== "POST") throw new DashboardInputError(405, "Method not allowed");
    if (config.readOnly) throw new DashboardInputError(403, "Server is read-only");
    const body = operation.parse(JSON.parse(await readOperationBody(req, 2 * 1024 * 1024)));
    action = body.action;
    const output = await run(`{ ${scriptCommand(body)}; :put "scripts-complete" }`);
    const lines = output.trimEnd().split(/\r?\n/);
    if (lines.pop() !== "scripts-complete" || (looksLikeError(output) && action !== "run"))
      throw new Error("Router did not confirm the operation");
    return Response.json(
      { message: lines.join("\n") || "Completed" },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (e) {
    failed = true;
    return Response.json(
      { error: e instanceof Error ? e.message : "Router operation failed" },
      {
        status:
          e instanceof DashboardInputError
            ? e.status
            : e instanceof z.ZodError || e instanceof SyntaxError
              ? 400
              : 502,
      },
    );
  } finally {
    if (action)
      recordToolCall({
        tool: "dashboard_router_scripts",
        title: "Router scripts",
        device,
        ts,
        durationMs: Date.now() - ts,
        risk: ["delete", "stop", "unset"].includes(action) ? "DESTRUCTIVE" : "WRITE",
        isError: failed,
        args: { action },
        output: failed ? "Failed" : "Completed",
        hasStructured: false,
      });
  }
}
