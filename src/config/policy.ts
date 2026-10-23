import { CAREER_MODEL, KEYWORD_MODEL, SUGGEST_MODEL, TUTOR_MODEL, VIDEO_MODEL, MATERIAL_MODEL, ORCHESTRATOR_MODEL, FALLBACK_MODEL } from "./models.js";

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
  // Stage F cutover (2026-10-06): every chain is now GLM-4.7 Flash default +
  // Nemotron-3 bounded fallback. Pre-cutover OpenRouter chains are recorded in
  // git history, not here. Allowances below are starting values pending the
  // authorized live probe (reasoning-accounting answer).
  // Mirrors skillpassport output caps/temperatures (ai-config.ts): chat 500
  // tokens 0.7 within the 4000-token execution ceiling (spend control).
  "careerTalentStrategist.chat": {
    budgetCapTokens: 4000,
    models: [CAREER_MODEL, FALLBACK_MODEL],
    maxOutputTokens: 500,
    temperature: 0.7,
    timeoutMs: 60000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 60,
  },
  // Cut over: GLM/Nemotron chain replaces the single-model source mirror.
  // Handler-overridden 500 tokens (not the profile's 300), temperature 0.3.
  // Dormant until contracted: manifest keeps it disabled.
  "careerTalentStrategist.keywords": {
    budgetCapTokens: 2000,
    models: [KEYWORD_MODEL, FALLBACK_MODEL],
    maxOutputTokens: 500,
    temperature: 0.3,
    timeoutMs: 60000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 60,
  },
  // Cut over: GLM/Nemotron chain replaces the 4-model OpenRouter default
  // (handler passes no models). 500 tokens, 0.7. Lesson/module reads and the
  // static getDefaultQuestions fallback stay in Pages. Dormant until contracted.
  "seniorEducator.suggest": {
    budgetCapTokens: 3000,
    models: [SUGGEST_MODEL, FALLBACK_MODEL],
    maxOutputTokens: 500,
    temperature: 0.7,
    timeoutMs: 60000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 30,
  },
  // Cut over: GLM/Nemotron chain replaces the single-model source mirror.
  // 500-token ceiling with per-phase overrides
  // (opening 150/0.8, exploring 300/0.7, deep_dive 500/0.6 — applied by the
  // runner within this ceiling). History persistence, role resolution,
  // generation limits and the legacy SSE adapter stay in Pages. Dormant.
  "seniorEducator.tutor-chat": {
    budgetCapTokens: 4000,
    models: [TUTOR_MODEL, FALLBACK_MODEL],
    maxOutputTokens: 500,
    temperature: 0.7,
    timeoutMs: 60000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 60,
  },
  // Cut over: GLM/Nemotron chain replaces gemini → gpt-4o-mini.
  // Summary 4000 / quotes 2000 / quiz 3000 / flashcards 3000, temp 0.3.
  // The 16000-token ceiling covers all four calls
  // plus planning, settled to actuals. Transcription, cache/records, SRT/VTT
  // and waitUntil orchestration stay in Pages.
  "seniorEducator.summarize-video": {
    budgetCapTokens: 16000,
    models: [VIDEO_MODEL, FALLBACK_MODEL],
    maxOutputTokens: 4000,
    temperature: 0.3,
    timeoutMs: 300000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 30,
  },
  // Cut over: GLM/Nemotron chain replaces the single-model source mirror.
  // 2000-token educator override for single-pass
  // and two-pass final, 800-token silent outline, phase temperature for
  // single-pass (from the full persisted message count), fixed 0.7 for both
  // two-pass calls. The 6000-token ceiling covers outline + final + planning.
  // Educator gating, the 2-use limit, persistence and title generation stay
  // in Pages. Dormant until contracted.
  "seniorEducator.generate-material": {
    budgetCapTokens: 6000,
    models: [MATERIAL_MODEL, FALLBACK_MODEL],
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
    models: [ORCHESTRATOR_MODEL, FALLBACK_MODEL],
    maxOutputTokens: 1000,
    temperature: 0.3,
    timeoutMs: 60000,
    firstTokenMsSlo: 3000,
    featureKey: "career_ai",
    rateLimitPerMin: 30,
  },
};

/** Explicit product-authorized depth; concise remains the existing default. */
export const CAREER_OUTPUT_LIMITS = Object.freeze({concise:500,standard:1500,detailed:3000});

