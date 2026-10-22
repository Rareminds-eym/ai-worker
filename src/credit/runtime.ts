import type { DispatchDeps } from '../gateway/dispatch.js';
import type { Admission } from '../gateway/admission.js';
import type { CreditFallbackGate } from '../integrations/llm/runner.js';
import { cloudflareTransport } from '../integrations/llm/cloudflareAdapter.js';
import { createCreditRecorder } from './invocationRecorder.js';
import { WorkerError } from '../gateway/errors.js';

/** Request-scoped tracked transport shared by direct compatibility and root execution. */
export function creditRuntime(deps: DispatchDeps, admission: Admission) {
  // Credit-tracked transport: every model attempt under this turn (plan +
  // answer, all models, all retries) registers a durable invocation before
  // dispatch. Non-credit paths keep the shared transport untouched.
  let transport = deps.transport;
  let creditGate: CreditFallbackGate | undefined;
  if (admission.credit) {
    // NB: deps.credit is the SSO wallet binding; admission.credit is the
    // admitted operation context. Both are required here by construction.
    const wallet = deps.credit;
    if (!wallet) {
      throw new WorkerError("INTERNAL_ERROR", "Credit binding missing for admitted credit turn");
    }
    deps.creditFinisher = { finish: (operationRecordId, state) => wallet.finishCareerOperation({ operationRecordId, state }) };
    if (!deps.aiBinding) throw new WorkerError('INTERNAL_ERROR', 'AI binding not wired for credit tracking');
    const recorder = createCreditRecorder(
      {
        accountId: admission.credit.accountId,
        operationRecordId: admission.credit.operationRecordId,
        policyId: admission.credit.policyId,
        sessionId: admission.credit.sessionId,
        operationId: admission.operationId,
        executionId: admission.executionId,
      },
      {
          store: deps.execStore,
          sendUsage: deps.sendUsage,
        sso: wallet,
        nowMs: Date.now,
        newInvocationId: () => crypto.randomUUID(),
        ai: deps.aiBinding,
        gatewayId: deps.gatewayId,
      },
    );
    creditGate = recorder;
    // SSO finish for the operation. Attempted at worker-execution terminal;
    // PENDING_COST defers to consumer-side settlement. deps is per-request,
    // so attaching here is race-free.
    deps.creditFinisher = {
      finish: (operationRecordId, state) =>
        wallet.finishCareerOperation({ operationRecordId, state }),
    };
    const tracked = cloudflareTransport({
      ai: deps.aiBinding,
      gatewayId: deps.gatewayId,
      credit: {
        recorder,
        newInvocationId: () => crypto.randomUUID(),
        executionId: admission.executionId,
        operationId: admission.operationId,
        sessionId: admission.credit.sessionId,
      },
    });
    transport = {
      async complete(model, messages, policy) {
        await recorder.authorizeFallback({ model });
        return tracked.complete(model, messages, policy);
      },
      async *stream(model, messages, policy) {
        await recorder.authorizeFallback({ model });
        yield* tracked.stream(model, messages, policy);
      },
    };
  }

  return { transport, creditGate };
}
