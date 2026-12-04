import { listWhatsAppAccess, setWhatsAppAccess, whatsappAccessInput } from "../whatsapp/access";
import { defineTool, READ, WRITE_IDEMPOTENT } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { resolveDeviceName } from "../core/runtime";
import { readWhatsAppService } from "../whatsapp/service";
import { readWhatsAppUsage } from "../whatsapp/usage";
import { checkWhatsAppLocationProvider } from "../whatsapp/location";

export const whatsAppTools: ToolModule = [
  defineTool({
    name: "check_whatsapp_location_provider",
    title: "Check WhatsApp Location Provider",
    annotations: { ...READ, openWorldHint: true },
    description:
      "Test IPU from this device's configured WhatsApp relay container. Runs one certificate-verified IPv4 HTTPS request for the fixed public test IP 8.8.8.8 with an eight-second timeout. Reports HTTP and curl status, verified test address and available city/country. The elapsedMs field gives time since request start at DNS lookup, TCP connect, TLS handshake and completion. A null stage means curl recorded no elapsed time for it. The total preserves zero. Uses no client IPs or credentials.",
    async handler(_args, ctx) {
      const result = await checkWhatsAppLocationProvider(ctx);
      return { text: JSON.stringify(result), structuredContent: result };
    },
  }),
  defineTool({
    name: "list_whatsapp_user_access",
    title: "List WhatsApp Portal Access",
    annotations: READ,
    description:
      "List exact User Manager usernames, global disabled state and eligibility to sign in to this device’s managed WhatsApp HTTPS portal. Checks the dedicated read-only policy mount and sentinel.",
    async handler(_args, ctx) {
      const result = await listWhatsAppAccess(ctx);
      return { text: JSON.stringify(result), structuredContent: result };
    },
  }),
  defineTool({
    name: "set_whatsapp_user_access",
    title: "Set WhatsApp Portal Access",
    annotations: WRITE_IDEMPOTENT,
    hostOnly: true,
    description:
      "Grant or revoke one User Manager account's eligibility for a temporary source-IP lease through the WhatsApp portal. Changes only its WhatsApp allow marker and verifies the resulting policy.",
    inputSchema: whatsappAccessInput.shape,
    async handler(args, ctx) {
      const result = await setWhatsAppAccess(ctx, args);
      return { text: "WhatsApp portal access verified.", structuredContent: result };
    },
  }),
  defineTool({
    name: "get_whatsapp_proxy_service",
    title: "Get WhatsApp Proxy Service",
    annotations: READ,
    description:
      "Inspect the configured WhatsApp proxy container, advertised chat and media ports and available service controls. Returns only the client endpoint and selected RouterOS container fields.",
    async handler(_args, ctx) {
      const data = await readWhatsAppService(resolveDeviceName(ctx.device));
      return { text: JSON.stringify(data), structuredContent: { ...data } };
    },
  }),
  defineTool({
    name: "get_whatsapp_proxy_usage",
    title: "Get WhatsApp Proxy Usage",
    annotations: READ,
    description:
      "Read the current private WhatsApp accounting snapshot from the configured container. Return cumulative frontend bytes, TCP sessions, sampled concurrency and TCP backend health per chat or media channel.",
    async handler(_args, ctx) {
      const data = await readWhatsAppUsage(resolveDeviceName(ctx.device));
      const channels = data.users.map(({ username, ...counters }) => ({
        channel: username,
        ...counters,
        backendUp: data.live[username].backendUp,
      }));
      const result = { sampledAt: data.live.sampledAt, channels };
      return { text: JSON.stringify(result), structuredContent: result };
    },
  }),
];
