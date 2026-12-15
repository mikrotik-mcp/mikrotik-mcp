import { z } from "zod";
import { readOperationBody, DashboardInputError } from "./bounded-request";
import { collect } from "../network-lab/live/collect";
const pending = new Map<string, ReturnType<typeof collect>>();
export async function networkLabRead(req: Request) {
  const respond = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: { "cache-control": "no-store" } });
  if (req.method !== "POST") return respond({ error: "POST required" }, 405);
  try {
    const { device, channel } = z
      .object({ device: z.string().trim().min(1).max(128), channel: z.string().min(1).max(32) })
      .strict()
      .parse(JSON.parse(await readOperationBody(req, 1024)));
    const key = JSON.stringify([device, channel]);
    let read = pending.get(key);
    if (!read) {
      if (pending.size >= 8)
        return respond({ error: "Too many simultaneous reads. Retry shortly." }, 429);
      read = collect(channel, device).finally(() => pending.delete(key));
      pending.set(key, read);
    }
    return respond(await read);
  } catch (e) {
    if (e instanceof DashboardInputError) return respond({ error: e.message }, e.status);
    return respond(
      { error: "Router evidence unavailable. Check the device, read access and Safe Mode." },
      400,
    );
  }
}
