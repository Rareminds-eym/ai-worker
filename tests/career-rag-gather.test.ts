import {afterEach,describe,it,expect,vi} from 'vitest';
import {gatherContext} from '../src/context/gather.js';
import {fakeSnapshotStore} from './fakes.js';
import type {Env} from '../src/env.js';
const now=Date.parse('2026-10-22T10:00:00Z');
const env={EVIDENCE_SHARED_SECRET:'test-secret-long-enough-for-evidence-32',SKILLPASSPORT_URL:'http://127.0.0.1:8788'} as Env;
const input={action:'career-talent-strategist.chat',product:'skillpassport',actorId:'11111111-1111-4111-8111-111111111111',
 requestId:'rag-test',query:'Suggest roles and courses in data analysis',nowMs:now};
const pin={id:'22222222-2222-4222-8222-222222222222',revision:'a'.repeat(64)};
function response(){return {success:true,data:{evidence:[
 {kind:'learner.profile',reference:'learner:1',text:'Profile',source:'learners',gatheredAt:new Date(now).toISOString()},
 {kind:'learner.skills',reference:'skill:1',text:'Python',source:'skills',gatheredAt:new Date(now).toISOString()},
 {kind:'roles.recommended',reference:'catalog:role',text:JSON.stringify({status:'matches',items:[pin]}),source:'catalog',gatheredAt:new Date(now).toISOString()},
 {kind:'courses.recommended',reference:'catalog:course',text:JSON.stringify({status:'matches',items:[pin]}),source:'catalog',gatheredAt:new Date(now).toISOString()},
 ],sources:['learners','skills','catalog'],missing:[],absent:[],stale:[],invalid:[],gatheredAt:new Date(now).toISOString()}};}
afterEach(()=>vi.unstubAllGlobals());
describe('orchestrator task RAG gathering',()=>{
 it('requests both catalogs inside the signed six-kind budget and pins them',async()=>{
  const fetcher=vi.fn(async()=>Response.json(response()));vi.stubGlobal('fetch',fetcher);
  const result=await gatherContext(env,input);
  expect(result.kind).toBe('ready');const body=JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
  expect(body.kinds).toContain('roles.recommended');expect(body.kinds).toContain('courses.recommended');
  expect(body.kinds.length).toBeLessThanOrEqual(6);expect(body.query).toBe(input.query);
 });
 it('does not request RAG when unrelated to the question',async()=>{
  const fetcher=vi.fn(async()=>Response.json(response()));vi.stubGlobal('fetch',fetcher);
  await gatherContext(env,{...input,query:'Hello there'});
  for(const call of fetcher.mock.calls){const body=JSON.parse(String(call[1]?.body));expect(body.kinds).not.toContain('roles.recommended');}
 });
 it('rechecks pinned IDs/revisions without repeating retrieval and denies revoked access',async()=>{
  const fetcher=vi.fn(async()=>Response.json(response()));vi.stubGlobal('fetch',fetcher);
  const scoped={...input,snapshotStore:fakeSnapshotStore().store,rootId:'root-rag',turnId:'turn-rag',inputHash:'hash-rag'};
  expect((await gatherContext(env,scoped)).kind).toBe('ready');
  expect((await gatherContext(env,scoped)).kind).toBe('ready');
  const replay=JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body));
  expect(replay.catalogPins).toEqual([{kind:'role',...pin},{kind:'course',...pin}]);expect(replay.query).toBeUndefined();
  fetcher.mockImplementation(async()=>new Response('{}',{status:403}));
  expect((await gatherContext(env,scoped)).kind).toBe('forbidden');
 });
 it('does not retry an embedding-backed evidence exchange on unavailable response',async()=>{
  const fetcher=vi.fn(async()=>new Response('{}',{status:503}));vi.stubGlobal('fetch',fetcher);
  expect((await gatherContext(env,input)).kind).toBe('unavailable');expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it('does not add a new embedding search when a pre-RAG snapshot is replayed after rollout',async()=>{
  const legacy=response();legacy.data.evidence=legacy.data.evidence.filter(item=>item.kind==='learner.profile'||item.kind==='learner.skills');
  const fetcher=vi.fn(async()=>Response.json(legacy));vi.stubGlobal('fetch',fetcher);
  const scoped={...input,snapshotStore:fakeSnapshotStore().store,rootId:'legacy-root',turnId:'legacy-turn',inputHash:'legacy-hash'};
  expect((await gatherContext(env,scoped)).kind).toBe('ready');
  expect((await gatherContext(env,scoped)).kind).toBe('ready');
  const replay=JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body));expect(replay.kinds).not.toContain('courses.recommended');
  expect(replay.catalogPins).toBeUndefined();expect(replay.query).toBeUndefined();
 });
});
