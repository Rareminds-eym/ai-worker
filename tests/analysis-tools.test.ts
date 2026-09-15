import { describe, expect, it } from "vitest";
import { callInternalAi } from "../src/services/skillpassportClient.js";
import type { ServiceCredentials } from "../src/services/skillpassportClient.js";
import {
  getAdaptive,
  getAttempt,
  getQuestions,
  getSections,
  getStreamQuestionSets,
  searchRoles,
  submitAnalysisProposal,
} from "../src/tools/analysis.js";
import { getFeaturePolicy } from "../src/agents/senior-educator/manifest.js";
import { WorkerError } from "../src/gateway/errors.js";

const creds: ServiceCredentials = {
  secret: "internal-secret-min-32-chars-0000",
  baseUrl: "https://sp.example",
  userId: "123e4567-e89b-12d3-a456-426614174000",
};

function okJson(data: unknown): Response {
  // Real gateway envelope shape (includes requestId — a previous mock
  // omitted it and hid a strict-schema rejection of every real response).
  return new Response(JSON.stringify({ ok: true, requestId: "r-gw", data }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function authedFetch(seen: { headers?: Headers; url?: string }) {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    seen.url = String(url);
    seen.headers = new Headers(init?.headers);
    return okJson({ attempt: { id: "a", learner_id: "l", grade_level: "middle", stream_id: null, adaptive_aptitude_session_id: null, all_responses: {} } });
  }) as typeof fetch;
}

describe("internal client auth shape", () => {
  it("sends bearer service token plus per-user claim headers", async () => {
    const seen: { headers?: Headers; url?: string } = {};
    await callInternalAi(creds, "attempt:get", { attemptId: "123e4567-e89b-12d3-a456-426614174000" }, authedFetch(seen));
    expect(seen.url).toBe("https://sp.example/api/internal/ai/v1");
    const auth = seen.headers?.get("Authorization") ?? "";
    expect(auth.startsWith("Bearer ")).toBe(true);
    expect(auth.split(".")).toHaveLength(3);
    expect(seen.headers?.get("X-Ai-Claim")).toBeTruthy();
    expect(seen.headers?.get("X-Ai-Sig")).toBeTruthy();
  });

  it("maps gateway failures to typed worker errors", async () => {
    const fail = (status: number, body: unknown) =>
      (async () =>
        new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })) as typeof fetch;
    await expect(
      callInternalAi(creds, "attempt:get", { attemptId: "123e4567-e89b-12d3-a456-426614174000" }, fail(401, {})),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      callInternalAi(creds, "attempt:get", { attemptId: "123e4567-e89b-12d3-a456-426614174000" }, fail(200, { ok: false, error: { code: "x", message: "y" } })),
    ).rejects.toMatchObject({ code: "DEPENDENCY_UNAVAILABLE" });
    await expect(callInternalAi({ secret: "", baseUrl: "", userId: "" }, "attempt:get", {})).rejects.toMatchObject({
      code: "INTERNAL_ERROR",
    });
  });
});

describe("analysis tools", () => {
  it("accepts the real gateway envelope and rejects the legacy shape", async () => {
    const { InternalResultSchema } = await import("@rareminds-eym/ai-protocol");
    expect(
      InternalResultSchema.safeParse({ ok: true, requestId: "r-1", data: {} }).success,
    ).toBe(true);
    expect(InternalResultSchema.safeParse({ ok: true, data: {} }).success).toBe(false);
  });

  it("validates inputs before any fetch", async () => {
    let called = 0;
    const spy = (async () => {
      called += 1;
      return okJson({});
    }) as typeof fetch;
    await expect(getAttempt(creds, { attemptId: "nope" }, spy)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(getQuestions(creds, { ids: [] }, spy)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(getSections(creds, { ids: [] }, spy)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      getStreamQuestionSets(creds, { streamId: "", gradeLevel: "college" }, spy),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(getAdaptive(creds, { sessionId: "nope" }, spy)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(searchRoles(creds, { queryEmbedding: [1], queryText: "", matchCount: 5 }, spy)).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    expect(called).toBe(0);
  });

  it("fetches sections, stream sets and adaptive rows", async () => {
    const sections = await getSections(
      creds,
      { ids: ["s-1"] },
      (async () => okJson({ sections: [{ id: "s-1", name: "riasec" }] })) as typeof fetch,
    );
    expect(sections).toEqual([{ id: "s-1", name: "riasec" }]);
    const sets = await getStreamQuestionSets(
      creds,
      { streamId: "cs", gradeLevel: "college" },
      (async () => okJson({ sets: [{ question_type: "aptitude", questions: [] }] })) as typeof fetch,
    );
    expect(sets).toHaveLength(1);
    const adaptive = await getAdaptive(
      creds,
      { attemptId: "123e4567-e89b-12d3-a456-426614174000", sessionId: "123e4567-e89b-12d3-a456-426614174000" },
      (async () => okJson({ session: null, results: null })) as typeof fetch,
    );
    expect(adaptive).toEqual({ session: null, results: null });
    await expect(
      getAdaptive(
        creds,
        { attemptId: "123e4567-e89b-12d3-a456-426614174000", sessionId: "123e4567-e89b-12d3-a456-426614174000" },
        (async () => okJson({ nope: 1 })) as typeof fetch,
      ),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });

  it("searchRoles passes validated vectors and returns rows", async () => {
    const emb = new Array(1536).fill(0.02);
    const fetchFn = (async () =>
      okJson({ roles: [{ role_id: "r", role_family_role_id: "f", role_code: "c", role_name: "n", hybrid_score: 1 }] })) as typeof fetch;
    const rows = await searchRoles(creds, { queryEmbedding: emb, queryText: "care", matchCount: 5 }, fetchFn);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.role_name).toBe("n");
  });

  it("submitAnalysisProposal validates receipts", async () => {
    const report = {
      gradeLevel: "middle",
      capabilityWheel: [],
      reports: {
        character_strengths_descriptions: [],
        capability_insights: {},
        assessmentReport: "",
        mission_recommendations: [],
        my_interest_worlds: [],
        explorer_insights: { exploredWorlds: [], toExploreWorlds: [] },
        thinking_styles: [],
      },
    };
    const seen: unknown[] = [];
    const fetchFn = (async (url: unknown, init?: { body?: unknown }) => {
      seen.push(JSON.parse(String((init as { body: string }).body)));
      return okJson({ attemptId: "a", applied: true, duplicate: false, at: "t" });
    }) as typeof fetch;
    const receipt = await submitAnalysisProposal(
      creds,
      {
        attemptId: "123e4567-e89b-12d3-a456-426614174000",
        operationId: "op-1",
        report,
        expectedUpdatedAt: "2026-09-12T00:00:00.000Z",
      },
      fetchFn,
    );
    expect(receipt).toMatchObject({ applied: true, duplicate: false });
    // Structured report + revision token cross the wire intact.
    expect(seen[0]).toMatchObject({
      action: "analysis:apply",
      payload: { expectedUpdatedAt: "2026-09-12T00:00:00.000Z" },
    });
    const bad = (async () => okJson({ nope: 1 })) as typeof fetch;
    await expect(
      submitAnalysisProposal(
        creds,
        { attemptId: "123e4567-e89b-12d3-a456-426614174000", operationId: "op-1", report },
        bad,
      ),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });

  it.skip("keeps dormant)", () => {
    expect(getFeaturePolicy("analyze").enabled).toBe(true);
    try {
      getFeaturePolicy("grade-submission");
      expect.unreachable();
    } catch (err) {
      expect((err as WorkerError).code).toBe("FEATURE_ACCESS_DENIED");
    }
  });
});
