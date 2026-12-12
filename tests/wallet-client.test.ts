import {expect,it,vi} from 'vitest';
import {walletClient,requireWallet} from '@/credit/wallet-client.js';
it('invokes RPC callable proxies directly without reading Function.call',async()=>{
 const rpc=new Proxy(async()=>({ok:true}),{get(_target,key){
  if(key==='call')throw new Error('RPC methods do not expose Function.call');
  return undefined;
 }});
 const client=walletClient({beginAiCreditExecution:rpc,recordAiCreditInvocation:rpc,finalizeAiCredits:rpc});
 await expect(client.beginAiCreditExecution({} as never)).resolves.toEqual({ok:true});
 await expect(client.recordAiCreditInvocation({} as never)).resolves.toEqual({ok:true});
 await expect(client.finalizeAiCredits({} as never)).resolves.toEqual({ok:true});
});
it('fails closed on missing bindings and maps credit denials',async()=>{
 await expect(walletClient(undefined).beginAiCreditExecution({} as never)).rejects.toMatchObject({code:'DEPENDENCY_UNAVAILABLE'});
 expect(()=>requireWallet({ok:false,error:'EXHAUSTED'})).toThrow('exhausted');
 expect(()=>requireWallet({ok:false,error:'LEGACY_PENDING_COST'})).toThrow('pending');
 expect(()=>requireWallet({ok:false,error:'IDENTITY_CONFLICT'})).toThrow('conflicts');
});
it('timeboxes unknown acknowledgements without fabricating success',async()=>{
 await expect(walletClient({beginAiCreditExecution:async()=>new Promise(()=>{})},5).beginAiCreditExecution({} as never)).rejects.toMatchObject({code:'DEPENDENCY_UNAVAILABLE'});
});
it('preserves the binding receiver and decimal evidence',async()=>{
 const binding={recordAiCreditInvocation:vi.fn(async()=>({ok:true}))};const client=walletClient(binding);
 await client.recordAiCreditInvocation({operationRecordId:'op',invocationId:'i',model:'model',transition:'resolved',costUsd:'0.000000000001',logId:'log'});
 expect(binding.recordAiCreditInvocation).toHaveBeenCalledWith(expect.objectContaining({costUsd:'0.000000000001'}));
 expect(binding.recordAiCreditInvocation.mock.contexts[0]).toBe(binding);
});
