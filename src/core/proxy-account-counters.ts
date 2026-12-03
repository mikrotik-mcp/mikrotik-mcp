import { z } from "zod";

const counter = z.number().int().nonnegative();
export const trafficCounters = z.strictObject({
  uploadBytes: counter,
  downloadBytes: counter,
  connections: counter,
  activeConnections: counter,
});
export const accountSnapshot = z.object({
  version: z.literal(1),
  epoch: z.string().regex(/^[0-9a-f]{32}$/),
  sampledAt: z.number().int().positive(),
  users: z.array(
    trafficCounters
      .extend({
        username: z
          .string()
          .min(1)
          .refine((s) => s.isWellFormed() && Buffer.byteLength(s) <= 255 && !/\p{Cc}/u.test(s)),
      })
      .refine((u) => u.activeConnections <= u.connections),
  ),
});
export const uniqueAccounts = (s: z.infer<typeof accountSnapshot>) =>
  new Set(s.users.map((u) => u.username)).size === s.users.length;
