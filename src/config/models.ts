/** Shared provider model IDs. Callers select models by capability name. */
export const MODELS = {
  reasoning_primary: '@cf/zai-org/glm-4.7-flash',
  reasoning_secondary: '@cf/google/gemma-4-26b-a4b-it',
  instruction_primary: 'openai/gpt-4o-mini',
  speech_to_text_primary: 'openai/whisper-large-v3-turbo',
  text_to_speech_primary: 'heygen/heygen-voice-1-turbo:free',
} as const;

export const SPEECH_OUTPUT = { voice: 'nadine', format: 'pcm', sampleRate: 44100 } as const;
