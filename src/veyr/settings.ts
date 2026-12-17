import { z } from "zod";
export const settings = z
  .strictObject({
    enabled: z.boolean().default(false),
    queueSize: z.int().min(1).max(8192).default(1024),
    historySize: z.int().min(1).max(2000000).default(100000),
    watermarkMs: z.int().min(0).max(60000).default(3000),
    evidenceTtlMs: z.int().min(0).max(120000).default(30000),
    streamClients: z.int().min(0).max(64).default(8),
    sensors: z
      .array(
        z.strictObject({
          device: z.string().min(1),
          domain: z.string().regex(/^[A-Za-z0-9_-]{1,48}$/),
        }),
      )
      .max(32)
      .default([]),
    exporters: z
      .array(
        z.strictObject({
          device: z.string().min(1),
          address: z.union([z.ipv4(), z.ipv6()]),
          version: z.union([z.literal(9), z.literal(10)]),
          domain: z.uint32(),
        }),
      )
      .max(128)
      .default([]),
  })
  .refine(
    (c) => new Set(c.sensors.map((x) => x.domain)).size === c.sensors.length,
    "A sensor domain must identify exactly one device",
  )
  .refine(
    (c) => c.historySize * c.sensors.length <= 4000000 && c.queueSize * c.sensors.length <= 65536,
    "Global Veyr capacity exceeded",
  );
export type Settings = z.infer<typeof settings>;
