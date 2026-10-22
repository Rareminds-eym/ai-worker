import { utf8Bytes } from '@rareminds-eym/ai-protocol';

const MAX_IDENTITY_BYTES = 128000;
const MAX_DEPTH = 32;
const MAX_NODES = 10000;

/** Hash the complete JSON task, preserving array order and ignoring object key order. */
export async function hashContextTask(turnId: string, task: unknown): Promise<string> {
  let nodes = 0;
  const ancestors = new Set<object>();
  const canonical = (value: unknown, depth: number): string => {
    if (++nodes > MAX_NODES || depth > MAX_DEPTH) throw new Error('Task identity exceeds structural limits');
    if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
    if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
    if (typeof value !== 'object' || value === null) throw new Error('Task identity must contain only JSON values');
    if (ancestors.has(value)) throw new Error('Task identity cannot contain cycles');
    ancestors.add(value);
    try {
      if (Array.isArray(value)) {
        return '[' + Array.from(value, item => canonical(item, depth + 1)).join(',') + ']';
      }
      const prototype = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) throw new Error('Task identity must contain plain JSON objects');
      return '{' + Object.keys(value).sort().map(key => {
        const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
        if (!('value' in descriptor)) throw new Error('Task identity cannot contain accessors');
        return JSON.stringify(key) + ':' + canonical(descriptor.value, depth + 1);
      }).join(',') + '}';
    } finally {
      ancestors.delete(value);
    }
  };
  const serialized = canonical({ turnId, task }, 0);
  if (utf8Bytes(serialized) > MAX_IDENTITY_BYTES) throw new Error('Task identity exceeds byte limit');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serialized));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
