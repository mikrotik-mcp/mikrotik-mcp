import { z } from "zod";
import type { ToolContext } from "../core/context";
import { Cmd } from "../core/routeros";
import { addressInterval, numeric } from "../core/address-interval";
import { adapterMac, ipv4Netmask } from "../core/schema";
import {
  canonicalAddress,
  effectiveCidr,
  interfaceNameError,
  ipv4NetworkError,
  ipv6AssignmentError,
  namedReferenceCondition,
  readRowValues,
  referenceCondition,
} from "./_row-operation";

const assignment = ["interface", "disabled"];
const neighbor = [...assignment, "address"];
export const addressResets = {
  "/ip/address": {
    path: "/ip address",
    required: neighbor,
    warning:
      "Repeat address, interface and disabled. Use CIDR or a plain address with netmask. Only /32 allows a separate peer network. Broadcast cannot be verified.",
  },
  "/ipv6/address": {
    path: "/ipv6 address",
    required: assignment,
    warning:
      "Repeat interface, disabled and address or from-pool. Reset can enable advertisements. Use advertise=false outside /64. Only manual link-local addresses support auto-link-local=false.",
  },
  "/ip/arp": {
    path: "/ip arp",
    required: neighbor,
    warning:
      "Repeat interface, address and disabled. Repeat mac-address unless published=true. Reset clears an omitted MAC and turns off publication by default.",
  },
  "/ipv6/neighbor": {
    path: "/ipv6 neighbor",
    required: neighbor,
    warning:
      "Repeat interface, address and disabled. An omitted MAC can persist. Check the mapping before enabling.",
  },
  "/ip/pool": {
    path: "/ip pool",
    required: ["ranges"],
    warning:
      "Specify replacement ranges for the pool. Repeat name, comment and next-pool to keep them. An omitted name is generated again.",
  },
  "/ip/vrf": {
    path: "/ip vrf",
    required: ["name", "interfaces", "disabled"],
    warning:
      "Repeat name, interfaces and disabled. Check membership and management access before changing a VRF. The built-in main VRF cannot be reset.",
  },
} as const;
type Menu = keyof typeof addressResets;
type Values = Record<string, string | number | boolean>;

/** Only these IP rows have a stored-field reset contract. */
export function addressResetMenu(menu: string): menu is Menu {
  return Object.hasOwn(addressResets, menu);
}

/** Check the complete replacement before RouterOS can enable a blank mapping or rewrite a mask. */
export async function addressResetError(ctx: ToolContext, menu: Menu, p: Values) {
  const rule = addressResets[menu];
  if (rule.required.some((key) => p[key] === undefined || !String(p[key]).trim()))
    return `Error: ${rule.warning}`;
  if (menu === "/ip/vrf" || menu === "/ip/pool") {
    if (p.name !== undefined && (typeof p.name !== "string" || !p.name.trim()))
      return "Error: Supply a nonempty name.";
    if (menu === "/ip/vrf" && p.name === "main") return "Error: Choose a custom VRF.";
    if (
      menu === "/ip/pool" &&
      String(p.ranges)
        .split(",")
        .some((s) => !addressInterval(s.trim(), 4))
    )
      return "Error: Supply IPv4 addresses, CIDRs or ascending IPv4 ranges.";
    return;
  }
  if (typeof p.interface !== "string") return "Error: Supply a complete interface name.";
  const address = String(p.address ?? "");
  if (menu === "/ip/address") {
    if (p.netmask !== undefined && !ipv4Netmask.safeParse(p.netmask).success)
      return "Error: Supply a contiguous IPv4 netmask.";
    const cidr = effectiveCidr(address, p.netmask as string | undefined);
    if (!cidr || cidr.split("/")[0] === "0.0.0.0")
      return "Error: Use a nonzero IPv4 address with netmask or supply only a CIDR address.";
    if (p.broadcast !== undefined && !z.ipv4().safeParse(p.broadcast).success)
      return "Error: Supply an IPv4 broadcast address.";
    const error = ipv4NetworkError(cidr, p.network);
    if (error) return error;
  } else if (menu === "/ipv6/address") {
    if (
      p["from-pool"] !== undefined &&
      (typeof p["from-pool"] !== "string" || !p["from-pool"].trim())
    )
      return "Error: Supply an IPv6 pool name.";
    if (!address && (!p["from-pool"] || p["from-pool"] === "none")) return `Error: ${rule.warning}`;
    if (address && !z.union([z.ipv6(), z.cidrv6()]).safeParse(address).success)
      return "Error: Supply an IPv6 address with an optional prefix length.";
    const error = ipv6AssignmentError(address, p.advertise, p["eui-64"], p["auto-link-local"]);
    if (error) return error;
    if (address.includes("/") && !address.endsWith("/64") && p.advertise === undefined)
      p.advertise = false;
  } else {
    if (!(menu === "/ip/arp" ? z.ipv4() : z.ipv6()).safeParse(address).success)
      return "Error: Supply a host address of the matching IP family.";
    if (p["mac-address"] !== undefined && !adapterMac.safeParse(p["mac-address"]).success)
      return "Error: Supply a six-byte MAC address.";
    if (menu === "/ip/arp" && !p["mac-address"] && p.published !== true)
      return `Error: ${rule.warning}`;
    if (menu === "/ipv6/neighbor") return; // checkNdProperties validates the interface during command construction.
  }
  return interfaceNameError(ctx, p.interface);
}

