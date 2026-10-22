import { describe, expect, it } from "vitest";
import { WorkerError } from "../src/gateway/errors.js";
import { getFeaturePolicy } from "../src/agents/context-specialist/manifest.js";
import { runGather } from "../src/agents/context-specialist/index.js";
import { checkProvenance } from "../src/agents/context-specialist/validate.js";
import {
  CONTEXT_MAX_BYTES,
  CONTEXT_MAX_ITEMS,
  utf8Bytes,
  type ContextItem,
} from "@rareminds-eym/ai-protocol";

const NOW = Date.parse("2026-10-21T12:00:00.000Z");

const item = (kind: string, reference: string, extra: Record<string, unknown> = {}) => ({
  kind,
  reference,
  text: "authorized evidence text",
  source: "attempt:owned",
  gatheredAt: new Date(NOW - 60_000).toISOString(),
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
    const bundle = runGather(base, NOW);
    expect(bundle.evidence).toHaveLength(2);
    expect(bundle.sources).toEqual(["attempt:owned"]);
    expect(bundle.missing).toEqual([]);
    expect(bundle.stale).toEqual([]);
    expect(bundle.invalid).toEqual([]);
  });

  it("withholds stale mandatory evidence and reports the kind as missing", () => {
    const bundle = runGather(
      {
        ...base,
        items: [item("report", "r1", { stale: true }), item("unrelated", "u1")],
      },
      NOW,
    );
    expect(bundle.evidence).toEqual([]);
    expect(bundle.missing).toEqual(["report", "scores"]);
    expect(bundle.stale).toEqual(["r1"]);
  });

  it("treats unstamped items as never fresh and withholds them when mandatory", () => {
    const { gatheredAt: _drop, ...unstamped } = item("report", "r1");
    const bundle = runGather({ ...base, items: [unstamped, item("scores", "s1")] }, NOW);
    expect(bundle.stale).toContain("r1");
    expect(bundle.evidence).toHaveLength(1);
    expect(bundle.missing).toEqual(["report"]);
  });

  it("keeps stale optional evidence and marks it explicitly", () => {
    const bundle = runGather(
      {
        ...base,
        requiredEvidence: ["report"],
        optionalEvidence: ["notes"],
        items: [item("report", "r1"), item("notes", "n1", { stale: true })],
      },
      NOW,
    );
    expect(bundle.evidence.map((e) => e.reference)).toEqual(["r1", "n1"]);
    expect(bundle.evidence.find((e) => e.reference === "n1")?.stale).toBe(true);
    expect(bundle.missing).toEqual([]);
    expect(bundle.stale).toEqual(["n1"]);
  });

  it("never widens scope to kinds the task did not permit", () => {
    const bundle = runGather(
      { ...base, items: [item("report", "r1"), item("other", "o1")] },
      NOW,
    );
    expect(bundle.evidence.map((e) => e.reference)).toEqual(["r1"]);
    expect(bundle.sources).toEqual(["attempt:owned"]);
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
    const out = runGather(base, NOW);
    expect(out).not.toBeInstanceOf(Promise);
  });
});

describe("runGather size limits", () => {
  it("measures the budget in UTF-8 bytes, not UTF-16 code units", () => {
    // 1000 emoji = 1000 UTF-16 units but 4000 UTF-8 bytes. A character-based
    // budget would admit all 20 items; a byte budget must not.
    const wide = "\u{1F600}".repeat(1000);
    const items = Array.from({ length: 20 }, (_, i) =>
      item("report", `r${i}`, { text: wide }),
    );
    const bundle = runGather(
      { ...base, requiredEvidence: ["report"], maxItems: CONTEXT_MAX_ITEMS, items },
      NOW,
    );
    expect(bundle.evidence.length).toBeLessThan(20);
    expect(bundle.evidence.length).toBeGreaterThan(0);
  });

  it("keeps the assembled bundle inside the byte cap", () => {
    const wide = "\u{1F600}".repeat(1000);
    const items = Array.from({ length: 20 }, (_, i) =>
      item("report", `r${i}`, { text: wide }),
    );
    const bundle = runGather(
      { ...base, requiredEvidence: ["report"], maxItems: CONTEXT_MAX_ITEMS, items },
      NOW,
    );
    expect(utf8Bytes(JSON.stringify(bundle))).toBeLessThanOrEqual(CONTEXT_MAX_BYTES);
  });

  it("reports a kind whose only evidence was dropped by the byte cap", () => {
    // 2000 emoji = 4000 UTF-16 units (the per-item text cap) but 8000 UTF-8
    // bytes. The text budget admits four items (32000 bytes); the assembled
    // bundle then exceeds the cap and drops one. "report" owns a single item,
    // so losing it must surface as a missing kind rather than silent loss.
    const wide = "\u{1F600}".repeat(2000);
    const bundle = runGather(
      {
        ...base,
        requiredEvidence: ["report", "scores"],
        maxItems: CONTEXT_MAX_ITEMS,
        items: [
          item("report", "r1", { text: wide }),
          item("scores", "s1", { text: wide }),
          item("scores", "s2", { text: wide }),
          item("scores", "s3", { text: wide }),
          item("scores", "s4", { text: wide }),
        ],
      },
      NOW,
    );
    expect(bundle.evidence.length).toBeLessThan(5);
    expect(bundle.evidence.map((e) => e.kind)).not.toContain("report");
    expect(bundle.missing).toEqual(["report"]);
    expect(utf8Bytes(JSON.stringify(bundle))).toBeLessThanOrEqual(CONTEXT_MAX_BYTES);
  });
});

