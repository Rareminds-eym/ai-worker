import { z } from "zod";

/** Structural caps for v1 deterministic assembly. Inert until activation review. */
export const CONTEXT_MAX_ITEMS = 20;
export const CONTEXT_MAX_BYTES = 32000;
export const CONTEXT_MAX_TEXT = 4000;
export const CONTEXT_MAX_EVIDENCE_KINDS = 10;
export const CONTEXT_MAX_REFS = 20;

export const ContextItemSchema = z.object({
  kind: z.string().min(1).max(64),
  reference: z.string().min(1).max(256),
  text: z.string().min(1).max(CONTEXT_MAX_TEXT),
  source: z.string().min(1).max(256),
  revision: z.string().max(128).optional(),
  gatheredAt: z.string().datetime().optional(),
  stale: z.boolean().optional(),
}).strict();

export type ContextItem = z.infer<typeof ContextItemSchema>;

export const ContextRequestSchema = z.object({
  targetTaskId: z.string().min(1).max(128),
  purpose: z.string().min(1).max(280),
  requiredEvidence: z.array(z.string().min(1).max(64)).max(CONTEXT_MAX_EVIDENCE_KINDS),
  resourceRefs: z
    .array(z.object({ kind: z.string().min(1).max(64), id: z.string().min(1).max(256) }).strict())
    .max(CONTEXT_MAX_REFS),
  maxItems: z.number().int().min(1).max(CONTEXT_MAX_ITEMS),
  /** Already-authorized evidence handed to the assembler. Reads are never performed here. */
  items: z.array(ContextItemSchema).max(CONTEXT_MAX_ITEMS),
}).strict();

export type ContextRequest = z.infer<typeof ContextRequestSchema>;

export const ContextBundleSchema = z.object({
  evidence: z.array(ContextItemSchema),
  sources: z.array(z.string()),
  missing: z.array(z.string()),
  stale: z.array(z.string()),
  gatheredAt: z.string().datetime(),
}).strict();

export type ContextBundle = z.infer<typeof ContextBundleSchema>;
