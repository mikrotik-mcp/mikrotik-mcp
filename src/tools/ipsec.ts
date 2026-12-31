/**
 * IPsec (IKEv1 + IKEv2) — `/ip ipsec`.
 *
 * Covers the full IPsec stack: profiles (phase 1), peers (endpoints), identities
 * (auth), proposals (phase 2), and policies, each with CRUD, plus monitoring
 * (active-peers, installed-sa, flush, statistics).
 */
import { redactSecrets } from "../utils/redact-secrets";
import { waitForFile } from "../core/file-print";
import { cliOptions } from "./_cli-options";
import { projectedText } from "./_projected-rows";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { resolveSingleRowId, rowId } from "./_row-operation";
import { isRouterOS6, isRouterOS725OrLater } from "../core/routeros-v6";
import {
  DANGEROUS,
  WRITE_IDEMPOTENT,
  WRITE,
  READ,
  DESTRUCTIVE,
  defineTool,
} from "../core/registry";
import { wholeSecondTimer } from "../core/schema";
import { routerOSDurationNanos } from "../core/routeros-time";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
import type { ToolModule } from "../core/registry";
import {
  whereClause,
  yesno,
  commandUnsupported,
  looksLikeError,
  isEmpty,
  Cmd,
  quoted,
  quoteValue,
} from "../core/routeros";

const isAead = (name: string) => /^(?:aes-(?:128|192|256)-gcm|chacha20poly1305)$/.test(name.trim());
const proposalAuth = z
  .string()
  .optional()
  .describe(
    "For AES-GCM or ChaCha20-Poly1305 only, omit this field or supply an empty string. These algorithms provide authentication.",
  );
const lifetime = wholeSecondTimer("0s").optional();
const dpdInterval = wholeSecondTimer("disable-dpd")
  .refine(
    (value) => value === "disable-dpd" || (routerOSDurationNanos(value) ?? -1n) <= 3600000000000n,
    "Maximum DPD interval is 1h.",
  )
  .describe("Whole seconds from 0 to 3600. Use disable-dpd or 0s to turn DPD off.")
  .optional();
const peerPort = z
  .number()
  .int()
  .min(0)
  .max(65535)
  .describe("UDP port for IKE. Use 0 to clear a custom port.")
  .optional();

const publicFields = {
  profile:
    "name dh-group enc-algorithm hash-algorithm prf-algorithm lifetime nat-traversal ppk proposal-check lifebytes dpd-interval dpd-maximum-failures",
  peer: "name address profile exchange-mode local-address port passive send-initial-contact comment disabled",
  proposal: "name auth-algorithms enc-algorithms pfs-group lifetime comment disabled",
  policy:
    "peer src-address src-port dst-address dst-port protocol action level proposal tunnel sa-src-address sa-dst-address priority template group ipsec-protocols comment disabled",
};
type Named = Exclude<keyof typeof publicFields, "policy">;
const clearValues: Record<Named, Record<string, number | string>> = {
  profile: { lifebytes: 0, "prf-algorithm": "auto" },
  peer: { comment: "", port: 0, "local-address": "0.0.0.0" },
  proposal: { comment: "" },
};

function seconds(value: string) {
  return value === "disable-dpd"
    ? value
    : `${String(routerOSDurationNanos(value)! / 1000000000n)}s`;
}

// RouterOS accepts some settings without applying them. Return only the comparison result over SSH.
async function verifyIpsec(
  kind: keyof typeof publicFields,
  id: string,
  a: Record<string, unknown>,
  ctx: ToolContext,
) {
  const checks: string[] = [];
  const lists: string[] = [];
  const omitted: Record<string, string> = {
    lifebytes: "0",
    "prf-algorithm": "auto",
    "local-address": "0.0.0.0",
    address: "0.0.0.0/0",
    port: "0",
    passive: "no",
    template: "no",
  };
  for (const field of publicFields[kind].split(" ")) {
    const input = a[field.replaceAll("-", "_")];
    if (typeof input !== "string" && typeof input !== "boolean" && typeof input !== "number")
      continue;
    let value = typeof input === "boolean" ? yesno(input) : String(input);
    const get = new Cmd(`/ip ipsec ${kind} get`)
      .set("number", id)
      .set("value-name", field)
      .raw("as-string");
    const actual = `[:tostr [${get.build()}]]`;
    if (field === "lifetime" || field === "dpd-interval") {
      value = seconds(value);
      if (field === "dpd-interval" && value === "0s") value = "disable-dpd";
      if (value !== "disable-dpd") {
        const empty = kind === "profile" && value === "0s" ? ` || (${actual}="")` : "";
        checks.push(`(([:totime ${actual}]=[:totime ${quoted(value)}])${empty})`);
        continue;
      }
    }
    // RouterOS returns these sets in its own order, even after an explicit assignment.
    if (
      value.includes(",") &&
      ["dh-group", "enc-algorithm", "auth-algorithms", "enc-algorithms"].includes(field)
    ) {
      const expected = new Set(value.split(",").map((token) => token.trim()));
      const variable = `choices${lists.length}`;
      lists.push(`:local ${variable} [:toarray ${actual}]`);
      checks.push(`([:len $${variable}]=${expected.size})`);
      for (const token of expected)
        checks.push(`([:typeof [:find $${variable} ${quoted(token)}]]="num")`);
      continue;
    }
    if (["address", "src-address", "dst-address"].includes(field)) {
      if (z.ipv4().safeParse(value).success) value += "/32";
      if (z.ipv6().safeParse(value).success) value += "/128";
    }
    if ((field === "src-port" || field === "dst-port") && value === "0") value = "any";
    if (field === "protocol" && /^\d+$/.test(value))
      value = ({ 6: "tcp", 17: "udp", 1: "icmp" } as Record<string, string>)[value] ?? value;
    const empty = omitted[field] === value ? ` || (${actual}="")` : "";
    checks.push(`((${actual}=${quoted(value)})${empty})`);
  }
  if (!checks.length) return;
  const compare = `:put (${checks.join(" && ")})`;
  const script = lists.length ? `:do { ${lists.join("; ")}; ${compare} }` : compare;
  const ok = await executeMikrotikCommand(script, ctx).catch(() => "");
  if (ok.trim() !== "true")
    return `Error: IPsec ${kind} settings unconfirmed on ${id}. Read the row before retrying.`;
}

async function writeNamed(
  kind: Named,
  create: boolean,
  input: Record<string, unknown> & {
    name: string;
    new_name?: string;
    copy_from?: string;
    unset?: string[];
    enc_algorithms?: string;
    auth_algorithms?: string;
    ppk_secret?: string;
  },
  ctx: ToolContext,
) {
  const path = `/ip ipsec ${kind}` as const;
  const fresh = create && !input.copy_from;
  const a: Record<string, unknown> = { ...input, name: create ? input.name : input.new_name };
  for (const key of input.unset ?? []) {
    const field = key.replaceAll("_", "-");
    const prop = field.replaceAll("-", "_");
    if (!Object.hasOwn(clearValues[kind], field) || a[prop] !== undefined)
      return "Error: Unsupported, duplicate or conflicting IPsec unset.";
    a[prop] = clearValues[kind][field];
  }
  if (kind === "proposal") {
    const aead = input.enc_algorithms?.split(",").every(isAead);
    if (aead && input.auth_algorithms)
      return "Error: AEAD provides authentication. Omit auth_algorithms.";
    if (!aead && input.auth_algorithms === "")
      return "Error: Supply only AEAD encryption algorithms to clear separate authentication.";
    if (aead) a.auth_algorithms = "";
    if (fresh) {
      a.auth_algorithms ??= "sha256";
      a.enc_algorithms ??= "aes-256-cbc";
      a.pfs_group ??= "modp2048";
    }
  }
  if (kind === "profile") {
    if (fresh) {
      a.dh_group ??= "modp2048";
      a.hash_algorithm ??= "sha256";
    }
    if (
      typeof a.dpd_interval === "string" &&
      ["disable-dpd", "0s"].includes(seconds(a.dpd_interval)) &&
      a.dpd_maximum_failures !== undefined
    )
      return "Error: Omit dpd_maximum_failures when DPD is disabled.";
  }
  if (kind === "peer") {
    if (fresh) a.exchange_mode ??= "ike2";
    if (a.passive && a.port) return "Error: A passive peer ignores the custom port.";
  }
  const cmd = new Cmd(create ? `${path} add` : `${path} set`);
  const initial = cmd.build();
  for (const field of publicFields[kind].split(" ")) {
    const value = a[field.replaceAll("-", "_")];
    if (typeof value === "boolean") {
      if (!(create && field === "disabled" && !value)) cmd.bool(field, value);
    } else if (typeof value === "string" || typeof value === "number") {
      if (value === "" && field !== "comment" && field !== "auth-algorithms")
        return `Error: Supply a nonempty ${field}.`;
      cmd.set(
        field,
        field === "lifetime" || field === "dpd-interval" ? seconds(String(value)) : value,
      );
    }
  }
  if (kind === "peer" && (input.ppk_secret !== undefined || input.copy_from))
    cmd.set("ppk-secret", input.ppk_secret ?? "");
  if (cmd.build() === initial) return "No updates specified.";
  const verify = (id: string) =>
    verifyIpsec(kind, id, { ...a, name: input.new_name ?? input.name }, ctx);
  if (create) {
    const findCreated = input.copy_from
      ? new Cmd(`${path} find where`).set("name", input.name)
      : undefined;
    return addVerifiedRow(
      path,
      cmd,
      ctx,
      { copy_from: input.copy_from, findCreated },
      verify,
    ).catch(() => "Error: IPsec creation unconfirmed. Verify state before retrying.");
  }
  const id = await resolveSingleRowId(path, "name", input.name, undefined, ctx);
  if (!id) return "Error: IPsec row missing or ambiguous. No changes made.";
  const result = await executeMikrotikCommand(cmd.set("numbers", id).build(), ctx).catch(
    () => undefined,
  );
  if (result === undefined) return "Error: IPsec update unconfirmed. Read the row before retrying.";
  if (looksLikeError(result)) return "Error: RouterOS rejected the edit.";
  return (await verify(id)) ?? `Updated and verified ${id} in ${path}.`;
}