describe("runGather freshness policy", () => {
  it("applies a per-kind horizon instead of one global horizon", () => {
    const tenMinutesAgo = new Date(NOW - 10 * 60_000).toISOString();
    const twoDaysAgo = new Date(NOW - 2 * 24 * 60 * 60_000).toISOString();
    const bundle = runGather(
      {
        ...base,
        requiredEvidence: ["account.balance"],
        optionalEvidence: ["platform.guide"],
        items: [
          item("account.balance", "b1", { gatheredAt: tenMinutesAgo }),
          item("platform.guide", "g1", { gatheredAt: twoDaysAgo }),
        ],
      },
      NOW,
    );
    // 10 minutes exceeds the 5-minute balance horizon...
    expect(bundle.stale).toContain("b1");
    // ...while 2 days stays inside the 7-day guide horizon.
    expect(bundle.stale).not.toContain("g1");
    expect(bundle.evidence.find((e) => e.reference === "g1")?.stale).toBeUndefined();
  });

  it("rejects future timestamps as invalid provenance, never as fresh", () => {
    const future = new Date(NOW + 10 * 60_000).toISOString();
    const bundle = runGather(
      {
        ...base,
        requiredEvidence: ["report"],
        items: [item("report", "r1", { gatheredAt: future })],
      },
      NOW,
    );
    expect(bundle.invalid).toEqual(["r1"]);
    expect(bundle.stale).toEqual([]);
    expect(bundle.evidence).toEqual([]);
    expect(bundle.missing).toEqual(["report"]);
  });

  it("tolerates small clock skew", () => {
    const slightlyAhead = new Date(NOW + 5_000).toISOString();
    const bundle = runGather(
      {
        ...base,
        requiredEvidence: ["report"],
        items: [item("report", "r1", { gatheredAt: slightlyAhead })],
      },
      NOW,
    );
    expect(bundle.invalid).toEqual([]);
    expect(bundle.evidence).toHaveLength(1);
  });

  it("marks unparseable timestamps invalid at the provenance layer", () => {
    const broken = {
      kind: "report",
      reference: "r1",
      text: "text",
      source: "attempt:owned",
      gatheredAt: "not-a-timestamp",
    } as unknown as ContextItem;
    const report = checkProvenance([broken], NOW);
    expect(report.invalidReferences).toEqual(["r1"]);
    expect(report.valid).toEqual([]);
  });

  it("treats an opaque revision as identity, not as a broken timestamp", () => {
    const report = checkProvenance(
      [{ ...item("report", "r1", { revision: "sha256:9f2c" }), stale: undefined } as ContextItem],
      NOW,
    );
    expect(report.invalidReferences).toEqual([]);
    expect(report.staleReferences).toEqual([]);
    expect(report.valid).toHaveLength(1);
  });

  it("falls back to gatheredAt for freshness when the revision is opaque", () => {
    const old = new Date(NOW - 31 * 24 * 60 * 60 * 1000).toISOString();
    const report = checkProvenance(
      [item("report", "r1", { revision: "v2:abc", gatheredAt: old }) as ContextItem],
      NOW,
    );
    expect(report.invalidReferences).toEqual([]);
    expect(report.staleReferences).toEqual(["r1"]);
    expect(report.valid).toHaveLength(1);
  });

  it("still rejects a parseable revision that is in the future", () => {
    const future = new Date(NOW + 10 * 60 * 1000).toISOString();
    const report = checkProvenance([item("report", "r1", { revision: future }) as ContextItem], NOW);
    expect(report.invalidReferences).toEqual(["r1"]);
    expect(report.valid).toEqual([]);
  });
});


it('caps the final bundle including missing markers and evicts optional evidence first', () => {
  const bundle = runGather({ ...base, maxItems: 20, requiredEvidence: ['report', 'absent-kind'], optionalEvidence: ['extra'],
    items: [item('report', 'required', { text: 'r'.repeat(4000) }), ...Array.from({ length: 15 }, (_, i) => item('extra', `optional-${i}`, { text: '?'.repeat(2000) }))],
  }, NOW);
  expect(utf8Bytes(JSON.stringify(bundle))).toBeLessThanOrEqual(CONTEXT_MAX_BYTES);
  expect(bundle.evidence.some(e => e.reference === 'required')).toBe(true);
  expect(bundle.missing).toContain('absent-kind');
  expect(bundle.sources).toEqual([...new Set(bundle.evidence.map(e => e.source))]);
});


it.each(["1", "2026", "01", "v2"])("treats opaque revision %s as identity even when Date.parse accepts it", revision => {
  const report = checkProvenance([item("report", "r1", { revision }) as ContextItem], NOW);
  expect(report.invalidReferences).toEqual([]);
  expect(report.staleReferences).toEqual([]);
  expect(report.valid).toHaveLength(1);
});
