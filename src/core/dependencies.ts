import type { FinalizeDeps } from '@/gateway/finalizeExecution.js';
import type { IRateStore } from '@/services/stores.js';
import type { ModelTransport } from '@/integrations/llm/client.js';
import type { WorkersAiBinding } from '@/integrations/llm/cloudflareAdapter.js';
import type { SsoCreditBinding } from '@/credit/ssoCreditClient.js';
import type { OpenRouterConfig } from '@/integrations/llm/openrouterAdapter.js';
import type { WalletBinding } from '@/credit/wallet-client.js';

/** Request-scoped execution infrastructure, independent of product/persona dispatch. */
export interface ExecutionDeps extends FinalizeDeps {
  rateStore: IRateStore;
  newExecutionId: () => string;
  transport: ModelTransport;
  credit?: SsoCreditBinding;
  wallet?: WalletBinding;
  aiBinding?: WorkersAiBinding;
  gatewayId?: string;
  openRouter?: OpenRouterConfig;
}
