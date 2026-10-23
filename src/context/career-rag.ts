import { z } from 'zod';
import type { ContextBundle, EvidenceKind, EvidenceRequest } from '@rareminds-eym/ai-protocol';

/** Relevance only: task/actor authorization remains in the gateway and product. */
export function recommendationKinds(query:string): EvidenceKind[] {
  const courses=/\b(course[s]?|learn(?:ing)?|training|upskill|study|skill gaps?)\b/i.test(query);
  const roles=/\b(role[s]?|career[s]?|profession[s]?|occupation[s]?)\b/i.test(query);
  if(!courses&&!roles)return [];
  return [...(roles?['roles.recommended' as const]:[]),...(courses?['courses.recommended' as const]:[])];
}
const Pins=z.object({status:z.enum(['matches','no_matches']),items:z.array(z.object({id:z.string().uuid(),revision:z.string().regex(/^[a-f0-9]{64}$/)}).passthrough()).max(3)}).passthrough()
  .refine(value=>(value.status==='no_matches')===(value.items.length===0));
/** Fail closed on a corrupt saved projection. Reauthorization never repeats embedding. */
export function pinnedCatalog(bundle:ContextBundle):EvidenceRequest['catalogPins'] {
  const entries=bundle.evidence.filter(item=>item.kind==='roles.recommended'||item.kind==='courses.recommended');
  if(!entries.length)return undefined;
  return entries.flatMap(item=>Pins.parse(JSON.parse(item.text)).items.map(hit=>({
    kind:item.kind==='roles.recommended'?'role' as const:'course' as const,id:hit.id,revision:hit.revision,
  })));
}
