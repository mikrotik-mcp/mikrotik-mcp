import { z } from "zod";

export const localProfiles = ["mini", "mpnet", "bge", "english", "rerank", "clip"] as const;
export type LocalProfile = (typeof localProfiles)[number];
export const profiles = ["mini", "mpnet", "bge", "english", "ollama", "openai"] as const;
export type CustomProfile = `custom:${string}`;
export type Profile = (typeof profiles)[number] | CustomProfile;
export const isCustom = (value: unknown): value is CustomProfile =>
  typeof value === "string" && /^custom:[a-f0-9]{64}$/.test(value);
export const externalProfile = (value: unknown) => value === "openai" || isCustom(value);
export const profileSchema = z.union([
  z.enum(profiles),
  z.string().regex(/^custom:[a-f0-9]{64}$/) as z.ZodType<CustomProfile>,
]);

/** Only an administrator can opt in to an external provider per corpus. */
export const EngineSchema = z.strictObject({
  // Both indexes can share a model and its pool of inference workers.
  profile: profileSchema.default("bge"),
  toolProfile: profileSchema.default("bge"),
  allowCloudMemory: z.boolean().default(false),
  allowCloudTools: z.boolean().default(false),
  mode: z.enum(["lexical", "hybrid"]).default("hybrid"),
  rerank: z.boolean().default(true),
  rerankLimit: z.number().int().min(2).max(16).default(16),
  workerLimit: z.number().int().min(1).max(4).default(4),
  ramMB: z.number().int().min(0).max(65536).default(0),
  activityLimit: z.number().int().min(100).max(100000).default(10000),
  candidates: z.number().int().min(5).max(100).default(100),
  // Allow for a cold BGE-M3 load on CPU before falling back to lexical search.
  timeoutMs: z.number().int().min(100).max(30000).default(30000),
  minimumSimilarity: z.number().min(0).max(1).default(0.35),
  duplicateThreshold: z.number().min(0.5).max(1).default(0.85),
  idleSeconds: z.number().int().min(30).max(3600).default(300),
  batchSize: z.number().int().min(1).max(32).default(8),
  diskMB: z.number().int().min(100).max(32768).default(3072),
  downloads: z.boolean().default(true),
  autoRecord: z.boolean().default(true),
  autoArchive: z.boolean().default(false),
  retentionDays: z.number().int().min(7).max(3650).default(180),
  lessons: z.boolean().default(true),
  images: z.boolean().default(false),
  graphDepth: z.number().int().min(0).max(2).default(1),
});
export type EngineSettings = z.infer<typeof EngineSchema>;
export const defaults = EngineSchema.parse({});

export function validateProviders(s: EngineSettings) {
  if (
    (externalProfile(s.profile) && !s.allowCloudMemory) ||
    (externalProfile(s.toolProfile) && !s.allowCloudTools)
  )
    throw new Error("Enable external processing for the selected corpus first.");
}
