import type { ExecutionDeps } from "@/core/dependencies.js";
import { beginCreditOperation } from "@/credit/ssoCreditClient.js";
import { createCreditRecorder } from "@/credit/invocationRecorder.js";
import { cloudflareTransport } from "@/integrations/llm/cloudflareAdapter.js";
import { WorkerError } from "@/gateway/errors.js";
import type { CoreBilling } from "@/core/billing.js";

/** SSO wallet adapter: Career commercial rules stay outside the core engine. */
export function careerBillingAdapter(deps: ExecutionDeps): CoreBilling {
  return {
    async admit(input) {
      if (input.platform !== "skillpassport" || input.profile !== "career_ai" || !deps.credit || !deps.aiBinding) {
        throw new WorkerError("DEPENDENCY_UNAVAILABLE", "No approved billing adapter for this platform and profile");
      }
      const operation = await beginCreditOperation(deps.credit, input);
      const recorder = createCreditRecorder({ ...operation, sessionId: input.sessionId,
        operationId: input.operationId, executionId: input.executionId }, {
        store: deps.execStore, sso: deps.credit, nowMs: deps.nowMs, newInvocationId: () => crypto.randomUUID(),
        ai: deps.aiBinding, gatewayId: deps.gatewayId, sendUsage: deps.sendUsage,
      });
      return {
        settlement: "sso-credit",
        operationRecordId: operation.operationRecordId, fallbackGate: recorder,
        transport: cloudflareTransport({ ai: deps.aiBinding, gatewayId: deps.gatewayId,
          credit: { recorder, newInvocationId: () => crypto.randomUUID(), executionId: input.executionId,
            operationId: input.operationId, sessionId: input.sessionId } }),
      };
    },
    async finish(operationRecordId, state) {
      if (!deps.credit) throw new WorkerError("DEPENDENCY_UNAVAILABLE", "Billing authority unavailable");
      return deps.credit.finishCareerOperation({ operationRecordId, state });
    },
  };
}
