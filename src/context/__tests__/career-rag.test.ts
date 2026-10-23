import {describe,it,expect} from 'vitest';
import {recommendationKinds,pinnedCatalog} from '../career-rag.js';
import type {ContextBundle} from '@rareminds-eym/ai-protocol';
describe('Career retrieval policy',()=>{
 it('selects only role/course intent without enabling unrelated chat',()=>{
  expect(recommendationKinds('hello')).toEqual([]);
  expect(recommendationKinds('Suggest courses to learn SQL')).toEqual(['courses.recommended']);
  expect(recommendationKinds('Which career roles and courses?')).toEqual(['roles.recommended','courses.recommended']);
 });
 it('extracts exact bounded pins and rejects corrupt saved evidence',()=>{
  const bundle={evidence:[{kind:'courses.recommended',text:JSON.stringify({status:'matches',items:[{id:'11111111-1111-4111-8111-111111111111',revision:'a'.repeat(64)}]})}]} as ContextBundle;
  expect(pinnedCatalog(bundle)).toEqual([{kind:'course',id:'11111111-1111-4111-8111-111111111111',revision:'a'.repeat(64)}]);
  bundle.evidence[0]!.text='{"status":"matches","items":[{"id":"foreign"}]}';
  expect(()=>pinnedCatalog(bundle)).toThrow();
 });
});
