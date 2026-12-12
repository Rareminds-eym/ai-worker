import { describe, expect, it, vi } from 'vitest';
import { openRouterTransport } from '@/integrations/llm/openrouterAdapter.js';
import { modelTransport } from '@/integrations/llm/transport.js';
import { MODELS } from '@/config/models.js';
import { resolveInvocationCost } from '@/credit/costResolver.js';
import { coreBillingRouter } from '@/core/billing-router.js';
import { handleUsageBatch } from '@/observability/usageConsumer.js';
import { fakeStores, fakeTransport } from './fakes.js';
import type { CreditInvocationOutcome } from '@/credit/invocationRecorder.js';

// Synthetic external model: production Facilitator text is now hosted by Cloudflare.
const model = 'test-provider/instruction';
const config = { apiKey: 'test-provider-key' };
const policy = { models: [model], maxTokens: 100, temperature: 0, timeoutMs: 1000 };
const messages = [{ role: 'user' as const, content: 'PRIVATE INPUT' }];
function track() {
  const outcomes: CreditInvocationOutcome[] = [];
  return { outcomes, tracking: { recorder: { registerInvocation: vi.fn(async()=>undefined), recordDispatch: vi.fn(async()=>undefined),
    recordOutcome: vi.fn(async(outcome:CreditInvocationOutcome)=>{outcomes.push(outcome);}) },
    newInvocationId: ()=>'invocation', executionId:'execution', operationId:'operation', sessionId:'session', platform:'skillpassport', action:'facilitator.chat' } };
}
const completeResponse = () => Response.json({ id:'gen-example', choices:[{ message:{content:'Useful answer'}, finish_reason:'stop' }],
  usage:{prompt_tokens:4,completion_tokens:2} }, {headers:{'cf-aig-log-id':'gateway-log'}});

