import {
  CONTEXT_MAX_ITEMS,
  EVIDENCE_MAX_KINDS,
  type ContextBundle,
  type ContextItem,
  type EvidenceKind,
} from "@rareminds-eym/ai-protocol";
import { runGather } from "../agents/context-specialist/index.js";
import { adapterFor } from "../adapters/registry.js";
import type { Env } from "../env.js";
import { requirementsFor } from "./requirements.js";
import { recommendationKinds, pinnedCatalog } from './career-rag.js';
import { lookupKnowledge } from '../knowledge/lookup.js';
import {
  claimSnapshot,
  completeSnapshot,
  releaseSnapshot,
  replaySnapshot,
  type ContextSnapshotStore,
} from "./snapshot.js";

/**
 * Context Specialist gather coordinator.
 *
 * The shared internal context gate: for an already-selected task it decides
 * which evidence is needed, reads it through exactly one verified product
 * adapter, and assembles a validated, minimized bundle. It performs no
 * model call, no delegation and no recursion, and it never widens the set
 * of evidence beyond the reviewed requirements.
 *
 * Failure shapes stay distinct: a task that needs no evidence gets an
 * approved empty bundle, missing mandatory evidence is a missing-context
 * outcome, and a refusal, an outage and a broken contract are three
 * different things.
 */

export interface GatherInput {
  /** The already-selected action, e.g. `careerTalentStrategist.chat`. */
  action: string;
  /** The verified product the execution was admitted for. */
  product: string;
  /** The verified actor id. */
  actorId: string;
  /** Trusted admission-derived audience; never forward a model/browser role here. */
  knowledgeAudience?: 'learner';
  /** Relevance text only. It never determines product, permissions or audience. */
  query?: string;
  remainingMs?: number;
  /** The verified tenant, when the product is tenant-scoped. */
  tenantId?: string;
  /** Correlation id for logs. */
  requestId: string;
  /** Task-required resource references. */
  resources?: Array<{ kind: string; id: string }>;
  /**
   * Durable store for pinned context. When present together with the
   * identity fields below, the gate pins its evidence for the stable turn.
   */
  snapshotStore?: ContextSnapshotStore;
  /** Root execution id — part of the pinned scope. */
  rootId?: string;
  /** Stable turn id — part of the pinned scope. */
  turnId?: string;
  /** Hash of the task input; a different hash on the same scope conflicts. */
  inputHash?: string;
  /** Injectable clock for tests. */
  nowMs?: number;
}

export type GatherResult =
  /** Evidence is ready for the selected task. */
  | { kind: "ready"; bundle: ContextBundle }
  /** The task needs no personal evidence; an approved empty bundle. */
  | { kind: "no_evidence_required"; bundle: ContextBundle }
  /** Mandatory evidence is absent or stale — never guessed. */
  | { kind: "missing_context"; bundle: ContextBundle; missing: string[] }
  /** The product refused the request. */
  | { kind: "forbidden"; reason: string }
  /** The evidence service could not be reached or failed. */
  | { kind: "unavailable"; reason: string }
  /** The evidence service broke the contract. */
  | { kind: "malformed"; reason: string }
  /** The action has no evidence policy. */
  | { kind: "unsupported"; reason: string }
  /** The turn was already pinned with a different input. */
  | { kind: "conflict"; reason: string }
  /** Another call is still pinning this turn. */
  | { kind: "in_progress" }
  /** The pin could not be persisted: new inference must stop. */
  | { kind: "snapshot_failed"; reason: string };

/**
 * Gather the evidence a selected task needs.
 *
 * Deterministic and non-recursive: the requirements are code, one adapter
 * is selected before any read, and no model is involved.
 */
