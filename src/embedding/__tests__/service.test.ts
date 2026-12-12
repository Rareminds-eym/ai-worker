import {afterEach,describe,expect,it,vi} from 'vitest';
import {embedTextCore} from '@/embedding/handlers/text.js';
import {embedTextsCore} from '@/embedding/handlers/batch-text.js';
import {embedImageCore} from '@/embedding/handlers/image.js';
import {embedDocCore} from '@/embedding/handlers/doc.js';
import {validateEmbeddingResponse} from '@/embedding/validation.js';
import {embeddingEnvironment} from '@/embedding/environment.js';
import {handleEmbeddingHttp} from '@/embedding/http.js';
import {MODELS,EMBEDDING_DIMENSIONS} from '@/config/models.js';
import type {Env} from '@/embedding/types.js';
import type {Env as WorkerEnv} from '@/env.js';

const vector=(n=1)=>Array(EMBEDDING_DIMENSIONS).fill(n);
const response=(data=[{index:0,embedding:vector()}])=>({object:'list',model:MODELS.embedding_primary,data});
const environment=()=>({OPENROUTER_API_KEY:'test-only',ALLOWED_ORIGINS:'https://example.test',RATE_LIMITER:{limit:vi.fn(async()=>({success:true}))}} as unknown as Env);
afterEach(()=>vi.unstubAllGlobals());

describe('moved embedding service',()=>{
  it('keeps joined-array text distinct from independent document batches',async()=>{
    const calls:Record<string,unknown>[]=[];
    vi.stubGlobal('fetch',vi.fn(async(url,init)=>{
      expect(url).toBe('https://openrouter.ai/api/v1/embeddings');
      expect(init.redirect).toBe('manual');
      const body=JSON.parse(init.body);calls.push(body);
      return Response.json(response((Array.isArray(body.input)?body.input:['one']).map((_:unknown,index:number)=>({index,embedding:vector(index+1)}))));
    }));
    const single=await embedTextCore(['first','second'],'RETRIEVAL_QUERY',environment(),'rpc');
    const batch=await embedTextsCore(['first','second'],environment());
    expect(calls[0]).toMatchObject({input:'first second',input_type:'search_query',model:MODELS.embedding_primary});
    expect(calls[1]).toMatchObject({input:['first','second'],input_type:'search_document'});
    expect(single.dimensions).toBe(1536);expect(batch.embeddings).toHaveLength(2);
  });
  it('rejects model changes, missing, duplicate, nonfinite and zero vectors',()=>{
    for(const value of [{...response(),model:'different-model'},response([]),response([{index:1,embedding:vector()}]),response([{index:0,embedding:vector(0)}]),response([{index:0,embedding:vector(NaN)}]),response([{index:0,embedding:[1]}]),response([null as never])]) {
      expect(()=>validateEmbeddingResponse(value,1)).toThrow();
    }
    expect(validateEmbeddingResponse({...response(),model:'models/gemini-embedding-2-preview'},1)).toHaveLength(1);
  });
  it('restores out-of-order batches to input order and rejects duplicate indexes',()=>{
    const first={index:0,embedding:vector(1)},second={index:1,embedding:vector(2)};
    expect(validateEmbeddingResponse(response([second,first]),2)[0]?.embedding[0]).toBe(1);
    expect(()=>validateEmbeddingResponse(response([first,first]),2)).toThrow();
  });
  it('rate denial prevents any provider dispatch',async()=>{
    const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
    const env=environment();env.RATE_LIMITER.limit=async()=>({success:false});
    await expect(embedTextCore('hello',undefined,env,'rpc')).rejects.toThrow('Rate limit');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('embeds base64 images through the same model',async()=>{
    vi.stubGlobal('fetch',vi.fn(async(_url,init)=>{
      const body=JSON.parse(init.body);expect(body.input[0].type).toBe('image_url');
      return Response.json(response());
    }));
    const result=await embedImageCore({type:'base64',data:btoa('image'),mediaType:'image/png'},environment(),'rpc');
    expect(result.embeddings).toHaveLength(1);
  });
  it('rejects internal image URLs before fetching',async()=>{
    const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
    await expect(embedImageCore({type:'url',data:'http://127.0.0.1/private'},environment(),'rpc')).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('converts documents then embeds chunks with stable metadata',async()=>{
    const env=environment();env.AI={toMarkdown:vi.fn(async()=>({name:'sample.pdf',format:'markdown',data:'Document paragraph. '.repeat(50)}))} as unknown as Ai;
    vi.stubGlobal('fetch',vi.fn(async(_url,init)=>{
      const body=JSON.parse(init.body);expect(body.input_type).toBe('search_document');
      return Response.json(response(body.input.map((_:unknown,index:number)=>({index,embedding:vector()}))));
    }));
    const result=await embedDocCore({mimeType:'application/pdf',data:btoa('%PDF-test'),filename:'sample.pdf'},undefined,env,'rpc');
    expect(result.embeddings.length).toBeGreaterThan(0);expect(result.document.filename).toBe('sample.pdf');
  });
  it('adapts the existing durable limiter without requiring standalone KV',async()=>{
    const checkAndHit=vi.fn(async()=>true);
    const env={OPENROUTER_API_KEY:'test',RATE_LIMITER:{idFromName:()=> 'id',get:()=>({checkAndHit})}} as unknown as WorkerEnv;
    await embeddingEnvironment(env).RATE_LIMITER.limit({key:'rpc:text'});
    expect(checkAndHit).toHaveBeenCalledWith('embedding:rpc:text',120,60000,expect.any(Number));
    expect(()=>embeddingEnvironment({} as WorkerEnv)).toThrow('not configured');
  });
  it('keeps HTTP closed when its secret is absent and rejects missing credentials',async()=>{
    const env={OPENROUTER_API_KEY:'test',RATE_LIMITER:{idFromName:()=> 'id',get:()=>({})}} as unknown as WorkerEnv;
    const request=new Request('https://example.test/embeddings/text',{method:'POST'});
    expect((await handleEmbeddingHttp(request,env)).status).toBe(503);
    expect((await handleEmbeddingHttp(request,{...env,EMBEDDING_API_KEY:'test-secret'})).status).toBe(401);
  });
});
