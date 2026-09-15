/** AI Orchestration Lead front-door manifest. Dormant until the full §3.1 gate evidence exists. */
export const ORCHESTRATOR_AGENT_ID = "ai-orchestration-lead" as const;
export const ORCHESTRATOR_AGENT_VERSION = "1.0.0" as const;

/** Internal execution action bound by the front-door assertion. */
export const ORCHESTRATOR_ASSIST_ACTION = "orchestration.assist" as const;

export const orchestratorManifest = {
  id: ORCHESTRATOR_AGENT_ID,
  version: ORCHESTRATOR_AGENT_VERSION,
  /** Master switch for `orchestrator()` — enabled 2026-09-15 with analyze+summarize-video+grade-submission proven. */
  enabled: true,
};

export function isFrontDoorEnabled(): boolean {
  return orchestratorManifest.enabled;
}
