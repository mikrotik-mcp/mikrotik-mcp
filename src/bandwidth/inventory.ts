import { executeMikrotikJson } from "../core/connector";
import { createContext } from "../core/context";
import { Cmd } from "../core/routeros";
import { onConfigChanged, resolveDeviceName } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import type { BandwidthInventory } from "./types";

// The editor may cache these reads, but preflight always needs fresh RouterOS state.
async function readInventory(device: string, command: "/interface print" | "/ip address print") {
  assertDeviceAccess([device], "bandwidth_test", "READ");
  const { rows } = await executeMikrotikJson(
    new Cmd(command).raw("detail").build(),
    createContext(undefined, device),
    { maxMs: 20_000 },
  );
  return rows;
}

export async function bandwidthInterfaces(
  device: string,
): Promise<BandwidthInventory["interfaces"]> {
  const rows = await readInventory(device, "/interface print");
  return rows
    .filter((row) => row.name)
    .map((row) => ({
      name: row.name,
      disabled: ["true", "yes"].includes(row.disabled) || /X/.test(row.flags ?? ""),
      running: ["true", "yes"].includes(row.running) || /R/.test(row.flags ?? ""),
    }));
}

export async function bandwidthAddresses(device: string): Promise<BandwidthInventory["addresses"]> {
  const rows = await readInventory(device, "/ip address print");
  return rows
    .filter(
      (row) =>
        row.address &&
        row.interface &&
        !/[XI]/.test(row.flags ?? "") &&
        !["true", "yes"].includes(row.disabled) &&
        !["true", "yes"].includes(row.invalid),
    )
    .map((row) => ({ interface: row.interface, address: row.address.split("/")[0] }));
}

const cache = new Map<string, { expires: number; promise: Promise<BandwidthInventory> }>();
onConfigChanged(() => cache.clear());

/** Coalesce selector reads for 30 seconds; never use cached inventory to authorize a test. */
export async function bandwidthInventory(device: string): Promise<BandwidthInventory> {
  const name = resolveDeviceName(device);
  assertDeviceAccess([name], "bandwidth_test", "READ");
  let entry = cache.get(name);
  if (!entry || entry.expires <= Date.now()) {
    const promise = Promise.all([bandwidthInterfaces(name), bandwidthAddresses(name)]).then(
      ([interfaces, addresses]) => ({ interfaces, addresses }),
    );
    entry = { expires: Infinity, promise };
    cache.set(name, entry);
    void promise.then(
      () => {
        const current = cache.get(name);
        if (current?.promise === promise) current.expires = Date.now() + 30_000;
      },
      () => {
        if (cache.get(name)?.promise === promise) cache.delete(name);
      },
    );
  }
  const result = await entry.promise;
  assertDeviceAccess([name], "bandwidth_test", "READ");
  return result;
}