async function removeNamed(kind: Named, name: string, ctx: ToolContext) {
  const path = `/ip ipsec ${kind}` as const;
  const id = await resolveSingleRowId(path, "name", name, undefined, ctx);
  if (!id) return "Error: IPsec row not found or ambiguous. Nothing removed.";
  const result = await executeMikrotikCommand(
    new Cmd(`${path} remove`).set("numbers", id).build(),
    ctx,
  );
  if (looksLikeError(result)) return "Error: RouterOS rejected removal.";
  const check = new Cmd(`${path} print count-only where`).set(".id", id);
  if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
    return "Error: IPsec removal unconfirmed.";
  return `Removed IPsec ${kind} ${id}.`;
}

function policyConflict(a: Record<string, unknown>) {
  const supplied = (fields: string[]) => fields.some((key) => a[key] !== undefined);
  const encryption = [
    "peer",
    "level",
    "tunnel",
    "sa_src_address",
    "sa_dst_address",
    "ipsec_protocols",
  ];
  if (a.template && supplied([...encryption, "action", "src_port", "dst_port"]))
    return "Error: IPsec templates ignore ports, action and peer-specific settings.";
  if ((a.action === "none" || a.action === "discard") && supplied([...encryption, "proposal"]))
    return "Error: Omit encryption settings for none or discard policies.";
}

const policyPort = z
  .union([z.literal("any"), z.number().int().min(0).max(65535)])
  .optional()
  .describe("Port to match. Use any or 0 for all ports.");
const IdentityAuth = z.enum([
  "pre-shared-key",
  "digital-signature",
  "eap",
  "eap-radius",
  "pre-shared-key-xauth",
  "rsa-key",
  "rsa-signature-hybrid",
  "rsa-signature",
]);
const eapMethods = z
  .string()
  .regex(/^eap-(?:tls|ttls|peap|mschapv2)(?:,eap-(?:tls|ttls|peap|mschapv2))*$/)
  .describe(
    "For auth_method=eap only. Comma-separated eap-tls, eap-ttls, eap-peap or eap-mschapv2 in preference order.",
  );
const identityPath = "/ip ipsec identity";

function identityValue(id: string, field: string) {
  return new Cmd(`${identityPath} get`)
    .set("number", id)
    .set("value-name", field)
    .raw("as-string")
    .build();
}

// RouterOS accepts EAP and certificate options on a PSK row without applying them.
async function identityMethod(
  a: {
    auth_method?: z.infer<typeof IdentityAuth>;
    id?: string;
    certificate?: string;
    remote_certificate?: string;
    match_by?: string;
    eap_methods?: string;
  },
  ctx: ToolContext,
) {
  let method = a.auth_method;
  if (!a.id && method === "eap" && !a.eap_methods)
    return { error: "Error: Supply eap_methods when creating an EAP identity." };
  if (method === "rsa-signature" && (await isRouterOS725OrLater(ctx))) method = "digital-signature";
  if (a.eap_methods || a.certificate || a.remote_certificate || a.match_by === "certificate") {
    const current =
      method ??
      (a.id
        ? (
            await executeMikrotikCommand(`:put [${identityValue(a.id, "auth-method")}]`, ctx).catch(
              () => "",
            )
          ).trim()
        : undefined);
    if (!IdentityAuth.safeParse(current).success)
      return { error: "Error: Cannot verify the identity authentication method." };
    if (a.eap_methods && current !== "eap")
      return { error: "Error: eap_methods requires auth_method=eap." };
    if (
      (a.certificate || a.remote_certificate || a.match_by === "certificate") &&
      (current === "pre-shared-key" || current === "pre-shared-key-xauth")
    )
      return { error: "Error: A pre-shared-key identity does not use certificate bindings." };
  }
  return { method };
}

// CHR returns empty values for these explicit defaults.
const identityDefaults: Record<string, string> = {
  "mode-config": "none",
  "remote-certificate": "none",
  "policy-template-group": "default",
  "match-by": "remote-id",
  "my-id": "auto",
  "remote-id": "auto",
};
async function verifyIdentity(id: string, a: Record<string, unknown>, ctx: ToolContext) {
  const checks: string[] = [];
  for (const field of [
    "peer",
    "auth-method",
    "my-id",
    "remote-id",
    "eap-methods",
    "certificate",
    "remote-certificate",
    "generate-policy",
    "mode-config",
    "policy-template-group",
    "notrack-chain",
    "match-by",
    "disabled",
    "comment",
  ]) {
    const input = a[field.replaceAll("-", "_")];
    const value = typeof input === "boolean" ? yesno(input) : input;
    if (typeof value !== "string") continue;
    const actual = `[:tostr [${identityValue(id, field)}]]`;
    const empty = identityDefaults[field] === value ? ` || (${actual}="")` : "";
    checks.push(`((${actual}=${quoted(value)})${empty})`);
  }
  if (!checks.length) return;
  const ok = await executeMikrotikCommand(`:put (${checks.join(" && ")})`, ctx).catch(() => "");
  if (ok.trim() !== "true")
    return "Error: IPsec identity settings unconfirmed. Read the row before retrying.";
}

const identityCredentials = cliOptions({
  key: z.string().trim().min(1).describe("RouterOS key name for RSA authentication"),
  "remote-key": z.string().trim().min(1).describe("RouterOS public key name for the peer"),
  username: z.string().min(1),
  password: z.string().min(1),
});
const identityOptions = cliOptions({
  "auth-method": IdentityAuth,
  "my-id": z.string().min(1),
  "remote-id": z.string().min(1),
  "match-by": z.enum(["remote-id", "certificate"]),
  "eap-methods": eapMethods,
  "notrack-chain": z.string().min(1),
  "policy-template-group": z.string().min(1),
  secret: z.string().min(1),
});

const keyLabel = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/);
const privateFile = z.string().regex(/^[A-Za-z0-9_-]{1,60}\.(?:pem|key)$/);
const publicFile = z.string().regex(/^[A-Za-z0-9_-]{1,60}\.pub$/);
const keyReceipt = z
  .boolean()
  .optional()
  .describe(
    "Return the native [] receipt only after verifying the key count, imported key type or public PEM file.",
  );
const materialInput = {
  request: z.discriminatedUnion("action", [
    z.strictObject({
      action: z.literal("generate"),
      name: keyLabel,
      bits: z.enum(["2048", "4096", "8192"]).default("4096"),
    }),
    z.strictObject({
      action: z.literal("import"),
      as_value: keyReceipt,
      name: keyLabel,
      file: privateFile,
      passphrase: z.string().min(1).max(512),
    }),
    z.strictObject({
      action: z.literal("import-unencrypted"),
      name: keyLabel,
      file: privateFile,
      as_value: keyReceipt,
    }),
    z.strictObject({
      action: z.literal("import-public"),
      name: keyLabel,
      file: publicFile,
      as_value: keyReceipt,
    }),
    z.strictObject({
      action: z.literal("export-public"),
      name: keyLabel,
      file: publicFile,
      as_value: keyReceipt,
    }),
    z.strictObject({
      action: z.literal("generate-psk"),
      as_value: keyReceipt,
      peer: keyLabel,
      count: z
        .number()
        .int()
        .min(1)
        .max(256)
        .optional()
        .describe("Batch limit of 256 keys per call. Defaults to one."),
      size: z
        .number()
        .int()
        .min(256)
        .max(1024)
        .optional()
        .describe("Explicit key size in bytes. Omit for the RouterOS default."),
    }),
  ]),
  confirm_target: z
    .string()
    .describe(
      "Repeat action, name or peer, then filename if applicable. Append supplied PSK count=N then size=N, or bits=8192 for 8192-bit RSA. Separate with spaces.",
    ),
};

async function isPublicKeyFile(file: string, ctx: ToolContext) {
  // Check the entire envelope on the device so a mislabeled private key never crosses SSH.
  const pem = "^-----BEGIN PUBLIC KEY-----[A-Za-z0-9/+ =\r\n]+-----END PUBLIC KEY-----[\r\n]*$";
  const probe = new Cmd(":local pem [/file get")
    .raw(quoted(file))
    .raw(`contents]; :put ($pem~${quoted(pem)})`);
  return (await executeMikrotikCommand(probe.build(), ctx)).trim() === "true";
}
const ipsecAddress = z.union([z.ipv4(), z.ipv6()]);

const peerMenu = "/ip/ipsec/peer";
const profileMenu = "/ip/ipsec/profile";
const proposalMenu = "/ip/ipsec/proposal";
const policyMenu = "/ip/ipsec/policy";
const identityMenu = "/ip/ipsec/identity";
export const ipsecResetWarnings: Readonly<Record<string, string>> = {
  "/interface/xfrm": "Repeat name, disabled=true and a numeric MTU on a disabled XFRM interface.",
  [profileMenu]:
    "Repeat the non-default name, all algorithms, lifetime, lifebytes, NAT traversal, current PPK mode, proposal check and DPD settings. Omit the failure count only if DPD is disabled. Disable dependent peers first.",
  [proposalMenu]:
    "Repeat name and disabled=true on a disabled non-default proposal. Disable dependent policies. Supply algorithms, PFS group and lifetime. Use empty auth-algorithms with AEAD.",
  [peerMenu]:
    "Repeat the disabled IKEv2 peer's name, address with prefix, profile and any local-address. Supply port for initiators (0 for default) and omit it for responders. Specify disabled=true, passive and send-initial-contact. Replace an existing PPK with ppk_secret. The preview restores the endpoint with set.",
  [policyMenu]:
    "Repeat disabled=true, template, both prefixes, protocol and proposal on a disabled static policy. Repeat group for a template. Otherwise repeat action, both ports and, for encryption, disabled peer, level, tunnel and ipsec-protocols. The preview restores both prefixes with set.",
  [identityMenu]:
    "Repeat disabled=true, disabled peer, auth-method, my-id, remote-id, match-by, generate-policy, mode-config, policy-template-group and any notrack-chain. For PSK replace ipsec_secret. For EAP repeat username, methods and remote certificate and replace ipsec_password. For digital signatures repeat both certificates.",
};
type ResetValues = Record<string, string | number | boolean>;
const resetArguments = (v: ResetValues) =>
  Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replaceAll("-", "_"), x]));
