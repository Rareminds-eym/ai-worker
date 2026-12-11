import type { ExecutionDeps } from '@/core/dependencies.js';
import type { CoreBilling, CoreBillingAdmission } from '@/core/billing.js';
import type { CreditAttemptRecorder } from '@/credit/invocationRecorder.js';
import { requireWallet } from '@/credit/wallet-client.js';
import { modelTransport } from '@/integrations/llm/transport.js';
import { WorkerError } from '@/gateway/errors.js';

/** Generic wallet billing: product/feature policy is registered by the platform. */
export function sharedWalletBilling(deps:ExecutionDeps):CoreBilling{
 const sso=()=>{if(!deps.wallet)throw new WorkerError('DEPENDENCY_UNAVAILABLE','Shared credit service unavailable');return deps.wallet;};
 async function event(executionId:string,fields:Record<string,unknown>){
  const outboxId=await deps.execStore.outboxAppend(executionId,JSON.stringify({...fields,executionId,recordedAt:deps.nowMs()}));
  await deps.sendUsage?.({outboxId,executionId}).catch(()=>undefined);
 }
 async function finish(id:string,state:string){
  const operationRecordId=id.replace(/^wallet:/,'');
  let result=await sso().finalizeAiCredits({operationRecordId,noDispatch:state!=='completed'});
  if(result.error==='DISPATCHED')result=await sso().finalizeAiCredits({operationRecordId});
  return result;
 }
 return {finish,
  async admit(input){
   if(!input.wallet||!deps.aiBinding)throw new WorkerError('DEPENDENCY_UNAVAILABLE','Shared credit policy unavailable');
   const context={userId:input.userId,productId:input.wallet.productId,featureKey:input.wallet.featureKey,
    operationId:input.operationId,executionId:input.executionId,payloadHash:input.payloadHash};
   // Lost admission acknowledgements are recovered by identity, never redispatch.
   await event(input.executionId,{kind:'wallet-admission',context});
   const result=requireWallet(await sso().beginAiCreditExecution(context));
   if(!result.operation_record_id||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(result.operation_record_id))throw new WorkerError('DEPENDENCY_UNAVAILABLE','Credit admission receipt unavailable');
   const operationRecordId=result.operation_record_id;
   await deps.execStore.putPlan(`wallet:${input.executionId}`,input.executionId,JSON.stringify({operationRecordId}),input.action,input.payloadHash,deps.nowMs());
   if(result.duplicate)throw new WorkerError('AI_CREDITS_PENDING','Credit operation already admitted; reconcile before retrying');
   const recorder:CreditAttemptRecorder={
    authorizeRetry:async()=>{throw new WorkerError('AI_CREDITS_PENDING','Reconcile the previous billed attempt before retrying');},
    registerInvocation:async(invocationId,model)=>{
     if((await deps.execStore.getExecution(input.executionId))?.state!=='running')throw new WorkerError('AI_CREDITS_PENDING','Execution is no longer running');
     requireWallet(await sso().recordAiCreditInvocation({operationRecordId,invocationId,model,transition:'prepared'}));
    },
    recordDispatch:async(invocationId,model)=>{
     if((await deps.execStore.getExecution(input.executionId))?.state!=='running')throw new WorkerError('AI_CREDITS_PENDING','Execution is no longer running');
     const result=requireWallet(await sso().recordAiCreditInvocation({operationRecordId,invocationId,model,transition:'dispatched'}));
     if(result.duplicate)throw new WorkerError('AI_CREDITS_PENDING','Invocation was already dispatched');
    },
    recordOutcome:outcome=>event(input.executionId,{kind:'wallet-invocation',operationRecordId,action:input.action,...outcome}),
   };
   const transport=modelTransport(deps.aiBinding,deps.gatewayId,deps.openRouter,{recorder,newInvocationId:()=>crypto.randomUUID(),executionId:input.executionId,
     operationId:input.operationId,sessionId:input.sessionId,platform:input.platform,action:input.action});
   return {settlement:'shared-wallet',operationRecordId:`wallet:${operationRecordId}`,walletOperationRecordId:operationRecordId,recorder,
    // The wallet cannot authorize a second dispatch until cost reconciliation.
    // Do not enter the transport retry loop and replace the original failure
    // with a synthetic credit-pending error. Durable recovery owns settlement.
    transport:{
     complete:(model,messages,policy)=>transport.complete(model,messages,{...policy,transportAttempts:1}),
     stream:(model,messages,policy)=>transport.stream(model,messages,{...policy,transportAttempts:1}),
    },
    fallbackGate:{authorizeFallback:async()=>{throw new WorkerError('AI_CREDITS_PENDING','Reconcile the previous billed attempt before fallback');}},
   } satisfies CoreBillingAdmission;
  },
 };
}
