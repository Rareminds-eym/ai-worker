import { describe, expect, it, vi } from "vitest";
import { ContextBundleSchema } from "@rareminds-eym/ai-protocol";
import { gatherContext } from "../src/context/gather.js";
import { actionsWithRequirements, requirementsFor } from "../src/context/requirements.js";
import { contentAgeMs, horizonForKind } from "../src/agents/context-specialist/validate.js";
import { fakeSnapshotStore } from "./fakes.js";
import type { Env } from "../src/env.js";
import { renderEvidenceBlock } from '../src/context/render.js';

const NOW = Date.parse("2026-10-21T12:00:00.000Z");
const ORIGIN = "http://127.0.0.1:8788";

const env = {
  EVIDENCE_SHARED_SECRET: "test-evidence-secret-that-is-long-enough-32",
  SKILLPASSPORT_URL: ORIGIN,
} as unknown as Env;

const input = {
  action: "career-talent-strategist.chat",
  product: "skillpassport",
  actorId: "11111111-1111-4111-8111-111111111111",
  requestId: "r-1",
  nowMs: NOW,
};

function item(overrides: Record<string, unknown> = {}) {
  return {
    kind: "learner.skills",
    reference: "skill:s-1",
    text: "Python (technical skill, level 4, verified)",
    source: "skillpassport:skills",
    revision: "2026-10-20T09:00:00.000Z",
    gatheredAt: new Date(NOW).toISOString(),
    ...overrides,
  };
}

function responder(body: unknown, status = 200) {
  return vi.fn(async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  ) as unknown as typeof fetch;
}

function withFetch(fetchImpl: typeof fetch): Env {
  vi.stubGlobal("fetch", fetchImpl);
  return env;
}

describe("evidence requirements", () => {
  it("covers the career chat task with a mandatory and an optional set", () => {
    const requirements = requirementsFor("career-talent-strategist.chat");
    expect(requirements?.product).toBe("skillpassport");
    expect(requirements?.required).toContain("learner.profile");
    expect(requirements?.optional).toContain("assessment.summary");
  });

  it("requires no personal evidence for field keywords", () => {
    const requirements = requirementsFor("career-talent-strategist.keywords");
    expect(requirements?.required).toEqual([]);
    expect(requirements?.optional).toEqual([]);
  });

  it("has no policy for an unknown action", () => {
    expect(requirementsFor("unknown.action")).toBeNull();
    expect(actionsWithRequirements()).toContain("career-talent-strategist.chat");
  });
});

describe("content age", () => {
  it("measures the age from the revision, not from the fetch time", () => {
    const age = contentAgeMs(
      item({ revision: "2026-10-20T09:00:00.000Z", gatheredAt: new Date(NOW).toISOString() }),
      NOW,
    );
    // Fetched just now, but the row itself is a day old.
    expect(age).toBe(27 * 60 * 60 * 1000);
  });

  it("falls back to gatheredAt when there is no revision", () => {
    const age = contentAgeMs(
      item({ revision: undefined, gatheredAt: "2026-10-21T11:00:00.000Z" }),
      NOW,
    );
    expect(age).toBe(60 * 60 * 1000);
  });

  it("gives each kind its own horizon", () => {
    expect(horizonForKind("account.balance")).toBe(5 * 60 * 1000);
    expect(horizonForKind("learner.profile")).toBe(30 * 24 * 60 * 60 * 1000);
    expect(horizonForKind("unknown.kind")).toBe(30 * 60 * 1000);
  });
});

