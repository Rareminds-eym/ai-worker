import { describe, expect, it } from 'vitest';
import { CoreControlRequestSchema, serializeCoreControlIdentity } from '@rareminds-eym/ai-protocol';
import { authorizeCoreControl } from '@/core/control.js';
import { signAssertion } from '@/security/executionAuth.js';

const secret = 'independent-platform-test-key-at-least-32';
const platforms = [{ id: 'new-platform', issuer: 'new-platform', assertionSecret: secret, actions: [] }];
async function request() {
  const req = CoreControlRequestSchema.parse({ contractVersion: 'core/1', requestId: 'r', operationId: 'op', executionAssertion: 'preparing',
    actor: { actorId: 'u', product: 'new-platform', tenantId: 'tenant-a' }, action: 'execution.status', input: { executionId: 'e' } });
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serializeCoreControlIdentity(req))))].map(v => v.toString(16).padStart(2, '0')).join('');
  req.executionAssertion = await signAssertion(secret, { issuer: 'new-platform', audience: 'ai-api', action: req.action, userId: 'u', product: 'new-platform', tenantId: 'tenant-a',
    entitlements: [], issuedAt: 1000, expiresAt: 61000, operationId: 'op', workerInputHash: hash });
  return req;
}
describe('core control authentication', () => {
  it('fails closed when a registered platform signing key is missing', async () => {
    await expect(authorizeCoreControl([{ ...platforms[0]!, assertionSecret: '' }], 'execution.status', await request(), 2000)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });
  it('supports registered platforms while binding the owned tenant and target', async () => {
    expect(await authorizeCoreControl(platforms, 'execution.status', await request(), 2000)).toMatchObject({ executionId: 'e', owner: { tenantId: 'tenant-a' } });
  });
  it('rejects target mutation and status-to-cancel escalation', async () => {
    const req = await request(); req.input.executionId = 'other';
    await expect(authorizeCoreControl(platforms, 'execution.status', req, 2000)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(authorizeCoreControl(platforms, 'execution.cancel', await request(), 2000)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });
});
