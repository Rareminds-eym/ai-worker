import { expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

it('calls the production wallet wrapper across real workerd RPC bindings', async () => {
  const errors = await readFile('src/gateway/errors.ts', 'utf8');
  const wallet = (await readFile('src/credit/wallet-client.ts', 'utf8'))
    .replace("import { WorkerError } from '@/gateway/errors.js';", '');
  const source = ts.transpileModule(errors + '\n' + wallet, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const mf = new Miniflare(convertV4MiniflareOptions({ workers: [
    { name: 'wallet-caller', modules: true, compatibilityDate: '2026-06-08',
      serviceBindings: { SSO_SERVICE: { name: 'wallet-sso', entrypoint: 'SsoWorker' } },
      script: source + `
        export default { async fetch(request, env) {
          let legacyError;
          try { const method = env.SSO_SERVICE.beginAiCreditExecution;
            await method.call(env.SSO_SERVICE, {});
          } catch (error) { legacyError = error.message; }
          const wallet = walletClient(env.SSO_SERVICE);
          const results = await Promise.all([
            wallet.beginAiCreditExecution({}),
            wallet.recordAiCreditInvocation({ costUsd: '0.000000000001' }),
            wallet.finalizeAiCredits({})
          ]);
          return Response.json({ legacyError, results });
        } };` },
    { name: 'wallet-sso', modules: true, compatibilityDate: '2026-06-08', script: `
      import { WorkerEntrypoint } from 'cloudflare:workers';
      export class SsoWorker extends WorkerEntrypoint {
        async beginAiCreditExecution() { return { ok: true }; }
        async recordAiCreditInvocation(input) { return { ok: true, costUsd: input.costUsd }; }
        async finalizeAiCredits() { return { ok: true }; }
      }
      export default { fetch() { return new Response('offline'); } };` }
  ] }));
  try {
    const response = await mf.dispatchFetch('http://localhost');
    const result = await response.json() as { legacyError: string; results: unknown[] };
    expect(result.legacyError).toContain('does not implement the method "call"');
    expect(result.results).toEqual([{ ok: true }, { ok: true, costUsd: '0.000000000001' }, { ok: true }]);
  } finally { await mf.dispose(); }
}, 30000);
