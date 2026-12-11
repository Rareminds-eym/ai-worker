import { expect, it, vi } from 'vitest';
import { MODELS } from '@/config/models.js';
import { POLICY, modelPolicy } from '@/config/policy.js';
import { modelTransport } from '@/integrations/llm/transport.js';
import { coreBillingRouter } from '@/core/billing-router.js';
import { fakeStores, fakeTransport } from './fakes.js';
import { handleUsageBatch } from '@/observability/usageConsumer.js';

it('uses the Workers AI binding for all eight rich text actions without OpenRouter credentials', async () => {
  const run = vi.fn(async () => ({ response: 'Hosted answer', usage: { prompt_tokens: 4, completion_tokens: 2 } }));
  const fetcher = vi.fn(async () => { throw new Error('OpenRouter must not run'); });
  const transport = modelTransport({ run }, 'test-gateway', { fetcher });
  const actions = ['facilitator.chat', 'facilitator.voice_chat', 'facilitator.select_mode', 'facilitator.compress_evidence',
    'facilitator.worksheet', 'facilitator.lesson_plan', 'facilitator.material_outline', 'facilitator.title'] as const;
  for (const action of actions) {
    const policy = modelPolicy(POLICY[action]);
    expect(await transport.complete(policy.models[0]!, [{ role: 'user', content: 'Offline test' }], policy))
      .toMatchObject({ text: 'Hosted answer' });
  }
  expect(run).toHaveBeenCalledTimes(8);
  expect(fetcher).not.toHaveBeenCalled();
  for (const [model, inputs, options] of run.mock.calls as unknown as Array<[string, Record<string, unknown>, { gateway: { id: string } }]>) {
    expect(model).toBe(MODELS.instruction_primary);
    expect(model).toMatch(/^@cf\//);
    expect(inputs.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(options.gateway.id).toBe('test-gateway');
  }
});

it('streams through native Gateway tracing and records native usage without an OpenRouter generation lookup', async () => {
  const stores = fakeStores();
  const run = vi.fn(async () => new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Hosted answer"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":4,"completion_tokens":2}}\n\ndata: [DONE]\n\n'));
    controller.close();
  } }));
  const billing = coreBillingRouter({ execStore: stores.exec, budgetStore: stores.budget, rateStore: stores.rate,
    nowMs: () => Date.now(), newExecutionId: () => 'execution', sendUsage: async () => undefined,
    transport: fakeTransport([]), aiBinding: { run, aiGatewayLogId: 'native-gateway-log' }, gatewayId: 'test-gateway',
  });
  const admitted = await billing.admit({ platform: 'skillpassport', profile: 'platform_funded', userId: 'user',
    operationId: 'operation', executionId: 'execution', sessionId: 'session', action: 'facilitator.chat', payloadHash: 'hash' });
  const text: string[] = [];
  for await (const chunk of admitted.transport.stream(MODELS.instruction_primary, [{ role: 'user', content: 'Offline test' }], modelPolicy(POLICY['facilitator.chat']))) {
    if (chunk.text) text.push(chunk.text);
  }
  expect(text.join('')).toBe('Hosted answer');
  const events = await Promise.all((await stores.exec.listUndelivered(20)).map(async row => JSON.parse((await stores.exec.getOutbox(row.id))!.event)));
  expect(events).toHaveLength(3);
  expect(events.find(event => event.stage === 'outcome')).toMatchObject({ ok: true, model: MODELS.instruction_primary,
    logCandidate: 'native-gateway-log', inputTokens: 4, outputTokens: 2 });
  expect(events.find(event => event.stage === 'outcome')).not.toHaveProperty('providerRequestId');
  expect(admitted.settlement).toBe('platform-funded');
  const outcome = events.find(event => event.stage === 'outcome');
  const gatewayAi = { run, gateway: () => ({ getLog: async () => ({ id: 'native-gateway-log', provider: 'workers-ai',
    model: MODELS.instruction_primary, cost: 0.0001, metadata: { invocation_id: outcome.invocationId } }) }) };
  for (const row of await stores.exec.listUndelivered(20)) {
    const ack = vi.fn();
    await handleUsageBatch({ execStore: stores.exec, nowMs: () => Date.now(), gateway: { ai: gatewayAi, gatewayId: 'test-gateway' } },
      [{ body: { outboxId: row.id, executionId: 'execution' }, ack }]);
    expect(ack).toHaveBeenCalledOnce();
  }
  expect(JSON.parse((await stores.exec.getPlan(`trace-cost:${outcome.invocationId}`))!.manifest_version))
    .toMatchObject({ state: 'resolved', cost: '0.000100000000' });
});
