import { describe, expect, it } from "vitest";
import {
  calculateCollegeMatchScore,
  calculateInterestFitFullCode,
} from "../src/domain/matchScoring.js";
import {
  assembleCareerFit,
  finalizeCluster,
  isStreamAligned,
  reconcileSpecificOptions,
  sanitizeSpecificOptions,
  validateClusterCoherence,
  validateClusterSelection,
} from "../src/domain/clusters.js";
import type { ScoredOccupation } from "../src/domain/clusters.js";
import { buildCollegeClusterPrompt } from "../src/agents/senior-educator/prompts/clusters/college.js";
import { CLUSTER_NARRATIVE_POLICY, runClusterNarrative } from "../src/agents/senior-educator/clusterNarrative.js";
import { runCollegeMatching } from "../src/matching/collegeClusters.js";
import { fakeTransport } from "./fakes.js";
import type { Meter } from "../src/integrations/llm/client.js";
import type { RawCluster } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "../src/gateway/errors.js";

const meter = (): Meter => ({ record: () => undefined });

function occ(id: string, name: string, extra: Partial<ScoredOccupation> = {}): ScoredOccupation {
  return {
    occupation_id: id,
    code: id.toUpperCase(),
    name,
    riasecCodes: ["I", "R"],
    streamAligned: true,
    ...extra,
  };
}

describe("match scoring (verbatim port)", () => {
  it("scores full-code interest fit on hexagon distance", () => {
    expect(calculateInterestFitFullCode({ R: 80, I: 70, A: 60, S: 50, E: 40, C: 30 }, "RIA")).toBeCloseTo(
      72.79,
      2,
    );
    expect(calculateInterestFitFullCode({}, "RIA")).toBe(50);
    expect(calculateInterestFitFullCode({ I: 90 }, "")).toBe(50);
  });

  it("computes the college 6-component score with pinned weights", () => {
    expect(
      calculateCollegeMatchScore(
        {
          riasec_scores: { R: 100, I: 0, A: 0, S: 0, E: 0, C: 0 },
          strength_scores: [],
          aptitude_overall: 0.8,
          accuracy_by_subtag: { spatial_reasoning: 80 },
          big_five_scores: { conscientiousness: 5 },
          work_values: { Security: 5 },
          knowledge_score: 70,
          stream_aptitude_score: 60,
        },
        "R",
      ),
    ).toEqual({
      interestFit: 100,
      cognitiveFit: 80,
      streamAptitudeFit: 60,
      personalityFit: 70,
      knowledgeFit: 70,
      valuesFit: 25,
      final: 78,
    });
  });
});

describe("stream alignment and coherence", () => {
  it("matches substrings, acronyms and significant words — not generic ones", () => {
    expect(isStreamAligned("psychology", "BS Psychology program")).toBe(true);
    expect(isStreamAligned("Bachelor of Computer Applications", "BCA, B.Sc CS")).toBe(true);
    expect(isStreamAligned("BBA Human Resources", "bba, management")).toBe(true);
    expect(isStreamAligned("B.Com", "Computer Science")).toBe(false);
    expect(isStreamAligned(undefined, "bca")).toBe(false);
    expect(isStreamAligned("BCA", undefined)).toBe(false);
  });

  it("flags incoherent clusters without dropping them", () => {
    expect(
      validateClusterCoherence([occ("1", "ML Developer"), occ("2", "Computer Vision Engineer")], 0, "T"),
    ).toBe(true);
    // ML (ml_ai) and Data (data) share no work type — flagged false, still retained.
    expect(validateClusterCoherence([occ("1", "ML Developer"), occ("2", "Data Analyst")], 0, "T")).toBe(false);
    expect(
      validateClusterCoherence(
        [occ("1", "ML Developer", { riasecCodes: ["I"] }), occ("2", "Nurse", { riasecCodes: ["S"] }), occ("3", "Accountant", { riasecCodes: ["C"] })],
        0,
        "T",
      ),
    ).toBe(false);
  });
});

