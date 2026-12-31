/** Cellular LTE / 5G — `/interface lte` & `/interface lte apn`. */
import {
  monitorHelp,
  monitorOptions,
  readMonitor,
  hasMonitorOptions,
  monitorTiming,
} from "./_monitor";
import { summaryFields } from "../core/routeros-menus";
import {
  defineTool,
  DANGEROUS,
  DESTRUCTIVE,
  READ,
  WRITE,
  WRITE_IDEMPOTENT,
} from "../core/registry";
import { redactSecrets } from "../utils/redact-secrets";
import { z } from "zod";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted, whereClause } from "../core/routeros";
import { modemDiagnostic, mtuBytes, interfaceName } from "../core/schema";
import { inspectArguments, prepareRename } from "./_checked-write";
import {
  privateSampleOptions,
  privateSample,
  progressFileCommand,
  progressLogError,
} from "./_diagnostic-file";
import { routerOSVersion } from "../core/routeros-v6";

// Only support the LTE manual's cell selection and band configuration forms.
const modemInit = z
  .string()
  .max(512, { abort: true })
  .refine(
    (value) =>
      value === "" ||
      /^AT%CLCMD=1,1(?:,\d{1,6},\d{1,3},"\d{5,6}")+$/.test(value) ||
      /^AT\^SYSCFGEX="03",3FFFFFFF,2,4,[\da-fA-F]{1,32},,$/.test(value),
    "Expected the documented AT%CLCMD or AT^SYSCFGEX LTE configuration, or an empty string to clear it.",
  );
const bands = z.string().regex(/^(?:[1-9]\d*(?:,[1-9]\d*)*)?$/);
export const lteFields = {
  "modem-init": modemInit,
  operator: z
    .string()
    .regex(/^(?:\d{5,6})?$/)
    .describe("MCC and MNC, preserving leading zeros. Empty clears the lock."),
  mtu: z.union([mtuBytes(), z.literal("auto")]),
  band: bands,
  "nr-band": bands,
  "network-mode": z.string().regex(/^(?:gsm|3g|lte|5g)(?:,(?:gsm|3g|lte|5g))*$/),
  "apn-profiles": z
    .string()
    .trim()
    .min(1)
    .refine((value) => {
      const names = value.split(",");
      return (
        names.every((name) => name && name.trim() === name) && new Set(names).size === names.length
      );
    }, "Supply distinct, nonempty APN names separated by commas."),
  "apn-profile": z
    .string()
    .trim()
    .min(1)
    .regex(/^[^,]+$/),
};
export const ltePin = z.string().regex(/^\d{4,8}$/);
export async function legacyLte(device?: string) {
  const v = await routerOSVersion(device);
  return v && (v.major < 7 || (v.major === 7 && v.minor < 26));
}

