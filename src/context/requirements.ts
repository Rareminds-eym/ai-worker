import type { EvidenceKind } from "@rareminds-eym/ai-protocol";

/**
 * Action → evidence requirements.
 *
 * This is a reviewed policy table, not a prompt. The model never chooses
 * which evidence to read: the already-selected task decides, and the
 * requirements are code. A task with no requirements is not skipped — it
 * gets an approved empty bundle through the same gate.
 *
 * Keys are the worker's catalogue ids (`agentId.feature`), the same
 * vocabulary the orchestrator's plan validator and executor use.
 */
export interface EvidenceRequirements {
  /** The product whose adapter serves this task. */
  product: string;
  /**
   * Kinds that must be present and fresh. Without them the answer would be
   * fabricated, so their absence is a missing-context outcome.
   */
  required: readonly EvidenceKind[];
  /** Kinds that enrich the answer; their absence is reported, not fatal. */
  optional: readonly EvidenceKind[];
  /** Static platform guides are allowed only for reviewed task policies. */
  knowledge?: boolean;
}

const REQUIREMENTS: Readonly<Record<string, EvidenceRequirements>> = Object.freeze({
  'senior-educator.summarize-video': { product: 'skillpassport', required: ['video.source'], optional: [] },
  'senior-educator.generate-material': { product: 'skillpassport', required: ['course.summary'], optional: [] },
  'senior-educator.suggest': { product: 'skillpassport', required: ['course.lesson'], optional: [] },
  'senior-educator.tutor-chat': { product: 'skillpassport', required: ['course.summary'], optional: [] },
  "career-talent-strategist.chat": {
    product: "skillpassport",
    required: ["learner.profile", "learner.skills"],
    optional: ["assessment.summary", "learner.courses", "learner.progress", "opportunities.recommended"],
    knowledge: true,
  },
  // Field keywords are a domain lookup, not a personalization: they must
  // never read a learner's private records.
  "career-talent-strategist.keywords": {
    product: "skillpassport",
    required: [],
    optional: [],
  },
});

/** Requirements for an action, or null when the action is not covered. */
export function requirementsFor(action: string): EvidenceRequirements | null {
  return REQUIREMENTS[action] ?? null;
}

/** Every action that currently has an evidence policy. */
export function actionsWithRequirements(): string[] {
  return Object.keys(REQUIREMENTS);
}
