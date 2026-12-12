import {expect,it,vi} from 'vitest';
import {handleBatchTextEmbed} from '@/embedding/handlers/batch-http.js';
import {MODELS,EMBEDDING_DIMENSIONS} from '@/config/models.js';
import type {Env} from '@/embedding/types.js';

const context={callerId:'http',requestId:'offline',startTime:0};
it('returns ordered batch vectors through the internal HTTP adapter',async()=>{
  const original=globalThis.fetch;
  globalThis.fetch=vi.fn(async()=>Response.json({object:'list',model:MODELS.embedding_primary,data:[0,1].map(index=>({index,embedding:Array(EMBEDDING_DIMENSIONS).fill(index+1)}))}));
  try{
    const response=await handleBatchTextEmbed(new Request('https://worker.test/embeddings/batch-text',{method:'POST',body:JSON.stringify({input:['one','two']})}),context,{OPENROUTER_API_KEY:'test',ALLOWED_ORIGINS:'',RATE_LIMITER:{limit:async()=>({success:true})}} as Env);
    const body=await response.json() as {success:boolean;embeddings:Array<{index:number}>};expect(body.success).toBe(true);expect(body.embeddings[1]!.index).toBe(1);
  }finally{globalThis.fetch=original;}
});
it('rejects invalid JSON, oversized payloads and unexpected fields before dispatch',async()=>{
  for(const body of ['{',JSON.stringify({input:['one'],model:'override'}),' '.repeat(750001)]){
    await expect(handleBatchTextEmbed(new Request('https://worker.test/embeddings/batch-text',{method:'POST',body}),context,{} as Env)).rejects.toThrow();
  }
});