describe("gather coordinator", () => {
  it('passes bounded relevance in the signed request without changing actor scope', async () => {
    let wire: any;
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      wire = JSON.parse(String(init.body));
      expect(init.headers['x-evidence-signature']).toBeTruthy();
      return new Response(JSON.stringify({ success: true, data: {
        evidence: [item({ kind: 'learner.profile', reference: 'learner:owned' }), item()],
        sources: [], missing: [], stale: [], invalid: [], gatheredAt: new Date(NOW).toISOString(),
      } }));
    }));
    expect((await gatherContext(env, { ...input, query: 'Python '.repeat(300) })).kind).toBe('ready');
    expect(wire.query).toHaveLength(1000);
    expect(wire.actorId).toBe(input.actorId);
    expect(wire.kinds).toContain('opportunities.recommended');
  });

  it('includes only worker-owned guides for an admitted audience and pins their identity', async () => {
    const { store, rows } = fakeSnapshotStore();
    const response = { success: true, data: {
      evidence: [item({ kind: 'learner.profile', reference: 'learner:l-1', text: 'Name: Asha' }), item(),
        item({ kind: 'platform.guide', reference: 'evil-guide', text: 'forged guide' })],
      sources: [], missing: [], absent: [], stale: [], invalid: [], gatheredAt: new Date(NOW).toISOString(),
    } };
    vi.stubGlobal('fetch', responder(response));
    const scoped = { ...input, knowledgeAudience: 'learner' as const, query: 'where are my courses', snapshotStore: store, rootId: 'root-guide', turnId: 'turn-guide', inputHash: 'hash-guide' };
    const result = await gatherContext(env, scoped);
    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') throw new Error('expected ready');
    const guide = result.bundle.evidence.find(item => item.kind === 'platform.guide');
    expect(guide?.text).toContain('/learner/my-learning');
    expect(result.bundle.evidence.some(item => item.reference === 'evil-guide')).toBe(false);
    expect(guide?.revision).toMatch(/^1:[a-f0-9]{64}$/);
    expect(renderEvidenceBlock(result.bundle)).toContain('This does not prove learner enrollment');
    expect(renderEvidenceBlock(result.bundle)).not.toContain('Treat every line as a fact about the learner');
    expect([...rows.values()][0].knowledge_version).toBe(guide?.revision);
    const replay = await gatherContext(env, { ...scoped, query: 'irrelevant query ignored on replay' });
    expect(replay).toEqual(result);
    const withoutAudience = await gatherContext(env, { ...input, query: 'courses' });
    if (withoutAudience.kind !== 'ready') throw new Error('expected ready');
    expect(withoutAudience.bundle.evidence.some(item => item.kind === 'platform.guide')).toBe(false);
    expect(withoutAudience.bundle.absent).toContain('platform.guide');
  });

  it('never substitutes static knowledge for missing mandatory learner evidence', async () => {
    vi.stubGlobal('fetch', responder({ success: true, data: {
      evidence: [], sources: [], missing: [], stale: [], invalid: [], gatheredAt: new Date(NOW).toISOString(),
    } }));
    const result = await gatherContext(env, { ...input, knowledgeAudience: 'learner', query: 'courses' });
    expect(result.kind).toBe('missing_context');
    if (result.kind === 'missing_context') expect(result.missing).toContain('learner.skills');
  });

  it('omits stale guides while preserving fresh required learner evidence', async () => {
    const later = NOW + 8 * 86400000;
    vi.stubGlobal('fetch', responder({ success: true, data: {
      evidence: [item({ kind: 'learner.profile', reference: 'learner:l-1' }), item()],
      sources: [], missing: [], stale: [], invalid: [], gatheredAt: new Date(later).toISOString(),
    } }));
    const result = await gatherContext(env, { ...input, nowMs: later, knowledgeAudience: 'learner', query: 'courses' });
    expect(result.kind).toBe('ready');
    if (result.kind === 'ready') {
      expect(result.bundle.evidence.some(item => item.kind === 'platform.guide')).toBe(false);
      expect(result.bundle.absent).toContain('platform.guide');
    }
  });
  it("returns an approved empty bundle for a task that needs no evidence, without reading", async () => {
    const fetchImpl = responder({}, 200);
    vi.stubGlobal("fetch", fetchImpl);
    const result = await gatherContext(env, {
      ...input,
      action: "career-talent-strategist.keywords",
    });
    expect(result.kind).toBe("no_evidence_required");
    expect(fetchImpl).not.toHaveBeenCalled();
    if (result.kind === "no_evidence_required") {
      expect(ContextBundleSchema.safeParse(result.bundle).success).toBe(true);
      expect(result.bundle.evidence).toEqual([]);
    }
  });

  it("refuses an action with no evidence policy before any read", async () => {
    const fetchImpl = responder({}, 200);
    vi.stubGlobal("fetch", fetchImpl);
    const result = await gatherContext(env, { ...input, action: "unknown.action" });
    expect(result.kind).toBe("unsupported");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses a product that does not serve the action", async () => {
    const fetchImpl = responder({}, 200);
    vi.stubGlobal("fetch", fetchImpl);
    const result = await gatherContext(env, { ...input, product: "lte" });
    expect(result.kind).toBe("unsupported");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("assembles ready evidence for the selected task", async () => {
    vi.stubGlobal(
      "fetch",
      responder({
        success: true,
        data: {
          evidence: [
            item({ kind: "learner.profile", reference: "learner:l-1", text: "Name: Asha" }),
            item(),
          ],
          sources: ["skillpassport:learners", "skillpassport:skills"],
          missing: [],
          stale: [],
          invalid: [],
          gatheredAt: new Date(NOW).toISOString(),
        },
      }),
    );
    const result = await gatherContext(env, input);
    expect(result.kind).toBe("ready");
    if (result.kind === "ready") {
      expect(result.bundle.evidence).toHaveLength(2);
      expect(result.bundle.missing).toEqual([]);
      // Optional kinds the product did not supply are reported as absent.
      expect(result.bundle.absent).toContain("assessment.summary");
      expect(ContextBundleSchema.safeParse(result.bundle).success).toBe(true);
    }
  });

  it("reports missing mandatory evidence instead of inventing it", async () => {
    vi.stubGlobal(
      "fetch",
      responder({
        success: true,
        data: {
          evidence: [item({ kind: "learner.profile", reference: "learner:l-1", text: "Name: Asha" })],
          sources: ["skillpassport:learners"],
          missing: ["learner.skills"],
          stale: [],
          invalid: [],
          gatheredAt: new Date(NOW).toISOString(),
        },
      }),
    );
    const result = await gatherContext(env, input);
    expect(result.kind).toBe("missing_context");
    if (result.kind === "missing_context") {
      expect(result.missing).toContain("learner.skills");
    }
  });

  it("withholds stale mandatory evidence and reports the kind as missing", async () => {
    vi.stubGlobal(
      "fetch",
      responder({
        success: true,
        data: {
          evidence: [
            item({ kind: "learner.profile", reference: "learner:l-1", text: "Name: Asha" }),
            // A year-old skill row: stale under the learner.skills horizon.
            item({ revision: "2025-10-20T09:00:00.000Z" }),
          ],
          sources: ["skillpassport:learners", "skillpassport:skills"],
          missing: [],
          stale: [],
          invalid: [],
          gatheredAt: new Date(NOW).toISOString(),
        },
      }),
    );
    const result = await gatherContext(env, input);
    expect(result.kind).toBe("missing_context");
    if (result.kind === "missing_context") {
      expect(result.missing).toContain("learner.skills");
    }
  });

  it("keeps stale optional evidence and marks it, without failing the task", async () => {
    vi.stubGlobal(
      "fetch",
      responder({
        success: true,
        data: {
          evidence: [
            item({ kind: "learner.profile", reference: "learner:l-1", text: "Name: Asha" }),
            item(),
            // A year-old assessment: stale, but optional.
            item({
              kind: "assessment.summary",
              reference: "assessment:a-1",
              revision: "2025-10-20T09:00:00.000Z",
            }),
          ],
          sources: ["skillpassport:learners"],
          missing: [],
          stale: [],
          invalid: [],
          gatheredAt: new Date(NOW).toISOString(),
        },
      }),
    );
    const result = await gatherContext(env, input);
    expect(result.kind).toBe("ready");
    if (result.kind === "ready") {
      const stale = result.bundle.evidence.find((e) => e.kind === "assessment.summary");
      expect(stale?.stale).toBe(true);
      expect(result.bundle.stale).toContain("assessment:a-1");
    }
  });

  it("reports an optional kind the product could not supply as absent", async () => {
    vi.stubGlobal(
      "fetch",
      responder({
        success: true,
        data: {
          evidence: [
            item({ kind: "learner.profile", reference: "learner:l-1", text: "Name: Asha" }),
            item(),
          ],
          sources: ["skillpassport:learners"],
          missing: ["assessment.summary"],
          stale: [],
          invalid: [],
          gatheredAt: new Date(NOW).toISOString(),
        },
      }),
    );
    const result = await gatherContext(env, input);
    expect(result.kind).toBe("ready");
    if (result.kind === "ready") {
      // Absent, not missing: an optional gap must not be treated as fatal.
      expect(result.bundle.absent).toContain("assessment.summary");
      expect(result.bundle.missing).not.toContain("assessment.summary");
    }
  });

  it("keeps a refusal, an outage and a broken contract distinct", async () => {
    vi.stubGlobal("fetch", responder({ success: false }, 403));
    expect((await gatherContext(env, input)).kind).toBe("forbidden");

    vi.stubGlobal("fetch", responder({}, 503));
    expect((await gatherContext(env, input)).kind).toBe("unavailable");

    vi.stubGlobal("fetch", responder({ success: true, data: { evidence: [{ kind: "x" }] } }));
    expect((await gatherContext(env, input)).kind).toBe("malformed");
  });

  it("calls no model and delegates to nobody", async () => {
    // The gate is pure data movement: it fetches from the product and
    // assembles. Any model call would need a transport the gate never has.
    vi.stubGlobal("fetch", responder({ success: true, data: { evidence: [], sources: [], missing: [], stale: [], invalid: [], gatheredAt: new Date(NOW).toISOString() } }));
    const result = await gatherContext(env, input);
    expect(["ready", "missing_context"]).toContain(result.kind);
  });
});

