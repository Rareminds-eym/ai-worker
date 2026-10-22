import { z } from "zod";
import {
  CONTEXT_MAX_EVIDENCE_KINDS,
  CONTEXT_MAX_ITEMS,
  CONTEXT_MAX_REFS,
  ContextItemSchema,
} from "@rareminds-eym/ai-protocol";

/**
 * Worker-local assembly request.
 *
 * The prepared-evidence *output* shape (ContextItem/ContextBundle) is owned
 * by ai-protocol (`evidence.ts` there) so it is never defined twice. This
 * request stays in the worker because it is the assembler's internal input;
 * the product evidence API (V2 phase 2) defines its own request/response
 * contract for authorized reads.
 */
export const ContextRequestSchema = z.object({
  targetTaskId: z.string().min(1).max(128),
  purpose: z.string().min(1).max(280),
  /** Mandatory kinds: absence is a missing-context condition, never acceptable. */
  requiredEvidence: z.array(z.string().min(1).max(64)).max(CONTEXT_MAX_EVIDENCE_KINDS),
  /**
   * Optional kinds: welcome evidence whose absence is not an error. A stale
   * optional item is kept and explicitly marked; a stale mandatory item is
   * never handed to a persona.
   */
  optionalEvidence: z.array(z.string().min(1).max(64)).max(CONTEXT_MAX_EVIDENCE_KINDS).default([]),
  resourceRefs: z
    .array(z.object({ kind: z.string().min(1).max(64), id: z.string().min(1).max(256) }).strict())
    .max(CONTEXT_MAX_REFS),
  maxItems: z.number().int().min(1).max(CONTEXT_MAX_ITEMS),
  /** Already-authorized evidence handed to the assembler. Reads are never performed here. */
  items: z.array(ContextItemSchema).max(CONTEXT_MAX_ITEMS),
}).strict();

export type ContextRequest = z.infer<typeof ContextRequestSchema>;
