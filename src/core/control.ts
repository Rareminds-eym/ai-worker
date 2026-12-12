import { CoreControlRequestSchema, serializeCoreControlIdentity } from "@rareminds-eym/ai-protocol";
import type { CorePlatform } from "@/core/registry.js";
import { verifyAssertion } from "@/security/executionAuth.js";
import { WorkerError } from "@/gateway/errors.js";

export async function authorizeCoreControl(platforms: readonly CorePlatform[], action: "execution.status" | "execution.cancel", body: unknown, nowMs: number) {
  const parsed = CoreControlRequestSchema.safeParse(body);
  if (!parsed.success || parsed.data.action !== action) throw new WorkerError("INVALID_INPUT", "Invalid core control request");
  const request = parsed.data;
  const platform = platforms.find(item => item.id === request.actor.product);
  if (!platform || platform.assertionSecret.length < 32) throw new WorkerError("UNAUTHORIZED", "Platform signing configuration unavailable");
  const claims = await verifyAssertion(platform.assertionSecret, request.executionAssertion, { audience: "ai-api", nowMs });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(serializeCoreControlIdentity(request)));
  const hash = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
  if (claims.issuer !== platform.issuer || claims.product !== platform.id || claims.userId !== request.actor.actorId
      || claims.tenantId !== request.actor.tenantId || claims.action !== action || claims.operationId !== request.operationId || claims.workerInputHash !== hash) {
    throw new WorkerError("UNAUTHORIZED", "Control assertion does not match request");
  }
  return { requestId: request.requestId, executionId: request.input.executionId,
    owner: { userId: claims.userId, product: claims.product, tenantId: claims.tenantId } };
}
