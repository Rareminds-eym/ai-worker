import type { CoreRequest } from '@rareminds-eym/ai-protocol';
import type { ExecutionDeps } from '@/core/dependencies.js';
import type { CreditAttemptRecorder } from '@/credit/invocationRecorder.js';
import { EMBEDDING_DIMENSIONS, MODEL_ALIASES } from '@/config/models.js';
import { openRouterEndpoint } from '@/integrations/llm/openrouter.js';
import { WorkerError } from '@/gateway/errors.js';
import type { CoreAction } from '@/core/registry.js';
import { z } from 'zod';

export const EmbeddingOutputSchema=z.object({
  model:z.string().min(1),dimensions:z.literal(EMBEDDING_DIMENSIONS),
  embedding:z.array(z.number().finite()).length(EMBEDDING_DIMENSIONS).refine(v=>v.some(n=>n!==0)),
}).strict();

/** One authenticated, billed query embedding. No indexing or automatic retries. */
export async function executeEmbedding(deps:Pick<ExecutionDeps,'openRouter'|'nowMs'>,request:CoreRequest,action:CoreAction,recorder?:CreditAttemptRecorder) {
  if(!recorder)throw new WorkerError('DEPENDENCY_UNAVAILABLE','Embedding billing recorder unavailable');
  const model=action.model.models[0]!;
  const invocationId=crypto.randomUUID();
  const endpoint=openRouterEndpoint({...deps.openRouter},'embeddings',{
    invocation_id:invocationId,platform:request.actor.product,action:action.action,
  });
  const body=JSON.stringify({model,input:request.input.message,dimensions:EMBEDDING_DIMENSIONS,input_type:'search_query',encoding_format:'float'});
  await recorder.registerInvocation(invocationId,model);
  await recorder.recordDispatch(invocationId,model);
  const start=deps.nowMs();const controller=new AbortController();
  let providerRequestId:string|undefined;let inputTokens:number|null=null;
  const identify=(id:unknown)=>{
    if(typeof id!=='string'||! /^[a-zA-Z0-9_-]{1,200}$/.test(id))return;
    if(providerRequestId&&providerRequestId!==id)throw new WorkerError('INVALID_MODEL_OUTPUT','Embedding generation identifiers conflict');
    providerRequestId=id;
  };
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    const work=async()=>{
      const response=await(deps.openRouter?.fetcher??fetch)(endpoint.url,{method:'POST',redirect:'manual',
        headers:{...endpoint.headers,'Content-Type':'application/json'},body,signal:controller.signal});
      identify(response.headers.get('X-Generation-Id'));
      if(!response.ok){await response.body?.cancel();throw new WorkerError('DEPENDENCY_UNAVAILABLE',`OpenRouter embedding rejected the request (${response.status})`);}
      if(!response.body)throw new WorkerError('INVALID_MODEL_OUTPUT','Empty embedding response');
      const reader=response.body.getReader();let bytes=0,text='';const decoder=new TextDecoder();
      try{for(;;){const chunk=await reader.read();if(chunk.done)break;bytes+=chunk.value.length;
        if(bytes>1024*1024)throw new WorkerError('INVALID_MODEL_OUTPUT','Embedding response exceeds limit');
        text+=decoder.decode(chunk.value,{stream:true});}text+=decoder.decode();
      }finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
      const json=JSON.parse(text);identify(json.id);
      if(json.model!==model&&!MODEL_ALIASES[model]?.includes(json.model))throw new WorkerError('INVALID_MODEL_OUTPUT','Incompatible embedding model');
      if(json.object!=='list'||!Array.isArray(json.data)||json.data.length!==1||json.data[0]?.index!==0)throw new WorkerError('INVALID_MODEL_OUTPUT','Invalid embedding response');
      inputTokens=Number.isSafeInteger(json.usage?.prompt_tokens)&&json.usage.prompt_tokens>=0?json.usage.prompt_tokens:null;
      return EmbeddingOutputSchema.parse({model,dimensions:EMBEDDING_DIMENSIONS,embedding:json.data[0].embedding});
    };
    const result=await Promise.race([work(),new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>{controller.abort();reject(new WorkerError('DOWNSTREAM_TIMEOUT','Embedding deadline exceeded'));},action.model.timeoutMs);
    })]);
    await recorder.recordOutcome({invocationId,model,provider:'openrouter',providerRequestId,embedding:true,dispatched:true,ok:true,
      inputTokens,outputTokens:null,latencyMs:deps.nowMs()-start,logCandidate:null,errorKind:null});
    return {output:result,inputTokens};
  }catch(error){
    await recorder.recordOutcome({invocationId,model,provider:'openrouter',providerRequestId,embedding:true,dispatched:true,ok:false,
      inputTokens,outputTokens:null,latencyMs:deps.nowMs()-start,logCandidate:null,errorKind:controller.signal.aborted?'timeout':'embedding-failure'});
    if(error instanceof WorkerError)throw error;
    throw new WorkerError('INVALID_MODEL_OUTPUT','Embedding execution failed; reconcile before retrying');
  }finally{if(timer!==undefined)clearTimeout(timer);controller.abort();}
}
