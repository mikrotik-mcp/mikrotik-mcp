import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { atomicWrite } from "../config-write";
import type { CustomProfile } from "./settings";

const file = () =>
  process.env.MIKROTIK_EMBEDDING_PROVIDERS ||
  join(homedir(), ".mikrotik-mcp", "embedding-providers.json");
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const model = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .regex(/^[^\s\p{Cc}]+$/u);
const url = z
  .string()
  .trim()
  .max(512)
  .url()
  .refine((value) => {
    const u = new URL(value);
    return (
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      (u.protocol === "https:" ||
        (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)))
    );
  })
  .transform((value) => value.replace(/\/+$/, ""));
const fields = {
  name: z.string().trim().min(1).max(60),
  url,
  key: z
    .string()
    .trim()
    .max(4096)
    .regex(/^[\x21-\x7E]*$/),
};
const saved = z.object({
  ...fields,
  id,
  models: z.array(model).default([]),
  verified: z.array(z.object({ model, dim: z.number().int().min(1).max(16384) })).default([]),
});
type Provider = z.infer<typeof saved>;
const command = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("add"), ...fields }),
  z.strictObject({ action: z.literal("discover"), url, key: fields.key }),
  z.strictObject({ action: z.literal("refresh"), id }),
  z.strictObject({ action: z.literal("verify"), id, model }),
  z.strictObject({ action: z.literal("remove"), id }),
]);
function read() {
  try {
    return z.array(saved).parse(JSON.parse(readFileSync(file(), "utf8")));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error("Cannot read providers");
  }
}
function profile(p: Provider, v: Provider["verified"][number]): CustomProfile {
  return `custom:${createHash("sha256")
    .update(JSON.stringify([p.id, p.url, v.model, v.dim]))
    .digest("hex")}`;
}
function view(p: Provider) {
  return {
    id: p.id,
    name: p.name,
    url: p.url,
    models: p.models,
    verified: p.verified.map((v) => ({ ...v, profile: profile(p, v) })),
  };
}
export function providerList() {
  try {
    return read().map(view);
  } catch {
    return [];
  }
}
export function resolveProvider(key: CustomProfile) {
  try {
    for (const p of read()) {
      const v = p.verified.find((x) => profile(p, x) === key);
      if (v) return { url: p.url, key: p.key, ...v };
    }
  } catch {
    /* Fail closed when the private store is unreadable. */
  }
  return null;
}
export function headers(key: string) {
  return { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) };
}
async function request(p: Provider, input?: string) {
  const response = await fetch(p.url + (input ? "/embeddings" : "/models"), {
    headers: headers(p.key),
    redirect: "error",
    signal: AbortSignal.timeout(20000),
    method: input ? "POST" : "GET",
    body: input
      ? JSON.stringify({
          model: input,
          input: ["Embedding compatibility check"],
          encoding_format: "float",
        })
      : undefined,
  });
  if (!response.ok) throw new Error("Provider unavailable");
  return response.json();
}
export async function manageProvider(data: unknown, active: () => string[]) {
  const c = command.parse(data);
  const p =
    c.action === "add" || c.action === "discover"
      ? saved.parse({ name: "Preview", ...c, id: randomUUID() })
      : read().find((x) => x.id === c.id);
  if (!p) throw new Error("Missing provider");
  let verified: Provider["verified"][number] | undefined;
  if (c.action === "verify") {
    if (!p.models.includes(c.model)) throw new Error("Unknown model");
    const result = z
      .object({
        data: z
          .array(
            z.object({
              index: z.literal(0),
              embedding: z.array(z.number().finite()).min(1).max(16384),
            }),
          )
          .length(1),
      })
      .parse(await request(p, c.model));
    const row = result.data[0].embedding;
    if (!row.some((x) => x !== 0)) throw new Error("Invalid vector");
    verified = { model: c.model, dim: row.length };
  } else if (c.action !== "remove") {
    const result = z
      .object({ data: z.array(z.object({ id: model })).max(10000) })
      .parse(await request(p));
    p.models = [...new Set(result.data.map((x) => x.id))].sort();
  }
  if (c.action === "discover")
    return { id: p.id, models: p.models, providers: [], profile: undefined };
  // Re-read after the network round trip to retain concurrent edits.
  const list = read();
  const item = list.find((x) => x.id === p.id);
  if (c.action === "add") {
    if (list.some((x) => x.url === p.url)) throw new Error("Duplicate provider");
    list.push(p);
  } else if (!item || item.url !== p.url) throw new Error("Provider changed");
  else if (c.action === "remove") {
    if (view(item).verified.some((v) => active().includes(v.profile)))
      throw new Error("Provider in use");
    list.splice(list.indexOf(item), 1);
  } else if (verified) {
    if (!item.verified.some((v) => v.model === verified.model && v.dim === verified.dim))
      item.verified.push(verified);
  } else item.models = p.models;
  atomicWrite(file(), JSON.stringify(list));
  return {
    id: p.id,
    providers: list.map(view),
    profile: verified ? profile(p, verified) : undefined,
  };
}

// Dimensions are immutable because they participate in the profile digest.
// Avoid reading the credentials file once per row in the nearest-neighbor scan.
const widths = new Map<CustomProfile, number>();
export function providerDimension(key: CustomProfile) {
  const known = widths.get(key);
  if (known) return known;
  const dim = resolveProvider(key)?.dim;
  if (dim) widths.set(key, dim);
  return dim ?? 0;
}
