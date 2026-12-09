/** Shared provider model IDs. Callers select models by capability name. */
export const MODELS = {
  reasoning_primary: '@cf/zai-org/glm-4.7-flash',
  reasoning_secondary: '@cf/nvidia/nemotron-3-120b-a12b',
} as const;
