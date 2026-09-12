import { WorkerError } from "../gateway/errors.js";

/** Minimal structural surface of a Cloudflare Workflow binding. */
export interface WorkflowBinding {
  create(options: { id: string; params?: unknown }): Promise<{ id: string }>;
  get(id: string): Promise<unknown>;
}

export type DurableAction = "assessment.analyze" | "artifact.evaluate";

const ACTION_WORKFLOWS: Record<DurableAction, "ANALYSIS_WORKFLOW" | "ARTIFACT_WORKFLOW"> = {
  "assessment.analyze": "ANALYSIS_WORKFLOW",
  "artifact.evaluate": "ARTIFACT_WORKFLOW",
};

export interface WorkflowBindings {
  ANALYSIS_WORKFLOW?: WorkflowBinding;
  ARTIFACT_WORKFLOW?: WorkflowBinding;
}

/**
 * Action policy -> declared Workflow: the model can never name a Workflow
 * class, and a read-only action can never become a queued job. Unknown
 * actions and missing bindings fail explicitly before any spend beyond the
 * already-reserved admission.
 */
export function workflowBindingFor(bindings: WorkflowBindings, action: DurableAction): WorkflowBinding {
  const name = ACTION_WORKFLOWS[action as DurableAction];
  if (!name) {
    throw new WorkerError("INVALID_INPUT", `Unknown durable action '${action}'`);
  }
  const binding = bindings[name];
  if (!binding) {
    throw new WorkerError("INTERNAL_ERROR", `Workflow binding '${name}' is not configured`);
  }
  return binding;
}

/**
 * Schedule durable work under a stable id (the execution id). A lost
 * scheduling acknowledgement reconciles by reading back the same id
 * instead of creating another job — `create` throws on duplicates.
 */
export async function scheduleDurableJob(
  bindings: WorkflowBindings,
  action: DurableAction,
  workflowId: string,
  params: unknown,
): Promise<{ workflowId: string; created: boolean }> {
  const binding = workflowBindingFor(bindings, action);
  try {
    const handle = await binding.create({ id: workflowId, params });
    return { workflowId: handle.id, created: true };
  } catch (err) {
    if (err instanceof WorkerError) throw err;
    // Possible lost acknowledgement: the instance may already exist.
    try {
      const existing = await binding.get(workflowId);
      if (existing) return { workflowId, created: false };
    } catch {
      // Fall through to the scheduling failure below.
    }
    throw new WorkerError("DEPENDENCY_UNAVAILABLE", `Failed to schedule durable job '${action}'`);
  }
}