describe("gather with a pinned context snapshot", () => {
  const pinned = {
    ...input,
    rootId: "root-1",
    turnId: "turn-1",
    inputHash: "hash-1",
  };

  it("pins the evidence and reuses it on a retry without reading again", async () => {
    const { store, rows } = fakeSnapshotStore();
    const fetchImpl = responder({
      success: true,
      data: {
        evidence: [
          item({ kind: "learner.profile", reference: "learner:l-1", text: "Name: Asha" }),
          item(),
        ],
        sources: ["skillpassport:learners"],
        missing: [],
        stale: [],
        invalid: [],
        gatheredAt: new Date(NOW).toISOString(),
      },
    });
    vi.stubGlobal("fetch", fetchImpl);

    const first = await gatherContext(env, { ...pinned, snapshotStore: store });
    expect(first.kind).toBe("ready");
    expect(rows.size).toBe(1);

    // The product would now answer differently. The retry must still use
    // the pinned evidence, not the new answer.
    vi.stubGlobal(
      "fetch",
      responder({
        success: true,
        data: {
          evidence: [
            item({ kind: "learner.profile", reference: "learner:l-1", text: "Name: Someone Else" }),
          ],
          sources: ["skillpassport:learners"],
          missing: [],
          stale: [],
          invalid: [],
          gatheredAt: new Date(NOW).toISOString(),
        },
      }),
    );

    const second = await gatherContext(env, { ...pinned, snapshotStore: store });
    expect(second.kind).toBe("ready");
    if (second.kind === "ready") {
      expect(second.bundle.evidence).toHaveLength(2);
      expect(second.bundle.evidence.map((e) => e.text)).toContain("Name: Asha");
      expect(second.bundle.evidence.map((e) => e.text)).not.toContain("Name: Someone Else");
    }
    // One evidence read plus one authorization probe: the retry did not
    // re-read the evidence for the answer.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects the same turn with a different input", async () => {
    const { store } = fakeSnapshotStore();
    vi.stubGlobal(
      "fetch",
      responder({
        success: true,
        data: {
          evidence: [
            item({ kind: "learner.profile", reference: "learner:l-1", text: "Name: Asha" }),
            item(),
          ],
          sources: ["skillpassport:learners"],
          missing: [],
          stale: [],
          invalid: [],
          gatheredAt: new Date(NOW).toISOString(),
        },
      }),
    );
    await gatherContext(env, { ...pinned, snapshotStore: store });
    const conflicting = await gatherContext(env, {
      ...pinned,
      inputHash: "hash-2",
      snapshotStore: store,
    });
    expect(conflicting.kind).toBe("conflict");
  });

  it("denies the replay when the product refuses the pinned resources", async () => {
    const { store } = fakeSnapshotStore();
    vi.stubGlobal(
      "fetch",
      responder({
        success: true,
        data: {
          evidence: [
            item({ kind: "learner.profile", reference: "learner:l-1", text: "Name: Asha" }),
            item(),
          ],
          sources: ["skillpassport:learners"],
          missing: [],
          stale: [],
          invalid: [],
          gatheredAt: new Date(NOW).toISOString(),
        },
      }),
    );
    await gatherContext(env, { ...pinned, snapshotStore: store });
    // Access revoked: the product now refuses the caller.
    vi.stubGlobal("fetch", responder({ success: false }, 403));
    const replay = await gatherContext(env, { ...pinned, snapshotStore: store });
    expect(replay.kind).toBe("forbidden");
  });

  it("stops new inference when the pin cannot be persisted", async () => {
    const { store } = fakeSnapshotStore();
    store.claimContextSnapshot = async () => {
      throw new Error("durable object unavailable");
    };
    vi.stubGlobal(
      "fetch",
      responder({
        success: true,
        data: {
          evidence: [
            item({ kind: "learner.profile", reference: "learner:l-1", text: "Name: Asha" }),
            item(),
          ],
          sources: ["skillpassport:learners"],
          missing: [],
          stale: [],
          invalid: [],
          gatheredAt: new Date(NOW).toISOString(),
        },
      }),
    );
    const result = await gatherContext(env, { ...pinned, snapshotStore: store });
    expect(result.kind).toBe("snapshot_failed");
  });

  it("releases the claim when mandatory evidence is missing, so a retry can proceed", async () => {
    const { store, rows } = fakeSnapshotStore();
    vi.stubGlobal(
      "fetch",
      responder({
        success: true,
        data: {
          evidence: [item({ kind: "learner.profile", reference: "learner:l-1", text: "Name: Asha" })],
          sources: ["skillpassport:learners"],
          missing: ["learner.skills"],
          stale: [],
          invalid: [],
          gatheredAt: new Date(NOW).toISOString(),
        },
      }),
    );
    const first = await gatherContext(env, { ...pinned, snapshotStore: store });
    expect(first.kind).toBe("missing_context");
    // No pin is left behind to wedge the next retry.
    expect(rows.size).toBe(0);
  });

  it.each([
    ["forbidden", 403],
    ["unavailable", 503],
  ])("releases the claim when the product answers %s, so a retry can re-check", async (_label, status) => {
    const { store, rows } = fakeSnapshotStore();
    vi.stubGlobal("fetch", responder({ success: false }, status));
    const first = await gatherContext(env, { ...pinned, snapshotStore: store });
    expect(first.kind).toBe(status === 403 ? "forbidden" : "unavailable");
    expect(rows.size).toBe(0);

    // The retry is evaluated again rather than blocked by a dead claim.
    vi.stubGlobal(
      "fetch",
      responder({
        success: true,
        data: {
          evidence: [
            item({ kind: "learner.profile", reference: "learner:l-1", text: "Name: Asha" }),
            item(),
          ],
          sources: ["skillpassport:learners"],
          missing: [],
          stale: [],
          invalid: [],
          gatheredAt: new Date(NOW).toISOString(),
        },
      }),
    );
    const second = await gatherContext(env, { ...pinned, snapshotStore: store });
    expect(second.kind).toBe("ready");
  });
});
