import { WorkerError } from '@/gateway/errors.js';

export interface WalletResult { ok: boolean; error?: string; duplicate?: boolean; state?: string; operation_record_id?: string }
export interface WalletBinding {
 beginAiCreditExecution(input: {userId:string;productId:string;featureKey:string;operationId:string;executionId:string;payloadHash:string}):Promise<WalletResult>;
 recordAiCreditInvocation(input:{operationRecordId:string;invocationId:string;model:string;transition:'prepared'|'dispatched'|'resolved'|'not_dispatched';logId?:string;costUsd?:string}):Promise<WalletResult>;
 finalizeAiCredits(input:{operationRecordId:string;noDispatch?:boolean}):Promise<WalletResult>;
}
/** Never cache this wrapper: service bindings belong to the current request. */
export function walletClient(binding: Partial<WalletBinding> | undefined, timeoutMs=15000): WalletBinding {
 async function call<T extends keyof WalletBinding>(name:T,input:Parameters<WalletBinding[T]>[0]):Promise<WalletResult>{
  const method=binding?.[name];if(typeof method!=='function')throw new WorkerError('DEPENDENCY_UNAVAILABLE','Shared credit service unavailable');
  let timer:ReturnType<typeof setTimeout>|undefined;
  // RPC methods are callable proxies, not ordinary Function objects. Accessing
  // `.call` can become a remote property lookup rather than Function.call.
  try{return await Promise.race([(binding as WalletBinding)[name](input as Parameters<WalletBinding['beginAiCreditExecution']>[0] & Parameters<WalletBinding['recordAiCreditInvocation']>[0] & Parameters<WalletBinding['finalizeAiCredits']>[0]),new Promise<never>((_,reject)=>{
   timer=setTimeout(()=>reject(new WorkerError('DEPENDENCY_UNAVAILABLE','Shared credit service timed out')),timeoutMs);
  })]);}catch(error){if(error instanceof WorkerError)throw error;throw new WorkerError('DEPENDENCY_UNAVAILABLE','Shared credit service unavailable');}
  finally{if(timer!==undefined)clearTimeout(timer);}
 }
 return {beginAiCreditExecution:input=>call('beginAiCreditExecution',input),recordAiCreditInvocation:input=>call('recordAiCreditInvocation',input),finalizeAiCredits:input=>call('finalizeAiCredits',input)};
}
export function requireWallet(result:WalletResult):WalletResult{
 if(result?.ok)return result;
 if(result?.error==='EXHAUSTED')throw new WorkerError('AI_CREDITS_EXHAUSTED','AI credits are exhausted or reserved by pending requests');
 if(['PENDING_COST','RESERVATION_EXCEEDED','LEGACY_PENDING','LEGACY_PENDING_COST'].includes(result?.error??''))throw new WorkerError('AI_CREDITS_PENDING','AI credit settlement is pending');
 if(result?.error==='IDENTITY_CONFLICT')throw new WorkerError('IDEMPOTENCY_CONFLICT','Credit operation identity conflicts');
 throw new WorkerError('DEPENDENCY_UNAVAILABLE','AI credit accounting could not be confirmed');
}
