import { listSocksAccess, setSocksAccess, setInput } from "../socks5/access";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { defineTool, READ, WRITE_IDEMPOTENT } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, looksLikeError, commandUnsupported, isEmpty } from "../core/routeros";
import { containerRead, resolveContainerItem } from "./_container-safety";

export const socksTools: ToolModule = [
  defineTool({
    name: "list_socks5_user_access",
    title: "List RADIUS Account SOCKS5 Access",
    annotations: READ,
    description:
      "List exact User Manager usernames with their global disabled flag and independent SOCKS5 policy. Verify the configured read-only container policy mount and sentinel via SFTP.",
    async handler(_args, ctx) {
      const result = await listSocksAccess(ctx);
      return { text: JSON.stringify(result), structuredContent: result };
    },
  }),
  defineTool({
    name: "set_socks5_user_access",
    title: "Set Per-User SOCKS5 Access",
    annotations: WRITE_IDEMPOTENT,
    hostOnly: true,
    description:
      "Enable or disable the SOCKS5 login of one exact existing User Manager username. Update only its dedicated SFTP deny marker and verify the resulting state. Global RADIUS status, credentials and other services are preserved. Applies to subsequent login attempts.",
    inputSchema: setInput.shape,
    async handler(args, ctx) {
      const result = await setSocksAccess(ctx, args);
      return { text: JSON.stringify(result), structuredContent: result };
    },
  }),
  defineTool({
    name: "get_socks5_radius_endpoint",
    title: "Get Managed SOCKS5 RADIUS Endpoint",
    annotations: READ,
    description:
      "Read the IPv4 RADIUS authentication endpoint of one exact SOCKS5 container using the RADIUS_SERVER key in its named environment list. Returns only a validated endpoint and never the shared authentication secret.",
    inputSchema: { name: z.string().trim().min(1) },
    async handler({ name }, ctx) {
      const id = await resolveContainerItem("/container", { name }, ctx);
      const list = (
        await containerRead(new Cmd(":put [/container get").raw(id).raw("envlists]").build(), ctx)
      ).trim();
      if (!list || /[,;\r\n]/.test(list)) return "No single named RADIUS environment list.";
      const find = new Cmd("/container envs find where")
        .set("list", list)
        .set("key", "RADIUS_SERVER")
        .build();
      const raw = await containerRead(
        `:local ids [${find}]; :if ([:len $ids]=1) do={:put [/container envs get [:pick $ids 0] value]}`,
        ctx,
      );
      const [address, port, ...extra] = raw.trim().split(":");
      if (
        extra.length ||
        !z.ipv4().safeParse(address).success ||
        !/^\d{1,5}$/.test(port ?? "") ||
        Number(port) < 1 ||
        Number(port) > 65535
      )
        return "No supported IPv4 RADIUS endpoint.";
      return {
        text: `RADIUS server: ${address}:${port}`,
        structuredContent: { endpoint: `${address}:${port}` },
      };
    },
  }),
  defineTool({
    name: "get_socks_settings",
    title: "Get SOCKS Proxy Settings",
    annotations: READ,
    description:
      "Read the native RouterOS SOCKS4/SOCKS5 proxy settings (/ip socks print), including enabled, port, protocol version, VRF and authentication method.",
    async handler(_a, ctx) {
      const result = await executeMikrotikCommand("/ip socks print", ctx);
      if (isEmpty(result) || looksLikeError(result) || commandUnsupported(result)) {
        return { isError: true, text: "Could not read the native RouterOS SOCKS settings." };
      }
      return result;
    },
  }),
];
