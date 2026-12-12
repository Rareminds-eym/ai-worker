import type {Env,RequestContext} from '@/embedding/types.js';
import {ValidationError} from '@/embedding/types.js';
import {embedTextsCore} from '@/embedding/handlers/batch-text.js';
import {jsonOk} from '@/embedding/utils/response.js';

/** Internal CLI compatibility transport for the same bounded batch RPC. */
export async function handleBatchTextEmbed(request:Request,ctx:RequestContext,env:Env):Promise<Response> {
  // 20 chunks x 6000 characters, including worst-case JSON escape expansion.
  const reader=request.body?.getReader();
  if(!reader) throw new ValidationError('Missing batch input','INVALID_INPUT');
  let bytes=0,text='';const decoder=new TextDecoder();
  try {
    for(;;){const item=await reader.read();if(item.done)break;bytes+=item.value.length;
      if(bytes>750000)throw new ValidationError('Batch request exceeds maximum size','INVALID_INPUT');
      text+=decoder.decode(item.value,{stream:true});}
    text+=decoder.decode();
  } finally { await reader.cancel();reader.releaseLock(); }
  let body:unknown;
  try { body=JSON.parse(text); } catch { throw new ValidationError('Invalid JSON','INVALID_INPUT'); }
  if(!body||typeof body!=='object'||!('input' in body)||Object.keys(body).some(key=>key!=='input')) throw new ValidationError('Provide only batch input','INVALID_INPUT');
  const result=await embedTextsCore((body as {input:unknown}).input,env,ctx.callerId);
  return jsonOk({success:true,...result,request_id:ctx.requestId},200,request,env,ctx.requestId);
}
