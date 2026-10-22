import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compileKnowledge, parseYamlSubset, validateLink } from '../platform-knowledge.mjs';
function input() {
  const base = new URL('../../knowledge/products/skillpassport/', import.meta.url);
  const read = (name: string) => parseYamlSubset(readFileSync(new URL(name,base),'utf8'));
  const guides = readdirSync(new URL('guides/',base)).map(name => {
    const text = readFileSync(new URL(`guides/${name}`,base),'utf8');
    const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/)!;
    return {metadata:parseYamlSubset(match[1]),body:match[2]};
  });
  return {platform:read('platform.yml'),links:read('links.yml'),features:read('features.yml'),guides};
}
const routes = readFileSync(new URL('../../../skillpassport/src/app/routes/learnerRoutes.jsx',import.meta.url),'utf8');
describe('knowledge compiler', () => {
  it('pins the CI product checkout to the reviewed knowledge revision', () => {
    const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
    const productCheckout = workflow.match(/repository:\s*Rareminds-eym\/skillpassport\s*\r?\n\s*ref:\s*([a-f0-9]{40})\s*\r?\n/);
    expect(productCheckout?.[1]).toBe(input().platform.sourceRevision);
  });
  it('is reproducible with sorted source records', () => {
    const a=input(), b=input(); b.links.reverse(); b.features.reverse(); b.guides.reverse();
    expect(compileKnowledge(a,routes)).toEqual(compileKnowledge(b,routes));
  });
  it('rejects duplicate IDs, unknown fields, dangling refs and route drift', () => {
    const duplicate=input();duplicate.links.push(duplicate.links[0]);expect(()=>compileKnowledge(duplicate,routes)).toThrow();
    const unknown=input();unknown.platform.privateUser='secret';expect(()=>compileKnowledge(unknown,routes)).toThrow();
    const dangling=input();dangling.features[0].linkIds=['missing'];expect(()=>compileKnowledge(dangling,routes)).toThrow();
    expect(()=>compileKnowledge(input(),'')).toThrow();
    expect(()=>compileKnowledge(input(),'// path="/learner/*" path="my-learning" path="courses" path="my-class" path="dashboard" path="career-ai"')).toThrow();
  });
  it.each(['javascript:alert(1)','//evil.example','/learner/:id','/learner/{id}','https://evil.example','/%2f%2fevil.example'])('rejects unsafe/unreviewed link %s', url=>expect(()=>validateLink(url)).toThrow());
  it('rejects audience mismatch and embedded guide links', () => {
    const mismatch=input();mismatch.links.forEach((link: any)=>link.audiences=['admin']);expect(()=>compileKnowledge(mismatch,routes)).toThrow();
    const embedded=input();embedded.guides[0].body='Click [here](https://evil.example)';expect(()=>compileKnowledge(embedded,routes)).toThrow();
  });
});
