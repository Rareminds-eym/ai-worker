import {describe,it,expect} from 'vitest';
import {embedText} from '../embeddingClient.js';
describe('embedding space parity',()=>{
 it('accepts only the current vector size and rejects legacy model metadata',async()=>{
  await expect(embedText({embedText:async()=>({embedding:Array(1536).fill(0.1),model:'google/gemini-embedding-2-preview'})},'Search relevant courses')).resolves.toHaveLength(1536);
  await expect(embedText({embedText:async()=>Array(1024).fill(0.1)},'Search relevant courses')).rejects.toThrow('1536');
  await expect(embedText({embedText:async()=>({embedding:Array(1536).fill(0.1),model:'@cf/baai/bge-m3'})},'Search relevant courses')).rejects.toThrow('model mismatch');
 });
});
