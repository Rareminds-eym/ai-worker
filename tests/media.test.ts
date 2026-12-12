import { describe, expect, it, vi } from 'vitest';
import { CoreRequestSchema, serializeCoreIdentity } from '@rareminds-eym/ai-protocol';
import type { CoreInput } from '@rareminds-eym/ai-protocol';
import { corePlatforms } from '@/core/configuration.js';
import { executeCore, type CoreDeps } from '@/core/execute.js';
import { signAssertion } from '@/security/executionAuth.js';
import { MODELS, SPEECH_OUTPUT } from '@/config/models.js';
import { fakeStores, fakeTransport } from './fakes.js';
const secret = 'offline-media-test-signing-secret-at-least-32';
const now = 1700000000000;
async function request(media: NonNullable<CoreInput['media']>, operationId='operation') {
  const value = CoreRequestSchema.parse({contractVersion:'core/1',requestId:'request',operationId,executionAssertion:'pending',
    actor:{actorId:'user',product:'skillpassport'},action:`facilitator.${media.kind}`,actionVersion:'1',mode:'response',
    input:{sessionId:'123e4567-e89b-12d3-a456-426614174000',prompt:{id:`skillpassport.facilitator.${media.kind}`,version:'1',system:'Authorized speech conversion.'},message:'Convert speech.',media}});
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(serializeCoreIdentity(value))))].map(x=>x.toString(16).padStart(2,'0')).join('');
  value.executionAssertion=await signAssertion(secret,{issuer:'skillpassport',audience:'ai-api',product:'skillpassport',userId:'user',
    action:`intelligentCore.${value.action}`,operationId,sessionId:value.input.sessionId,workerInputHash:hash,entitlements:['career_ai'],issuedAt:now,expiresAt:now+60000});
  return value;
}
function setup(run: (...args:any[])=>Promise<unknown>) {
 const stores=fakeStores();let count=0;
 const admit=vi.fn(async()=>({settlement:'platform-funded' as const,operationRecordId:'funded:e',transport:fakeTransport([])}));
 const deps:CoreDeps={execStore:stores.exec,budgetStore:stores.budget,rateStore:stores.rate,newExecutionId:()=>`execution-${++count}`,nowMs:()=>now,
 platforms:corePlatforms(secret).map(platform=>({...platform,actions:platform.actions.map(action=>({...action,billingProfile:'platform_funded'}))})),billing:{admit,finish:async()=>({ok:true})},aiBinding:{run:async()=>{throw new Error('Native audio must not run');}},gatewayId:'test-gateway',
 openRouter:{apiKey:'test-only-key',fetcher:async(url,init)=>{
  const raw=await run(url,init);if(raw instanceof Response)return raw;
  return new Response(raw instanceof ReadableStream?raw:JSON.stringify(raw),{headers:{'Content-Type':raw instanceof ReadableStream?'audio/mpeg':'application/json','cf-aig-log-id':'gateway-log','X-Generation-Id':'gen-media'}});
 }}};
 return {deps,stores,admit};
}
describe('signed generic speech execution',()=>{
 it('persists Whisper usage with its invocation and terminal totals without replaying transcription',async()=>{
  const run=vi.fn(async()=>({text:'Private transcript',usage:{input_tokens:15,output_tokens:11,total_tokens:26,seconds:4.5,cost:0.00005,private_field:'must not persist'}}));
  const {deps,stores}=setup(run);const input=await request({kind:'transcribe',audio:btoa('audio'),mimeType:'audio/webm'});
  expect(await executeCore(deps,input)).toMatchObject({text:'Private transcript'});
  await executeCore(deps,input);expect(run).toHaveBeenCalledTimes(1);
  const events=await Promise.all((await stores.exec.listUndelivered(20)).map(async row=>JSON.parse((await stores.exec.getOutbox(row.id))!.event)));
  const outcome=events.find(event=>event.stage==='outcome');
  expect(outcome).toMatchObject({inputTokens:15,outputTokens:11,providerRequestId:'gen-media',logCandidate:null,
   providerUsage:{source:'openrouter-response',totalTokens:26,audioSeconds:4.5,reportedCostUsd:0.00005}});
  expect(events.find(event=>event.state==='completed')).toMatchObject({inputTokens:15,outputTokens:11,attempts:1});
  expect(JSON.stringify(events)).not.toContain('Private transcript');expect(JSON.stringify(events)).not.toContain('must not persist');
 });
 it.each([
  {raw:{seconds:4.5,cost:0},expected:{inputTokens:null,outputTokens:null,totalTokens:null,audioSeconds:4.5,reportedCostUsd:0}},
  {raw:{input_tokens:0,output_tokens:0,total_tokens:0,seconds:0,cost:0},expected:{inputTokens:0,outputTokens:0,totalTokens:0,audioSeconds:0,reportedCostUsd:0}},
  {raw:{input_tokens:-1,output_tokens:1.5,total_tokens:Number.MAX_SAFE_INTEGER+1,seconds:'4.5',cost:-1},expected:{inputTokens:null,outputTokens:null,totalTokens:null,audioSeconds:null,reportedCostUsd:null}},
 ])('keeps duration-priced, zero and invalid usage honest: $raw',async({raw,expected})=>{
  const {deps,stores}=setup(async()=>({text:'A question',usage:raw}));
  await executeCore(deps,await request({kind:'transcribe',audio:btoa('audio'),mimeType:'audio/webm'}));
  const events=await Promise.all((await stores.exec.listUndelivered(20)).map(async row=>JSON.parse((await stores.exec.getOutbox(row.id))!.event)));
  expect(events.find(event=>event.stage==='outcome')).toMatchObject({inputTokens:expected.inputTokens,outputTokens:expected.outputTokens,
   providerUsage:{source:'openrouter-response',totalTokens:expected.totalTokens,audioSeconds:expected.audioSeconds,reportedCostUsd:expected.reportedCostUsd}});
 });
 it.each([undefined,null,[],42,'invalid'])('does not invent usage when provider usage is absent or malformed: %j',async usage=>{
  const {deps,stores}=setup(async()=>({text:'A question',usage}));
  await executeCore(deps,await request({kind:'transcribe',audio:btoa('audio'),mimeType:'audio/webm'}));
  const events=await Promise.all((await stores.exec.listUndelivered(20)).map(async row=>JSON.parse((await stores.exec.getOutbox(row.id))!.event)));
  const outcome=events.find(event=>event.stage==='outcome');expect(outcome).toMatchObject({inputTokens:null,outputTokens:null});
  expect(outcome).not.toHaveProperty('providerUsage');
 });
 it.each([{text:'English words',language:'spanish'},{text:'English words',language:1}])('rejects non-English or malformed language evidence without redispatch',async raw=>{
  const run=vi.fn(async()=>raw);const {deps}=setup(run);
  await expect(executeCore(deps,await request({kind:'transcribe',audio:btoa('audio'),mimeType:'audio/webm'}))).rejects.toMatchObject({code:'INVALID_MODEL_OUTPUT'});
  expect(run).toHaveBeenCalledTimes(1);
 });
 it('accepts QA MP3 alias and normalizes the browser content type',async()=>{
  const run=vi.fn(async()=>new Response(new Uint8Array([73,68,51]),{headers:{'Content-Type':'audio/mp3'}}));const {deps}=setup(run);
  const response=await executeCore(deps,await request({kind:'speak',text:'Saved answer'})) as Response;
  expect(response.headers.get('Content-Type')).toBe('audio/mpeg');
  expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([73,68,51]);
 });
 it('transcribes with the shared constant, direct-provider correlation and replay without inference',async()=>{
  const run=vi.fn(async()=>({text:' A course question '}));const {deps,stores,admit}=setup(run);
  const input=await request({kind:'transcribe',audio:btoa('audio bytes'),mimeType:'audio/webm'});
  expect(await executeCore(deps,input)).toMatchObject({text:'A course question',model:MODELS.speech_to_text_primary});
  expect(await executeCore(deps,input)).toMatchObject({text:'A course question'});
  expect(run).toHaveBeenCalledTimes(1);expect(admit).toHaveBeenCalledTimes(1);
  const [url,init]=run.mock.calls[0] as unknown as [string,RequestInit];
  expect(init.redirect).toBe('manual');
  expect(url).toBe('https://openrouter.ai/api/v1/audio/transcriptions');
  expect((init.body as FormData).get('model')).toBe(MODELS.speech_to_text_primary);
  expect((init.body as FormData).get('language')).toBe('en');
  expect((init.body as FormData).get('response_format')).toBe('verbose_json');
  expect((init.body as FormData).get('temperature')).toBe('0');
  expect(await ((init.body as FormData).get('file') as File).text()).toBe('audio bytes');
  expect((init.headers as Record<string,string>)['cf-aig-metadata']).toBeUndefined();
  expect((init.headers as Record<string,string>)['X-Title']).toBe('AI Worker skillpassport facilitator.transcribe');
  const events=await Promise.all((await stores.exec.listUndelivered(20)).map(async row=>(await stores.exec.getOutbox(row.id))!.event));
  expect(events.join('')).not.toContain('audio bytes');expect(events.join('')).not.toContain('A course question');
  expect(events.filter(e=>JSON.parse(e).kind==='platform-invocation')).toHaveLength(3);
 });
 it('returns QA Fish Sarah MP3 without rewriting bytes, never persists audio and never replays inference',async()=>{
  const run=vi.fn(async()=>new ReadableStream({start(c){c.enqueue(new Uint8Array([73,68,51,0]));c.close();}}));
  const {deps,stores}=setup(run);const input=await request({kind:'speak',text:'Saved course answer.'});
  const result=await executeCore(deps,input) as Response;expect(result.headers.get('Content-Type')).toBe('audio/mpeg');
  const audio=await result.arrayBuffer();expect([...new Uint8Array(audio)]).toEqual([73,68,51,0]);
  const sent=JSON.parse((run.mock.calls[0] as unknown as [string,RequestInit])[1].body as string);
  expect(sent).toMatchObject({model:MODELS.text_to_speech_primary,voice:SPEECH_OUTPUT.voice,response_format:'mp3',input:'Saved course answer.',
    instructions:SPEECH_OUTPUT.instructions,provider:{only:['fish-audio']}});
  expect(await executeCore(deps,input)).toMatchObject({duplicate:true});expect(run).toHaveBeenCalledTimes(1);
  expect((await stores.exec.getExecution('execution-1'))?.result).toBe('completed');
 });
 it('rejects tampering before admission or provider dispatch',async()=>{
  const run=vi.fn();const {deps,admit}=setup(run);const input=await request({kind:'speak',text:'Authorized'});
  input.input.media={kind:'speak',text:'Changed'};
  await expect(executeCore(deps,input)).rejects.toMatchObject({code:'UNAUTHORIZED'});expect(admit).not.toHaveBeenCalled();expect(run).not.toHaveBeenCalled();
 });
 it('rejects media on a text action and prevents model selection from the payload',async()=>{
  const run=vi.fn();const {deps}=setup(run);const input=await request({kind:'speak',text:'Answer'});
  input.action='career.chat';input.mode='stream';input.input.prompt.id='skillpassport.career';
  await expect(executeCore(deps,input)).rejects.toMatchObject({code:'INVALID_INPUT'});expect(run).not.toHaveBeenCalled();
  expect(CoreRequestSchema.safeParse({...input,input:{...input.input,media:{kind:'speak',text:'x',model:'untrusted'}}}).success).toBe(false);
 });
 it.each([{text:''},{error:'private upstream error'},null])('fails honestly for invalid transcription %j',async raw=>{
  const run=vi.fn(async()=>raw);const {deps}=setup(run);
  await expect(executeCore(deps,await request({kind:'transcribe',audio:btoa('audio'),mimeType:'audio/wav'}))).rejects.toMatchObject({code:'INVALID_MODEL_OUTPUT'});
  expect(run).toHaveBeenCalledTimes(1);
 });
 it('does not dispatch overlong speech or empty encoded audio',async()=>{
  const run=vi.fn();const {deps}=setup(run);const input=await request({kind:'speak',text:'x'});input.input.media={kind:'speak',text:'x'.repeat(4001)};
  await expect(executeCore(deps,input)).rejects.toMatchObject({code:'INVALID_INPUT'});expect(run).not.toHaveBeenCalled();
 });
 it('requires OpenRouter configuration and never falls back to native speech',async()=>{
  const run=vi.fn();const {deps}=setup(run);deps.openRouter=undefined;
  await expect(executeCore(deps,await request({kind:'speak',text:'Saved answer'}))).rejects.toMatchObject({code:'DEPENDENCY_UNAVAILABLE'});
  expect(run).not.toHaveBeenCalled();
 });
 it.each(['audio/pcm','audio/wav','application/json'])('rejects unexpected speech format %s instead of mislabelling MP3',async type=>{
  const run=vi.fn(async()=>new Response(new Uint8Array([1,2,3,4]),{headers:{'Content-Type':type}}));const {deps}=setup(run);
  await expect(executeCore(deps,await request({kind:'speak',text:'Saved answer'}))).rejects.toMatchObject({code:'INVALID_MODEL_OUTPUT'});
  expect(run).toHaveBeenCalledTimes(1);
 });
 it('rejects empty MP3 and never retries failed speech requests',async()=>{
  const run=vi.fn(async()=>new Response(new Uint8Array(),{headers:{'Content-Type':'audio/mpeg'}}));const {deps}=setup(run);
  await expect(executeCore(deps,await request({kind:'speak',text:'Saved answer'}))).rejects.toMatchObject({code:'INVALID_MODEL_OUTPUT'});
  expect(run).toHaveBeenCalledTimes(1);
 });
 it('records provider failure correlation and does not retry a provider 503',async()=>{
  const run=vi.fn(async()=>new Response('private provider body',{status:503,headers:{'cf-aig-log-id':'failed-log','X-Generation-Id':'gen-failed'}}));const {deps,stores}=setup(run);
  await expect(executeCore(deps,await request({kind:'speak',text:'Saved answer'}))).rejects.toMatchObject({code:'DEPENDENCY_UNAVAILABLE'});
  expect(run).toHaveBeenCalledTimes(1);
  const outcome=(await Promise.all((await stores.exec.listUndelivered(20)).map(async row=>JSON.parse((await stores.exec.getOutbox(row.id))!.event)))).find(event=>event.stage==='outcome');
  expect(outcome).toMatchObject({provider:'openrouter',providerRequestId:'gen-failed',logCandidate:null,ok:false});
  expect(JSON.stringify(outcome)).not.toContain('private provider body');
 });
 it('aborts a stalled audio body after headers without redispatch',async()=>{
  const run=vi.fn(async(_url:string,init:RequestInit)=>new Response(new ReadableStream({start(c){
    init.signal!.addEventListener('abort',()=>c.error(new DOMException('aborted','AbortError')));
  }}),{headers:{'Content-Type':'audio/mpeg'}}));const {deps}=setup(run);
  deps.platforms[0]!.actions.find(action=>action.action==='facilitator.speak')!.model.timeoutMs=20;
  await expect(executeCore(deps,await request({kind:'speak',text:'Saved answer'}))).rejects.toMatchObject({code:'DOWNSTREAM_TIMEOUT'});
  expect(run).toHaveBeenCalledTimes(1);
 });
});

it('direct speech works without Cloudflare Gateway configuration',async()=>{
 const run=vi.fn(async()=>new Response(new Uint8Array([73,68,51]),{headers:{'Content-Type':'audio/mpeg'}}));
 const {deps}=setup(run);deps.gatewayId=undefined;
 const response=await executeCore(deps,await request({kind:'speak',text:'saved'})) as Response;
 expect(response.headers.get('Content-Type')).toBe('audio/mpeg');
 expect(run).toHaveBeenCalledOnce();
});
