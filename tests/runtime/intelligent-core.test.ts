import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { CoreRequestSchema, serializeCoreIdentity } from '@rareminds-eym/ai-protocol';
import { executeCore } from '@/core/execute.js';
import { doBudgetStore, doExecutionStore, doRateStore } from '@/services/stores.js';
import { signAssertion } from '@/security/executionAuth.js';
import { corePlatforms } from '@/core/configuration.js';
import { getStatus } from '@/gateway/status.js';
import { coreBillingRouter } from '@/core/billing-router.js';
import { MODELS } from '@/config/models.js';
import { modelTransport } from '@/integrations/llm/transport.js';

describe('Intelligent Core with real Durable Object storage', () => {
  it('streams signed Facilitator chat through hosted inference with no OpenRouter configuration', async () => {
    const secret = 'offline-hosted-runtime-secret-32-characters'; const now = Date.now();
    const store = doExecutionStore(env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName('hosted-facilitator')));
    const request = CoreRequestSchema.parse({ contractVersion: 'core/1', requestId: 'hosted-request', operationId: 'hosted-operation', executionAssertion: 'pending',
      actor: { actorId: 'user', product: 'skillpassport' }, action: 'facilitator.chat', actionVersion: '1', mode: 'stream',
      input: { sessionId: crypto.randomUUID(), prompt: { id: 'skillpassport.facilitator.chat', version: '1', system: 'Answer the course question.' }, message: 'Offline test' } });
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serializeCoreIdentity(request))))].map(v => v.toString(16).padStart(2, '0')).join('');
    request.executionAssertion = await signAssertion(secret, { issuer: 'skillpassport', audience: 'ai-api', product: 'skillpassport', userId: 'user',
      action: 'intelligentCore.facilitator.chat', operationId: request.operationId, sessionId: request.input.sessionId,
      workerInputHash: hash, entitlements: ['career_ai'], issuedAt: now, expiresAt: now + 60000 });
    let calls = 0;
    const aiBinding = { aiGatewayLogId: 'offline-native-log', run: async (model: string) => {
      calls++; expect(model).toBe(MODELS.instruction_primary); expect(model.startsWith('@cf/')).toBe(true);
      return new ReadableStream<Uint8Array>({ start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Hosted response"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":4,"completion_tokens":2}}\n\ndata: [DONE]\n\n'));
        controller.close();
      } });
    } };
    const wallet={beginAiCreditExecution:async()=>({ok:true,operation_record_id:'11111111-1111-4111-8111-111111111111'}),
      recordAiCreditInvocation:async()=>({ok:true}),finalizeAiCredits:async()=>({ok:false,error:'PENDING_COST'})};
    const infrastructure = { wallet, execStore: store, budgetStore: doBudgetStore(env.BUDGET_LEDGER.get(env.BUDGET_LEDGER.idFromName('hosted-facilitator'))),
      rateStore: doRateStore(env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName('hosted-facilitator'))), aiBinding,
      transport: modelTransport(aiBinding, 'offline-gateway'), gatewayId: 'offline-gateway', nowMs: () => now,
      newExecutionId: () => crypto.randomUUID(), sendUsage: async () => undefined };
    const result = await executeCore({ ...infrastructure, platforms: corePlatforms(secret), billing: coreBillingRouter(infrastructure) }, request);
    expect(result).toBeInstanceOf(Response);
    const text = await (result as Response).text();
    expect(text).toContain('Hosted response'); expect(text).toContain('"type":"completed"'); expect(text).not.toContain('"type":"failed"');
    expect(calls).toBe(1);
    const events = await Promise.all((await store.listUndelivered(20)).map(async row => JSON.parse((await store.getOutbox(row.id))!.event)));
    const outcome = events.find(event => event.kind === 'wallet-invocation');
    expect(outcome).toMatchObject({ model: MODELS.instruction_primary, ok: true, logCandidate: 'offline-native-log' });
    expect(outcome.provider).not.toBe('openrouter');
    expect(await store.getExecution(outcome.executionId)).toMatchObject({ state: 'completed' });
  });
  it('serializes duplicate inference and preserves tenant ownership', async () => {
    const secret = 'offline-runtime-secret-at-least-32-characters';
    const now = Date.now();
    const store = doExecutionStore(env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName('core-integration')));
    const request = CoreRequestSchema.parse({ contractVersion: 'core/1', requestId: 'r', operationId: 'op', executionAssertion: 'preparing',
      actor: { actorId: 'u', product: 'independent-platform', tenantId: 'tenant-a' }, action: 'guidance', actionVersion: '1', mode: 'response',
      input: { sessionId: '123e4567-e89b-12d3-a456-426614174000', prompt: { id: 'guidance', version: '1', system: 'Platform-owned instructions' }, message: 'Hello' } });
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serializeCoreIdentity(request))))].map(v => v.toString(16).padStart(2, '0')).join('');
    request.executionAssertion = await signAssertion(secret, { issuer: 'independent-platform', audience: 'ai-api', product: 'independent-platform', userId: 'u', tenantId: 'tenant-a',
      action: 'intelligentCore.guidance', entitlements: ['guidance'], issuedAt: now, expiresAt: now + 60000, sessionId: request.input.sessionId, operationId: 'op', workerInputHash: hash });
    let calls = 0;
    const transport = {
      complete: async () => { calls++; return { text: 'A useful answer', usage: { inputTokens: 10, outputTokens: 5 } }; },
      stream: async function* () { yield { text: 'unused', done: true }; },
    };
    const deps = { execStore: store, budgetStore: doBudgetStore(env.BUDGET_LEDGER.get(env.BUDGET_LEDGER.idFromName('core-integration'))),
      rateStore: doRateStore(env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName('core-integration'))), nowMs: () => now, newExecutionId: () => crypto.randomUUID(),
      platforms: [{ id: 'independent-platform', issuer: 'independent-platform', assertionSecret: secret, actions: [{ action: 'guidance', version: '1', mode: 'response' as const,
        featureKey: 'guidance', promptId: 'guidance', promptVersion: '1', billingProfile: 'platform_funded', rateLimitPerMinute: 20, tokenBudget: 1000,
        model: { models: ['fake'], maxTokens: 50, temperature: 0.2, timeoutMs: 1000 } }] }],
      billing: { admit: async () => ({ settlement: 'platform-funded' as const, operationRecordId: 'funded', transport }), finish: async () => ({ ok: true }) } };
    const results = await Promise.all(Array.from({ length: 8 }, () => executeCore(deps, request)));
    expect(calls).toBe(1);
    const answer = results.find(result => 'text' in result);
    expect(answer).toBeDefined();
    const executionId = (answer as { executionId: string }).executionId;
    expect(await store.getExecution(executionId)).toMatchObject({ tenantId: 'tenant-a', state: 'completed' });
    await expect(getStatus({ execStore: store, nowMs: () => now }, executionId, { userId: 'u', product: 'independent-platform', tenantId: 'tenant-b' })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(await executeCore(deps, request)).toEqual(answer);
    expect(calls).toBe(1);
  });
});

