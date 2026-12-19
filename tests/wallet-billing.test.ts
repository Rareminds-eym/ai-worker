import {expect,it,vi} from 'vitest';
import {coreBillingRouter} from '@/core/billing-router.js';
import {handleUsageBatch} from '@/observability/usageConsumer.js';
import {fakeStores,fakeTransport} from './fakes.js';
import type {WalletBinding} from '@/credit/wallet-client.js';
import {MODELS} from '@/config/models.js';
import {WorkerError} from '@/gateway/errors.js';
const record='11111111-1111-4111-8111-111111111111';
it.each([0,0.001])('recovers a failed dispatch with delayed verified cost %s without releasing an unknown hold',async cost=>{
 const s=setup();
 await s.stores.exec.createExecution('execution',1,{userId:'u',product:'skillpassport',action:'a'});
 const admission=await coreBillingRouter(s.deps).admit({platform:'skillpassport',profile:'shared_wallet',userId:'u',operationId:'op',executionId:'execution',sessionId:'s',action:'a',payloadHash:'h',wallet:{productId:'p',featureKey:'f'}});
 s.ai.run.mockRejectedValue(new Error('transport failed without acknowledgement'));
 await expect(admission.transport.complete(MODELS.instruction_primary,[{role:'user',content:'hi'}],{models:[MODELS.instruction_primary],maxTokens:10,temperature:0,timeoutMs:1000})).rejects.toBeDefined();
 await s.stores.exec.transitionTerminal('execution','failed',null,2);
 const rows=await s.stores.exec.listUndelivered(20);
 const events=await Promise.all(rows.map(r=>s.stores.exec.getOutbox(r.id)));
 const index=events.findIndex(r=>r&&JSON.parse(r.event).kind==='wallet-invocation');
 const row=events[index]!;
 const event=JSON.parse(row.event);
 let evidence=false;
 const ai={run:s.ai.run,gateway:()=>({getLog:async()=>{throw new Error('no candidate');},findLog:async()=>evidence?{id:'recovered-log',model:event.model,cost,metadata:{invocation_id:event.invocationId}}:null})};
 const consume=async()=>{const ack=vi.fn(),retry=vi.fn();await handleUsageBatch({execStore:s.stores.exec,nowMs:()=>3,wallet:s.wallet,gateway:{ai,gatewayId:'gateway'}},[{body:{outboxId:rows[index].id,executionId:'execution'},ack,retry}]);return {ack,retry};};
 const pending=await consume();expect(pending.retry).toHaveBeenCalledOnce();expect(pending.ack).not.toHaveBeenCalled();expect(s.charged).toBe(false);
 expect(s.wallet.recordAiCreditInvocation).not.toHaveBeenCalledWith(expect.objectContaining({transition:'resolved'}));
 evidence=true;const recovered=await consume();expect(recovered.ack).toHaveBeenCalledOnce();expect(s.charged).toBe(true);
 expect(s.wallet.recordAiCreditInvocation).toHaveBeenCalledWith(expect.objectContaining({transition:'resolved',costUsd:cost.toFixed(12),logId:'recovered-log'}));
 expect(s.ai.run).toHaveBeenCalledTimes(1);
});
function setup(){
 const stores=fakeStores();let invocation='';let resolved=false;let charged=false;
 const wallet:WalletBinding={beginAiCreditExecution:vi.fn(async()=>({ok:true,operation_record_id:record})),
  recordAiCreditInvocation:vi.fn(async(input)=>{invocation=input.invocationId;if(input.transition==='resolved')resolved=true;return {ok:true};}),
  finalizeAiCredits:vi.fn(async(input)=>{if(!resolved)return {ok:false,error:input.noDispatch?'DISPATCHED':'PENDING_COST'};charged=true;return {ok:true,state:'settled'};})};
 const ai={run:vi.fn(async()=>({response:'answer',usage:{prompt_tokens:10,completion_tokens:5}})),aiGatewayLogId:'log',
  gateway:()=>({getLog:async()=>({id:'log',model:MODELS.instruction_primary,cost:0.001,metadata:{invocation_id:invocation}})})};
 const deps={execStore:stores.exec,budgetStore:stores.budget,rateStore:stores.rate,newExecutionId:()=> 'execution',nowMs:()=>1,
  transport:fakeTransport([]),wallet,aiBinding:ai,gatewayId:'gateway'};
 return {stores,wallet,ai,deps,get charged(){return charged;}};
}
it.each(['learner','educator','school_admin','college_admin'])('uses the authenticated %s subject and settles once from verified cost',async role=>{
 const s=setup();await s.stores.exec.createExecution('execution',1,{userId:role,product:'skillpassport',action:'intelligentCore.facilitator.title'});
 const admission=await coreBillingRouter(s.deps).admit({platform:'skillpassport',profile:'shared_wallet',userId:role,operationId:'operation',executionId:'execution',sessionId:'session',action:'intelligentCore.facilitator.title',payloadHash:'hash',wallet:{productId:'product',featureKey:'facilitator.title'}});
 expect(s.wallet.beginAiCreditExecution).toHaveBeenCalledWith(expect.objectContaining({userId:role,featureKey:'facilitator.title'}));
 await admission.transport.complete(MODELS.instruction_primary,[{role:'user',content:'private'}],{models:[MODELS.instruction_primary],maxTokens:50,temperature:0,timeoutMs:1000});
 await s.stores.exec.transitionTerminal('execution','completed','done',2);
 const rows=await s.stores.exec.listUndelivered(20);
 for(const row of rows)await handleUsageBatch({execStore:s.stores.exec,nowMs:()=>3,wallet:s.wallet,gateway:{ai:s.ai,gatewayId:'gateway'}},[{body:{outboxId:row.id,executionId:'execution'},ack:vi.fn(),retry:vi.fn()}]);
 expect(s.charged).toBe(true);expect(s.wallet.recordAiCreditInvocation).toHaveBeenCalledWith(expect.objectContaining({transition:'resolved',costUsd:'0.001000000000'}));
 const events=await Promise.all(rows.map(row=>s.stores.exec.getOutbox(row.id)));expect(JSON.stringify(events)).not.toContain('private');
});
it('denies exhausted wallets before inference',async()=>{
 const s=setup();vi.mocked(s.wallet.beginAiCreditExecution).mockResolvedValue({ok:false,error:'EXHAUSTED'});
 await expect(coreBillingRouter(s.deps).admit({platform:'skillpassport',profile:'shared_wallet',userId:'user',operationId:'operation',executionId:'e',sessionId:'s',action:'a',payloadHash:'h',wallet:{productId:'p',featureKey:'f'}})).rejects.toMatchObject({code:'AI_CREDITS_EXHAUSTED'});
 expect(s.ai.run).not.toHaveBeenCalled();
});
it('fails closed on uncertain dispatch acknowledgement without inference',async()=>{
 const s=setup();await s.stores.exec.createExecution('execution',1,{userId:'u',product:'skillpassport',action:'a'});
 const admission=await coreBillingRouter(s.deps).admit({platform:'skillpassport',profile:'shared_wallet',userId:'u',operationId:'op',executionId:'execution',sessionId:'s',action:'a',payloadHash:'h',wallet:{productId:'p',featureKey:'f'}});
 vi.mocked(s.wallet.recordAiCreditInvocation).mockImplementation(async input=>{if(input.transition==='dispatched')throw new Error('lost acknowledgement');return {ok:true};});
 await expect(admission.transport.complete(MODELS.instruction_primary,[{role:'user',content:'hi'}],{models:[MODELS.instruction_primary],maxTokens:10,temperature:0,timeoutMs:100})).rejects.toBeDefined();expect(s.ai.run).not.toHaveBeenCalled();
});
it.each(['complete','stream'] as const)('preserves a %s timeout without retrying or masking it as credit pending',async mode=>{
 const s=setup();await s.stores.exec.createExecution('execution',1,{userId:'u',product:'skillpassport',action:'a'});
 const admission=await coreBillingRouter(s.deps).admit({platform:'skillpassport',profile:'shared_wallet',userId:'u',operationId:'op',executionId:'execution',sessionId:'s',action:'a',payloadHash:'h',wallet:{productId:'p',featureKey:'f'}});
 s.ai.run.mockRejectedValue(new WorkerError('DOWNSTREAM_TIMEOUT','Original provider timeout'));
 const policy={models:[MODELS.instruction_primary],maxTokens:10,temperature:0,timeoutMs:1000,transportAttempts:3};
 const run=async()=>{if(mode==='complete')return admission.transport.complete(MODELS.instruction_primary,[{role:'user',content:'hi'}],policy);
   for await(const _chunk of admission.transport.stream(MODELS.instruction_primary,[{role:'user',content:'hi'}],policy)){/* no output expected */}};
 await expect(run()).rejects.toMatchObject({code:'DOWNSTREAM_TIMEOUT',message:'Original provider timeout'});
 expect(s.ai.run).toHaveBeenCalledTimes(1);
 expect(vi.mocked(s.wallet.recordAiCreditInvocation).mock.calls.filter(([input])=>input.transition==='dispatched')).toHaveLength(1);
 const rows=await s.stores.exec.listUndelivered(20);
 const events=await Promise.all(rows.map(row=>s.stores.exec.getOutbox(row.id)));
 expect(events.map(row=>JSON.parse(row!.event))).toContainEqual(expect.objectContaining({kind:'wallet-invocation',errorKind:'timeout',ok:false}));
});
