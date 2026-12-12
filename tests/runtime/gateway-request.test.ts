import { expect, it } from 'vitest';
import { openRouterTransport } from '@/integrations/llm/openrouterAdapter.js';

it('constructs actual transport requests in Workers without unsupported redirect modes', async () => {
  let calls = 0;
  const transport = openRouterTransport({ apiKey: 'offline-test-key',
    fetcher: async (url, init) => {
      calls++;
      const request = new Request(url, init);
      expect(request.redirect).toBe('manual');
      return Response.json({ id: 'gen-offline', choices: [{ message: { content: 'Offline response' }, finish_reason: 'stop' }] });
    } });
  const result = await transport.complete('test-provider/instruction', [{ role: 'user', content: 'Offline test' }], {
    models: ['test-provider/instruction'], maxTokens: 10, timeoutMs: 1000, temperature: 0,
  });
  expect(result.text).toBe('Offline response');
  expect(calls).toBe(1);
});
