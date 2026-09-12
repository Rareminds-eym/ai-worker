import { WorkflowEntrypoint } from "cloudflare:workers";
import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import type { Env } from "../../env.js";
import { portsFromEnv } from "../shared/jobPorts.js";
import { executeAnalysisJob } from "./jobs.js";
import type { AnalysisJobParams, AnalysisJobResult } from "./schema.js";

/**
 * Durable assessment analysis (blueprint `analysis/AnalysisWorkflow`).
 * Thin runtime adapter: journaled steps around `executeAnalysisJob`. A
 * crash between steps resumes without redoing completed work (the runtime
 * replays `step.do` from its journal). Coarse by design — load/score/
 * narrate/apply run inside one `execute` step calling the same tested
 * units as the bounded path; finer splits arrive with their own
 * checkpoint review. Per-step cancellation reads are follow-up hardening,
 * recorded in migration.md.
 */
export class AnalysisWorkflow extends WorkflowEntrypoint<Env, AnalysisJobParams> {
  async run(event: Readonly<WorkflowEvent<AnalysisJobParams>>, step: WorkflowStep): Promise<AnalysisJobResult> {
    return executeAnalysisJob(portsFromEnv(this.env), event.payload, step);
  }
}
