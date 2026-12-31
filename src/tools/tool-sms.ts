/** SMS over an LTE/modem channel — `/tool sms`. */
import { redactSecrets } from "../utils/redact-secrets";
import { z } from "zod";
import { routerUint32 } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { whereClause, looksLikeError, isEmpty, Cmd, quoted } from "../core/routeros";

export const smsTools: ToolModule = [
  defineTool({
    name: "get_sms_settings",
    title: "Get SMS Tool Settings",
    annotations: READ,
    description:
      "Read SMS tool configuration (`/tool sms print`) — returns the active settings for the device's " +
      "LTE/modem SMS subsystem, including assigned port, receive-enabled flag, allowed-number, " +
      "secret, channel, and SIM PIN status. Use this to inspect the current state before making " +
      "changes. To modify these settings use update_sms_settings; to view received messages use " +
      "list_sms_inbox; to send a message use send_sms.",
    async handler(_a, ctx) {
      ctx.info("Getting sms settings");
      const result = await executeMikrotikCommand("/tool sms print", ctx);
      return isEmpty(result)
        ? "Unable to read sms settings."
        : `SMS SETTINGS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "update_sms_settings",
    title: "Update SMS Tool Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Configure the SMS tool (`/tool sms set`) — sets the LTE/modem port and reception options " +
      "used for sending and receiving SMS on the device. Supply one or more fields to change: " +
      "port (LTE/modem interface for SMS, e.g. 'lte1'), receive_enabled (store incoming SMS in " +
      "the inbox), secret (passcode required for remote SMS commands), allowed_number (restrict " +
      "remote command acceptance to this phone number only), channel, sim_pin. Returns the " +
      "resulting settings via print. To read current settings without modifying them use " +
      "get_sms_settings.",
    inputSchema: {
      polling: z.boolean().optional(),
      remove_sent_sms_after_send: z.boolean().optional(),
      sms_storage: z.enum(["modem", "sim"]).optional(),

      port: z.string().optional().describe("LTE/modem port, e.g. 'lte1'"),
      receive_enabled: z.boolean().optional(),
      secret: z.string().optional().describe("Secret for remote SMS commands"),
      allowed_number: z
        .string()
        .optional()
        .describe(
          "Comma-separated allowed senders with country codes. Omit to keep the current list. An empty string clears sender restrictions.",
        ),
      channel: routerUint32.optional(),
      sim_pin: z.string().optional(),
    },
    async handler(a, ctx) {
      // secret / sim_pin intentionally not logged.
      ctx.info("Updating sms settings");
      const cmd = new Cmd("/tool sms set")
        .opt("port", a.port)
        .bool("receive-enabled", a.receive_enabled)
        .opt("secret", a.secret)
        .opt("allowed-number", a.allowed_number)
        .opt("channel", a.channel)
        .bool("polling", a.polling)
        .bool("remove-sent-sms-after-send", a.remove_sent_sms_after_send)
        .opt("sms-storage", a.sms_storage)
        .opt("sim-pin", a.sim_pin);

      if (cmd.build() === "/tool sms set") return "No updates specified.";
      // RouterOS 7.26rc4 clears all allowed senders even on a polling-only set.
      if (a.allowed_number === undefined) cmd.raw("allowed-number=[/tool sms get allowed-number]");
      const built = cmd.build();

      const sensitive = a.secret !== undefined || a.sim_pin !== undefined;
      const result = await executeMikrotikCommand(built, ctx).catch((err: unknown) => {
        if (sensitive)
          throw new Error("SMS settings update unconfirmed. Verify settings before retrying.");
        throw err;
      });
      if (looksLikeError(result))
        return sensitive
          ? "Failed to update sms settings. Check the modem configuration."
          : `Failed to update sms settings: ${redactSecrets(result)}`;
      const details = await executeMikrotikCommand("/tool sms print", ctx);
      return `SMS settings updated successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "send_sms",
    title: "Send SMS Message",
    annotations: WRITE,
    description:
      "Send an SMS message via the device's LTE/modem interface (`/tool sms send`). Requires " +
      "port (LTE/modem interface, e.g. 'lte1'), phone_number (destination in international or " +
      "local format), and message text; optionally accepts smsc (SMS service center number to " +
      "override the SIM default) and channel. Returns a confirmation string on success. The " +
      "sending port and defaults are configured via update_sms_settings; to view received " +
      "replies use list_sms_inbox.",
    inputSchema: {
      port: z.string().describe("LTE/modem port, e.g. 'lte1'"),
      as_value: z
        .boolean()
        .optional()
        .describe(
          "Return the native empty receipt [] after modem acceptance. This cannot confirm recipient delivery.",
        ),
      phone_number: z.string().describe("Destination phone number"),
      message: z.string().describe("Message text"),
      type: z
        .enum(["class-1", "class-0", "ussd"])
        .optional()
        .describe("Message class or USSD request"),
      status_report_request: z.boolean().optional().describe("Request a delivery status report"),
      smsc: z.string().optional().describe("SMS service center number"),
      channel: routerUint32.optional(),
    },
    async handler(a, ctx) {
      ctx.info("Sending SMS through the router modem");
      const cmd = new Cmd("/tool sms send")
        .set("port", a.port)
        .set("phone-number", a.phone_number)
        .set("message", a.message)
        .opt("type", a.type)
        .bool("status-report-request", a.status_report_request)
        .opt("smsc", a.smsc)
        .opt("channel", a.channel);
      const uncertain = "Error: SMS submission unconfirmed. Check the modem before retrying.";
      let result: string;
      try {
        result = (
          await executeMikrotikCommand(a.as_value ? cmd.receiptShape() : cmd.build(), ctx)
        ).trim();
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes("failure:")) return uncertain;
        result = error.message;
      }
      if (looksLikeError(result)) {
        const code = result.match(/failure: (\+CMS ERROR: \d{1,4})\b/)?.[1];
        return code ? `Failed to send SMS: ${code}` : "Failed to send SMS. Check the modem.";
      }
      if (result !== (a.as_value ? "array:0" : "")) return uncertain;
      return a.as_value ? "[]" : `SMS sent to ${a.phone_number}.`;
    },
  }),

  defineTool({
    name: "list_sms_inbox",
    title: "List SMS Inbox Messages",
    annotations: READ,
    description:
      "List received SMS messages stored in the device inbox (`/tool sms inbox print`). " +
      "Optionally filter by partial sender phone number via phone_filter. Returns all matching " +
      "inbox entries including sender, timestamp, and message text. Inbox population requires " +
      "receive_enabled=true, set via update_sms_settings. To send an outbound message use " +
      "send_sms.",
    inputSchema: {
      phone_filter: z.string().optional().describe("Partial sender match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing sms inbox");
      const filters: string[] = [];
      if (a.phone_filter) filters.push(`phone~${quoted(a.phone_filter)}`);

      const result = await executeMikrotikCommand(
        `/tool sms inbox print${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No SMS messages found matching the criteria."
        : `SMS INBOX:\n\n${result}`;
    },
  }),
];