/** Compare stored values on the same ID. A delegated prefix can change while the host suffix stays fixed. */
export async function verifyAddressReset(ctx: ToolContext, menu: Menu, id: string, input: Values) {
  const { path } = addressResets[menu];
  const find = new Cmd(`${path} find where`).set(".id", id);
  const fields = { ...input };
  for (const key of ["comment", "interface"] as const)
    if (fields[key] !== undefined) {
      find.raw("and").raw(referenceCondition(key, String(fields[key])));
      delete fields[key];
    }
  if (menu === "/ip/address") {
    const cidr = effectiveCidr(String(fields.address), fields.netmask as string | undefined)!;
    fields.address = cidr.includes("/") ? cidr : `${cidr}/32`;
    delete fields.broadcast;
    delete fields.netmask;
  }
  if (menu === "/ipv6/address") {
    const address = String(fields.address || "::");
    fields.address = canonicalAddress(address.includes("/") ? address : `${address}/64`);
    if (fields["from-pool-policy"] === "recommended") fields["from-pool-policy"] = "";
  }
  if (menu === "/ip/pool") {
    const next = String(fields["next-pool"] ?? "none");
    if (next !== "none")
      find.raw("and").raw(namedReferenceCondition("/ip pool", "next-pool", next, true));
    else find.raw("and !next-pool");
    delete fields["next-pool"];
  }
  const keys = Object.keys(fields);
  const values = await readRowValues(ctx, path, find, keys);
  const failed = keys.filter((k, i) => {
    const actual = values?.[i];
    if (actual === undefined) return true;
    const value = String(fields[k]);
    if (k === "interfaces")
      return value.split(",").sort().join(";") !== actual.split(";").sort().join(";");
    if (k === "ranges")
      return (
        value
          .split(",")
          .map((s) => s.trim())
          .join(";") !== actual
      );
    if (k === "mac-address") return value.toUpperCase() !== actual.toUpperCase();
    if (
      k === "address" &&
      menu === "/ipv6/address" &&
      fields["from-pool"] &&
      fields["from-pool"] !== "none"
    ) {
      const [ip, bits] = value.split("/");
      return (
        !z.cidrv6().safeParse(actual).success ||
        actual.split("/")[1] !== bits ||
        BigInt.asUintN(128 - Number(bits), numeric(ip)) !==
          BigInt.asUintN(128 - Number(bits), numeric(actual.split("/")[0]))
      );
    }
    return actual !== (k === "address" ? canonicalAddress(value) : value);
  });
  if (!values || failed.length)
    return `Error: Reset unconfirmed${failed.length ? ` (${failed.join(", ")})` : ""}. Inspect the selected row before retrying.`;
  if (input.broadcast !== undefined)
    return "Reset accepted. Address and prefix verified. RouterOS does not expose broadcast for verification.";
  if (menu === "/ipv6/address" && (input["from-pool"] || input["eui-64"]))
    return "Reset accepted. Local settings verified. Verify prefix allocation and the effective IPv6 address separately.";
  return "Reset accepted. Requested settings verified. Review omitted defaults before enabling.";
}