describe("cluster finalize and reconcile", () => {
  const student = {
    riasec_scores: { R: 100, I: 0, A: 0, S: 0, E: 0, C: 0 },
    strength_scores: [],
    stream_aptitude_score: 60,
  };
  const raw = (ids: string[], names: string[]): RawCluster => ({
    occupationIds: ids,
    occupationNames: names,
    title: "T",
    derivation: "d",
    description: "d",
    whatYoullDo: "w",
    whyItFits: "w",
    evidence: { interest: "i", aptitude: "a", personality: "p", values: "v" },
    roles: { entry: [], mid: [] },
    domains: [],
    futureOutlook: "f",
  });

  it("repairs id/name mismatches by name and dedupes", () => {
    const byId = new Map([
      ["wrong-id", occ("wrong-id", "Unrelated Role")],
      ["real-id", occ("real-id", "ML Developer")],
    ]);
    const out = finalizeCluster(raw(["wrong-id", "real-id"], ["ML Developer", "ML Developer"]), byId, student, 2);
    expect(out?.occupationIds).toEqual(["real-id"]);
    expect(out?.examples).toEqual(["ML Developer"]);
    expect(out?.matchScore).toBeGreaterThanOrEqual(0);
  });

  it("enforces stream alignment on clusters 1-2 only", () => {
    const byId = new Map([
      ["a", occ("a", "Role A", { streamAligned: true })],
      ["b", occ("b", "Role B", { streamAligned: true })],
      ["c", occ("c", "Role C", { streamAligned: false })],
    ]);
    expect(finalizeCluster(raw(["a", "b", "c"], ["Role A", "Role B", "Role C"]), byId, student, 0)?.occupationIds).toEqual([
      "a",
      "b",
    ]);
    expect(
      finalizeCluster(raw(["a", "b", "c"], ["Role A", "Role B", "Role C"]), byId, student, 2)?.occupationIds,
    ).toEqual(["a", "b", "c"]);
  });

  it("applies demand-override scoring when profiles exist", () => {
    const profiled = occ("p", "ML Developer", {
      aptitudeProfile: { spatial_reasoning: 95 },
      bigFiveProfile: { openness: 5 },
      workValuesProfile: { impact: 5 },
    });
    const plain = occ("p", "ML Developer");
    const richStudent = {
      ...student,
      accuracy_by_subtag: { spatial_reasoning: 90 },
      big_five_scores: { openness: 5 },
      work_values: { Impact: 5 },
    };
    const withProfile = finalizeCluster(raw(["p"], ["ML Developer"]), new Map([["p", profiled]]), richStudent, 0);
    const withoutProfile = finalizeCluster(raw(["p"], ["ML Developer"]), new Map([["p", plain]]), richStudent, 0);
    expect(withProfile?.matchScore).not.toBe(withoutProfile?.matchScore);
    expect(withProfile?.matchScore).toBeGreaterThanOrEqual(0);
    expect(withProfile?.matchScore).toBeLessThanOrEqual(100);
  });

  it("returns null when nothing survives and gates selection shape", () => {
    expect(finalizeCluster(raw(["ghost"], ["Ghost"]), new Map(), student, 0)).toBeNull();
    expect(validateClusterSelection([raw(["a", "b"], ["A", "B"])] as RawCluster[])).toBe(false);
    expect(
      validateClusterSelection([
        raw(["a", "b", "c"], ["A", "B", "C"]),
        raw(["d", "e", "f"], ["D", "E", "F"]),
        raw(["g", "h", "i"], ["G", "H", "I"]),
      ]),
    ).toBe(true);
  });

  it("stamps fit bands by LLM order", () => {
    const assembled = assembleCareerFit([
      finalizeCluster(raw(["a", "b"], ["A", "B"]), new Map([["a", occ("a", "A")], ["b", occ("b", "B")]]), student, 0)!,
      finalizeCluster(raw(["c", "d"], ["C", "D"]), new Map([["c", occ("c", "C")], ["d", occ("d", "D")]]), student, 1)!,
    ]);
    expect(assembled?.clusters.map((c) => c.fit)).toEqual(["High", "Medium"]);
    expect(assembleCareerFit([])).toBeNull();
  });

  it("drops phantom options and backfills missing scored roles", () => {
    const byId = new Map([
      ["a", occ("a", "Role A")],
      ["b", occ("b", "Role B")],
    ]);
    const out = reconcileSpecificOptions(
      {
        highFit: [{ name: "Ghost Role", salary: { min: 5, max: 8 } }, { name: "Role A", salary: { min: 4, max: 7 } }],
        mediumFit: [],
        exploreLater: [],
      },
      [{ examples: ["Role A", "Role B"] }],
      byId,
    );
    expect(out?.highFit.map((e) => e.name).sort()).toEqual(["Role A", "Role B"]);
    expect(out?.highFit.find((e) => e.name === "Role B")?.salary).toEqual({ min: 4, max: 7 });
    expect(out?.highFit.find((e) => e.name === "Role A")).toMatchObject({ occupationId: "a" });
    expect(sanitizeSpecificOptions({ nope: 1 })).toBeUndefined();
  });
});

