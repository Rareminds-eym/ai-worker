import type { ExecutionDeps } from "@/core/dependencies.js";
import type { CoreBilling } from "@/core/billing.js";
import { careerBillingAdapter } from "@/core/career-billing-adapter.js";
import { WorkerError } from "@/gateway/errors.js";
import { modelTransport } from '@/integrations/llm/transport.js';
import type { AttemptTraceContext } from '@/observability/attemptTrace.js';
import { createAttemptTrace } from '@/observability/attemptTrace.js';

/** Billing is resolved from registered server policy, not a browser field. */
export function coreBillingRouter(deps: ExecutionDeps): CoreBilling {
  const career = careerBillingAdapter(deps);
  const fundedTransport = (context: AttemptTraceContext) => deps.aiBinding ? modelTransport(deps.aiBinding, deps.gatewayId, deps.openRouter,
    { recorder: createAttemptTrace(deps.execStore, context, deps.nowMs, deps.sendUsage), newInvocationId: () => crypto.randomUUID(),
      ...context }) : deps.transport;
  return {
    async resume(receipt) {
      if (receipt.settlement !== 'platform-funded' || !receipt.operationRecordId.startsWith('funded:')) {
        throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'Graph billing resume is not configured for this policy');
      }
      return { ...receipt, transport: receipt.traceContext ? fundedTransport(receipt.traceContext) : deps.transport };
    },
    async admit(input) {
      if (input.profile === "platform_funded") {
        // Preserve the existing Facilitator/LTE behavior: infrastructure is
        // paid by the platform; no Career wallet or allowance is touched.
        const traceContext = { platform: input.platform, action: input.action, executionId: input.executionId,
          operationId: input.operationId, sessionId: input.sessionId };
        return { operationRecordId: `funded:${input.executionId}`, settlement: "platform-funded", traceContext, transport: fundedTransport(traceContext) };
      }
      if (input.profile === "career_ai") return career.admit(input);
      throw new WorkerError("DEPENDENCY_UNAVAILABLE", "Billing profile is not configured");
    },
    finish(id, state) {
      return id.startsWith("funded:") ? Promise.resolve({ ok: true }) : career.finish(id, state);
    },
  };
}
