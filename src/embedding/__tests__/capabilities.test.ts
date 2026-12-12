import {expect,it,vi} from 'vitest';
import {embeddingCapabilities} from '@/embedding/capabilities.js';
import {embedTextsCore} from '@/embedding/handlers/batch-text.js';
import {MODELS,EMBEDDING_DIMENSIONS} from '@/config/models.js';
import type {Env} from '@/embedding/types.js';

it('exposes a generic configured embedding contract without invoking providers',()=>{
  expect(embeddingCapabilities()).toMatchObject({model:MODELS.embedding_primary,dimensions:EMBEDDING_DIMENSIONS,task_types:expect.arrayContaining(['RETRIEVAL_QUERY','RETRIEVAL_DOCUMENT'])});
  const first=embeddingCapabilities();first.task_types.length=0;
  expect(embeddingCapabilities().task_types.length).toBeGreaterThan(0);
});

it('uses transport caller identity rather than a feature-specific batch bucket',async()=>{
  const limit=vi.fn(async()=>({success:false}));
  await expect(embedTextsCore(['generic document'],{OPENROUTER_API_KEY:'offline',RATE_LIMITER:{limit}} as unknown as Env,'http')).rejects.toThrow('Rate limit');
  expect(limit).toHaveBeenCalledWith({key:'http:doc'});
});
