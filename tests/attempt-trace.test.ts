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
