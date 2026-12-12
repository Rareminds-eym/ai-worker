import {env,createExecutionContext} from 'cloudflare:test';
import {expect,it} from 'vitest';
import {EmbeddingService} from '@/embedding/entrypoint.js';
import {handleEmbeddingHttp} from '@/embedding/http.js';
import type {Env} from '@/env.js';

it('exports the compatibility RPC entrypoint and validates before paid dispatch',async()=>{
  const service=new EmbeddingService(createExecutionContext(),{...env,OPENROUTER_API_KEY:'offline-test'} as Env);
  expect(await service.getCapabilities()).toMatchObject({dimensions:1536,task_types:expect.arrayContaining(['RETRIEVAL_DOCUMENT','RETRIEVAL_QUERY'])});
  await expect(service.embedTexts([])).rejects.toThrow('INVALID_INPUT:');
  await expect(service.embedText('','INVALID_TASK')).rejects.toThrow('INVALID_INPUT:');
  await expect(service.embedImage({type:'url',data:'http://127.0.0.1/private'})).rejects.toThrow('INVALID_INPUT:');
  await expect(service.embedDoc({mimeType:'application/invalid',data:'AA==' })).rejects.toThrow('INVALID_INPUT:');
});

it('authenticates the moved HTTP surface inside Workers and preserves validation errors',async()=>{
  const bindings={...env,OPENROUTER_API_KEY:'offline-test',EMBEDDING_API_KEY:'offline-internal-secret'} as Env;
  const missing=await handleEmbeddingHttp(new Request('https://example.test/embeddings/text',{method:'POST'}),bindings);
  expect(missing.status).toBe(401);
  const valid=await handleEmbeddingHttp(new Request('https://example.test/embeddings/text',{method:'POST',headers:{'Content-Type':'application/json','X-Internal-Api-Key':'offline-internal-secret'},body:JSON.stringify({input:''})}),bindings);
  expect(valid.status).toBe(400);
  expect((await valid.json() as {errorCode:string}).errorCode).toBe('INVALID_INPUT');
});
