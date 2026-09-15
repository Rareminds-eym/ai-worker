/**
 * Per-action policy. Values are explicit pre-cutover decisions, not guesses:
 * missing policy disables the action. Units: tokens 1:1 in/out for ceilings;
 * cost tracked separately in usage events.
 */
export interface ActionPolicy {
  /** Total token ceiling reserved at admission. */
  budgetCapTokens: number;
  /** Model chain in preference order; empty means model call forbidden. */
  models: string[];
  maxOutputTokens: number;
  temperature: number;
  /** End-to-end timeout for the admitted execution. */
  timeoutMs: number;
  /** SSE time-to-first-token objective (dashboard alert, not a denial). */
  firstTokenMsSlo: number;
  /** Feature key resolved against caller entitlements. */
  featureKey: string;
  /** Durable sliding-window limit: max admissions per minute per caller. */
  rateLimitPerMin: number;
}

export const POLICY: Record<string, ActionPolicy> = {
  // Mirrors skillpassport MODEL_PROFILES['chat'] exactly (ai-config.ts):
  // gpt-3.5-turbo -> gpt-4o-mini -> gemini-2.0-flash-001, 500 tokens, 0.7.
  // The 4000-token budgetCapTokens is a new execution ceiling (spend control),
  // not a behavior change: model, order, output cap and temperature match.
  "careerTalentStrategist.chat": {
    budgetCapTokens: 4000,
    models: ["openai/gpt-3.5-turbo", "openai/gpt-4o-mini", "google/gemini-2.0-flash-001"],
    maxOutputTokens: 500,
    temperature: 0.7,
    timeoutMs: 60000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 60,
  },
  // Mirrors field-keywords.ts exactly: single primary model (no fallback
  // chain in source), handler-overridden 500 tokens (not the profile's 300),
  // temperature 0.3. Dormant until contracted: manifest keeps it disabled.
  "careerTalentStrategist.keywords": {
    budgetCapTokens: 2000,
    models: ["openai/gpt-3.5-turbo"],
    maxOutputTokens: 500,
    temperature: 0.3,
    timeoutMs: 60000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 60,
  },
  // Mirrors role-overview.ts: default 4-model chain (handler passes no
  // models), 4000 tokens, 0.7. Static fallback stays in Pages: the adapter
  // applies getFallbackRoleOverview on typed failure. Dormant until contracted.
  "careerTalentStrategist.role-overview": {
    budgetCapTokens: 8000,
    models: [
      "openai/gpt-3.5-turbo",
      "openai/gpt-4o-mini",
      "google/gemini-2.0-flash-001",
      "meta-llama/llama-3.2-3b-instruct:free",
    ],
    maxOutputTokens: 4000,
    temperature: 0.7,
    timeoutMs: 120000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 30,
  },
  // Mirrors generate-strengths-growth-plan.ts: single gpt-4o-mini, 1024
  // tokens, 0.7. Reads (occupations, capabilities, cached reports) and
  // writes (gemini_results merge) stay in Pages. Dormant until contracted.
  "seniorEducator.growth-plan": {
    budgetCapTokens: 3000,
    models: ["openai/gpt-4o-mini"],
    maxOutputTokens: 1024,
    temperature: 0.7,
    timeoutMs: 60000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 30,
  },
  // Mirrors program-career-paths.ts: default chain (handler passes no
  // models), 2000 tokens, 0.7. No cache, no writes — pure function of the
  // request. Dormant until contracted.
  "seniorEducator.program-paths": {
    budgetCapTokens: 4000,
    models: [
      "openai/gpt-3.5-turbo",
      "openai/gpt-4o-mini",
      "google/gemini-2.0-flash-001",
      "meta-llama/llama-3.2-3b-instruct:free",
    ],
    maxOutputTokens: 2000,
    temperature: 0.7,
    timeoutMs: 90000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 30,
  },
  // Mirrors ai-tutor-suggestions.ts: default 4-model chain (handler passes
  // no models), 500 tokens, 0.7. Lesson/module reads and the static
  // getDefaultQuestions fallback stay in Pages. Dormant until contracted.
  "seniorEducator.suggest": {
    budgetCapTokens: 3000,
    models: [
      "openai/gpt-3.5-turbo",
      "openai/gpt-4o-mini",
      "google/gemini-2.0-flash-001",
      "meta-llama/llama-3.2-3b-instruct:free",
    ],
    maxOutputTokens: 500,
    temperature: 0.7,
    timeoutMs: 60000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 30,
  },
  // Mirrors ai-tutor-chat.ts learner path: single gpt-4o-mini (no fallback
  // chain in source), 500-token ceiling with per-phase overrides
  // (opening 150/0.8, exploring 300/0.7, deep_dive 500/0.6 — applied by the
  // runner within this ceiling). History persistence, role resolution,
  // generation limits and the legacy SSE adapter stay in Pages. Dormant.
  "seniorEducator.tutor-chat": {
    budgetCapTokens: 4000,
    models: ["openai/gpt-4o-mini"],
    maxOutputTokens: 500,
    temperature: 0.7,
    timeoutMs: 60000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 60,
  },
  // Mirrors course-assessment.ts generateAssessment: default 4-model chain
  // (handler passes no models), temp 0.7, per-request scaled cap
  // max(1200, count*180) applied by the runner within the 9000 worst-case
  // ceiling (count <= 50). Cache reads/writes against
  // generated_external_assessment stay in Pages. Dormant until contracted.
  "seniorEducator.generate-course": {
    budgetCapTokens: 12000,
    models: [
      "openai/gpt-3.5-turbo",
      "openai/gpt-4o-mini",
      "google/gemini-2.0-flash-001",
      "meta-llama/llama-3.2-3b-instruct:free",
    ],
    maxOutputTokens: 9000,
    temperature: 0.7,
    timeoutMs: 300000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 30,
  },
  // Mirrors career-aptitude.ts generateAptitudeQuestions: default 4-model
  // chain (handler passes no models), temp 0.7, per-batch cap
  // batchTotal*150+500 applied by the runner (2 batches + at most one
  // refill). The 24000-token ceiling covers the worst case (two ~4250-token
  // batches plus a full-shortage refill); settled to actuals. Canonical-set
  // pre-check, UUID stamping and get_or_create_shared_questions stay in
  // Pages. Dormant until contracted.
  "seniorEducator.generate-aptitude": {
    budgetCapTokens: 24000,
    models: [
      "openai/gpt-3.5-turbo",
      "openai/gpt-4o-mini",
      "google/gemini-2.0-flash-001",
      "meta-llama/llama-3.2-3b-instruct:free",
    ],
    maxOutputTokens: 12000,
    temperature: 0.7,
    timeoutMs: 300000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 30,
  },
  // Mirrors career-knowledge.ts generateKnowledgeQuestions: default 4-model
  // chain (handler passes no models), temp 0.7, per-batch cap
  // batchTotal*150+500 (one 20-question batch for dynamic topics, otherwise
  // two 10-question batches, plus at most one refill). Canonical-set
  // pre-check, UUID stamping and get_or_create_shared_questions stay in
  // Pages. Dormant until contracted.
  "seniorEducator.generate-knowledge": {
    budgetCapTokens: 12000,
    models: [
      "openai/gpt-3.5-turbo",
      "openai/gpt-4o-mini",
      "google/gemini-2.0-flash-001",
      "meta-llama/llama-3.2-3b-instruct:free",
    ],
    maxOutputTokens: 5000,
    temperature: 0.7,
    timeoutMs: 300000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 30,
  },
  // Mirrors streaming.ts handleStreamingAptitude generation: default 4-model
  // chain, temp 0.7, per-batch scaled cap batchTotal*150+500 (two batches, no
  // refill in the source). Recorded deviation: the source passes no maxTokens
  // (default 500), which truncates batch generations — the worker uses the
  // scaled cap shared by every other generation slice. Stream validation,
  // grade reconciliation, UUID stamping, SSE framing and the canonical save
  // stay in Pages. Dormant until contracted.
  "seniorEducator.generate-aptitude-stream": {
    budgetCapTokens: 12000,
    models: [
      "openai/gpt-3.5-turbo",
      "openai/gpt-4o-mini",
      "google/gemini-2.0-flash-001",
      "meta-llama/llama-3.2-3b-instruct:free",
    ],
    maxOutputTokens: 5000,
    temperature: 0.7,
    timeoutMs: 300000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 30,
  },
  // Mirrors video-processing.ts (summary 4000 / quotes 2000 / quiz 3000 /
  // flashcards 3000, temp 0.3, gemini-2.0-flash-001 → gpt-4o-mini).
  // Fixed 2026-09-15: gemini-2.0-flash-exp:free 404s on OpenRouter
  // ("No endpoints found"); pinned to gemini-2.0-flash-001 (free→paid,
  // approved for this flip). The 16000-token ceiling covers all four calls
  // plus planning, settled to actuals. Transcription, cache/records, SRT/VTT
  // and waitUntil orchestration stay in Pages.
  "seniorEducator.summarize-video": {
    budgetCapTokens: 16000,
    models: ["google/gemini-2.0-flash-001", "openai/gpt-4o-mini"],
    maxOutputTokens: 4000,
    temperature: 0.3,
    timeoutMs: 300000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 30,
  },
  // Mirrors artifact-evaluator.ts: single gemini-2.5-flash, temp 0.2, 4096
  // tokens. The 48000-token ceiling covers the ~150k-char prompt budget plus
  // output and planning, settled to actuals. featureKey is the LTE-owned
  // assertion entitlement LTE mints at cutover (its gateway is pass-through
  // until then). Persistence, extraction, R2 and XP award stay in LTE.
  // Dormant until contracted.
  "seniorEducator.grade-submission": {
    budgetCapTokens: 48000,
    models: ["google/gemini-2.5-flash"],
    maxOutputTokens: 4096,
    temperature: 0.2,
    timeoutMs: 300000,
    firstTokenMsSlo: 3000,
    featureKey: "artifact_evaluation",
    rateLimitPerMin: 15,
  },
  // Mirrors ai-tutor-chat.ts educator generation: single gpt-4o-mini (no
  // fallback chain in source), 2000-token educator override for single-pass
  // and two-pass final, 800-token silent outline, phase temperature for
  // single-pass (from the full persisted message count), fixed 0.7 for both
  // two-pass calls. The 6000-token ceiling covers outline + final + planning.
  // Educator gating, the 2-use limit, persistence and title generation stay
  // in Pages. Dormant until contracted.
  "seniorEducator.generate-material": {
    budgetCapTokens: 6000,
    models: ["openai/gpt-4o-mini"],
    maxOutputTokens: 2000,
    temperature: 0.7,
    timeoutMs: 300000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 30,
  },
  // Front-door planning policy (pre-cutover decision): cheap deterministic
  // routing — the plan JSON is small, so 1000 output tokens suffice. The
  // 48000-token admission ceiling covers planning plus any single enabled
  // task the door may route to as executors land (v1 executes chat +
  // keywords; larger tasks need their executor + activation evidence first);
  // settled to actuals. Per-product entitlement mapping lives in
  // config/features.ts. Dormant until the full §3.1 gate evidence exists.
  "orchestrator.assist": {
    budgetCapTokens: 48000,
    models: ["openai/gpt-4o-mini", "google/gemini-2.0-flash-001"],
    maxOutputTokens: 1000,
    temperature: 0.3,
    timeoutMs: 60000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 30,
  },
  // Admission ceiling for analyze (both grades): 12000-token budget cap,,  // 300s timeout. Grade-specific model chains live with their runners and
  // stay within this ceiling — middle reports mirror report-generator.ts
  // (gpt-4o-mini -> gemini-2.0-flash-001, 8000, 0.1); college synthesis
  // mirrors synthesis-college.ts (gpt-4o-mini -> llama-3.3-70b, 2500, 0.1).
  // Dormant until contracted; reads/writes stay in Pages.
  "seniorEducator.analyze": {
    budgetCapTokens: 12000,
    models: ["openai/gpt-4o-mini", "google/gemini-2.0-flash-001"],
    maxOutputTokens: 8000,
    temperature: 0.1,
    timeoutMs: 300000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 30,
  },
};

export const OPENROUTER_API_URL = "https://openrouter.ai/api/v1";
export const OPENROUTER_SITE_URL = "https://skillpassport.rareminds.in";
export const OPENROUTER_SITE_NAME = "SkillPassport AI Worker";
