import { describe, expect, it } from "vitest";
import { ContextBundleSchema } from "@rareminds-eym/ai-protocol";
import { loadEvidence } from "../src/adapters/registry.js";
import { gatherContext } from "../src/context/gather.js";
import type { Env } from "../src/env.js";

/**
 * Live evidence transport check.
 *
 * Skipped unless EVIDENCE_LIVE_URL is set, so it never runs in CI or in the
 * normal unit suite. It exercises the real HTTP path: the worker signs a
 * request, the product verifies it, and the response is validated against
 * the shared contract.
 *
 *   EVIDENCE_LIVE_URL=http://127.0.0.1:8788
 *   EVIDENCE_LIVE_SECRET=<shared secret>
 *   EVIDENCE_LIVE_ACTOR=<learner user id>
 */
const LIVE_URL = process.env.EVIDENCE_LIVE_URL;
const LIVE_SECRET = process.env.EVIDENCE_LIVE_SECRET;
const LIVE_ACTOR = process.env.EVIDENCE_LIVE_ACTOR;

const live = describe.skipIf(!LIVE_URL || !LIVE_SECRET || !LIVE_ACTOR);

function env(secret: string): Env {
  return {
    SKILLPASSPORT_URL: LIVE_URL,
    EVIDENCE_SHARED_SECRET: secret,
  } as unknown as Env;
}

const request = {
  product: "skillpassport",
  actorId: LIVE_ACTOR ?? "",
  task: "career-talent-strategist.chat",
  kinds: ["learner.profile" as const],
  resources: [],
  requestId: "live-1",
};

live("worker evidence adapter over real transport", () => {
  it("reads authorized evidence from the live product endpoint", async () => {
    const outcome = await loadEvidence(env(LIVE_SECRET!), request);
    expect(["ok", "absent"]).toContain(outcome.kind);
    if (outcome.kind === "ok" || outcome.kind === "absent") {
      expect(ContextBundleSchema.safeParse(outcome.bundle).success).toBe(true);
      expect(outcome.bundle.sources.length).toBeGreaterThan(0);
    }
  });

  it("is refused when the worker holds the wrong secret", async () => {
    const outcome = await loadEvidence(
      env("a-completely-different-secret-value-32-chars"),
      request,
    );
    expect(outcome.kind).toBe("forbidden");
  });
});

live("context gather over real transport", () => {
  it("prepares evidence for the career chat task from the live product", async () => {
    const result = await gatherContext(env(LIVE_SECRET!), {
      action: "career-talent-strategist.chat",
      product: "skillpassport",
      actorId: LIVE_ACTOR ?? "",
      requestId: "live-gather",
    });
    // The live learner has a profile but no skill rows, so the mandatory
    // skill evidence is missing — reported, never invented.
    expect(["ready", "missing_context"]).toContain(result.kind);
    if (result.kind === "ready" || result.kind === "missing_context") {
      expect(ContextBundleSchema.safeParse(result.bundle).success).toBe(true);
      expect(result.bundle.evidence.some((e) => e.kind === "learner.profile")).toBe(true);
      if (result.kind === "missing_context") {
        expect(result.missing).toContain("learner.skills");
      }
    }
  });

  it("needs no evidence and reads nothing for the keywords task", async () => {
    const result = await gatherContext(env(LIVE_SECRET!), {
      action: "career-talent-strategist.keywords",
      product: "skillpassport",
      actorId: LIVE_ACTOR ?? "",
      requestId: "live-gather-2",
    });
    expect(result.kind).toBe("no_evidence_required");
  });
});
