import { it, expect } from 'vitest';
import { CoreRequestSchema, serializeCoreIdentity } from '@rareminds-eym/ai-protocol';
import { executeCore } from '@/core/execute.js';
import { corePlatforms } from '@/core/configuration.js';
import { coreBillingRouter } from '@/core/billing-router.js';
import { signAssertion } from '@/security/executionAuth.js';
import type { ExecutionDeps } from '@/core/dependencies.js';
import type { WorkersAiBinding } from '@/integrations/llm/cloudflareAdapter.js';
import { fakeCredit, fakeStores, fakeTransport } from './fakes.js';

it('registers one shared-wallet Career inference and never re-admits a replay', async () => {
  const now = Date.now(), secret = 'generic-career-billing-test-secret-32-characters';
  const stores = fakeStores(), credit = fakeCredit(); let calls = 0;let admissions=0;let registrations=0;
  const wallet={beginAiCreditExecution:async()=>{admissions++;return {ok:true,operation_record_id:'11111111-1111-4111-8111-111111111111'};},
    recordAiCreditInvocation:async(input:{transition:string})=>{if(input.transition==='prepared')registrations++;return {ok:true};},
    finalizeAiCredits:async()=>({ok:false,error:'PENDING_COST'})};
  const aiBinding = { aiGatewayLogId: null, run: async () => {
    calls++;
    return new Response('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\ndata: [DONE]\n\n').body;
  } } as unknown as WorkersAiBinding;
  const deps: ExecutionDeps = { execStore: stores.exec, budgetStore: stores.budget, rateStore: stores.rate,
    nowMs: () => now, newExecutionId: () => 'execution', transport: fakeTransport([]), credit, wallet, aiBinding, gatewayId: 'test-gateway' };
  const request = CoreRequestSchema.parse({ contractVersion: 'core/1', requestId: 'r', operationId: 'stable-turn', executionAssertion: 'preparing',
    actor: { actorId: 'user', product: 'skillpassport' }, action: 'career.chat', actionVersion: '1', mode: 'stream',
    input: { sessionId: '123e4567-e89b-12d3-a456-426614174000', prompt: { id: 'skillpassport.career', version: '1', system: 'Platform-owned career instructions' }, message: 'hello' } });
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serializeCoreIdentity(request))))].map(v => v.toString(16).padStart(2, '0')).join('');
  request.executionAssertion = await signAssertion(secret, { issuer: 'skillpassport', audience: 'ai-api', product: 'skillpassport', userId: 'user',
    action: 'intelligentCore.career.chat', operationId: request.operationId, sessionId: request.input.sessionId, workerInputHash: hash,
    entitlements: ['career_ai'], issuedAt: now, expiresAt: now + 60000 });
  const executionDeps = { ...deps, platforms: corePlatforms(secret), billing: coreBillingRouter(deps) };
  const response = await executeCore(executionDeps, request);
  expect(response).toBeInstanceOf(Response);
  expect(await (response as Response).text()).toContain('Hello');
  expect(admissions).toBe(1); expect(registrations).toBe(1); expect(calls).toBe(1);
  expect(await executeCore(executionDeps, request)).toMatchObject({ duplicate: true, executionId: 'execution' });
  expect(admissions).toBe(1); expect(registrations).toBe(1); expect(calls).toBe(1);
});

it('rejects retired Career admission without calling the legacy SSO initializer', async()=>{
 const credit=fakeCredit();const stores=fakeStores();const deps={execStore:stores.exec,budgetStore:stores.budget,rateStore:stores.rate,credit,nowMs:()=>Date.now(),newExecutionId:()=>crypto.randomUUID(),transport:fakeTransport([])};
 await expect(coreBillingRouter(deps).admit({profile:'career_ai',platform:'skillpassport',userId:'user',operationId:'op',executionId:'ex',sessionId:'session',action:'career.chat',payloadHash:'hash'})).rejects.toMatchObject({code:'DEPENDENCY_UNAVAILABLE'});expect(credit.calls.begin).toBe(0);
});