export const lteTools: ToolModule = [
  defineTool({
    name: "list_lte_interfaces",
    title: "List LTE / 5G Interfaces",
    annotations: READ,
    description:
      "Lists cellular LTE/5G modem interfaces (`/interface lte print detail`) — APN profile, " +
      "network-mode, band, SIM slot, and running state.",
    inputSchema: {
      show_ids: z.boolean().optional().describe("Include stable row IDs for reset."),
      name_filter: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Listing LTE interfaces");
      const filters = a.name_filter ? [`name~${quoted(a.name_filter)}`] : [];
      const result = await executeMikrotikCommand(
        `/interface lte print detail${a.show_ids ? " show-ids" : ""}${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No LTE interfaces found."
        : `LTE INTERFACES:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "monitor_lte_interface",
    title: "Monitor LTE / 5G Signal & Modem Info",
    annotations: READ,
    description:
      `Reads live cellular metrics (\`/interface lte monitor ... once\`) — RSRP, RSRQ, SINR, RSSI, ` +
      `CQI, primary/CA bands, cell-id, operator PLMN, IMEI, IMSI, and registration status.${
        monitorHelp
      }`,
    inputSchema: {
      ...monitorOptions,
      name: z.string().default("lte1").describe("LTE interface name, e.g. 'lte1'"),
    },
    async handler(a, ctx) {
      if (hasMonitorOptions(a)) return readMonitor("/interface/lte", a, ctx);
      ctx.info(`Monitoring LTE interface: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface lte monitor [find name=${quoted(a.name)}] once`,
        ctx,
      );
      return isEmpty(result)
        ? `LTE interface '${a.name}' not found.`
        : `LTE MONITOR (${a.name}):\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "update_lte_interface",
    title: "Update LTE / 5G Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates an LTE/5G interface (`/interface lte set [find name=...]`) — APN profile, network-mode " +
      "(3g/lte/5g), band lock, PIN, allow-roaming, MTU, or disabled state. Supports `unset`.",
    inputSchema: {
      new_name: interfaceName()
        .optional()
        .describe("Rename the selected LTE interface after checking for collisions."),
      modem_init: lteFields["modem-init"]
        .optional()
        .describe(
          "Model-specific AT%CLCMD or AT^SYSCFGEX configuration applied on modem initialization. Empty clears it.",
        ),
      nr_band: lteFields["nr-band"].optional(),
      sms_read: z.boolean().optional(),
      operator: lteFields.operator.optional(),
      sms_protocol: z.enum(["mbim", "at", "qmi", "auto"]).optional(),

      name: z.string(),
      master: z.string().trim().min(1).optional(),
      apn_profile: lteFields["apn-profile"]
        .optional()
        .describe("One APN profile. Uses apn-profiles before 7.26."),
      apn_profiles: lteFields["apn-profiles"]
        .optional()
        .describe("Legacy APN list. RouterOS 7.26+ accepts only one profile."),
      network_mode: lteFields["network-mode"]
        .optional()
        .describe("Comma-separated gsm,3g,lte,5g. Use lte,5g for NSA or 5g alone for SA only."),
      band: lteFields.band.optional().describe("Comma-separated LTE bands to lock, e.g. '3,7,20'"),
      pin: z
        .union([ltePin, z.literal("")])
        .optional()
        .describe("SIM PIN or empty to clear. Incorrect attempts can lock the SIM."),
      allow_roaming: z.boolean().optional(),
      mtu: lteFields.mtu
        .optional()
        .describe("Use auto for network-advertised MTU on supported MBIM modems."),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: z
        .array(z.enum(["network-mode", "network_mode", "modem-init", "modem_init"]))
        .optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Updating LTE interface: name=${a.name}`);
      if (a.apn_profile && a.apn_profiles) return "Error: Supply only one APN parameter.";
      const unset = a.unset?.map((k: string) => k.replaceAll("_", "-")) ?? [];
      if (
        new Set(unset).size !== unset.length ||
        (unset.includes("network-mode") && a.network_mode !== undefined) ||
        (unset.includes("modem-init") && a.modem_init !== undefined)
      )
        return "Error: Supply each LTE property once, either as a value or in unset.";
      const old = a.master || a.apn_profile || a.apn_profiles ? await legacyLte(ctx.device) : null;
      if (old && a.master) return "Error: LTE master requires RouterOS 7.26 or later.";
      if (old === false && a.apn_profiles?.includes(","))
        return "Error: From 7.26, use one APN per LTE interface. Add extra APN interfaces with master and apn-profile.";
      const rename = await prepareRename("/interface lte", a, ctx);
      if (typeof rename === "string") return rename;
      const base = rename?.base ?? `/interface lte set [find name=${quoted(a.name)}]`;
      const cmd = new Cmd(base)
        .opt("name", a.new_name)
        .opt("master", a.master)
        .opt(
          old || (old == null && a.apn_profiles) ? "apn-profiles" : "apn-profile",
          a.apn_profile ?? a.apn_profiles,
        )
        .opt("network-mode", a.network_mode)
        .bool("sms-read", a.sms_read)
        .opt("sms-protocol", a.sms_protocol)
        .bool("allow-roaming", a.allow_roaming)
        .opt("mtu", a.mtu)
        .bool("disabled", a.disabled);
      for (const [key, value] of Object.entries({
        "nr-band": a.nr_band,
        operator: a.operator,
        band: a.band,
        "modem-init": a.modem_init,
        pin: a.pin,
        comment: a.comment,
      }))
        if (value !== undefined) cmd.set(key, value);
      const write = cmd.unset(unset).build();
      if (write === base) return "No updates specified.";
      try {
        if (rename) return await rename.write(write);
        const result = await executeMikrotikCommand(write, ctx);
        if (looksLikeError(result))
          return a.pin !== undefined
            ? "Error: LTE PIN update rejected. Verify the SIM before retrying."
            : a.modem_init !== undefined
              ? "Error: LTE initialization update rejected."
              : `Failed to update LTE interface: ${redactSecrets(result)}`;
        const details = await executeMikrotikCommand(
          `/interface lte print detail where name=${quoted(a.name)}`,
          ctx,
        );
        if (isEmpty(details) || looksLikeError(details))
          return "Error: LTE edit unconfirmed. Verify state before retrying.";
        return `LTE interface updated successfully:\n\n${redactSecrets(details)}`;
      } catch (error) {
        if (a.pin === undefined && a.modem_init === undefined) throw error;
        return "Error: LTE edit unconfirmed. Check the SIM before retrying.";
      }
    },
  }),

  defineTool({
    name: "list_lte_apn_profiles",
    title: "List LTE APN Profiles",
    annotations: READ,
    description: "Lists cellular APN profiles (`/interface lte apn print detail`).",
    async handler(_a, ctx) {
      ctx.info("Listing LTE APN profiles");
      const result = await executeMikrotikCommand("/interface lte apn print detail", ctx);
      return isEmpty(result)
        ? "No LTE APN profiles found."
        : `LTE APN PROFILES:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "create_lte_apn_profile",
    title: "Create LTE APN Profile",
    annotations: WRITE,
    description:
      "Creates an LTE APN profile (`/interface lte apn add`) with APN name, authentication, " +
      "IP type (auto/ipv4/ipv6), default route, and passthrough options.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      ipv6_interface: z.string().trim().min(1).optional(),
      use_network_apn: z.boolean().optional(),
      passthrough_mac: z.union([z.mac(), z.enum(["static", "auto"])]).optional(),
      passthrough_subnet_size: z
        .union([z.literal("auto"), z.number().int().min(16).max(32)])
        .optional(),

      name: z.string().describe("Profile name"),
      apn: z.string().describe("Carrier APN string, e.g. 'internet'"),
      authentication: z.enum(["none", "pap", "chap"]).optional(),
      user: z.string().optional(),
      password: z.string().optional(),
      ip_type: z.enum(["auto", "ipv4", "ipv6"]).optional(),
      add_default_route: z.boolean().optional(),
      default_route_distance: z
        .int()
        .min(1)
        .max(4294967295)
        .optional()
        .describe("Used when add_default_route is enabled."),
      use_peer_dns: z.boolean().optional(),
      passthrough_interface: z.string().optional(),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Creating LTE APN profile: name=${a.name}, apn=${a.apn}`);
      const cmd = new Cmd("/interface lte apn add")
        .set("name", a.name)
        .set("apn", a.apn)
        .opt("authentication", a.authentication)
        .opt("user", a.user)
        .opt("password", a.password)
        .opt("ip-type", a.ip_type)
        .bool("add-default-route", a.add_default_route ?? (a.copy_from ? undefined : true))
        .opt("default-route-distance", a.default_route_distance)
        .bool("use-peer-dns", a.use_peer_dns ?? (a.copy_from ? undefined : true))
        .opt("ipv6-interface", a.ipv6_interface)
        .bool("use-network-apn", a.use_network_apn)
        .opt("passthrough-mac", a.passthrough_mac)
        .opt("passthrough-subnet-size", a.passthrough_subnet_size)
        .opt("passthrough-interface", a.passthrough_interface)
        .opt("comment", a.comment);
      if (a.copy_from || a.password !== undefined)
        return addVerifiedRow("/interface lte apn", cmd, ctx, a).catch(
          () => "Error: APN creation unconfirmed. Check the table before retrying.",
        );
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result))
        return `Failed to create LTE APN profile: ${redactSecrets(result)}`;
      const details = await executeMikrotikCommand(
        `/interface lte apn print detail where name=${quoted(a.name)}`,
        ctx,
      );
      if (isEmpty(details) || looksLikeError(details))
        return "Error: APN creation unconfirmed. Check the table before retrying.";
      return `LTE APN profile created successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "remove_lte_apn_profile",
    title: "Remove LTE APN Profile",
    annotations: DESTRUCTIVE,
    description: "Deletes an LTE APN profile (`/interface lte apn remove [find name=...]`).",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing LTE APN profile: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface lte apn print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `LTE APN profile '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        `/interface lte apn remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove LTE APN profile: ${result}`;
      return `LTE APN profile '${a.name}' removed successfully.`;
    },
  }),
  defineTool({
    name: "manage_lte_esim",

    title: "Manage an existing LTE eSIM profile or modem",
    annotations: DANGEROUS,
    description:
      "Activate, deactivate, rename or delete one existing profile. Refresh profiles or send pending notifications for one LTE interface. Use profile .id for profile operations and LTE interface .id for modem operations. Changing profiles may disconnect management. force_delete disables a profile before deleting it. This may disconnect the router. Append force-delete to the confirmation for forced deletion. Omit confirm_target to preview.",
    inputSchema: {
      action: z.enum([
        "activate",
        "deactivate",
        "delete",
        "set-nickname",
        "refresh-profile-list",
        "send-notifications",
      ]),
      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      nickname: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .regex(/^[\p{L}\p{M}\p{N} _.-]+$/u)
        .optional(),
      confirm_target: z.string().optional(),
      confirm_delete: z.boolean().optional(),
      force_delete: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const action = z
        .enum([
          "activate",
          "deactivate",
          "delete",
          "set-nickname",
          "refresh-profile-list",
          "send-notifications",
        ])
        .parse(a.action);
      const modem = action === "refresh-profile-list" || action === "send-notifications";
      if ((action === "set-nickname") !== (a.nickname !== undefined))
        return "Error: Only set-nickname requires a nickname.";
      if (a.force_delete !== undefined && action !== "delete")
        return "Error: Only delete accepts force_delete.";
      const target = `${action} ${a.id}${a.force_delete ? " force-delete" : ""}`;
      if (a.confirm_target !== undefined && a.confirm_target !== target)
        return "Error: Confirm the selected action and ID.";
      if (a.confirm_target && action === "delete" && !a.confirm_delete)
        return "Error: Deletion requires separate approval and a recovery plan.";
      const check = new Cmd(
        modem
          ? "/interface lte print count-only where"
          : "/interface lte esim print count-only where",
      ).set(".id", a.id);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: Refresh the target list.";
      if (!a.confirm_target)
        return `Preview only. Review ${modem ? "LTE interface" : "eSIM profile"} and confirm ${target}.`;
      const cmd = new Cmd(`/interface lte esim ${action}`)
        .set(modem ? "interface" : "number", a.id)
        .opt("nickname", a.nickname)
        .bool("force-delete", a.force_delete);
      const result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 30000 });
      if (looksLikeError(result)) return "Error: eSIM operation rejected.";
      return "Request accepted. Refresh profiles and verify modem registration before retrying.";
    },
  }),
  defineTool({
    name: "inspect_lte_modem",

    title: "Check LTE or serial PPP modem signal, firmware or masked LTE eSIM ID",
    annotations: READ,
    description:
      "Select a stable interface ID. For /interface ppp-client at-chat use interface_type=ppp-client and an ID from list_serial_ppp. LTE is the default. Choose a metric or the fixed input AT+CSQ (signal) or AT+CGMR (firmware). Only LTE supports eid_suffix, which returns the last four EID digits. Results depend on modem support.",
    inputSchema: {
      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      interface_type: z.enum(["lte", "ppp-client"]).default("lte"),
      metric: z.enum(["signal", "firmware", "eid_suffix"]).optional(),
      as_value: z
        .boolean()
        .optional()
        .describe("Return JSON with output for an AT query or only eid_suffix for the eSIM ID."),
      input: modemDiagnostic.optional(),
      wait: z
        .boolean()
        .optional()
        .describe(
          "LTE at-chat only. Wait three seconds (default true), or return on the first modem output with false.",
        ),
    },
    async handler(a, ctx) {
      if ((a.input === undefined) === (a.metric === undefined))
        return "Error: Supply exactly one of metric or input.";
      const ppp = a.interface_type === "ppp-client";
      const eid = a.metric === "eid_suffix";
      if (a.wait !== undefined && (ppp || eid))
        return "Error: wait is available only for LTE at-chat signal and firmware queries.";
      if (ppp && eid) return "Error: EID is only available on an LTE interface.";
      const menu = ppp ? "/interface ppp-client" : "/interface lte";
      const check = new Cmd(`${menu} print count-only where`).set(".id", a.id);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: Modem interface unavailable. Refresh the selected table.";
      const cmd = eid
        ? new Cmd("/interface lte esim esim-id").set("interface", a.id)
        : new Cmd(`${menu} at-chat`)
            .set("number", a.id)
            .set("input", a.input === "AT+CSQ" || a.metric === "signal" ? "AT+CSQ" : "AT+CGMR")
            .bool("wait", ppp ? undefined : (a.wait ?? true));
      const raw = await executeMikrotikCommand(
        a.as_value ? cmd.raw("as-value").jsonResult(true) : cmd.build(),
        ctx,
        { maxMs: 10000 },
      ).catch(() => "");
      const failure = "Error: Modem diagnostic unavailable.";
      let value = raw;
      if (a.as_value) {
        try {
          const field = eid ? "eid" : "output";
          value = z.string().parse(JSON.parse(raw)?.[field]);
        } catch {
          return failure;
        }
      }
      if (
        looksLikeError(value) ||
        !value.trim() ||
        /^\s*(?:output:\s*)?(?:ERROR\b|\+CM[ES] ERROR:)/im.test(value)
      )
        return failure;
      if (eid) {
        const digits = value.match(/\b\d{32}\b/);
        if (!digits) return "Error: No recognizable EID.";
        const suffix = digits[0].slice(-4);
        return a.as_value ? JSON.stringify({ eid_suffix: suffix }) : `EID ending in ${suffix}`;
      }
      const output = redactSecrets(value)
        .replace(/\d{12,}/g, "[redacted]")
        .slice(0, 512);
      return a.as_value ? JSON.stringify({ output }) : output;
    },
  }),
  defineTool({
    name: "provision_lte_profile",

    title: "Provision an eSIM profile on one LTE modem",
    annotations: DANGEROUS,
    description:
      "Supply either activation_secret (full carrier code) or sm_dp_plus with matching_id. Codes may be single-use. Activation defaults to off and may disconnect management when enabled. force_confirmation accepts the profile without another prompt. Confirm both choices explicitly. Never retry automatically or put codes in the reason.",
    inputSchema: {
      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      activation_secret: z.string().min(1).max(2048).optional(),
      ...privateSampleOptions,
      sm_dp_plus: z.hostname().max(253).optional().describe("Carrier SM-DP+ server hostname."),
      matching_id: z
        .string()
        .min(1)
        .max(2048)
        .optional()
        .describe("Private carrier activation token for the selected SM-DP+ server."),
      sm_dp_plus_oid: z
        .string()
        .max(255)
        .regex(/^\d+(?:\.\d+)+$/)
        .optional()
        .describe("Optional carrier object identifier for the separate server and token form."),
      activate: z.boolean().optional(),
      force_confirmation: z.boolean().optional(),
      confirmation_secret: z.string().min(1).max(128).optional(),
      once: z
        .boolean()
        .optional()
        .describe("Request one progress sample. The carrier may still be processing the profile."),
      interval: monitorOptions.interval.describe(
        "Progress refresh interval from 20ms through 5s. Do not combine with once=true.",
      ),
      freeze_frame_interval: monitorOptions.freeze_frame_interval,
      without_paging: monitorOptions.without_paging,
      as_value: z
        .boolean()
        .optional()
        .describe(
          "Return a JSON progress sample, with status by default. This does not confirm registration.",
        ),
      proplist: z
        .array(z.enum(summaryFields["/interface/lte/esim"]!.values.split(" ")))
        .min(1)
        .max(4)
        .optional()
        .describe(
          "Distinct progress columns. Responses mask ICCID. Private files store the selected columns unmasked. Status is always checked.",
        ),
      confirm_modem: z
        .string()
        .describe(
          "Repeat the modem ID. Append activate and then force-confirmation, separated by spaces, for each enabled option.",
        ),
    },
    async handler(a, ctx) {
      if (
        a.activation_secret !== undefined
          ? a.sm_dp_plus !== undefined ||
            a.matching_id !== undefined ||
            a.sm_dp_plus_oid !== undefined
          : !a.sm_dp_plus || !a.matching_id
      )
        return "Error: Supply the full carrier code or the server hostname and matching ID, never both.";
      if (a.once && a.interval) return "Error: Choose one sample or an interval.";
      const logError = progressLogError(a);
      if (logError) return logError;
      if (a.proplist && new Set(a.proplist).size !== a.proplist.length)
        return "Error: Choose distinct progress columns.";
      const timing = monitorTiming(undefined, a.interval, a.freeze_frame_interval);
      if (typeof timing === "string") return timing;
      const target = [a.id, a.activate && "activate", a.force_confirmation && "force-confirmation"]
        .filter(Boolean)
        .join(" ");
      if (target !== a.confirm_modem)
        return "Error: Confirm the exact modem ID and enabled options.";
      const check = new Cmd("/interface lte print count-only where").set(".id", a.id);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: LTE modem not found.";
      try {
        const version = await routerOSVersion(ctx.device);
        if (
          a.progress_file ||
          (version && (version.major < 7 || (version.major === 7 && version.minor < 25)))
        ) {
          const args = await inspectArguments("/interface/lte/esim/provision", ctx, true).catch(
            () => undefined,
          );
          const required = [
            "activate",
            "proplist",
            "interface",
            ...(a.activation_secret ? ["activation-code"] : ["sm-dp-plus", "matching-id"]),
          ];
          if (a.progress_file) required.push("file");
          if (a.append) required.push("append");
          if (a.sm_dp_plus_oid) required.push("sm-dp-plus-oid");
          if (a.confirmation_secret) required.push("confirmation-code");
          if (a.force_confirmation !== undefined) required.push("force-confirmation");
          if (a.freeze_frame_interval) required.push("freeze-frame-interval");
          if (a.once) required.push("once");
          if (a.interval) required.push("interval");
          if (a.without_paging) required.push("without-paging");
          if (!a.progress_file && (a.as_value || a.proplist)) required.push("as-value");
          if (!args || required.some((key) => !args.has(key)))
            return "Error: Provisioning options unavailable. No carrier code submitted.";
        }
        const selected = a.proplist ?? ["status"];
        // Request a structured receipt for projection without submitting the carrier code twice.
        const structured = a.as_value || !!a.proplist;
        const cmd = new Cmd("/interface lte esim provision")
          .set("interface", a.id)
          .opt("activation-code", a.activation_secret)
          .opt("sm-dp-plus", a.sm_dp_plus)
          .opt("matching-id", a.matching_id)
          .opt("sm-dp-plus-oid", a.sm_dp_plus_oid)
          .opt("confirmation-code", a.confirmation_secret)
          .bool("activate", a.activate ?? false)
          .bool("force-confirmation", a.force_confirmation)
          .raw(a.once ? "once" : undefined)
          .opt("interval", timing.stepMs && `${timing.stepMs}ms`)
          .opt("freeze-frame-interval", timing.refreshMs && `${timing.refreshMs}ms`)
          .raw(a.without_paging ? "without-paging" : undefined)
          .raw(structured && !a.progress_file ? "as-value" : undefined)
          .set("proplist", [...new Set([...selected, "status"])].join(","));
        if (a.progress_file)
          return privateSample(
            progressFileCommand(cmd, a.progress_file, a.append),
            ctx,
            a.progress_file,
            "provision",
            a.as_value,
          );
        const result = await executeMikrotikCommand(
          structured ? cmd.jsonResult(true) : cmd.build(),
          ctx,
          { maxMs: 60000 },
        );
        const failure = "Error: Provisioning rejected. Check with the carrier before retrying.";
        if (looksLikeError(result)) return failure;
        const receipt = structured
          ? z
              .object({
                status: z.string().trim().min(1),
                iccid: z.string().optional(),
                spn: z.string().optional(),
                name: z.string().optional(),
              })
              .parse(JSON.parse(result))
          : undefined;
        if (
          /\b(?:error|failed|failure|rejected|could not|unable to|cancelled)\b/i.test(
            receipt?.status ?? result,
          )
        )
          return failure;
        if (receipt) {
          const visible: Record<string, string> = {};
          const secrets = [
            a.activation_secret,
            a.matching_id,
            a.confirmation_secret,
            ...(a.activation_secret?.split("$").slice(2) ?? []),
          ];
          for (const [key, value] of Object.entries(receipt)) {
            if (!selected.includes(key) || !value) continue;
            visible[key] =
              key === "iccid" || secrets.some((s) => s && value.includes(s))
                ? "[redacted]"
                : redactSecrets(value)
                    .replace(/\d{12,}/g, "[redacted]")
                    .slice(0, 256);
          }
          if (!Object.keys(visible).length)
            return "Error: No selected progress fields. Verify profiles before reusing a code.";
          return a.as_value
            ? JSON.stringify(visible)
            : Object.entries(visible)
                .map(([k, v]) => `${k}: ${v}`)
                .join("\n");
        }
        return a.activate
          ? "Provisioning and activation requested. Verify profile status and registration."
          : "Request submitted without activation. Refresh the profile list.";
      } catch {
        return "Error: Provisioning unconfirmed. Verify profiles before reusing a code.";
      }
    },
  }),
];