export async function gatherContext(env: Env, input: GatherInput): Promise<GatherResult> {
  const nowMs = input.nowMs ?? Date.now();
  const requirements = requirementsFor(input.action);
  if (!requirements) {
    return { kind: "unsupported", reason: `no evidence policy for action '${input.action}'` };
  }
  // The product comes from the reviewed policy, and it must match the
  // product the execution was admitted for.
  if (requirements.product !== input.product) {
    return {
      kind: "unsupported",
      reason: `action '${input.action}' is not served by product '${input.product}'`,
    };
  }

  const required = requirements.required;
  const rag = input.action === 'career-talent-strategist.chat'
    ? recommendationKinds(input.query ?? '') : [];
  const optional = [...rag,...requirements.optional].slice(0,EVIDENCE_MAX_KINDS-required.length);

  // A task that needs no personal evidence must not read any: the gate
  // returns an approved empty bundle instead of skipping the gate.
  if (required.length === 0 && optional.length === 0) {
    return { kind: "no_evidence_required", bundle: emptyBundle(nowMs) };
  }

  // Exactly one adapter, chosen before any read. Unknown product -> no read.
  const adapter = adapterFor(env, requirements.product);
  if (!adapter) {
    return {
      kind: "unavailable",
      reason: `no evidence adapter for product '${requirements.product}'`,
    };
  }

  const kinds: EvidenceKind[] = [...required, ...optional];
  const resources = input.resources ?? [];
  const store = input.snapshotStore;
  const scope =
    store && input.rootId && input.turnId && input.inputHash
      ? { rootId: input.rootId, turnId: input.turnId, taskId: input.action }
      : null;

  /** Read the evidence and assemble it. Never persists anything. */
  const readAndAssemble = async (): Promise<GatherResult> => {
    const outcome = await adapter.loadEvidence({
      product: requirements.product,
      actorId: input.actorId,
      ...(input.tenantId ? { tenantId: input.tenantId } : {}),
      task: input.action,
      ...(input.remainingMs !== undefined ? { remainingMs: input.remainingMs } : {}),
      ...(input.query ? { query: input.query.slice(0, 1000) } : {}),
      kinds,
      resources,
      requestId: input.requestId,
    });
    if (outcome.kind === "forbidden") {
      return { kind: "forbidden", reason: outcome.reason };
    }
    if (outcome.kind === "unavailable") {
      return { kind: "unavailable", reason: outcome.reason };
    }
    if (outcome.kind === "malformed") {
      return { kind: "malformed", reason: outcome.reason };
    }

    // Reuse the existing assembly: minimization, provenance and freshness
    // checks, with the reviewed requirements as the mandatory set.
    const knowledge = requirements.knowledge && input.knowledgeAudience
      ? lookupKnowledge(input.product, input.knowledgeAudience, input.query ?? '', nowMs)
      : null;
    const guides: ContextItem[] = knowledge?.kind === 'ready' ? knowledge.entries.map(entry => ({
      kind: 'platform.guide', reference: `knowledge:${entry.id}`,
      text: JSON.stringify({ title: entry.title, body: entry.body, links: entry.links }),
      source: entry.source, revision: `${knowledge.version}:${knowledge.hash}`,
      gatheredAt: new Date(nowMs).toISOString(),
    })) : [];
    // Required learner records take priority. Guides use remaining item/byte capacity.
    const productEvidence = outcome.bundle.evidence.filter(item => kinds.includes(item.kind as EvidenceKind));
    const items = [...productEvidence, ...guides].slice(0, CONTEXT_MAX_ITEMS);
    const assemblyOptional = [...optional, ...(requirements.knowledge ? ['platform.guide'] : [])];
    const assembled = runGather(
      {
        targetTaskId: input.action,
        purpose: `prepare evidence for ${input.action}`,
        requiredEvidence: [...required],
        optionalEvidence: assemblyOptional,
        resourceRefs: resources,
        maxItems: CONTEXT_MAX_ITEMS,
        items,
      },
      nowMs,
    );

    // Optional kinds the product could not supply are reported explicitly as
    // absent: the answer may proceed, but it must not imply the data was
    // checked and found complete. `missing` stays reserved for required kinds
    // so a consumer can treat it as fatal.
    const present = new Set(assembled.evidence.map((item: ContextItem) => item.kind));
    const optionalAbsent = assemblyOptional.filter((kind) => !present.has(kind));
    const bundle: ContextBundle = { ...assembled, absent: optionalAbsent };

    if (assembled.missing.length > 0) {
      return { kind: "missing_context", bundle, missing: assembled.missing };
    }
    return { kind: "ready", bundle };
  };

  if (!scope || !store) {
    return readAndAssemble();
  }

  // ── Pinned context ──────────────────────────────────────────────────────
  // The scope is (root, turn, task). A retry of the same turn reuses the
  // pinned evidence instead of reading the product again; a different input
  // on the same scope is a conflict and is never replaced.
  const claim = await claimSnapshot(store, {
    ...scope,
    inputHash: input.inputHash!,
    productId: requirements.product,
    actorId: input.actorId,
    ...(input.tenantId ? { tenantId: input.tenantId } : {}),
    resources,
    nowMs,
  });

  if (claim.kind === "conflict") return { kind: "conflict", reason: claim.reason };
  if (claim.kind === "in_progress") return { kind: "in_progress" };
  if (claim.kind === "failed") {
    // A pin that cannot be persisted stops new inference: an unpinned read
    // would silently differ from the pinned one.
    return { kind: "snapshot_failed", reason: claim.reason };
  }

  if (claim.kind === "reused") {
    let catalogPins;
    try { catalogPins=pinnedCatalog(claim.bundle); }
    catch { return {kind:'snapshot_failed',reason:'Pinned catalog evidence is invalid'}; }
    if(catalogPins !== undefined && rag.length === 0) return {kind:'unavailable',reason:'Catalog retrieval is disabled for this task'};
    // Re-authorize before replay: revoked access denies the replay even
    // though the evidence is still pinned.
    const replay = await replaySnapshot(
      store,
      scope,
      async (pinned) => {
        // The product owns authorization, so the probe asks it: a refused
        // request means the caller no longer owns the pinned resources.
        const probe = await adapter.loadEvidence({
          product: requirements.product,
          actorId: input.actorId,
          ...(input.tenantId ? { tenantId: input.tenantId } : {}),
          task: input.action,
          ...(catalogPins !== undefined ? {catalogPins} : {}),
          ...(input.remainingMs !== undefined ? {remainingMs:input.remainingMs} : {}),
          // Enabling RAG must not upgrade an already-frozen legacy snapshot.
          kinds: catalogPins === undefined ? kinds.filter(kind=>kind!=='roles.recommended'&&kind!=='courses.recommended') : kinds,
          resources: pinned,
          requestId: input.requestId,
        });
        // Only an explicit response authorizes the replay: an outage or a
        // broken contract is inconclusive, never consent.
        if (probe.kind === "forbidden") return "denied";
        if (probe.kind === "ok" || probe.kind === "absent") return "allowed";
        return "unknown";
      },
      nowMs,
    );
    if (replay.kind === "ok") return { kind: "ready", bundle: replay.bundle };
    if (replay.kind === "revoked") return { kind: "forbidden", reason: replay.reason };
    if (replay.kind === "unverified") return { kind: "unavailable", reason: replay.reason };
    if (replay.kind === "failed") return { kind: "snapshot_failed", reason: replay.reason };
    if (replay.kind === "in_progress") return { kind: "in_progress" };
    // The pin was removed by retention between claim and replay. Claim it
    // again and read fresh evidence.
    const retry = await claimSnapshot(store, {
      ...scope,
      inputHash: input.inputHash!,
      productId: requirements.product,
      actorId: input.actorId,
      ...(input.tenantId ? { tenantId: input.tenantId } : {}),
      resources,
      nowMs,
    });
    if (retry.kind === "in_progress") return { kind: "in_progress" };
    if (retry.kind === "failed") return { kind: "snapshot_failed", reason: retry.reason };
    if (retry.kind === "conflict") return { kind: "conflict", reason: retry.reason };
  }

  // We own the scope: read, assemble, then pin the evidence.
  let result: GatherResult;
  try {
    result = await readAndAssemble();
  } catch (error) {
    // A throw must not leave the scope claimed: the pending claim would make
    // every retry wait behind a pin that will never complete.
    await releaseSnapshot(store, scope);
    throw error;
  }

  if (result.kind === "ready") {
    const knowledgeVersion = result.bundle.evidence.find(item => item.kind === 'platform.guide')?.revision ?? null;
    const completed = await completeSnapshot(store, scope, result.bundle, { nowMs, knowledgeVersion });
    if (!completed) {
      // A pin that cannot be written stops new inference rather than leaving
      // the turn unpinned.
      return { kind: "snapshot_failed", reason: "the context snapshot could not be persisted" };
    }
    return result;
  }

  // Every other outcome pins nothing — missing, refused, unavailable,
  // malformed. Release the claim so a later retry re-checks the product
  // instead of waiting for the TTL to expire.
  await releaseSnapshot(store, scope);
  return result;
}

function emptyBundle(nowMs: number): ContextBundle {
  return {
    evidence: [],
    sources: [],
    missing: [],
    absent: [],
    stale: [],
    invalid: [],
    gatheredAt: new Date(nowMs).toISOString(),
  };
}
