import { z } from "zod";
import { defineTool, READ } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { statistics } from "../veyr/pipeline";
import { getConfig, tryResolveDeviceName } from "../core/runtime";
import { health, queueFor } from "../veyr/service";
import { capabilities, id, manifest, request } from "../veyr/protocol";

const descriptions = {
  veyr_next_observation: "Read one fresh completed protocol observation for Veyr.",
  veyr_get_observations: "Read a bounded batch of Veyr observations with cursor pagination.",
  veyr_get_health: "Inspect sensor warm-up, errors and queue health.",
  veyr_get_stats: "Inspect device Veyr counters and queue depth.",
  veyr_get_capabilities: "Check Veyr protocol compatibility and prerequisites.",
  veyr_get_feature_schema: "Describe ordered Veyr features and strict live schema.",
  veyr_get_device_coverage: "Inspect mapped exporter visibility and sensor coverage.",
  veyr_get_observation_evidence: "Look up short-lived redacted connection evidence by event_id.",
  veyr_validate_observation: "Validate a live Veyr request without enqueuing it.",
};
export const queryShape = {
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: id.optional(),
  consumer_id: id.optional(),
  since_ms: z.coerce.number().int().nonnegative().optional(),
  max_age_ms: z.coerce.number().int().min(1).max(120000).optional(),
  feature_version: id.optional(),
};
export const veyrTools: ToolModule = Object.entries(descriptions).map(([name, description]) =>
  defineTool({
    name,
    title: name.replaceAll("_", " "),
    description,
    annotations: READ,
    inputSchema: {
      device: z.string().min(1).max(256),
      window_ms: z.number().int().min(1).max(120000).optional(),
      ...queryShape,
      event_id: id.optional(),
      request: z.unknown().optional(),
    },
    handler(args, ctx) {
      const device = ctx.device;
      if (!device || tryResolveDeviceName(device) !== device)
        throw new Error("EXACT_DEVICE_REQUIRED");
      const { mcp } = getConfig();
      if (
        mcp.transport !== "stdio" &&
        !mcp.auth?.enabled &&
        !["localhost", "127.0.0.1", "::1"].includes(mcp.host)
      )
        throw new Error("AUTHENTICATED_OR_LOCAL_MCP_REQUIRED");
      const q = queueFor(device);
      function result(value: object) {
        return {
          text: JSON.stringify(value),
          structuredContent: value as Record<string, unknown>,
          hint: false as const,
          isError: false,
        };
      }
      switch (name) {
        case "veyr_get_stats":
          return result({ ...health(device), sample: statistics(q, args.window_ms) });
        case "veyr_get_capabilities":
          return result({ ...health(device), capabilities });
        case "veyr_get_feature_schema":
          return result(manifest);
        case "veyr_validate_observation": {
          const parsed = request.safeParse(args.request);
          return result(
            parsed.success
              ? { valid: parsed.data.context.device === device }
              : {
                  valid: false,
                  issues: parsed.error.issues
                    .map((i) => ({ code: i.code, path: i.path.slice(0, 4) }))
                    .slice(0, 10),
                },
          );
        }
        case "veyr_get_observation_evidence": {
          q?.prune(Date.now());
          const e = q?.entries.find((x) => x.cursor === args.event_id)?.evidence;
          if (!e) throw new Error("EVIDENCE_UNAVAILABLE");
          return result({
            event_id: args.event_id,
            domain: e.domain,
            start: e.start,
            duration: e.duration,
            destination_port: e.destination_port,
            redacted: true,
          });
        }
        case "veyr_get_observations":
          return result(q?.read(args) ?? { observations: [], reason: health(device).reason });
        case "veyr_next_observation": {
          const item = q?.read({ ...args, limit: 1, consumer_id: args.consumer_id ?? "dashboard" })
            .observations[0];
          if (!item) throw new Error(`NO_OBSERVATION_AVAILABLE ${health(device).reason}`);
          return result(item);
        }
        default:
          return result(health(device));
      }
    },
  }),
);
