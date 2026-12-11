import { expect, it, vi } from 'vitest';
import { gatewayEvidenceReader } from '@/credit/gateway-evidence.js';
import { resolveInvocationCost } from '@/credit/costResolver.js';

const expected = { invocationId: 'own-invocation', model: 'model' };
const own = { id: 'own-log', model: 'model', provider: 'workers-ai', cost: 0.001,
  metadata: { invocation_id: expected.invocationId }, custom_cost: false };
const base = { run: vi.fn() };
const response = (result: unknown) => Response.json({ success: true, result });

it.each(['old-log', null])('recovers exact invocation evidence from candidate %s', async candidate => {
  const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    expect(String(url)).toMatch(/^https:\/\/api.cloudflare.com\/client\/v4\/accounts\/account\//);
    expect(init?.redirect).toBe('manual');
    if (String(url).includes('?')) {
      expect(new URL(String(url)).searchParams.get('search')).toBe(expected.invocationId);
      return response([{ ...own, metadata: JSON.stringify(own.metadata), request: 'must-not-persist' }]);
    }
    return response({ ...own, id: 'old-log', cost: 100, metadata: { invocation_id: 'another-invocation' } });
  });
  const ai = gatewayEvidenceReader(base, { accountId: 'account', token: 'test-token', fetcher: fetcher as typeof fetch });
  expect(await resolveInvocationCost(ai, 'gateway', expected, candidate, { timeoutMs: 1000 }))
    .toEqual({ state: 'resolved', logId: 'own-log', cost: '0.001000000000', gatewayMetadata: { invocation_id: expected.invocationId } });
});

it('keeps delayed evidence pending and never accepts loose search matches', async () => {
  const ai = gatewayEvidenceReader(base, { accountId: 'account', token: 'test',
    fetcher: vi.fn(async () => response([{ ...own, metadata: { invocation_id: 'other' } }])) as typeof fetch });
  expect(await resolveInvocationCost(ai, 'gateway', expected, null, { timeoutMs: 1000 })).toEqual({ state: 'not-found' });
});

it('rejects ambiguous invocation evidence', async () => {
  const ai = gatewayEvidenceReader(base, { accountId: 'account', token: 'test',
    fetcher: vi.fn(async () => response([own, { ...own, id: 'duplicate-log' }])) as typeof fetch });
  await expect(resolveInvocationCost(ai, 'gateway', expected, null, { timeoutMs: 1000 }))
    .rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
});

it.each([{ ...own, model: 'wrong' }, { ...own, custom_cost: true }])('preserves identity and cost checks after recovery', async log => {
  const ai = gatewayEvidenceReader(base, { accountId: 'account', token: 'test',
    fetcher: vi.fn(async () => response([log])) as typeof fetch });
  expect(await resolveInvocationCost(ai, 'gateway', expected, null, { timeoutMs: 1000 })).toMatchObject({ state: 'rejected' });
});

it('does not follow redirects or turn API failure into zero cost', async () => {
  const ai = gatewayEvidenceReader(base, { accountId: 'account', token: 'test',
    fetcher: vi.fn(async () => new Response(null, { status: 302 })) as typeof fetch });
  await expect(resolveInvocationCost(ai, 'gateway', expected, null, { timeoutMs: 1000 }))
    .rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
});

it('retains the binding reader when REST credentials are absent', () => {
  expect(gatewayEvidenceReader(base, {})).toBe(base);
});
