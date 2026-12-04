import { getDevice, resolveDeviceName } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { Cmd } from "../core/routeros";
import type { ToolContext } from "../core/context";
import { containerRead, resolveContainerItem } from "../tools/_container-safety";

const testIp = "8.8.8.8";
const marker = "__WA_IPU__";
const bodyLimit = 16_384;
const curl = [
  // --disable must be the first option to ignore any local curl configuration.
  "/usr/bin/curl --disable -4 --silent --noproxy * --proto =https",
  "--max-time 8 --max-filesize 16384 --header Accept:application/json --header Accept-Language:en",
  `--write-out ${marker}%{http_code},%{exitcode},%{ssl_verify_result},%{time_namelookup},%{time_connect},%{time_appconnect},%{time_total}`,
  `https://ipu.revue.ir/${testIp}/json`,
].join(" ");

function place(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  if (name.length > 128 || /^(?:unknown|unavailable)$/i.test(name)) return null;
  return /^[\p{L}\p{M}\p{N} .'’(),-]+$/u.test(name) ? name : null;
}

/** Verify the provider from the relay's network using only a fixed public test address. */
export async function checkWhatsAppLocationProvider(ctx: ToolContext) {
  const device = resolveDeviceName(ctx.device);
  const config = getDevice(device).whatsapp;
  if (!config) throw new Error("Configure a WhatsApp proxy container on this device first.");
  assertDeviceAccess([device], "get_container", "READ");
  const id = await resolveContainerItem("/container", { name: config.containerName }, ctx);
  assertDeviceAccess([device], "get_container", "READ");
  if (getDevice(device).whatsapp !== config) throw new Error("WhatsApp configuration changed.");
  const command = new Cmd("/container/shell").raw(id).raw("no-sh").set("cmd", curl).build();
  const output = (await containerRead(command, ctx)).trim();
  const offset = output.lastIndexOf(marker);
  // An eight-second timeout can overrun slightly. Accept up to two integer
  // digits and curl's microsecond precision, without accepting exponents or NaN.
  const [http = "", exit = "", verify = "", ...timings] =
    offset >= 0 && output.length <= bodyLimit + 128
      ? output.slice(offset + marker.length).split(",")
      : [];
  if (
    !/^\d{3}$/.test(http) ||
    !/^\d{1,3}$/.test(exit) ||
    !/^\d{1,6}$/.test(verify) ||
    timings.length !== 4 ||
    !timings.every((value) => /^\d{1,2}(?:\.\d{1,6})?$/.test(value))
  )
    throw new Error(
      "The relay returned no valid bounded curl result. Check container shell and curl support.",
    );
  const httpStatus = Number(http) || null;
  const curlExitCode = Number(exit);
  const [dns, tcp, tls, total] = timings.map(
    (value) => Math.round(Number(value) * 1_000_000) / 1000,
  );
  const elapsedMs = {
    dnsLookup: dns || null,
    tcpConnect: tcp || null,
    tlsHandshake: tls || null,
    total,
  };
  const result = { provider: "ipu.revue.ir", testIp, httpStatus, curlExitCode, elapsedMs };
  if (curlExitCode !== 0 || Number(verify) !== 0) return { ...result, status: "transport-error" };
  if (httpStatus !== 200) return { ...result, status: "http-error" };
  let data;
  try {
    data = JSON.parse(output.slice(0, offset)) as {
      ip?: unknown;
      city?: unknown;
      country?: unknown;
    } | null;
  } catch {
    return { ...result, status: "invalid-response" };
  }
  if (data?.ip !== testIp) return { ...result, status: "invalid-response" };
  const city = place(data.city);
  const country = place(data.country);
  return {
    ...result,
    status: city || country ? "ok" : "no-location",
    matchedIp: testIp,
    city,
    country,
  };
}