const prefix = z.union([z.cidrv4(), z.cidrv6()]);
const algorithmList = z.string().regex(/^[a-z0-9-]+(?:,[a-z0-9-]+)*$/);
const validTimer = wholeSecondTimer("1h", 1);

/** Pin the row and its traffic selectors before resetting any IPsec state. */
export function ipsecResetTarget(
  menu: string,
  path: string,
  id: string,
  v: ResetValues,
  credentials: Record<string, string | undefined>,
) {
  const error = `Error: ${ipsecResetWarnings[menu]}`;
  const find = new Cmd(`${path} find where`).set(".id", id);
  const repeat = (...fields: string[]) => {
    for (const k of fields) {
      const x = v[k];
      if (x === undefined || (typeof x === "string" && !x.trim())) return false;
      find.raw("and");
      if (typeof x === "boolean") find.bool(k, x);
      else find.set(k, x);
    }
    return true;
  };
  const target: { find: Cmd; guard?: string; reapply?: Cmd } = { find };
  if (menu !== profileMenu) {
    if (v.disabled !== true) return error;
    find.raw("and disabled=yes");
  }
  if (menu === profileMenu || menu === proposalMenu) {
    if (
      typeof v.name !== "string" ||
      v.name === "default" ||
      !repeat("name") ||
      !validTimer.safeParse(v.lifetime).success
    )
      return error;
    find.raw("and !default");
    const profile = menu === profileMenu;
    const uses = new Cmd(profile ? "/ip ipsec peer find where" : "/ip ipsec policy find where")
      .set(profile ? "profile" : "proposal", v.name)
      .raw("and disabled!=yes");
    target.guard = `[:len [${uses.build()}]]=0`;
    if (profile) {
      const interval = dpdInterval.safeParse(v["dpd-interval"]);
      if (
        !interval.success ||
        !interval.data ||
        !z.uint32().safeParse(v.lifebytes).success ||
        typeof v["nat-traversal"] !== "boolean" ||
        !repeat("ppk") ||
        ![
          "dh-group",
          "enc-algorithm",
          "hash-algorithm",
          "prf-algorithm",
          "ppk",
          "proposal-check",
        ].every((k) => algorithmList.safeParse(v[k]).success)
      )
        return error;
      const off = ["disable-dpd", "0s"].includes(seconds(interval.data));
      if (
        off
          ? v["dpd-maximum-failures"] !== undefined
          : !z.int().min(1).max(100).safeParse(v["dpd-maximum-failures"]).success
      )
        return error;
    } else {
      const enc = algorithmList.safeParse(v["enc-algorithms"]);
      if (!enc.success || !algorithmList.safeParse(v["pfs-group"]).success) return error;
      const aead = enc.data.split(",").every(isAead);
      if (
        aead ? v["auth-algorithms"] !== "" : !algorithmList.safeParse(v["auth-algorithms"]).success
      )
        return error;
    }
    return target;
  }
  find.raw("and !dynamic");
  if (menu === peerMenu) {
    if (
      v["exchange-mode"] !== "ike2" ||
      !prefix.safeParse(v.address).success ||
      (v["local-address"] !== undefined && !ipsecAddress.safeParse(v["local-address"]).success) ||
      typeof v.passive !== "boolean" ||
      typeof v["send-initial-contact"] !== "boolean" ||
      !repeat("name", "address", "exchange-mode", "profile")
    )
      return error;
    if (v["local-address"] === undefined) find.raw("and !local-address");
    else repeat("local-address");
    if (v.passive) {
      if (v.port !== undefined) return error;
      find.raw("and passive=yes");
    } else {
      if (typeof v.port !== "number" || !peerPort.safeParse(v.port).success) return error;
      if (v.port === 0) find.raw("and !port");
      else repeat("port");
      find.raw("and !passive");
    }
    // CHR 7.26rc4 loses address and port and forces passive mode on reset.
    target.reapply = new Cmd(`${path} set`)
      .set("numbers", id)
      .set("address", v.address!)
      .bool("passive", v.passive)
      .opt("port", v.port);
    return target;
  }
  if (menu === policyMenu) {
    find.raw("and !default and !active");
    if (
      typeof v.template !== "boolean" ||
      !prefix.safeParse(v["src-address"]).success ||
      !prefix.safeParse(v["dst-address"]).success ||
      !repeat("src-address", "dst-address", "protocol")
    )
      return error;
    // On 7.26rc4 both network selectors can become ::/0 despite explicit reset arguments.
    target.reapply = new Cmd(`${path} set`)
      .set("numbers", id)
      .set("src-address", v["src-address"]!)
      .set("dst-address", v["dst-address"]!);
    const issue = policyConflict(resetArguments(v));
    if (issue) return issue;
    if (v.template) {
      if (!repeat("template", "group", "proposal")) return error;
      return target;
    }
    find.raw("and !template");
    if (v.group !== undefined || !repeat("action", "src-port", "dst-port")) return error;
    if (v.action === "discard") return target;
    if (v.action !== "encrypt" || !repeat("proposal", "level", "tunnel", "ipsec-protocols"))
      return error;
  }
  if (!repeat("peer")) return error;
  const peer = new Cmd("/ip ipsec peer find where")
    .set("name", v.peer!)
    .raw("and !dynamic and disabled=yes");
  target.guard = `[:len [${peer.build()}]]=1`;
  if (menu === identityMenu) {
    find.raw("and !key and !remote-key");
    if (!repeat("auth-method", "generate-policy") || v["remote-id"] === "ignore") return error;
    for (const [key, def] of Object.entries(identityDefaults)) {
      if (key === "remote-certificate") continue;
      if (v[key] === def) find.raw(`and !${key}`);
      else if (!repeat(key)) return error;
    }
    if (v["notrack-chain"] === undefined) find.raw("and !notrack-chain");
    else if (!repeat("notrack-chain")) return error;
    const psk = v["auth-method"] === "pre-shared-key",
      eap = v["auth-method"] === "eap";
    if (psk !== !!credentials.ipsec_secret || eap !== !!credentials.ipsec_password) return error;
    if (psk) {
      find.raw("and !username");
      if (
        v["match-by"] !== "remote-id" ||
        v.certificate !== undefined ||
        v["remote-certificate"] !== undefined
      )
        return error;
    } else {
      if (v["remote-certificate"] === "none" || !repeat("remote-certificate")) return error;
      if (!eap && (v["auth-method"] !== "digital-signature" || !repeat("certificate")))
        return error;
    }
    if (eap) {
      if (
        v.certificate !== undefined ||
        !eapMethods.safeParse(v["eap-methods"]).success ||
        !repeat("username", "eap-methods")
      )
        return error;
      find.raw("and !certificate");
    } else if (v.username !== undefined || v["eap-methods"] !== undefined) return error;
  }
  return target;
}

/** Reuse the same on-device default and list comparisons as IPsec create and update. */
export async function verifyIpsecReset(
  ctx: ToolContext,
  menu: string,
  id: string,
  values: ResetValues,
) {
  const fields = resetArguments(values);
  if (menu === identityMenu) return verifyIdentity(id, fields, ctx);
  const kind =
    menu === profileMenu
      ? "profile"
      : menu === proposalMenu
        ? "proposal"
        : menu === peerMenu
          ? "peer"
          : "policy";
  return verifyIpsec(kind, id, fields, ctx);
}

async function readIpsecTable(
  read: Cmd,
  fields: string[],
  filters: Record<string, string | number | boolean | undefined>,
  ctx: ToolContext,
) {
  // Default as-value output omits lifetimes and traffic counters on live SAs.
  if (!(await isRouterOS6(ctx))) read.set("proplist", fields.filter((k) => k !== ".id").join(","));
  const predicates = Object.entries(filters).flatMap(([key, value]) =>
    value === undefined
      ? []
      : [
          typeof value === "boolean"
            ? new Cmd("").switch(key, value).build().trim()
            : `${key}=${quoted(value)}`,
        ],
  );
  if (predicates.length) read.raw("where").raw(predicates.join(" and "));
  return projectedText(read, fields, ctx);
}