describe("college cluster prompt (verbatim port)", () => {
  it("lists lean candidates with gate/stream/domain and degrades gracefully", () => {
    const { system, user } = buildCollegeClusterPrompt(
      { riasec_code: "RIE", stream: "B.Tech CS" },
      [{ occupation_id: "o-1", name: "ML Developer", riasecCodes: ["I", "R"], degreeGate: "Mandatory", streamAligned: true, domainName: "AI" }],
      {},
    );
    expect(system).toContain("8 DIMENSIONS FRAMEWORK");
    expect(user).toContain("id=o-1 | ML Developer | DOMAIN: AI | RIASEC: I/R | STREAM: YES | GATE: MANDATORY");
    expect(user).toContain("Adaptive aptitude: Not available");
    expect(user).toContain("Program / stream: B.Tech CS");
  });
});

describe("cluster narrative runner", () => {
  const input = {
    student: { riasec_code: "RIE" },
    occupations: [{ occupation_id: "o-1", name: "ML Developer", riasecCodes: ["I"] }],
    context: {},
  };
  const policy = { models: ["m1"], maxTokens: 4000, temperature: 0.1, timeoutMs: 5000 };

  it("pins the source model chain", () => {
    expect(CLUSTER_NARRATIVE_POLICY).toMatchObject({
      models: ["openai/gpt-4o-mini", "google/gemini-2.0-flash-001"],
      maxTokens: 4000,
      temperature: 0.1,
    });
  });

  it("accepts clusters and careerFit.clusters shapes, rejects bad counts", async () => {
    const good = {
      clusters: [
        { occupationIds: ["a", "b"], occupationNames: ["A", "B"], title: "T" },
        { occupationIds: ["c", "d"], occupationNames: ["C", "D"], title: "T" },
        { occupationIds: ["e", "f"], occupationNames: ["E", "F"], title: "T" },
      ],
      specificOptions: { highFit: [] },
      overallSummary: "  You fit well.  ",
    };
    const out = await runClusterNarrative(
      fakeTransport([{ text: JSON.stringify(good) }, { done: true }]),
      policy,
      meter(),
      input,
    );
    expect(out.clusters).toHaveLength(3);
    expect(out.overallSummary).toBe("You fit well.");
    const wrapped = await runClusterNarrative(
      fakeTransport([{ text: JSON.stringify({ careerFit: { clusters: good.clusters } }) }, { done: true }]),
      policy,
      meter(),
      input,
    );
    expect(wrapped.clusters).toHaveLength(3);
    await expect(
      runClusterNarrative(
        fakeTransport([{ text: JSON.stringify({ clusters: [{ occupationIds: ["a"] }] }) }, { done: true }]),
        policy,
        meter(),
        input,
      ),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    await expect(
      runClusterNarrative(fakeTransport([{ text: "garbage" }, { done: true }]), policy, meter(), input),
    ).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
  });
});

describe("college matching orchestration", () => {
  const creds = { secret: "s", baseUrl: "https://sp.example", userId: "u-1" };
  const embedding = { embedText: async () => ({ embedding: new Array(1536).fill(0.02) }) };
  const candidates = [
    { role_id: "r1", role_family_role_id: "f1", role_code: "c1", role_name: "ML Developer", hybrid_score: 0.9, riasec_codes: ["I", "R"], degree_gate: "Preferred", domain_name: "AI", direct_degree_mapping: "B.Tech CS", aptitude_profile: { spatial_reasoning: 90 } },
    { role_id: "r2", role_family_role_id: "f2", role_code: "c2", role_name: "Data Analyst", hybrid_score: 0.8, riasec_codes: ["I", "C"], degree_gate: "Preferred", domain_name: "Data", direct_degree_mapping: "B.Tech CS" },
    { role_id: "r3", role_family_role_id: "f3", role_code: "c3", role_name: "Cloud Engineer", hybrid_score: 0.7, riasec_codes: ["R", "I"], degree_gate: "Preferred", domain_name: "Cloud", direct_degree_mapping: "B.Tech CS" },
    { role_id: "r4", role_family_role_id: "f4", role_code: "c4", role_name: "QA Engineer", hybrid_score: 0.6, riasec_codes: ["C", "R"], degree_gate: "Preferred", domain_name: "Quality", direct_degree_mapping: "B.Tech CS" },
    { role_id: "r5", role_family_role_id: "f5", role_code: "c5", role_name: "Support Engineer", hybrid_score: 0.5, riasec_codes: ["S", "C"], degree_gate: "Preferred", domain_name: "Support", direct_degree_mapping: "B.Tech CS" },
    { role_id: "r6", role_family_role_id: "f6", role_code: "c6", role_name: "DevOps Engineer", hybrid_score: 0.4, riasec_codes: ["R", "C"], degree_gate: "Preferred", domain_name: "Cloud", direct_degree_mapping: "B.Tech CS" },
    { role_id: "r7", role_family_role_id: "f7", role_code: "c7", role_name: "Tech Recruiter", hybrid_score: 0.3, riasec_codes: ["E", "S"], degree_gate: "Preferred", domain_name: "HR", direct_degree_mapping: "MBA HR" },
    { role_id: "r8", role_family_role_id: "f8", role_code: "c8", role_name: "UI Designer", hybrid_score: 0.2, riasec_codes: ["A", "S"], degree_gate: "Preferred", domain_name: "Design", direct_degree_mapping: "B.Des" },
    { role_id: "r9", role_family_role_id: "f9", role_code: "c9", role_name: "Data Engineer", hybrid_score: 0.1, riasec_codes: ["I", "C"], degree_gate: "Preferred", domain_name: "Data", direct_degree_mapping: "B.Tech CS" },
  ];
  const narrativeFor = (groups: string[][]) => ({
    clusters: groups.map((ids, i) => ({
      occupationIds: ids,
      occupationNames: ids.map((id) => candidates.find((c) => c.role_family_role_id === id)?.role_name ?? id),
      title: `Cluster ${i + 1}`,
    })),
    specificOptions: {
      highFit: [{ name: "Ghost Role", salary: { min: 5, max: 8 } }],
      mediumFit: [],
      exploreLater: [],
    },
  });
  const matchingInput = {
    riasecCode: "RIE",
    riasecPercentages: { realistic: 90, investigative: 70, enterprising: 50 },
    bigFive: { openness: 4 },
    values: { Impact: 4 },
    knowledgeScore: 80,
    knowledgeStrengths: ["OS"],
    knowledgeWeaknesses: [],
    streamAptitudeScore: 70,
    stream: "B.Tech CS",
    degreeLevel: "undergraduate",
    profileNarrative: "A technical learner.",
  };

  it("retrieves, narrates and finalizes a banded careerFit", async () => {
    const seen: { matchCount?: number; alpha?: number }[] = [];
    const fit = await runCollegeMatching(
      {
        creds,
        embedding,
        transport: fakeTransport([{ text: "unused" }, { done: true }]),
        meter: meter(),
        searchRolesFn: (async (_c: unknown, input: { matchCount: number; alpha?: number }) => {
          seen.push({ matchCount: input.matchCount, alpha: input.alpha });
          return candidates;
        }) as never,
        runNarrativeFn: (async () => narrativeFor([["f1", "f2", "f3"], ["f4", "f5", "f6"], ["f7", "f8", "f9"]])) as never,
      },
      matchingInput,
    );
    expect(seen).toEqual([{ matchCount: 50, alpha: 0.6 }]);
    expect(fit.clusters.map((c) => c.fit)).toEqual(["High", "Medium", "Explore"]);
    for (const c of fit.clusters) {
      expect(c.matchScore).toBeGreaterThanOrEqual(0);
      expect(c.matchScore).toBeLessThanOrEqual(100);
    }
    // Phantom option dropped; scored roles backfilled across all three groups.
    const names = [...(fit.specificOptions?.highFit ?? []), ...(fit.specificOptions?.mediumFit ?? []), ...(fit.specificOptions?.exploreLater ?? [])].map((e) => e.name);
    expect(names).not.toContain("Ghost Role");
    expect(names).toContain("ML Developer");
  });

  it("fails typed without candidates, embedding or RIASEC", async () => {
    const base = {
      creds,
      embedding,
      transport: fakeTransport([{ text: "unused" }, { done: true }]),
      meter: meter(),
      searchRolesFn: (async () => []) as never,
      runNarrativeFn: (async () => narrativeFor([["f1"]])) as never,
    };
    await expect(runCollegeMatching(base, matchingInput)).rejects.toMatchObject({
      code: "DEPENDENCY_UNAVAILABLE",
    });
    await expect(runCollegeMatching({ ...base, embedding: undefined }, matchingInput)).rejects.toMatchObject({
      code: "INTERNAL_ERROR",
    });
    await expect(runCollegeMatching(base, { ...matchingInput, riasecCode: "" })).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  });

  it("drops malformed candidate rows instead of failing the run", async () => {
    const fit = await runCollegeMatching(
      {
        creds,
        embedding,
        transport: fakeTransport([{ text: "unused" }, { done: true }]),
        meter: meter(),
        searchRolesFn: (async () => [
          { role_id: "r1", role_name: "Nameless" },
          ...candidates.slice(0, 8),
        ]) as never,
        runNarrativeFn: (async () =>
          narrativeFor([["f1", "f2", "f3"], ["f4", "f5", "f6"], ["f7", "f8", "r1"]])) as never,
      },
      matchingInput,
    );
    expect(fit.clusters).toHaveLength(3);
  });
});
