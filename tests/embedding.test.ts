import {expect,it,vi} from 'vitest';
import {CoreRequestSchema,serializeCoreIdentity} from '@rareminds-eym/ai-protocol';
import {corePlatforms} from '@/core/configuration.js';
import {executeCore} from '@/core/execute.js';
import {coreBillingRouter} from '@/core/billing-router.js';
import {MODELS,EMBEDDING_DIMENSIONS} from '@/config/models.js';
import {signAssertion} from '@/security/executionAuth.js';
import {fakeStores,fakeTransport} from './fakes.js';
import {resolveInvocationCost} from '@/credit/costResolver.js';
const secret='offline-embedding-signing-secret-at-least-32-characters';
const now=1700000000000;
async function request(){
 const r=CoreRequestSchema.parse({contractVersion:'core/1',requestId:'request',operationId:'embedding-operation',executionAssertion:'pending',
 actor:{actorId:'educator',product:'skillpassport'},action:'facilitator.voice_embedding',actionVersion:'1',mode:'response',
 input:{sessionId:'123e4567-e89b-12d3-a456-426614174000',prompt:{id:'skillpassport.facilitator.voice_embedding',version:'1',system:'Embed question.'},message:'PRIVATE QUERY',outputSchemaId:'embedding/1'}});
 const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(serializeCoreIdentity(r))))].map(v=>v.toString(16).padStart(2,'0')).join('');
 r.executionAssertion=await signAssertion(secret,{issuer:'skillpassport',audience:'ai-api',product:'skillpassport',userId:'educator',
 action:'intelligentCore.facilitator.voice_embedding',operationId:r.operationId,sessionId:r.input.sessionId,workerInputHash:hash,entitlements:['career_ai'],issuedAt:now,expiresAt:now+60000});
 return r;
}
function setup(patch:Record<string,unknown>={}){
 const stores=fakeStores();
 const wallet={beginAiCreditExecution:vi.fn(async()=>({ok:true,operation_record_id:'11111111-1111-4111-8111-111111111111'})),
 recordAiCreditInvocation:vi.fn(async()=>({ok:true})),finalizeAiCredits:vi.fn(async()=>({ok:true}))};
 const fetcher=vi.fn(async()=>Response.json({id:'gen-embedding',object:'list',model:MODELS.embedding_primary,
   data:[{index:0,embedding:Array.from({length:EMBEDDING_DIMENSIONS},(_,i)=>i===0?0.5:0)}],usage:{prompt_tokens:4},...patch}));
 const deps={...{execStore:stores.exec,budgetStore:stores.budget,rateStore:stores.rate},newExecutionId:()=> 'execution',nowMs:()=>now,
 transport:fakeTransport([]),wallet,aiBinding:{run:vi.fn(async()=>{throw new Error('Native model must not execute');})},openRouter:{apiKey:'offline-key',fetcher:fetcher as typeof fetch}};
 return {stores,wallet,fetcher,deps:{...deps,platforms:corePlatforms(secret),billing:coreBillingRouter(deps)}};
}
it('uses the authenticated voice wallet, direct model constant and replayable structured result',async()=>{
 const s=setup();const r=await request();const result=await executeCore(s.deps,r);
 expect(result).toMatchObject({model:MODELS.embedding_primary,structured:{dimensions:1536}});
 expect(s.wallet.beginAiCreditExecution).toHaveBeenCalledWith(expect.objectContaining({userId:'educator',featureKey:'facilitator.voice_embedding'}));
 const [url,init]=s.fetcher.mock.calls[0] as unknown as [string,RequestInit];
 expect(url).toBe('https://openrouter.ai/api/v1/embeddings');expect(init.redirect).toBe('manual');
 expect(JSON.parse(init.body as string)).toMatchObject({model:MODELS.embedding_primary,dimensions:1536,input_type:'search_query'});
 expect(Object.keys(init.headers!).some(k=>k.startsWith('cf-aig-'))).toBe(false);
 expect(await executeCore(s.deps,r)).toEqual(result);expect(s.fetcher).toHaveBeenCalledOnce();
 const events=await Promise.all((await s.stores.exec.listUndelivered(20)).map(async row=>JSON.parse((await s.stores.exec.getOutbox(row.id))!.event)));
 expect(events.find(e=>e.kind==='wallet-invocation')).toMatchObject({embedding:true,provider:'openrouter',providerRequestId:'gen-embedding',ok:true,inputTokens:4});
 expect(JSON.stringify(events)).not.toContain('PRIVATE QUERY');
});
it.each([{model:'wrong-model'},{data:[{index:0,embedding:[1,2]}]},{data:[{index:0,embedding:Array(1536).fill(0)}]}])('rejects incompatible embedding output without redispatch: %j',async patch=>{
 const s=setup(patch);await expect(executeCore(s.deps,await request())).rejects.toMatchObject({code:'INVALID_MODEL_OUTPUT'});
 expect(s.fetcher).toHaveBeenCalledOnce();
});
it('rejects tampered queries before credit admission',async()=>{
 const s=setup();const r=await request();r.input.message='tampered';
 await expect(executeCore(s.deps,r)).rejects.toMatchObject({code:'UNAUTHORIZED'});expect(s.wallet.beginAiCreditExecution).not.toHaveBeenCalled();
});
it('accepts verified completed embedding cost without inventing completion tokens',async()=>{
 const fetcher=vi.fn(async()=>Response.json({data:{id:'gen-embedding',model:MODELS.embedding_primary,api_type:'embeddings',finish_reason:null,streamed:false,cancelled:false,is_byok:false,total_cost:0.00001,tokens_prompt:4}}));
 const expected={invocationId:'inv',model:MODELS.embedding_primary,provider:'openrouter' as const,providerRequestId:'gen-embedding',completedEmbedding:true};
 const opts={timeoutMs:1000,openRouterApiKey:'key',fetcher:fetcher as typeof fetch};
 expect(await resolveInvocationCost({run:vi.fn()},undefined,expected,null,opts)).toMatchObject({state:'resolved',cost:'0.000010000000',usage:{inputTokens:4,outputTokens:null}});
 expect(await resolveInvocationCost({run:vi.fn()},undefined,{...expected,completedEmbedding:false},null,opts)).toEqual({state:'not-found'});
});