export const ipsecTools: ToolModule = [
  // ── Profile (phase 1) — /ip ipsec profile ─────────────────────────────────
  defineTool({
    name: "create_ipsec_profile",
    title: "Create IPsec Phase-1 Profile",
    annotations: WRITE,
    description:
      "Creates an IPsec phase-1 profile (`/ip ipsec profile add`) — the IKE algorithm set" +
      " (DH group, encryption, hash, lifetime, NAT-T, DPD) shared by one or more peers." +
      " A profile governs IKE negotiation only; for the ESP/AH parameters negotiated inside" +
      " the tunnel use create_ipsec_proposal, for the remote endpoint use create_ipsec_peer," +
      " and for the authentication credentials use create_ipsec_identity." +
      " Returns the verified row ID. Review the saved settings before enabling a copy.",
    inputSchema: {
      copy_from: addSelectors.copy_from.describe(
        "Copy a stable .id into a new name. Omitted algorithms are inherited.",
      ),
      ppk: z.string().trim().min(1).describe("IKEv2 PPK mode or configured key name").optional(),
      proposal_check: z.enum(["obey", "strict", "claim", "exact"]).optional(),
      lifebytes: z.number().int().min(0).max(4294967295).optional(),

      name: z.string().min(1).describe("Name for the new IPsec profile"),
      dh_group: z.string().optional().describe("Diffie-Hellman group, e.g. 'modp2048'"),
      enc_algorithm: z.string().optional().describe("Encryption algorithm, e.g. 'aes-256'"),
      hash_algorithm: z.string().optional().describe("Hash algorithm, e.g. 'sha256'"),
      prf_algorithm: z.string().optional().describe("PRF algorithm, e.g. 'auto' or 'sha256'"),
      lifetime,
      nat_traversal: z.boolean().optional().describe("Enable NAT-T"),
      dpd_interval: dpdInterval,
      dpd_maximum_failures: z
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        .describe("DPD max failures before drop"),
    },
    async handler(a, ctx) {
      return writeNamed("profile", true, a, ctx);
    },
  }),

  defineTool({
    name: "list_ipsec_profiles",
    title: "List IPsec Phase-1 Profiles",
    annotations: READ,
    description:
      "Lists IPsec phase-1 profiles (`/ip ipsec profile print`) — the named IKE algorithm" +
      " sets configured on the device. Use to discover profile names before referencing one in" +
      " create_ipsec_peer or update_ipsec_peer. For phase-2 algorithm sets use list_ipsec_proposals;" +
      " for remote endpoints use list_ipsec_peers; for auth credentials use list_ipsec_identities;" +
      " for traffic selectors use list_ipsec_policies." +
      " Returns a table of all matching profiles or 'No IPsec profiles found.' if none exist." +
      " Optionally filter by partial name match via name_filter.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing IPsec profiles");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);

      const result = await executeMikrotikCommand(
        `/ip ipsec profile print${(await isRouterOS725OrLater(ctx)) ? " show-ids" : ""}${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result) ? "No IPsec profiles found." : `IPSEC PROFILES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_ipsec_profile",
    title: "Get IPsec Phase-1 Profile Details",
    annotations: READ,
    description:
      "Fetches full detail for a single IPsec phase-1 profile (`/ip ipsec profile print detail`)" +
      " by exact name — use when you need the full algorithm and DPD configuration of one entry." +
      " For all profiles use list_ipsec_profiles; for phase-2 details use get_ipsec_proposal." +
      " Returns the full detail block or a not-found message.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting IPsec profile details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/ip ipsec profile print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return isEmpty(result)
        ? `IPsec profile '${a.name}' not found.`
        : `IPSEC PROFILE DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_ipsec_profile",
    title: "Update IPsec Phase-1 Profile",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates an existing IPsec phase-1 profile (`/ip ipsec profile set`) by name —" +
      " changes IKE algorithm, lifetime, NAT-T, or DPD settings without recreating the profile." +
      " For phase-2 algorithm changes use update_ipsec_proposal; for peer endpoint changes use" +
      " update_ipsec_peer. Supply only the fields to change; unchanged fields are left as-is." +
      " Returns the verified row ID. Secret values are never read back.",
    inputSchema: {
      ppk: z.string().trim().min(1).describe("IKEv2 PPK mode or configured key name").optional(),
      proposal_check: z.enum(["obey", "strict", "claim", "exact"]).optional(),
      lifebytes: z.number().int().min(0).max(4294967295).optional(),

      unset: z
        .array(z.enum(["lifebytes", "prf_algorithm", "prf-algorithm"]))
        .optional()
        .describe("Restore the default values of these fields."),
      name: z.string().min(1).describe("Current name of the IPsec profile to update"),
      new_name: z.string().min(1).optional(),
      dh_group: z.string().optional(),
      enc_algorithm: z.string().optional(),
      hash_algorithm: z.string().optional(),
      prf_algorithm: z.string().optional(),
      lifetime,
      nat_traversal: z.boolean().optional(),
      dpd_interval: dpdInterval,
      dpd_maximum_failures: z.number().int().min(1).max(100).optional(),
    },
    async handler(a, ctx) {
      return writeNamed("profile", false, a, ctx);
    },
  }),

  defineTool({
    name: "remove_ipsec_profile",
    title: "Remove IPsec Phase-1 Profile",
    annotations: DESTRUCTIVE,
    description:
      "Removes an IPsec phase-1 profile (`/ip ipsec profile remove`) by exact name." +
      " Existence-checked before deletion — returns a not-found message if the profile" +
      " does not exist rather than erroring. Removing a profile that is still referenced by" +
      " active peers will cause those peers to lose their IKE algorithm configuration." +
      " For peers use remove_ipsec_peer; for proposals use remove_ipsec_proposal.",
    inputSchema: { name: z.string().min(1) },
    async handler(a, ctx) {
      return removeNamed("profile", a.name, ctx);
    },
  }),

  // ── Peer (phase 1 endpoint) — /ip ipsec peer ──────────────────────────────
  defineTool({
    name: "create_ipsec_peer",
    title: "Create IPsec Peer Endpoint",
    annotations: WRITE,
    description:
      "Creates an IPsec peer (`/ip ipsec peer add`) — the named remote-gateway entry" +
      " that controls IKE exchange mode, remote address, and local source address." +
      " Use to define the far-end of a site-to-site VPN or a road-warrior responder" +
      " (set address='0.0.0.0/0' and passive=true for responder-only)." +
      " A peer defines WHO and HOW to reach; for the authentication credentials use" +
      " create_ipsec_identity, for the IKE algorithm set use create_ipsec_profile, and for" +
      " the traffic selector use create_ipsec_policy." +
      " exchange_mode accepts 'main', 'aggressive', or 'ike2' (default 'ike2')." +
      " Returns the verified row ID. Review the saved settings before enabling a copy.",
    inputSchema: {
      copy_from: addSelectors.copy_from.describe(
        "Copy a stable .id with disabled=true. Review inherited settings before enabling. Supply a new address. Omitted ppk_secret is cleared.",
      ),
      ppk_secret: z.string().min(1).optional(),

      name: z.string().min(1).describe("Name for the new IPsec peer"),
      address: z
        .string()
        .optional()
        .describe("Remote address, e.g. '203.0.113.1' or '0.0.0.0/0' for responder"),
      profile: z.string().optional().describe("Phase-1 profile name"),
      exchange_mode: z
        .enum(["main", "aggressive", "ike2"])
        .optional()
        .describe("IKE exchange mode"),
      local_address: z.string().optional(),
      port: peerPort,
      passive: z.boolean().optional().describe("Passive (responder only)"),
      send_initial_contact: z.boolean().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      if (a.copy_from && !a.disabled) return "Error: Stage copies with disabled=true.";
      if (a.copy_from && !a.address?.trim()) return "Error: Supply the new peer address.";
      return writeNamed("peer", true, a, ctx);
    },
  }),

  defineTool({
    name: "list_ipsec_peers",
    title: "List IPsec Peer Endpoints",
    annotations: READ,
    description:
      "Lists configured IPsec peer entries (`/ip ipsec peer print`) — the static remote-gateway" +
      " definitions, not live sessions. Use to find peer names before passing them to" +
      " create_ipsec_identity, update_ipsec_peer, or remove_ipsec_peer." +
      " For live established IKE sessions use get_ipsec_active_peers instead." +
      " For phase-1 algorithm sets use list_ipsec_profiles; for auth bindings use" +
      " list_ipsec_identities. Optionally filter by partial name via name_filter." +
      " Returns a table of matching peers or 'No IPsec peers found.' if none exist.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing IPsec peers");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);

      const result = await executeMikrotikCommand(
        `/ip ipsec peer print${(await isRouterOS725OrLater(ctx)) ? " show-ids" : ""}${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result) ? "No IPsec peers found." : `IPSEC PEERS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "get_ipsec_peer",
    title: "Get IPsec Peer Endpoint Details",
    annotations: READ,
    description:
      "Fetches full detail for a single configured IPsec peer (`/ip ipsec peer print detail`)" +
      " by exact name. Use to inspect exchange mode, address, profile binding, and flags for" +
      " one peer entry. For all peers use list_ipsec_peers; for live session status use" +
      " get_ipsec_active_peers. Returns the full detail block or a not-found message.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting IPsec peer details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/ip ipsec peer print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return isEmpty(result)
        ? `IPsec peer '${a.name}' not found.`
        : `IPSEC PEER DETAILS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "update_ipsec_peer",
    title: "Update IPsec Peer Endpoint",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates an existing IPsec peer entry (`/ip ipsec peer set`) by name — changes" +
      " remote address, exchange mode, profile, local address, or passive flag without" +
      " removing and recreating the peer." +
      " For IKE algorithm changes use update_ipsec_profile; for auth credential changes" +
      " use create_ipsec_identity, update_ipsec_identity or remove_ipsec_identity." +
      " Supply only the fields to change; unchanged fields are left as-is." +
      " Returns the verified row ID. Secret values are never read back.",
    inputSchema: {
      ppk_secret: z.string().min(1).optional(),

      unset: z
        .array(z.enum(["comment", "port", "local_address", "local-address"]))
        .optional()
        .describe("Restore the default values of these fields."),
      name: z.string().min(1).describe("Current name of the IPsec peer to update"),
      new_name: z.string().min(1).optional(),
      address: z.string().optional(),
      profile: z.string().optional(),
      exchange_mode: z.enum(["main", "aggressive", "ike2"]).optional(),
      local_address: z.string().optional(),
      port: peerPort,
      passive: z.boolean().optional(),
      send_initial_contact: z.boolean().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      return writeNamed("peer", false, a, ctx);
    },
  }),

  defineTool({
    name: "remove_ipsec_peer",
    title: "Remove IPsec Peer Endpoint",
    annotations: DESTRUCTIVE,
    description:
      "Removes an IPsec peer entry (`/ip ipsec peer remove`) by exact name." +
      " Existence-checked before deletion — returns a not-found message if the peer" +
      " does not exist rather than erroring. Removing a peer tears down any active IKE" +
      " session associated with it; associated identities and policies remain and should" +
      " be cleaned up separately via remove_ipsec_identity and remove_ipsec_policy.",
    inputSchema: { name: z.string().min(1) },
    async handler(a, ctx) {
      return removeNamed("peer", a.name, ctx);
    },
  }),

  // ── Identity (auth) — /ip ipsec identity ──────────────────────────────────
  defineTool({
    name: "create_ipsec_identity",
    title: "Create IPsec Identity (Auth Binding)",
    annotations: WRITE,
    description:
      "Creates an IPsec identity (`/ip ipsec identity add`) — the authentication binding" +
      " that ties a peer to its credentials (pre-shared key, RSA certificate, or EAP)." +
      " An identity is mandatory alongside every peer before IKE negotiation can succeed." +
      " The peer field must match an existing peer name from list_ipsec_peers." +
      " auth_method supports PSK, XAuth, RSA key and signature modes," +
      " 'digital-signature', 'eap', or 'eap-radius'; supply secret for PSK," +
      " certificate for RSA/digital-signature." +
      " generate_policy ('port-override'/'port-strict') and mode_config enable dynamic" +
      " policy creation for road-warrior/IKEv2 EAP clients." +
      " For the remote endpoint use create_ipsec_peer; for traffic selectors use" +
      " create_ipsec_policy. Returns the verified identity ID. Check public policy and certificate settings with read_routeros_table on /ip/ipsec/identity.",
    inputSchema: {
      copy_from: addSelectors.copy_from.describe(
        "Copy a stable .id with disabled=true. Review inherited settings before enabling. Only static pre-shared-key sources. Supply a fresh secret and a peer without identities.",
      ),
      ...identityCredentials.schema,
      peer: z.string().describe("Peer name this identity authenticates"),
      auth_method: IdentityAuth.default("pre-shared-key").describe("Authentication method"),
      secret: z.string().optional().describe("Pre-shared key secret"),
      my_id: z.string().optional(),
      remote_id: z.string().optional(),
      match_by: z
        .enum(["remote-id", "certificate"])
        .optional()
        .describe("How the remote peer is matched to this identity"),
      generate_policy: z.enum(["no", "port-override", "port-strict"]).optional(),
      mode_config: z.string().optional(),
      policy_template_group: z.string().optional(),
      certificate: z.string().optional(),
      remote_certificate: z
        .string()
        .optional()
        .describe("Remote peer's certificate name (rsa/digital-signature auth)"),
      eap_methods: eapMethods.optional(),
      notrack_chain: z
        .string()
        .optional()
        .describe("Raw firewall chain to bypass connection tracking for matched traffic"),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      if (a.copy_from && !a.disabled) return "Error: Stage copies with disabled=true.";
      const { method, error } = await identityMethod(a, ctx);
      if (error) return error;
      const verify = (id: string) => verifyIdentity(id, { ...a, auth_method: method }, ctx);
      ctx.info(`Creating IPsec identity: peer=${a.peer}`);
      const builder = new Cmd("/ip ipsec identity add")
        .set("peer", a.peer)
        .set("auth-method", method ?? a.auth_method)
        .opt("secret", a.secret)
        .opt("my-id", a.my_id)
        .opt("remote-id", a.remote_id)
        .opt("match-by", a.match_by)
        .opt("generate-policy", a.generate_policy)
        .opt("mode-config", a.mode_config)
        .opt("policy-template-group", a.policy_template_group)
        .opt("certificate", a.certificate)
        .opt("remote-certificate", a.remote_certificate)
        .opt("eap-methods", a.eap_methods)
        .opt("notrack-chain", a.notrack_chain)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled);
      identityCredentials.append(builder, a);
      if (a.copy_from) {
        if (
          a.auth_method !== "pre-shared-key" ||
          !a.secret ||
          !a.peer ||
          a.password ||
          a.username ||
          a.key ||
          a.remote_key ||
          a.certificate ||
          a.remote_certificate ||
          a.eap_methods
        )
          return "Error: Copy only a pre-shared-key identity with a new secret and peer.";
        const path = "/ip ipsec identity";
        const source = new Cmd(`${path} print count-only where`)
          .set(".id", a.copy_from)
          .raw("and dynamic=no and auth-method=pre-shared-key");
        if ((await executeMikrotikCommand(source.build(), ctx)).trim() !== "1")
          return "Error: Select a static pre-shared-key identity.";
        const findCreated = new Cmd(`${path} find where`).set("peer", a.peer);
        return addVerifiedRow(
          path,
          builder,
          ctx,
          { copy_from: a.copy_from, findCreated },
          verify,
        ).catch(() => "Error: Identity copy unconfirmed. Verify state before retrying.");
      }
      return addVerifiedRow(identityPath, builder, ctx, {}, verify).catch(
        () => "Error: Identity creation unconfirmed. Check the table before retrying.",
      );
    },
  }),

  defineTool({
    name: "list_ipsec_identities",
    title: "List IPsec Identity (Auth) Bindings",
    annotations: READ,
    description:
      "Lists IPsec identity entries (`/ip ipsec identity print`) — the authentication" +
      " bindings that map peers to their credentials (PSK, certificate, EAP)." +
      " Use to find the internal `.id` needed by remove_ipsec_identity, or to audit which" +
      " auth method each peer uses. Secret values are masked." +
      " For peer endpoint configuration use list_ipsec_peers; for phase-1 algorithm sets" +
      " use list_ipsec_profiles. Optionally filter by partial peer name via peer_filter." +
      " Returns a table of matching identities or 'No IPsec identities found.' if none exist.",
    inputSchema: {
      peer_filter: z.string().optional().describe("Partial peer name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing IPsec identities");
      const filters: string[] = [];
      if (a.peer_filter) filters.push(`peer~${quoted(a.peer_filter)}`);

      const result = await executeMikrotikCommand(
        `/ip ipsec identity print${(await isRouterOS725OrLater(ctx)) ? " show-ids" : ""}${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No IPsec identities found."
        : `IPSEC IDENTITIES:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "remove_ipsec_identity",
    title: "Remove IPsec Identity (Auth Binding)",
    annotations: DESTRUCTIVE,
    description:
      "Removes an IPsec identity entry (`/ip ipsec identity remove`) by its internal `.id`" +
      " (e.g. '*1') obtained from list_ipsec_identities." +
      " Existence-checked before deletion — returns a not-found message if the ID is absent." +
      " Removing an identity leaves the peer entry intact but IKE negotiation will fail" +
      " without credentials; remove the peer afterwards with remove_ipsec_peer if needed." +
      " Identities have no update tool — to change credentials, remove and recreate via" +
      " create_ipsec_identity.",
    inputSchema: {
      identity_id: z.string().describe("Internal .id from list output, e.g. '*1'"),
    },
    async handler(a, ctx) {
      ctx.info(`Removing IPsec identity: identity_id=${a.identity_id}`);
      const count = await executeMikrotikCommand(
        `/ip ipsec identity print count-only where .id=${quoteValue(a.identity_id)}`,
        ctx,
      );
      if (count.trim() === "0") return `IPsec identity with ID '${a.identity_id}' not found.`;

      const result = await executeMikrotikCommand(
        `/ip ipsec identity remove [find .id=${quoteValue(a.identity_id)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove IPsec identity: ${result}`;
      return `IPsec identity '${a.identity_id}' removed successfully.`;
    },
  }),

  // ── Proposal (phase 2) — /ip ipsec proposal ───────────────────────────────
  defineTool({
    name: "create_ipsec_proposal",
    title: "Create IPsec Phase-2 Proposal",
    annotations: WRITE,
    description:
      "Creates an IPsec phase-2 proposal (`/ip ipsec proposal add`) — the named ESP/AH" +
      " algorithm set (auth, encryption, PFS group, SA lifetime) used by IPsec policies." +
      " A proposal defines WHAT transforms protect the data inside the tunnel; for IKE" +
      " algorithm settings (phase-1) use create_ipsec_profile instead." +
      " auth_algorithms e.g. 'sha256'; enc_algorithms e.g. 'aes-256-cbc'; pfs_group e.g." +
      " 'modp2048'; lifetime e.g. '30m'." +
      " Reference the proposal name in create_ipsec_policy via the proposal field." +
      " Returns the verified row ID. Review the saved settings before enabling a copy.",
    inputSchema: {
      copy_from: addSelectors.copy_from.describe(
        "Copy a stable .id with disabled=true. Review inherited settings before enabling.",
      ),
      name: z.string().min(1).describe("Name for the new IPsec proposal"),
      auth_algorithms: proposalAuth,
      enc_algorithms: z.string().optional().describe("Encryption algorithms, e.g. 'aes-256-cbc'"),
      pfs_group: z.string().optional().describe("PFS group, e.g. 'modp2048'"),
      lifetime,
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      if (a.copy_from && !a.disabled) return "Error: Stage copies with disabled=true.";
      return writeNamed("proposal", true, a, ctx);
    },
  }),

  defineTool({
    name: "list_ipsec_proposals",
    title: "List IPsec Phase-2 Proposals",
    annotations: READ,
    description:
      "Lists IPsec phase-2 proposal entries (`/ip ipsec proposal print`) — the named ESP/AH" +
      " algorithm sets available for use by policies." +
      " Use to discover proposal names before referencing one in create_ipsec_policy." +
      " For IKE/phase-1 algorithm sets use list_ipsec_profiles; for traffic selectors" +
      " use list_ipsec_policies. Optionally filter by partial name via name_filter." +
      " Returns a table of matching proposals or 'No IPsec proposals found.' if none exist.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing IPsec proposals");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);

      const result = await executeMikrotikCommand(
        `/ip ipsec proposal print${(await isRouterOS725OrLater(ctx)) ? " show-ids" : ""}${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result) ? "No IPsec proposals found." : `IPSEC PROPOSALS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_ipsec_proposal",
    title: "Get IPsec Phase-2 Proposal Details",
    annotations: READ,
    description:
      "Fetches full detail for a single IPsec phase-2 proposal (`/ip ipsec proposal print detail`)" +
      " by exact name. Use when you need the complete algorithm configuration of one proposal." +
      " For all proposals use list_ipsec_proposals; for phase-1 IKE profile detail use" +
      " get_ipsec_profile. Returns the full detail block or a not-found message.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting IPsec proposal details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/ip ipsec proposal print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return isEmpty(result)
        ? `IPsec proposal '${a.name}' not found.`
        : `IPSEC PROPOSAL DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_ipsec_proposal",
    title: "Update IPsec Phase-2 Proposal",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates an existing IPsec phase-2 proposal (`/ip ipsec proposal set`) by name —" +
      " changes ESP/AH auth algorithms, encryption algorithms, PFS group, or SA lifetime" +
      " without recreating the proposal." +
      " For IKE/phase-1 algorithm changes use update_ipsec_profile." +
      " Supply only the fields to change; unchanged fields are left as-is." +
      " Returns the verified row ID. Secret values are never read back.",
    inputSchema: {
      unset: z
        .array(z.enum(["comment"]))
        .optional()
        .describe("Restore the default values of these fields."),
      name: z.string().min(1).describe("Current name of the IPsec proposal to update"),
      new_name: z.string().min(1).optional(),
      auth_algorithms: proposalAuth,
      enc_algorithms: z.string().optional(),
      pfs_group: z.string().optional(),
      lifetime,
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      return writeNamed("proposal", false, a, ctx);
    },
  }),

  defineTool({
    name: "remove_ipsec_proposal",
    title: "Remove IPsec Phase-2 Proposal",
    annotations: DESTRUCTIVE,
    description:
      "Removes an IPsec phase-2 proposal (`/ip ipsec proposal remove`) by exact name." +
      " Existence-checked before deletion — returns a not-found message if the proposal" +
      " does not exist rather than erroring. Removing a proposal referenced by active" +
      " policies will cause those policies to lose their SA parameters." +
      " For phase-1 profiles use remove_ipsec_profile; for peers use remove_ipsec_peer.",
    inputSchema: { name: z.string().min(1) },
    async handler(a, ctx) {
      return removeNamed("proposal", a.name, ctx);
    },
  }),

  // ── Policy — /ip ipsec policy ─────────────────────────────────────────────
  defineTool({
    name: "create_ipsec_policy",
    title: "Create IPsec Traffic Policy",
    annotations: WRITE,
    description:
      "Creates an IPsec policy (`/ip ipsec policy add`) — the traffic selector that decides" +
      " which source/destination subnet pairs are encrypted, discarded, or passed through," +
      " and how (tunnel vs transport mode, which peer and proposal to use)." +
      " A policy is the glue between traffic and a configured peer+proposal; for the peer" +
      " endpoint use create_ipsec_peer, for ESP/AH algorithms use create_ipsec_proposal." +
      " action accepts 'encrypt' (default), 'discard', or 'none'; tunnel=true enables tunnel" +
      " mode (site-to-site VPN); set template=true for a policy template used with" +
      " generate_policy on the identity (road-warrior / dynamic-IP clients)." +
      " src_address and dst_address are CIDR subnets, e.g. '10.0.0.0/24'." +
      " Returns the verified row ID. Review the saved settings before enabling a copy.",
    inputSchema: {
      copy_from: addSelectors.copy_from.describe(
        "Copy a stable .id with disabled=true. Review inherited settings before enabling.",
      ),
      ipsec_protocols: z.enum(["esp", "ah"]).optional(),
      place_before: z
        .string()
        .regex(/^\*[0-9A-Fa-f]+$/)
        .optional(),

      peer: z.string().optional().describe("Peer name this policy applies to"),
      src_address: z.string().optional().describe("Source subnet, e.g. '10.0.0.0/24'"),
      src_port: policyPort,
      dst_address: z.string().optional().describe("Destination subnet, e.g. '10.0.1.0/24'"),
      dst_port: policyPort,
      protocol: z.string().optional(),
      action: z.enum(["encrypt", "discard", "none"]).optional(),
      level: z.enum(["require", "unique", "use"]).optional(),
      proposal: z.string().optional().describe("Phase-2 proposal name"),
      tunnel: z.boolean().optional().describe("Tunnel mode (vs transport)"),
      sa_src_address: z.string().optional(),
      sa_dst_address: z.string().optional(),
      priority: z.number().int().min(0).optional().describe("Policy ordering priority"),
      template: z.boolean().optional().describe("Policy template (for dynamic policies)"),
      group: z.string().optional().describe("Policy template group (when template=true)"),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      const conflict = policyConflict(a);
      if (conflict) return conflict;
      if (a.copy_from && !a.disabled) return "Error: Stage copies with disabled=true.";
      if (a.priority !== undefined && (await isRouterOS725OrLater(ctx)))
        return "Error: IPsec policies use ordered rows, not a priority property.";
      ctx.info(`Creating IPsec policy: peer=${a.peer ?? "(none)"}`);
      const builder = new Cmd("/ip ipsec policy add")
        .opt("peer", a.peer)
        .opt("src-address", a.src_address)
        .opt("src-port", a.src_port)
        .opt("dst-address", a.dst_address)
        .opt("dst-port", a.dst_port)
        .opt("protocol", a.protocol)
        .opt("action", a.action ?? (a.copy_from || a.template ? undefined : "encrypt"))
        .opt("level", a.level)
        .opt("proposal", a.proposal)
        .bool(
          "tunnel",
          a.tunnel ??
            (a.copy_from || a.template || (a.action && a.action !== "encrypt") ? undefined : true),
        )
        .opt("sa-src-address", a.sa_src_address)
        .opt("sa-dst-address", a.sa_dst_address)
        .opt("priority", a.priority)
        .bool("template", a.template)
        .opt("group", a.group)
        .opt("ipsec-protocols", a.ipsec_protocols)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled);
      if (a.copy_from) {
        const source = new Cmd("/ip ipsec policy print count-only where")
          .set(".id", a.copy_from)
          .raw("and dynamic=no");
        if ((await executeMikrotikCommand(source.build(), ctx)).trim() !== "1")
          return "Error: Select a static policy.";
      }
      return addVerifiedRow("/ip ipsec policy", builder, ctx, a, (id) =>
        verifyIpsec("policy", id, a, ctx),
      );
    },
  }),

  defineTool({
    name: "list_ipsec_policies",
    title: "List IPsec Traffic Policies",
    annotations: READ,
    description:
      "Lists all IPsec traffic policies (`/ip ipsec policy print`) — the traffic selectors" +
      " that control which subnet pairs are encrypted or discarded and via which peer/proposal." +
      " Use to find the internal `.id` needed by remove_ipsec_policy, or to audit which" +
      " traffic is encrypted. For peer endpoint entries use list_ipsec_peers; for phase-2" +
      " algorithm sets use list_ipsec_proposals; for live SA state use get_ipsec_installed_sa." +
      " Returns a table of all policies or 'No IPsec policies found.' if none exist.",
    async handler(_a, ctx) {
      ctx.info("Listing IPsec policies");
      const result = await executeMikrotikCommand(
        `/ip ipsec policy print${(await isRouterOS725OrLater(ctx)) ? " show-ids" : ""}`,
        ctx,
      );
      return isEmpty(result) ? "No IPsec policies found." : `IPSEC POLICIES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "remove_ipsec_policy",
    title: "Remove IPsec Traffic Policy",
    annotations: DESTRUCTIVE,
    description:
      "Removes an IPsec traffic policy (`/ip ipsec policy remove`) by its internal `.id`" +
      " (e.g. '*1') obtained from list_ipsec_policies." +
      " Existence-checked before deletion — returns a not-found message if the ID is absent." +
      " Removing a policy stops encrypting or discarding the matched traffic immediately;" +
      " the corresponding peer and proposal entries remain and can be removed separately" +
      " via remove_ipsec_peer and remove_ipsec_proposal.",
    inputSchema: {
      policy_id: z.string().describe("Internal .id from list output, e.g. '*1'"),
    },
    async handler(a, ctx) {
      ctx.info(`Removing IPsec policy: policy_id=${a.policy_id}`);
      const count = await executeMikrotikCommand(
        `/ip ipsec policy print count-only where .id=${quoteValue(a.policy_id)}`,
        ctx,
      );
      if (count.trim() === "0") return `IPsec policy with ID '${a.policy_id}' not found.`;

      const result = await executeMikrotikCommand(
        `/ip ipsec policy remove [find .id=${quoteValue(a.policy_id)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove IPsec policy: ${result}`;
      return `IPsec policy '${a.policy_id}' removed successfully.`;
    },
  }),

  // ── Monitoring ────────────────────────────────────────────────────────────
  defineTool({
    name: "get_ipsec_active_peers",
    title: "Get IPsec Active Peers (Live Sessions)",
    annotations: READ,
    description:
      "Returns the live runtime table of active IKE sessions (`/ip ipsec active-peers print`)" +
      " — which peers are currently up, their uptime, local/remote addresses, and SA counts." +
      " Use to diagnose tunnel health or confirm a peer came up after configuration changes." +
      " This is read-only runtime state; for the static peer configuration use list_ipsec_peers." +
      " For the installed ESP/AH SAs (data-plane) use get_ipsec_installed_sa." +
      " Use .id, remote-address and spii together for disconnect_ipsec_peer. Enable stats for traffic counters." +
      " Returns the active-peers table or 'No active IPsec peers.' if no tunnels are up.",
    inputSchema: {
      local_address: ipsecAddress.optional(),
      remote_address: ipsecAddress.optional(),
      side: z.enum(["initiator", "responder"]).optional(),
      state: z
        .enum([
          "spawning",
          "starting",
          "message-1-received",
          "message-1-sent",
          "message-2-received",
          "message-2-sent",
          "message-3-received",
          "message-3-sent",
          "message-4-received",
          "established",
          "expired",
          "no-phase1",
          "eap",
          "crypto",
          "qkd",
        ])
        .optional(),
      natt_peer: z.boolean().optional(),
      stats: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Getting IPsec active peers");
      const fields = [
        ".id",
        "id",
        "local-address",
        "remote-address",
        "port",
        "side",
        "state",
        "ph2-total",
        "last-seen",
        "uptime",
        "spii",
        "spir",
      ];
      if (a.stats) fields.push("rx-bytes", "rx-packets", "tx-bytes", "tx-packets");
      const result = await readIpsecTable(
        new Cmd("/ip ipsec active-peers print as-value").raw(a.stats ? "stats" : undefined),
        fields,
        {
          "local-address": a.local_address,
          "remote-address": a.remote_address,
          side: a.side,
          state: a.state,
          "natt-peer": a.natt_peer,
        },
        ctx,
      );
      if (result === undefined) return "Error: Unable to read active IPsec peers.";
      return isEmpty(result) ? "No active IPsec peers." : `IPSEC ACTIVE PEERS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_ipsec_installed_sa",
    title: "Get IPsec Installed Security Associations",
    annotations: READ,
    description:
      "Returns the live table of installed IPsec SAs (`/ip ipsec installed-sa print`) —" +
      " the kernel-level ESP/AH entries currently protecting data-plane traffic, including" +
      " SPI, cipher, lifetime remaining, and byte/packet counters." +
      " Use to confirm tunnel data-plane is active or to see which SAs will expire soon." +
      " For IKE control-plane sessions use get_ipsec_active_peers; for subsystem errors" +
      " use get_ipsec_statistics. To force renegotiation use flush_ipsec_installed_sa." +
      " Returns the installed-SA table or 'No installed IPsec SAs.' if none are present.",
    inputSchema: {
      src_address: ipsecAddress.optional(),
      dst_address: ipsecAddress.optional(),
      state: z.enum(["larval", "mature", "dying", "dead"]).optional(),
      spi: z.number().int().min(0).max(0xffffffff).optional(),
      seen_traffic: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Getting IPsec installed SAs");
      const result = await readIpsecTable(
        new Cmd("/ip ipsec installed-sa print as-value"),
        [
          "spi",
          "state",
          "src-address",
          "dst-address",
          "auth-algorithm",
          "enc-algorithm",
          "expires-in",
          "current-bytes",
          "current-packets",
        ],
        {
          "src-address": a.src_address,
          "dst-address": a.dst_address,
          state: a.state,
          spi: a.spi,
          "seen-traffic": a.seen_traffic,
        },
        ctx,
      );
      if (result === undefined) return "Unable to read installed IPsec SAs.";
      return isEmpty(result) ? "No installed IPsec SAs." : `IPSEC INSTALLED SAs:\n\n${result}`;
    },
  }),

  defineTool({
    name: "flush_ipsec_installed_sa",
    title: "Flush All IPsec Installed SAs (Force Rekey)",
    annotations: DESTRUCTIVE,
    description:
      "Flushes all installed IPsec SAs (`/ip ipsec installed-sa flush`) — removes every" +
      " kernel-level ESP/AH entry, forcing all active tunnels to immediately renegotiate" +
      " via IKE. Use to recover from stale or mismatched SAs after a proposal change, or" +
      " to trigger fresh key material without rebooting." +
      " This is disruptive — all tunnels drop momentarily until IKE re-establishes them." +
      " To inspect SAs before flushing use get_ipsec_installed_sa. To see if peers come" +
      " back up afterwards use get_ipsec_active_peers.",
    async handler(_a, ctx) {
      ctx.info("Flushing IPsec installed SAs");
      const result = await executeMikrotikCommand("/ip ipsec installed-sa flush", ctx);
      if (looksLikeError(result)) return `Failed to flush IPsec SAs: ${result}`;
      return "IPsec security associations flushed (tunnels will rekey).";
    },
  }),

  defineTool({
    name: "get_ipsec_statistics",
    title: "Get IPsec Subsystem Statistics",
    annotations: READ,
    description:
      "Returns aggregate IPsec subsystem counters (`/ip ipsec statistics print`) —" +
      " inbound and outbound errors, replay failures and policy mismatches." +
      " Use to spot packet-loss, replay errors, or policy mismatches at a global level." +
      " For per-SA byte/packet counters use get_ipsec_installed_sa; for live session" +
      " state use get_ipsec_active_peers." +
      " Returns the statistics block or 'No IPsec statistics available.' if the router" +
      " reports none.",
    async handler(_a, ctx) {
      ctx.info("Getting IPsec statistics");
      const result = await executeMikrotikCommand("/ip ipsec statistics print", ctx);
      return isEmpty(result) ? "No IPsec statistics available." : `IPSEC STATISTICS:\n\n${result}`;
    },
  }),
  defineTool({
    name: "update_ipsec_policy",

    title: "Edit one IPsec policy",
    annotations: DANGEROUS,
    description:
      "Edit traffic selectors, peer, proposal, group, SA endpoints and action for one policy. Changes can interrupt an active VPN. Confirm a fresh stable .id. Only supplied properties change. Clear the comment with unset.",
    inputSchema: {
      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      confirm: z.boolean(),
      unset: z.array(z.literal("comment")).max(1).optional(),
      peer: z.string().min(1).optional(),
      src_address: z.union([z.cidrv4(), z.cidrv6()]).optional(),
      dst_address: z.union([z.cidrv4(), z.cidrv6()]).optional(),
      src_port: policyPort,
      dst_port: policyPort,
      protocol: z.string().min(1).optional(),
      action: z.enum(["encrypt", "discard", "none"]).optional(),
      level: z.enum(["require", "unique", "use"]).optional(),
      tunnel: z.boolean().optional(),
      sa_src_address: z.union([z.ipv4(), z.ipv6()]).optional(),
      sa_dst_address: z.union([z.ipv4(), z.ipv6()]).optional(),
      proposal: z.string().min(1).optional(),
      ipsec_protocols: z.enum(["esp", "ah"]).optional(),
      template: z.boolean().optional(),
      group: z.string().min(1).optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const conflict = policyConflict(a);
      if (conflict) return conflict;
      if (!a.confirm) return "Error: Explicit confirmation required.";
      if (a.unset?.length && a.comment !== undefined)
        return "Error: Cannot set and clear the comment together.";

      const cmd = new Cmd("/ip ipsec policy set").set("numbers", a.id);
      const before = cmd.build();
      if (a.peer !== undefined) cmd.set("peer", a.peer);
      if (a.src_address !== undefined) cmd.set("src-address", a.src_address);
      if (a.dst_address !== undefined) cmd.set("dst-address", a.dst_address);
      if (a.src_port !== undefined) cmd.set("src-port", a.src_port);
      if (a.dst_port !== undefined) cmd.set("dst-port", a.dst_port);
      if (a.protocol !== undefined) cmd.set("protocol", a.protocol);
      if (a.action !== undefined) cmd.set("action", a.action);
      if (a.level !== undefined) cmd.set("level", a.level);
      if (a.tunnel !== undefined) cmd.bool("tunnel", a.tunnel);
      if (a.sa_src_address !== undefined) cmd.set("sa-src-address", a.sa_src_address);
      if (a.sa_dst_address !== undefined) cmd.set("sa-dst-address", a.sa_dst_address);
      if (a.proposal !== undefined) cmd.set("proposal", a.proposal);
      if (a.ipsec_protocols !== undefined) cmd.set("ipsec-protocols", a.ipsec_protocols);
      if (a.template !== undefined) cmd.bool("template", a.template);
      if (a.group !== undefined) cmd.set("group", a.group);
      if (a.comment !== undefined) cmd.set("comment", a.comment);
      if (a.disabled !== undefined) cmd.bool("disabled", a.disabled);
      cmd.unset(a.unset);
      if (cmd.build() === before) return "Error: No changes requested.";
      const check = new Cmd("/ip ipsec policy print count-only where").set(".id", a.id).build();
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "1")
        return "Error: Row missing or inaccessible.";
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: RouterOS rejected the edit.";
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "1")
        return "Error: Edit unconfirmed. Refresh the table before retrying.";
      return (
        (await verifyIpsec("policy", a.id, a.unset?.length ? { ...a, comment: "" } : a, ctx)) ??
        "Edit accepted and verified."
      );
    },
  }),
  defineTool({
    name: "disconnect_ipsec_peer",
    title: "Disconnect one active IPsec session",
    annotations: DANGEROUS,
    description:
      "Remove one live IKE session using its .id, remote-address and initiator SPI from get_ipsec_active_peers. May interrupt management access. The peer configuration is unchanged and the tunnel may reconnect immediately.",
    inputSchema: {
      numbers: rowId,
      expected_remote_address: ipsecAddress,
      expected_spii: z.string().regex(/^[0-9a-fA-F]{16}$/),
      confirm: z.literal(true),
    },
    async handler(a, ctx) {
      const find = new Cmd("/ip ipsec active-peers find where")
        .set(".id", a.numbers)
        .raw(
          `and remote-address=${quoted(a.expected_remote_address)} and spii=${quoted(a.expected_spii.toLowerCase())}`,
        )
        .build();
      const remove = new Cmd("/ip ipsec active-peers remove").raw("numbers=[:pick $ids 0]").build();
      const command = new Cmd(
        `:do { :local ids [${find}]; :if ([:len $ids]=1) do={ ${remove}; :put [:len [${find}]] } else={ :put "changed" } }`,
      ).build();
      const result = (await executeMikrotikCommand(command, ctx)).trim();
      if (result === "changed") return "Error: Session changed or missing. Refresh active peers.";
      if (result !== "0")
        return "Error: Disconnection unconfirmed. Refresh active peers before retrying.";
      return "IPsec session disconnected. The tunnel may renegotiate immediately.";
    },
  }),
  defineTool({
    name: "disconnect_all_ipsec_peers",

    title: "Disconnect all active IPsec peers",
    annotations: DANGEROUS,
    description:
      "This RouterOS operation disconnects ALL remote IPsec peers. Use disconnect_ipsec_peer for one session. Review get_ipsec_active_peers and confirm full impact, peer count and management recovery first. Connections can return immediately.",
    inputSchema: {
      expected_count: z.number().int().min(1).max(1000000),
      confirm_all: z.literal(true),
    },
    async handler(a, ctx) {
      const count = new Cmd("/ip ipsec active-peers print count-only").build();
      if ((await executeMikrotikCommand(count, ctx)).trim() !== String(a.expected_count))
        return "Error: Active peer count differs. Refresh and review all peers.";
      const raw = await executeMikrotikCommand(
        new Cmd("/ip ipsec active-peers kill-connections").build(),
        ctx,
      );
      if (looksLikeError(raw)) return "Error: RouterOS rejected peer disconnection.";
      return "Disconnection requested for all IPsec peers. Recheck active peers because tunnels can renegotiate immediately.";
    },
  }),
  defineTool({
    name: "update_ipsec_identity",

    title: "Edit an IPsec identity",
    annotations: DANGEROUS,
    description:
      "Change a peer, certificate binding, mode configuration or policy generation on one identity. Credentials change only when explicitly supplied. May break tunnel negotiation. Confirm a fresh stable .id. Only supplied properties change. Clear the comment with unset.",
    inputSchema: {
      ...identityCredentials.schema,
      ...identityOptions.schema,
      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      confirm: z.boolean(),
      unset: z.array(z.literal("comment")).max(1).optional(),
      peer: z.string().min(1).max(128).optional(),
      certificate: z.string().min(1).max(128).optional(),
      remote_certificate: z.string().min(1).max(128).optional(),
      mode_config: z.string().min(1).max(128).optional(),
      generate_policy: z.enum(["no", "port-override", "port-strict"]).optional(),
      disabled: z.boolean().optional(),
      comment: z.string().max(512).optional(),
    },
    async handler(a, ctx) {
      if (!a.confirm) return "Error: Explicit confirmation required.";
      if (a.unset?.length && a.comment !== undefined)
        return "Error: Cannot set and clear the comment together.";

      const cmd = new Cmd("/ip ipsec identity set").set("numbers", a.id);
      const before = cmd.build();
      identityCredentials.append(cmd, a);
      const { method, error } = await identityMethod(a, ctx);
      if (error) return error;
      const effective = { ...a, auth_method: method };
      identityOptions.append(cmd, effective);
      if (a.peer !== undefined) cmd.set("peer", a.peer);
      if (a.certificate !== undefined) cmd.set("certificate", a.certificate);
      if (a.remote_certificate !== undefined) cmd.set("remote-certificate", a.remote_certificate);
      if (a.mode_config !== undefined) cmd.set("mode-config", a.mode_config);
      if (a.generate_policy !== undefined) cmd.set("generate-policy", a.generate_policy);
      if (a.disabled !== undefined) cmd.bool("disabled", a.disabled);
      if (a.comment !== undefined) cmd.set("comment", a.comment);
      cmd.unset(a.unset);
      if (cmd.build() === before) return "Error: No changes requested.";
      const check = new Cmd("/ip ipsec identity print count-only where").set(".id", a.id).build();
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "1")
        return "Error: Row missing or inaccessible.";
      const result = await executeMikrotikCommand(cmd.build(), ctx).catch(() => undefined);
      if (result === undefined)
        return "Error: IPsec identity edit unconfirmed. Read the row before retrying.";
      if (looksLikeError(result)) return "Error: RouterOS rejected the edit.";
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "1")
        return "Error: Edit unconfirmed. Refresh the table before retrying.";
      return (
        (await verifyIdentity(
          a.id,
          a.unset?.length ? { ...effective, comment: "" } : effective,
          ctx,
        )) ?? "Edit accepted. Read the row again to confirm effective values."
      );
    },
  }),
  defineTool({
    name: "manage_ipsec_key_material",

    title: "Provision an IPsec key on the router",
    annotations: DANGEROUS,
    description:
      "Manage one IPsec peer's PSKs or local RSA keys. Generate RSA (8192 bits can block management for minutes), import a trusted local private file with a passphrase or explicitly import-unencrypted, import-public from a .pub or export only public PEM to a new .pub. No key output. Verify the peer first and inspect state after a timeout before retrying.",
    inputSchema: materialInput,
    async handler(input, ctx) {
      const { request: r, confirm_target } = z.object(materialInput).parse(input);
      const psk = r.action === "generate-psk";
      const label = psk ? r.peer : r.name;
      const exporting = r.action === "export-public";
      const target = [
        r.action,
        label,
        "file" in r && r.file,
        psk && r.count !== undefined && `count=${r.count}`,
        psk && r.size !== undefined && `size=${r.size}`,
        r.action === "generate" && r.bits === "8192" && "bits=8192",
      ]
        .filter(Boolean)
        .join(" ");
      if (confirm_target !== target) return "Error: Confirm the exact key action and target.";

      const uncertain = "Error: Key operation unconfirmed. Verify state before retrying.";
      try {
        let menu = psk ? "/ip ipsec peer" : "/ip ipsec key rsa";
        const named = () => new Cmd(`${menu} print count-only where`).set("name", label);
        const count = () => executeMikrotikCommand(named().build(), ctx);
        // Older RouterOS exposes RSA commands under key. Only fall back on the read.
        let found = await count().catch((error: unknown) => {
          if (!psk && commandUnsupported(String(error))) return "bad command name";
          throw error;
        });
        if (!psk && commandUnsupported(found)) {
          menu = "/ip ipsec key";
          found = await count();
        }
        if (found.trim() !== (psk || exporting ? "1" : "0"))
          return "Error: Key name conflict or missing peer or key.";
        if ("file" in r) {
          const fileCount = new Cmd("/file print count-only where").set("name", r.file);
          if (
            (await executeMikrotikCommand(fileCount.build(), ctx)).trim() !==
            (exporting ? "0" : "1")
          )
            return "Error: Verify local file or destination.";
        }
        let cmd: Cmd;
        let check: Cmd;
        let expected = 1;
        switch (r.action) {
          case "generate":
            cmd = new Cmd(`${menu} generate-key`).set("name", label).set("key-size", r.bits);
            check = named().raw("and private-key=yes and").set("key-size", r.bits);
            break;
          case "import-public":
          case "import-unencrypted":
          case "import": {
            const publicOnly = r.action === "import-public";
            if (publicOnly && !(await isPublicKeyFile(r.file, ctx)))
              return "Error: Expected one public PEM key.";
            cmd = new Cmd(`${menu} import`)
              .set("name", label)
              .set("file-name", r.file)
              .opt("passphrase", r.action === "import" ? r.passphrase : undefined);
            check = named()
              .raw("and")
              .set("private-key", publicOnly ? "no" : "yes");
            break;
          }
          case "export-public":
            if (
              (
                await executeMikrotikCommand(named().raw("and private-key=yes").build(), ctx)
              ).trim() !== "1"
            )
              return "Error: Export requires a private key.";
            cmd = new Cmd(`${menu} export-pub-key`).set("key", label).set("file-name", r.file);
            check = new Cmd("/file print count-only where").set("name", r.file).raw("and size>0");
            break;
          case "generate-psk": {
            check = new Cmd("/ip ipsec key psk print count-only where").set("peer", label);
            const before = (await executeMikrotikCommand(check.build(), ctx)).trim();
            if (!/^\d+$/.test(before)) return "Error: Could not count the peer's existing keys.";
            const amount = r.count ?? 1;
            expected = Number(before) + amount;
            cmd = new Cmd("/ip ipsec key psk generate")
              .set("peer", label)
              .set("count", amount)
              .opt("size", r.size);
            break;
          }
        }
        const structured = r.action !== "generate" && r.as_value;
        const write = structured ? cmd.receiptShape() : cmd.build();
        const guarded = exporting
          ? new Cmd(":if ([:len [/file find where")
              .set("name", r.file)
              .raw(']] != 0) do={ :error "destination exists" };')
              .raw(write)
              .build()
          : write;
        const result = await executeMikrotikCommand(guarded, ctx, { maxMs: 60000 });
        if (looksLikeError(result)) return "Error: IPsec key operation rejected.";
        const readCount = async () => (await executeMikrotikCommand(check.build(), ctx)).trim();
        if (exporting) {
          if (!(await waitForFile(readCount)) || !(await isPublicKeyFile(r.file, ctx)))
            return uncertain;
        } else if ((await readCount()) !== String(expected)) return uncertain;
        if (structured) return result.trim() === "array:0" ? "[]" : uncertain;
        return psk
          ? `Request submitted. Peer key count increased by ${r.count ?? 1}.`
          : "Request submitted. Verified the resulting key or public file on the router.";
      } catch (error) {
        if (r.action === "import" && /failure: key import failed/i.test(String(error)))
          return "Error: RouterOS rejected the key file. Verify the encryption format and passphrase. No unencrypted import was attempted.";
        return uncertain;
      }
    },
  }),
];
