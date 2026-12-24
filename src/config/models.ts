/** Shared provider model IDs. Callers select models by capability name. */
const HOSTED_TEXT_MODEL = '@cf/zai-org/glm-4.7-flash';
export const MODELS = {
  artifact_evaluation: 'google/gemini-2.5-flash',
  reasoning_primary: HOSTED_TEXT_MODEL,
  reasoning_secondary: '@cf/google/gemma-4-26b-a4b-it',
  instruction_primary: HOSTED_TEXT_MODEL,
  speech_to_text_primary: 'openai/whisper-large-v3-turbo',
  text_to_speech_primary: 'fish-audio/s2.1-pro-free:free',
  embedding_primary: 'google/gemini-embedding-2-preview',
} as const;

/** Exact catalog-verified canonical identities; never strip arbitrary versions. */
export const MODEL_ALIASES: Readonly<Record<string, readonly string[]>> = {
  [MODELS.embedding_primary]: ['gemini-embedding-2-preview','models/gemini-embedding-2-preview'],
  [MODELS.text_to_speech_primary]: ['fish-audio/s2.1-pro-free-20260729:free'],
};

export const EMBEDDING_DIMENSIONS = 1536;

export const SPEECH_OUTPUT = {
  voice: '933563129e564b19a115bedd57b7406a', // Sarah, Fish Official; matches SkillPassport QA.
  format: 'mp3', provider: 'fish-audio', language: 'en',
  instructions: 'Read the supplied answer in English exactly as written. Do not translate it or add other speech.',
} as const;
