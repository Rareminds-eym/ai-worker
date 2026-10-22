import { PRODUCT_KNOWLEDGE } from './generated/products.js';
import { utf8Bytes } from '@rareminds-eym/ai-protocol';

const MAX_ENTRIES = 3;
const MAX_PAYLOAD_BYTES = 6000;
const REVIEW_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export interface KnowledgeEntry {
  id: string;
  title: string;
  body: string;
  links: Array<{ id: string; label: string; url: string }>;
  source: string;
}
export interface KnowledgeResult {
  kind: 'ready' | 'missing' | 'stale';
  product: string;
  version: string | null;
  hash: string | null;
  entries: KnowledgeEntry[];
  stale: string[];
  payload: string;
}

/** The caller must supply product/audience derived from verified execution policy. */
export function lookupKnowledge(product: string, audience: string, query: string, nowMs = Date.now(), budgetBytes = MAX_PAYLOAD_BYTES): KnowledgeResult {
  const result: KnowledgeResult = { kind: 'missing', product, version: null, hash: null, entries: [], stale: [], payload: '' };
  if (!Number.isSafeInteger(budgetBytes) || budgetBytes <= 0) return result;
  const payloadLimit = Math.min(budgetBytes, MAX_PAYLOAD_BYTES);
  if (product !== 'skillpassport') return result;
  const pack = PRODUCT_KNOWLEDGE.skillpassport;
  result.version = pack.platform.version;
  result.hash = pack.hash;
  const terms = [...new Set(query.slice(0, 1000).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(term => term.length > 1))];
  if (!terms.length) return result;
  const ranked = pack.features.filter(feature => (feature.audiences as readonly string[]).includes(audience)).map(feature => {
    const text = `${feature.title} ${feature.aliases.join(' ')} ${feature.tags.join(' ')}`.toLowerCase();
    return { feature, score: terms.filter(term => text.includes(term)).length };
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score || a.feature.id.localeCompare(b.feature.id));
  const selected = new Set<string>();
  for (const { feature } of ranked) for (const guideId of feature.guideIds) {
    if (selected.has(guideId) || result.entries.length >= MAX_ENTRIES) continue;
    const guide = pack.guides.find(item => item.id === guideId);
    if (!guide || !(guide.audiences as readonly string[]).includes(audience)) continue;
    const guideReviewed = Date.parse(guide.reviewedAt), platformReviewed = Date.parse(pack.platform.reviewedAt);
    const age = nowMs - Math.min(guideReviewed, platformReviewed);
    if (!Number.isFinite(age) || guideReviewed > nowMs || platformReviewed > nowMs || age > REVIEW_TTL_MS) { result.stale.push(guideId); continue; }
    const links = [...new Set([...feature.linkIds, ...guide.linkIds])].flatMap(id => {
      const link = pack.links.find(item => item.id === id);
      return link && (link.audiences as readonly string[]).includes(audience) ? [{ id: link.id, label: link.label, url: link.url }] : [];
    });
    const entry = { id: guide.id, title: guide.title, body: guide.body, links, source: guide.source };
    const payload = JSON.stringify([...result.entries, entry]);
    if (utf8Bytes(payload) > payloadLimit) continue;
    result.entries.push(entry); selected.add(guideId); result.payload = payload;
  }
  result.kind = result.entries.length ? 'ready' : result.stale.length ? 'stale' : 'missing';
  return result;
}

/** Only IDs already present in the authorized lookup result can resolve. */
export function resolveKnowledgeLink(result: KnowledgeResult, linkId: string): string | null {
  return result.kind === 'ready' ? result.entries.flatMap(entry => entry.links).find(link => link.id === linkId)?.url ?? null : null;
}
