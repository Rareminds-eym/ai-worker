import { describe, expect, it, vi } from 'vitest';
import { CoreRequestSchema, serializeCoreIdentity } from '@rareminds-eym/ai-protocol';
import type { CoreInput } from '@rareminds-eym/ai-protocol';
import { corePlatforms } from '@/core/configuration.js';
import { executeCore, type CoreDeps } from '@/core/execute.js';
import { signAssertion } from '@/security/executionAuth.js';
import { MODELS } from '@/config/models.js';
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
 platforms:corePlatforms(secret),billing:{admit,finish:async()=>({ok:true})},aiBinding:{run:async()=>{throw new Error('Native audio must not run');}},gatewayId:'test-gateway',
 openRouter:{accountId:'a'.repeat(32),apiKey:'test-only-key',fetcher:async(url,init)=>{
  const raw=await run(url,init);if(raw instanceof Response)return raw;
  return new Response(raw instanceof ReadableStream?raw:JSON.stringify(raw),{headers:{'Content-Type':raw instanceof ReadableStream?'audio/pcm':'application/json','cf-aig-log-id':'gateway-log','X-Generation-Id':'gen-media'}});
 }}};
 return {deps,stores,admit};
}
describe('signed generic speech execution',()=>{
 it('transcribes with the shared constant, Gateway correlation and replay without inference',async()=>{
  const run=vi.fn(async()=>({text:' A course question '}));const {deps,stores,admit}=setup(run);
  const input=await request({kind:'transcribe',audio:btoa('audio bytes'),mimeType:'audio/webm'});
  expect(await executeCore(deps,input)).toMatchObject({text:'A course question',model:MODELS.speech_to_text_primary});
  expect(await executeCore(deps,input)).toMatchObject({text:'A course question'});
  expect(run).toHaveBeenCalledTimes(1);expect(admit).toHaveBeenCalledTimes(1);
  const [url,init]=run.mock.calls[0] as unknown as [string,RequestInit];
  expect(url).toBe(`https://gateway.ai.cloudflare.com/v1/${'a'.repeat(32)}/test-gateway/openrouter/audio/transcriptions`);
  expect((init.body as FormData).get('model')).toBe(MODELS.speech_to_text_primary);
  expect(await ((init.body as FormData).get('file') as File).text()).toBe('audio bytes');
  expect(JSON.parse((init.headers as Record<string,string>)['cf-aig-metadata']!)).toMatchObject({action:'facilitator.transcribe',platform:'skillpassport'});
  const events=await Promise.all((await stores.exec.listUndelivered(20)).map(async row=>(await stores.exec.getOutbox(row.id))!.event));
  expect(events.join('')).not.toContain('audio bytes');expect(events.join('')).not.toContain('A course question');
  expect(events.filter(e=>JSON.parse(e).kind==='platform-invocation')).toHaveLength(3);
 });
 it('returns PCM wrapped as WAV, never persists audio and never replays inference',async()=>{
  const run=vi.fn(async()=>new ReadableStream({start(c){c.enqueue(new Uint8Array([73,68,51,0]));c.close();}}));
  const {deps,stores}=setup(run);const input=await request({kind:'speak',text:'Saved course answer.'});
  const result=await executeCore(deps,input) as Response;expect(result.headers.get('Content-Type')).toBe('audio/wav');
  const audio=await result.arrayBuffer();expect(audio.byteLength).toBe(48);
  expect(new TextDecoder().decode(audio.slice(0,4))).toBe('RIFF');expect(new DataView(audio).getUint32(24,true)).toBe(44100);
  const sent=JSON.parse((run.mock.calls[0] as unknown as [string,RequestInit])[1].body as string);
  expect(sent).toMatchObject({model:MODELS.text_to_speech_primary,voice:'nadine',response_format:'pcm',input:'Saved course answer.'});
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
 it.each(['audio/mpeg','application/json'])('rejects unexpected speech format %s instead of corrupting PCM',async type=>{
  const run=vi.fn(async()=>new Response(new Uint8Array([1,2,3,4]),{headers:{'Content-Type':type}}));const {deps}=setup(run);
  await expect(executeCore(deps,await request({kind:'speak',text:'Saved answer'}))).rejects.toMatchObject({code:'INVALID_MODEL_OUTPUT'});
  expect(run).toHaveBeenCalledTimes(1);
 });
 it('rejects odd-length PCM and never retries failed speech requests',async()=>{
  const run=vi.fn(async()=>new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'audio/pcm'}}));const {deps}=setup(run);
  await expect(executeCore(deps,await request({kind:'speak',text:'Saved answer'}))).rejects.toMatchObject({code:'INVALID_MODEL_OUTPUT'});
  expect(run).toHaveBeenCalledTimes(1);
 });
 it('records provider failure correlation and does not retry a Gateway 503',async()=>{
  const run=vi.fn(async()=>new Response('private provider body',{status:503,headers:{'cf-aig-log-id':'failed-log','X-Generation-Id':'gen-failed'}}));const {deps,stores}=setup(run);
  await expect(executeCore(deps,await request({kind:'speak',text:'Saved answer'}))).rejects.toMatchObject({code:'DEPENDENCY_UNAVAILABLE'});
  expect(run).toHaveBeenCalledTimes(1);
  const outcome=(await Promise.all((await stores.exec.listUndelivered(20)).map(async row=>JSON.parse((await stores.exec.getOutbox(row.id))!.event)))).find(event=>event.stage==='outcome');
  expect(outcome).toMatchObject({provider:'openrouter',providerRequestId:'gen-failed',logCandidate:'failed-log',ok:false});
  expect(JSON.stringify(outcome)).not.toContain('private provider body');
 });
 it('aborts a stalled audio body after headers without redispatch',async()=>{
  const run=vi.fn(async(_url:string,init:RequestInit)=>new Response(new ReadableStream({start(c){
    init.signal!.addEventListener('abort',()=>c.error(new DOMException('aborted','AbortError')));
  }}),{headers:{'Content-Type':'audio/pcm'}}));const {deps}=setup(run);
  deps.platforms[0]!.actions.find(action=>action.action==='facilitator.speak')!.model.timeoutMs=20;
  await expect(executeCore(deps,await request({kind:'speak',text:'Saved answer'}))).rejects.toMatchObject({code:'DOWNSTREAM_TIMEOUT'});
  expect(run).toHaveBeenCalledTimes(1);
 });
});

it('fails before dispatch if the required Gateway is not configured',async()=>{
 const run=vi.fn();const {deps,admit}=setup(run);deps.gatewayId=undefined;
 await expect(executeCore(deps,await request({kind:'speak',text:'saved'}))).rejects.toMatchObject({code:'DEPENDENCY_UNAVAILABLE'});
 expect(run).not.toHaveBeenCalled();expect(admit).not.toHaveBeenCalled();
});
