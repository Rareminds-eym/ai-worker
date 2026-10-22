import { CAREER_MODEL, FALLBACK_MODEL } from "./models.js";
import type { ActionPolicy } from "./policy.js";

/**
 * Cloudflare text-generation policy (Stage B, additive — not wired).
 *
 * User-selected models: GLM-4.7 Flash default, Nemotron 3 120B bounded
 * fallback. Every action mirrors its OpenRouter POLICY entry exactly except
 * the model chain: same budget ceiling, output cap, temperature, timeout,
 * SLO, feature key and rate limit. Cutover happens per-action in Stage C/F
 * after the authorized live probe — never by flipping this table alone.
 *
 * Published contexts (plan date 2026-10-06; recheck at probe time):
 * GLM 131,072 · Nemotron 256,000. Application budgets below are admission
 * ceilings, not context windows: system prompt + history + evidence + output
 * allowance + reasoning reserve must fit the selected model.
 */
export const CLOUDFLARE_PRIMARY_MODEL = CAREER_MODEL;
export const CLOUDFLARE_FALLBACK_MODEL = FALLBACK_MODEL;

export const GLM_CONTEXT_TOKENS = 131072;
export const NEMOTRON_CONTEXT_TOKENS = 256000;

const CHAIN = [CLOUDFLARE_PRIMARY_MODEL, CLOUDFLARE_FALLBACK_MODEL];

function mirror(
  base: ActionPolicy,
  overrides?: Partial<Pick<ActionPolicy, "maxOutputTokens" | "temperature" | "timeoutMs">>,
): ActionPolicy {
  return { ...base, models: [...CHAIN], ...overrides };
}

export interface CloudflareModelSelection {
  model: "primary" | "fallback";
  modelId: string;
  reason: "default" | "context-overflow";
}

/**
 * Pre-call model selection (§7.3): Nemotron is chosen BEFORE calling GLM when
 * the admitted input cannot fit GLM's window — never send an oversized
 * request just to trigger fallback. Estimates are caller-supplied (admission
 * layer); this function only compares against published windows minus output
 * and reasoning reserves. Throws INVALID_INPUT when nothing fits.
 */
export function selectCloudflareModel(args: {
  estimatedInputTokens: number;
  outputAllowance: number;
  reasoningReserveTokens?: number;
}): CloudflareModelSelection {
  const reserve = args.reasoningReserveTokens ?? 0;
  const needed = args.estimatedInputTokens + args.outputAllowance + reserve;
  if (needed <= GLM_CONTEXT_TOKENS) {
    return { model: "primary", modelId: CLOUDFLARE_PRIMARY_MODEL, reason: "default" };
  }
  if (needed <= NEMOTRON_CONTEXT_TOKENS) {
    return { model: "fallback", modelId: CLOUDFLARE_FALLBACK_MODEL, reason: "context-overflow" };
  }
  throw new Error(`Requested context (~${needed} tokens) exceeds the largest Cloudflare model window`);
}

export function cloudflarePolicyFor(action: string, base: ActionPolicy): ActionPolicy {
  void action;
  return mirror(base);
}

/** Resolved Cloudflare mirror of POLICY. Import POLICY at the single future cutover site. */
export function cloudflarePolicyTable(base: Record<string, ActionPolicy>): Record<string, ActionPolicy> {
  const out: Record<string, ActionPolicy> = {};
  for (const [action, entry] of Object.entries(base)) out[action] = mirror(entry);
  return out;
}
