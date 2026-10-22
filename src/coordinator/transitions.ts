import { CAREER_AGENT_ID, careerManifest } from "../agents/career-talent-strategist/manifest.js";
import { WorkerError } from "../gateway/errors.js";

export interface DelegationRequest {
  fromAgent: string;
  toAgent: string;
}

/**
 * v1: no agent delegates. The registry rejects cycles at startup/test time;
 * with a single non-delegating agent the graph is trivially acyclic.
 */
export function assertAcyclic(): void {
  const seen = new Set<string>([CAREER_AGENT_ID]);
  for (const target of careerManifest.allowedAgents) {
    if (seen.has(target)) {
      throw new WorkerError("INTERNAL_ERROR", `Circular delegation involving '${target}'`);
    }
  }
}

export function canDelegate(req: DelegationRequest): boolean {
  if (req.fromAgent !== CAREER_AGENT_ID) return false;
  return careerManifest.allowedAgents.includes(req.toAgent);
}
