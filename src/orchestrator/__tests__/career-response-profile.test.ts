import {describe,it,expect} from 'vitest';
import {invokeTask} from '../invokeAgent.js';
import {fakeTransport} from '../../../tests/fakes.js';
describe('Career output profile dispatch',()=>{
 it.each([[undefined,500],['concise',500],['standard',1500],['detailed',3000]] as const)('bounds %s response at %s tokens',async(responseProfile,cap)=>{
  const base=fakeTransport([{text:'Guidance',done:true,usage:{inputTokens:10,outputTokens:5}}]);let observed=0;
  const task=await invokeTask('career-talent-strategist','chat',{
   conversationId:'11111111-1111-4111-8111-111111111111',message:'Explain careers',...(responseProfile?{responseProfile}:{}),
  },{transport:{...base,stream(model,messages,policy){observed=policy.maxTokens;return base.stream(model,messages,policy);}},meter:{record:()=>{}},requestId:'request',executionId:'root',platformInstructions:'App instructions'});
  if(task.kind!=='stream')throw new Error('Expected stream');
  for await(const _event of task.events){/* consume the selected persona */}
  expect(observed).toBe(cap);
 });
});