it('admits signed speech through real SQLite ledgers and traces one provider invocation', async () => {
  const secret='offline-media-runtime-secret-32-characters'; const now=Date.now();
  const store=doExecutionStore(env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName('media-runtime')));
  const request=CoreRequestSchema.parse({contractVersion:'core/1',requestId:'r',operationId:'media-runtime-op',executionAssertion:'pending',
    actor:{actorId:'u',product:'skillpassport'},action:'facilitator.transcribe',actionVersion:'1',mode:'response',
    input:{sessionId:crypto.randomUUID(),prompt:{id:'skillpassport.facilitator.transcribe',version:'1',system:'Transcribe authorized audio.'},message:'Transcribe.',media:{kind:'transcribe',audio:btoa('test audio'),mimeType:'audio/webm'}}});
  const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(serializeCoreIdentity(request))))].map(v=>v.toString(16).padStart(2,'0')).join('');
  request.executionAssertion=await signAssertion(secret,{issuer:'skillpassport',audience:'ai-api',product:'skillpassport',userId:'u',action:'intelligentCore.facilitator.transcribe',
    operationId:request.operationId,sessionId:request.input.sessionId,workerInputHash:hash,entitlements:['career_ai'],issuedAt:now,expiresAt:now+60000});
  let calls=0;
  const transport={complete:async()=>({text:'unused',usage:null}),stream:async function*(){yield {text:'unused'};}};
  const deps={execStore:store,budgetStore:doBudgetStore(env.BUDGET_LEDGER.get(env.BUDGET_LEDGER.idFromName('media-runtime'))),rateStore:doRateStore(env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName('media-runtime'))),
    nowMs:()=>now,newExecutionId:()=>crypto.randomUUID(),platforms:corePlatforms(secret).map(p=>({...p,actions:p.actions.map(a=>({...a,billingProfile:'platform_funded'}))})),gatewayId:'offline-test-gateway',aiBinding:{run:async()=>{throw new Error('Native audio must not run');}},
    openRouter:{apiKey:'offline-test-key',fetcher:async()=>{calls++;return Response.json({text:'Recorded question',usage:{seconds:4.5,output_tokens:11,cost:0.00005}},{headers:{'cf-aig-log-id':'offline-log','X-Generation-Id':'gen-offline'}});}},
    billing:{admit:async()=>({settlement:'platform-funded' as const,operationRecordId:'funded:test',transport}),finish:async()=>({ok:true})}};
  const first=await executeCore(deps,JSON.parse(JSON.stringify(request)));
  expect(first).toMatchObject({text:'Recorded question'});expect(await executeCore(deps,request)).toEqual(first);expect(calls).toBe(1);
  const rows=await store.listUndelivered(20);
  const events=await Promise.all(rows.map(async row=>JSON.parse((await store.getOutbox(row.id))!.event)));
  expect(events.filter(event=>event.kind==='platform-invocation')).toHaveLength(3);
  expect(events.find(event=>event.stage==='outcome')).toMatchObject({inputTokens:null,outputTokens:11,
    providerUsage:{source:'openrouter-response',audioSeconds:4.5,totalTokens:null,reportedCostUsd:0.00005}});
  expect(events.find(event=>event.state==='completed')).toMatchObject({inputTokens:null,outputTokens:11,attempts:1});
});
