import { expect, it, vi } from 'vitest';
import { coreBillingRouter } from '@/core/billing-router.js';
import { handleUsageBatch } from '@/observability/usageConsumer.js';
import { fakeCredit, fakeStores, fakeTransport } from './fakes.js';
import { MODELS } from '@/config/models.js';
it('traces platform-paid model attempts and resolves Gateway cost without debiting Career',async()=>{
 const stores=fakeStores();const credit=fakeCredit();const run=vi.fn(async()=>({response:'answer'}));let invocationId='';
 const ai={run:async(model:string,input:Record<string,unknown>,options:any)=>{invocationId=options.gateway.metadata.invocation_id;return run(model,input,options);},aiGatewayLogId:'gateway-log',gateway:()=>({getLog:async()=>({id:'gateway-log',model:MODELS.reasoning_primary,cost:0.002,metadata:{invocation_id:invocationId}})})};
 const billing=coreBillingRouter({execStore:stores.exec,budgetStore:stores.budget,rateStore:stores.rate,newExecutionId:()=> 'execution',nowMs:()=>1,
  credit,transport:fakeTransport([]),aiBinding:ai,gatewayId:'gateway'});
 const admission=await billing.admit({platform:'skillpassport',profile:'platform_funded',userId:'user',operationId:'operation',executionId:'execution',sessionId:'session',action:'facilitator.chat',payloadHash:'hash'});
 await admission.transport.complete(MODELS.reasoning_primary,[{role:'user',content:'PRIVATE COURSE TEXT'}],{models:[MODELS.reasoning_primary],maxTokens:50,temperature:0,timeoutMs:1000});
 expect(credit.calls.begin).toBe(0);
 const rows=await stores.exec.listUndelivered(20);expect(rows).toHaveLength(3);
 for(const row of rows){const ack=vi.fn();await handleUsageBatch({execStore:stores.exec,nowMs:()=>2,gateway:{ai,gatewayId:'gateway'}},[{body:{outboxId:row.id,executionId:'execution'},ack}]);expect(ack).toHaveBeenCalledOnce();expect((await stores.exec.getOutbox(row.id))?.event).not.toContain('PRIVATE COURSE TEXT');}
 expect((await stores.exec.getPlan(`trace-cost:${invocationId}`))?.manifest_version).toContain('0.002');
 expect(credit.calls.settle).toBe(0);
});
it('retains missing Gateway evidence for recovery instead of assuming zero cost',async()=>{
 const stores=fakeStores();const id=await stores.exec.outboxAppend('e',JSON.stringify({kind:'platform-invocation',stage:'outcome',invocationId:'i',model:'model',recordedAt:1}));
 const ack=vi.fn(),retry=vi.fn();await handleUsageBatch({execStore:stores.exec,nowMs:()=>2},[{body:{outboxId:id,executionId:'e'},ack,retry}]);
 expect(retry).toHaveBeenCalledOnce();expect(ack).not.toHaveBeenCalled();expect((await stores.exec.getOutbox(id))?.delivered).toBe(0);
});
it('does not treat reported Whisper response cost as reconciled generation evidence',async()=>{
 const stores=fakeStores();const id=await stores.exec.outboxAppend('e',JSON.stringify({kind:'platform-invocation',stage:'outcome',
  invocationId:'i',model:MODELS.speech_to_text_primary,provider:'openrouter',recordedAt:1,inputTokens:null,outputTokens:11,
  providerUsage:{source:'openrouter-response',totalTokens:null,audioSeconds:4.5,reportedCostUsd:0.00005}}));
 const ack=vi.fn(),retry=vi.fn();await handleUsageBatch({execStore:stores.exec,nowMs:()=>2},[{body:{outboxId:id,executionId:'e'},ack,retry}]);
 expect(retry).toHaveBeenCalledOnce();expect(ack).not.toHaveBeenCalled();expect(await stores.exec.getPlan('trace-cost:i')).toBeNull();
 expect((await stores.exec.getOutbox(id))?.event).toContain('0.00005');
});
it.each([
 {action:'facilitator.transcribe'},
 {action:'another-platform.transcription',mediaKind:'transcribe'},
])('recovers pending successful audio through the queue: %j',async identity=>{
 const stores=fakeStores();const id=await stores.exec.outboxAppend('e',JSON.stringify({kind:'platform-invocation',stage:'outcome',
  invocationId:'i',model:MODELS.speech_to_text_primary,provider:'openrouter',providerRequestId:'gen-stt-test',logCandidate:'log',ok:true,recordedAt:1,...identity,
  providerUsage:{source:'openrouter-response',audioSeconds:3.959,reportedCostUsd:0.00001318347}}));
 const ai={run:vi.fn(),gateway:()=>({getLog:async()=>({id:'log',provider:'openrouter',model:MODELS.speech_to_text_primary,metadata:{invocation_id:'i'}})})};
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({data:{id:'gen-stt-test',model:MODELS.speech_to_text_primary,api_type:'stt',streamed:false,
  cancelled:false,is_byok:false,finish_reason:null,total_cost:0.000013183,tokens_prompt:null,tokens_completion:10}})));
 try {
  const ack=vi.fn(),retry=vi.fn();await handleUsageBatch({execStore:stores.exec,nowMs:()=>2,gateway:{ai,gatewayId:'gateway',openRouterApiKey:'test-key'}},[{body:{outboxId:id,executionId:'e'},ack,retry}]);
  expect(ack).toHaveBeenCalledOnce();expect(retry).not.toHaveBeenCalled();expect((await stores.exec.getOutbox(id))?.delivered).toBe(1);
  const plan=await stores.exec.getPlan('trace-cost:i');expect(JSON.parse(plan!.manifest_version)).toMatchObject({state:'resolved',cost:'0.000013183000',
   usage:{source:'openrouter-generation',inputTokens:null,outputTokens:10}});
  expect((await stores.exec.getOutbox(id))?.event).toContain('0.00001318347');
 } finally {vi.unstubAllGlobals();}
});
it('does not accept null-finish audio for a failed invocation',async()=>{
 const stores=fakeStores();const id=await stores.exec.outboxAppend('e',JSON.stringify({kind:'platform-invocation',stage:'outcome',
  invocationId:'i',model:MODELS.speech_to_text_primary,provider:'openrouter',providerRequestId:'gen-stt-test',logCandidate:'log',ok:false,mediaKind:'transcribe',recordedAt:1}));
 const ai={run:vi.fn(),gateway:()=>({getLog:async()=>({id:'log',provider:'openrouter',model:MODELS.speech_to_text_primary,metadata:{invocation_id:'i'}})})};
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({data:{id:'gen-stt-test',model:MODELS.speech_to_text_primary,api_type:'stt',streamed:false,
  cancelled:false,is_byok:false,finish_reason:null,total_cost:0.000013183}})));
 try {
  const ack=vi.fn(),retry=vi.fn();await handleUsageBatch({execStore:stores.exec,nowMs:()=>2,gateway:{ai,gatewayId:'gateway',openRouterApiKey:'test-key'}},[{body:{outboxId:id,executionId:'e'},ack,retry}]);
  expect(retry).toHaveBeenCalledOnce();expect(ack).not.toHaveBeenCalled();expect(await stores.exec.getPlan('trace-cost:i')).toBeNull();
 } finally {vi.unstubAllGlobals();}
});
