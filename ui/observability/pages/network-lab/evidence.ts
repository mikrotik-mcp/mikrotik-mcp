import { postJson } from "../../services/api";
import type { Channel, frame } from "../../../../src/network-lab/live/collect";
export type Frame = Awaited<ReturnType<typeof frame>>;
export async function read<T>(channel: Channel, device: string, signal: AbortSignal) {
  const result = await postJson<{ device: string; data: T; error?: string }>(
    "/api/network-lab/read",
    { device, channel },
    signal,
  );
  if (!result || result.error || result.device !== device || !result.data)
    throw new Error(result?.error || "No router data received.");
  return result.data;
}
const origins = new WeakMap<object, string>();
export function observe<T extends object>(input: T, origin: string) {
  origins.set(input, origin);
  return input;
}
export function origin(input: object) {
  return origins.get(input) ?? "Saved";
}
export const progress = new WeakMap<AbortSignal, (done: number, total: number) => void>();
export async function sample(device: string, signal: AbortSignal, n: number) {
  const result: Frame[] = [];
  progress.get(signal)?.(0, n);
  for (let i = 0; i < n; i++) {
    if (i) await new Promise<void>((resolve) => setTimeout(resolve, 950));
    signal.throwIfAborted();
    result.push(await read<Frame>("frame", device, signal));
    if (!signal.aborted) progress.get(signal)?.(i + 1, n);
  }
  return result;
}
export function recording(frames: Frame[]) {
  return observe(
    {
      events: [],
      samples: frames.map(({ interfaces, ...s }) => ({
        ...s,
        links: interfaces.map(({ name, running, rx, tx }) => ({ name, running, rx, tx })),
      })),
    },
    "Live counters",
  );
}
