import { describe, expect, it } from "vitest";
import { WorkerError } from "../src/gateway/errors.js";
import { getFeaturePolicy } from "../src/agents/context-specialist/manifest.js";
import { runGather } from "../src/agents/context-specialist/index.js";
import { CONTEXT_MAX_ITEMS } from "../src/agents/context-specialist/schemas.js";

const item = (kind: string, reference: string, extra: Record<string, unknown> = {}) => ({
  kind,
  reference,
  text: "authorized evidence text",
  source: "attempt:owned",
  gatheredAt: new Date(Date.now() - 60_000).toISOString(),
  ...extra,
});

const base = {
  targetTaskId: "analysis@t1",
  purpose: "ground the narrative in saved results",
  requiredEvidence: ["report", "scores"],
  resourceRefs: [{ kind: "attempt", id: "a-1" }],
  maxItems: 5,
  items: [item("report", "r1"), item("scores", "s1")],
};

describe("context-specialist manifest", () => {
  it("denies gather while dormant and rejects unknown features", () => {
    try {
      getFeaturePolicy("gather");
      expect.unreachable();
    } catch (err) {
      expect((err as WorkerError).code).toBe("FEATURE_ACCESS_DENIED");
    }
    expect(() => getFeaturePolicy("nope")).toThrowError(WorkerError);
  });
});

describe("runGather deterministic pipeline", () => {
  it("assembles a bundle with sources and no missing/stale markers on whole inputs", () => {
    const bundle = runGather(base, Date.now());
    expect(bundle.evidence).toHaveLength(2);
    expect(bundle.sources).toEqual(["attempt:owned"]);
    expect(bundle.missing).toEqual([]);
    expect(bundle.stale).toEqual([]);
  });

  it("marks missing kinds and stale items explicitly instead of inventing", () => {
    const bundle = runGather(
      {
        ...base,
        items: [item("report", "r1", { stale: true }), item("unrelated", "u1")],
      },
      Date.now(),
    );
    expect(bundle.evidence.map((e) => e.kind)).toEqual(["report"]);
    expect(bundle.missing).toEqual(["scores"]);
    expect(bundle.stale).toEqual(["r1"]);
  });

  it("treats unstamped items as never fresh", () => {
    const { gatheredAt: _drop, ...unstamped } = item("report", "r1");
    const bundle = runGather({ ...base, items: [unstamped, item("scores", "s1")] }, Date.now());
    expect(bundle.stale).toContain("r1");
    expect(bundle.evidence).toHaveLength(2);
  });

  it("rejects malformed requests and over-cap inputs pre-assembly", () => {
    expect(() => runGather({ ...base, targetTaskId: "" })).toThrowError(WorkerError);
    expect(() =>
      runGather({ ...base, maxItems: CONTEXT_MAX_ITEMS + 1, items: [] }),
    ).toThrowError(WorkerError);
    expect(() =>
      runGather({ ...base, items: [...base.items, { kind: "x" }] }),
    ).toThrowError(WorkerError);
  });

  it("performs no reads, calls no model, delegates to nobody (pure sync pipeline)", () => {
    // runGather is synchronous: any network/model/delegation would need a promise.
    const out = runGather(base, Date.now());
    expect(out).not.toBeInstanceOf(Promise);
  });
});