describe('Direct OpenRouter',()=>{
  it('routes directly and durably records the provider generation ID',async()=>{
    const {tracking,outcomes}=track(); const fetcher=vi.fn(async()=>completeResponse());
    const result=await openRouterTransport({...config,fetcher:fetcher as typeof fetch},tracking).complete(model,messages,policy);
    expect(result.text).toBe('Useful answer');
    const [url,request]=fetcher.mock.calls[0] as unknown as [string,RequestInit];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    const headers=request.headers as Record<string,string>;
    expect(request.redirect).toBe('manual');
    expect(headers.Authorization).toBe('Bearer test-provider-key'); expect(headers['cf-aig-authorization']).toBeUndefined();
    expect(Object.keys(headers).some(key=>key.startsWith('cf-aig-'))).toBe(false);
    expect(headers['X-Title']).toBe('AI Worker skillpassport facilitator.chat');
    expect(headers['X-Request-ID']).toBe('invocation');
    const body=JSON.parse(request.body as string); expect(body.model).toBe(model); expect(body.max_tokens).toBe(100);
    expect(body.usage).toEqual({include:true});
    expect(body).not.toHaveProperty('chat_template_kwargs');
    expect(outcomes[0]).toMatchObject({provider:'openrouter',providerRequestId:'gen-example',logCandidate:null,ok:true});
    expect(JSON.stringify(outcomes)).not.toContain('PRIVATE INPUT');
  });
  it('handles split SSE frames, usage, generation ID and closes the upstream reader',async()=>{
    const {tracking,outcomes}=track(); const cancelled=vi.fn();
    const bytes=new TextEncoder().encode('data: {"id":"gen-stream","choices":[{"delta":{"content":"Hello"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":1}}\n\ndata: [DONE]\n\n');
    const fetcher=vi.fn(async()=>new Response(new ReadableStream({start(c){c.enqueue(bytes.slice(0,20));c.enqueue(bytes.slice(20));},cancel:cancelled}),{headers:{'cf-aig-log-id':'stream-log'}}));
    const chunks=[];
    for await(const chunk of openRouterTransport({...config,fetcher:fetcher as typeof fetch},tracking).stream(model,messages,policy)) chunks.push(chunk);
    expect(chunks.find(c=>c.text)?.text).toBe('Hello'); expect(chunks.at(-1)?.done).toBe(true);
    expect(outcomes[0]).toMatchObject({providerRequestId:'gen-stream',inputTokens:3,outputTokens:1,ok:true}); expect(cancelled).toHaveBeenCalledOnce();
  });
  it('does not retry or follow redirects after a 503 or uncertain network outcome',async()=>{
    for(const reply of [async()=>new Response(null,{status:302,headers:{Location:'https://untrusted.test'}}),async()=>new Response('private error',{status:503}),async()=>{throw new Error('private-network-details');}]) {
      const fetcher=vi.fn(reply);
      await expect(openRouterTransport({...config,fetcher:fetcher as typeof fetch},track().tracking).complete(model,messages,policy)).rejects.toMatchObject({code:'INVALID_MODEL_OUTPUT'});
      expect(fetcher).toHaveBeenCalledOnce();
    }
  });
  it('rejects incomplete configuration before preparing or dispatching inference',async()=>{
    const {tracking}=track(); const fetcher=vi.fn();
    await expect(async()=>openRouterTransport({...config,apiKey:undefined,fetcher},tracking).complete(model,messages,policy)).rejects.toMatchObject({code:'DEPENDENCY_UNAVAILABLE'});
    expect(fetcher).not.toHaveBeenCalled(); expect(tracking.recorder.recordDispatch).not.toHaveBeenCalled();
  });
  it('rejects truncated completion and stream errors rather than returning success',async()=>{
    const response=Response.json({id:'gen-truncated',choices:[{message:{content:'partial'},finish_reason:'length'}]});
    await expect(openRouterTransport({...config,fetcher:vi.fn(async()=>response) as typeof fetch}).complete(model,messages,policy)).rejects.toMatchObject({code:'INVALID_MODEL_OUTPUT'});
    const stream=new Response('data: {"id":"gen-failed","error":{"message":"private failure"}}\n\ndata: [DONE]\n\n');
    const {tracking,outcomes}=track();
    await expect(async()=>{ for await(const _ of openRouterTransport({...config,fetcher:vi.fn(async()=>stream) as typeof fetch},tracking).stream(model,messages,policy)) { /* drain */ } }).rejects.toThrow();
    expect(outcomes[0]).toMatchObject({providerRequestId:'gen-failed',ok:false});
  });
  it('keeps native models on Workers AI',async()=>{
    const run=vi.fn(async()=>({response:'native'}));const fetcher=vi.fn();
    expect((await modelTransport({run},'test-gateway',{...config,fetcher}).complete(MODELS.reasoning_primary,messages,policy)).text).toBe('native');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('aborts a stalled response body after headers without redispatching',async()=>{
    vi.useFakeTimers();
    try {
      const fetcher=vi.fn(async(_url:RequestInfo|URL,request?:RequestInit)=>new Response(new ReadableStream({
        start(controller){request?.signal?.addEventListener('abort',()=>controller.error(new DOMException('aborted','AbortError')));},
      })));
      const work=(async()=>{for await(const _ of openRouterTransport({...config,fetcher:fetcher as typeof fetch}).stream(model,messages,{...policy,timeoutMs:25})) { /* drain */ }})();
      const failure=expect(work).rejects.toThrow(); await vi.advanceTimersByTimeAsync(30); await failure;
      expect(fetcher).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });
});

describe('OpenRouter cost evidence',()=>{
  const expected={invocationId:'invocation',model,provider:'openrouter' as const,providerRequestId:'gen-example'};
  const ai={run:vi.fn(),gateway:()=>({getLog:async()=>({id:'gateway-log',provider:'openrouter',model,cost:100,metadata:{invocation_id:'invocation'}})})};
  it('resolves direct cost without a Gateway ID or any Gateway lookup',async()=>{
    const gateway=vi.fn(()=>{throw new Error('Gateway must not be called');});
    const fetcher=vi.fn(async()=>Response.json({data:{id:'gen-example',model,total_cost:0.002,finish_reason:'stop',tokens_prompt:7,tokens_completion:3}}));
    const result=await resolveInvocationCost({run:vi.fn(),gateway},undefined,expected,null,{timeoutMs:1000,openRouterApiKey:'key',fetcher:fetcher as typeof fetch});
    expect(result).toMatchObject({state:'resolved',logId:'openrouter:gen-example',cost:'0.002000000000',usage:{inputTokens:7,outputTokens:3}});
    expect(gateway).not.toHaveBeenCalled();
    const [url,init]=fetcher.mock.calls[0] as unknown as [string,RequestInit];
    expect(url).toBe('https://openrouter.ai/api/v1/generation?id=gen-example');
    expect(init.redirect).toBe('manual');
  });
  it('retains missing provider records as pending and refuses malformed IDs before fetch',async()=>{
    const fetcher=vi.fn(async()=>new Response(null,{status:404}));
    const opts={timeoutMs:1000,openRouterApiKey:'key',fetcher:fetcher as typeof fetch};
    expect(await resolveInvocationCost(ai,undefined,expected,null,opts)).toEqual({state:'not-found'});
    expect(await resolveInvocationCost(ai,undefined,{...expected,providerRequestId:'bad/id'},null,opts)).toMatchObject({state:'rejected'});
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it.each([302,401,429,503])('does not settle rejected direct lookup HTTP %s',async status=>{
    const fetcher=vi.fn(async()=>new Response(null,{status}));
    await expect(resolveInvocationCost(ai,undefined,expected,null,{timeoutMs:1000,openRouterApiKey:'key',fetcher:fetcher as typeof fetch}))
      .rejects.toMatchObject({code:'DEPENDENCY_UNAVAILABLE'});
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it('uses provider total cost instead of the Gateway estimate',async()=>{
    const fetcher=vi.fn(async()=>Response.json({data:{id:'gen-example',model,total_cost:0.001,finish_reason:'stop',is_byok:false}}));
    expect(await resolveInvocationCost(ai,'gateway',expected,'gateway-log',{timeoutMs:1000,openRouterApiKey:'key',fetcher:fetcher as typeof fetch}))
      .toEqual({state:'resolved',logId:'openrouter:gen-example',cost:'0.001000000000',source:'openrouter'});
  });
  it('holds missing provider evidence instead of treating the Gateway estimate as actual cost',async()=>{
    expect(await resolveInvocationCost(ai,'gateway',expected,'gateway-log',{timeoutMs:1000})).toEqual({state:'not-found'});
  });
  const audioData = {id:'gen-example',model,api_type:'stt',streamed:false,cancelled:false,is_byok:false,
    finish_reason:null,total_cost:0.000013183,tokens_prompt:null,tokens_completion:10,native_tokens_prompt:null,native_tokens_completion:null};
  it.each([{kind:'transcribe' as const,api:'stt'},{kind:'speak' as const,api:'tts'}])('resolves validated completed $api audio with no chat finish reason',async({kind,api})=>{
    const fetcher=vi.fn(async()=>Response.json({data:{...audioData,api_type:api}}));
    const resolution=await resolveInvocationCost(ai,'gateway',{...expected,completedMedia:kind},'gateway-log',{timeoutMs:1000,openRouterApiKey:'key',fetcher:fetcher as typeof fetch});
    expect(resolution).toEqual({state:'resolved',logId:'openrouter:gen-example',cost:'0.000013183000',source:'openrouter',
      usage:{source:'openrouter-generation',inputTokens:null,outputTokens:10,nativeInputTokens:null,nativeOutputTokens:null}});
  });
  it.each([{api_type:'chat'},{api_type:'tts'},{streamed:true},{cancelled:true},{streamed:undefined},{cancelled:null},
    {is_byok:undefined},{total_cost:null},{total_cost:-1},{finish_reason:undefined}])('keeps incomplete or wrong audio evidence pending: %j',async patch=>{
    const fetcher=vi.fn(async()=>Response.json({data:{...audioData,...patch}}));
    expect(await resolveInvocationCost(ai,'gateway',{...expected,completedMedia:'transcribe'},'gateway-log',{timeoutMs:1000,openRouterApiKey:'key',fetcher:fetcher as typeof fetch})).toEqual({state:'not-found'});
  });
  it('does not bypass a missing finish reason without a validated successful audio response',async()=>{
    const fetcher=vi.fn(async()=>Response.json({data:audioData}));
    expect(await resolveInvocationCost(ai,'gateway',expected,'gateway-log',{timeoutMs:1000,openRouterApiKey:'key',fetcher:fetcher as typeof fetch})).toEqual({state:'not-found'});
  });
  it('preserves verified zero cost and native token counts without coercing malformed counts',async()=>{
    const fetcher=vi.fn(async()=>Response.json({data:{...audioData,total_cost:0,tokens_prompt:'12',tokens_completion:-1,native_tokens_prompt:0,native_tokens_completion:10}}));
    expect(await resolveInvocationCost(ai,'gateway',{...expected,completedMedia:'transcribe'},'gateway-log',{timeoutMs:1000,openRouterApiKey:'key',fetcher:fetcher as typeof fetch})).toMatchObject({state:'resolved',cost:'0.000000000000',
      usage:{inputTokens:null,outputTokens:null,nativeInputTokens:0,nativeOutputTokens:10}});
  });
  it.each([{id:'wrong'},{model:'wrong'},{is_byok:true}])('rejects conflicting audio generation identity: %j',async patch=>{
    const fetcher=vi.fn(async()=>Response.json({data:{...audioData,...patch}}));
    expect(await resolveInvocationCost(ai,'gateway',{...expected,completedMedia:'transcribe'},'gateway-log',{timeoutMs:1000,openRouterApiKey:'key',fetcher:fetcher as typeof fetch})).toMatchObject({state:'rejected'});
  });
  it('keeps incomplete provider usage pending but accepts a verified completed zero-cost generation',async()=>{
    const fetcher=vi.fn(async()=>Response.json({data:{id:'gen-example',model,total_cost:0,finish_reason:null}}));
    const opts={timeoutMs:1000,openRouterApiKey:'key',fetcher:fetcher as typeof fetch};
    expect(await resolveInvocationCost(ai,'gateway',expected,'gateway-log',opts)).toEqual({state:'not-found'});
    fetcher.mockImplementationOnce(async()=>Response.json({data:{id:'gen-example',model,total_cost:0,finish_reason:'stop'}}));
    expect(await resolveInvocationCost(ai,'gateway',expected,'gateway-log',opts)).toMatchObject({state:'resolved',cost:'0.000000000000',source:'openrouter'});
  });
  it.each([{id:'other',model},{id:'gen-example',model:'another-model'},{id:'gen-example',model,is_byok:true}])('rejects mismatched cost evidence %j',async patch=>{
    const fetcher=vi.fn(async()=>Response.json({data:{total_cost:0,finish_reason:'stop',...patch}}));
    expect((await resolveInvocationCost(ai,'gateway',expected,'gateway-log',{timeoutMs:1000,openRouterApiKey:'key',fetcher:fetcher as typeof fetch})).state).toBe('rejected');
  });
  it('connects funded admission, durable outbox and provider cost recovery without a wallet charge',async()=>{
    const stores=fakeStores();let invocationId='';
    const gatewayAi={run:vi.fn(),gateway:()=>({getLog:async()=>({id:'gateway-log',provider:'openrouter',model,metadata:{invocation_id:invocationId}})})};
    const fetcher=vi.fn(async(_url:RequestInfo|URL,request?:RequestInit)=>{
      invocationId=(request?.headers as Record<string,string>)['X-Request-ID'];
      return completeResponse();
    });
    const billing=coreBillingRouter({execStore:stores.exec,budgetStore:stores.budget,rateStore:stores.rate,
      transport:fakeTransport([]),newExecutionId:()=> 'execution',nowMs:()=>1,aiBinding:gatewayAi,gatewayId:'gateway',openRouter:{...config,fetcher:fetcher as typeof fetch}});
    const admitted=await billing.admit({platform:'skillpassport',profile:'platform_funded',userId:'user',operationId:'operation',executionId:'execution',sessionId:'session',action:'facilitator.chat',payloadHash:'hash'});
    await admitted.transport.complete(model,messages,policy);
    vi.stubGlobal('fetch',vi.fn(async()=>Response.json({data:{id:'gen-example',model,total_cost:0.002,finish_reason:'stop'}})));
    try {
      for(const row of await stores.exec.listUndelivered(10)) {
        const ack=vi.fn(); await handleUsageBatch({execStore:stores.exec,nowMs:()=>2,gateway:{ai:gatewayAi,gatewayId:'gateway',openRouterApiKey:'key'}},[{body:{outboxId:row.id,executionId:'execution'},ack}]);
        expect(ack).toHaveBeenCalledOnce();
      }
      expect((await stores.exec.getPlan(`trace-cost:${invocationId}`))?.manifest_version).toContain('openrouter');
    } finally { vi.unstubAllGlobals(); }
  });
});
