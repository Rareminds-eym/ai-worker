import { test, expect } from 'vitest';
import { MODELS, EMBEDDING_DIMENSIONS } from '@/config/models.js';
import { validateTextBatch, embedTextsCore } from '@/embedding/handlers/batch-text.js';
import type { Env } from '@/embedding/types.js';

test('batch validation rejects empty, mixed and oversized inputs',()=>{
  for(const input of [[],[''],['valid',2],Array(21).fill('text'),['x'.repeat(6001)]]) expect(()=>validateTextBatch(input)).toThrow();
  expect(validateTextBatch(['first','second'])).toEqual(['first','second']);
});
test('batch RPC creates independent document vectors, preserving input order',async()=>{
  const original=globalThis.fetch;
  const inputs:string[][]=[];
  globalThis.fetch=async(_url,init)=>{
    const body=JSON.parse(String(init?.body));inputs.push(body.input);
    expect(body.input_type).toBe('search_document');expect(body.dimensions).toBe(EMBEDDING_DIMENSIONS);
    return new Response(JSON.stringify({object:'list',model:MODELS.embedding_primary,data:body.input.map((_text:string,index:number)=>({index,embedding:Array(EMBEDDING_DIMENSIONS).fill(index+1)}))}));
  };
  try{
    const result=await embedTextsCore(['first','second'],{OPENROUTER_API_KEY:'test-only',ALLOWED_ORIGINS:'https://test.example',RATE_LIMITER:{limit:async()=>({success:true})}} as unknown as Env);
    expect(inputs).toEqual([['first','second']]);expect(result.embeddings.length).toBe(2);expect(result.embeddings[1].embedding[0]).toBe(2);
  }finally{globalThis.fetch=original;}
});
