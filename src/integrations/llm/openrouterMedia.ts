import type { CoreInput } from '@rareminds-eym/ai-protocol';
import { SPEECH_OUTPUT } from '@/config/models.js';
import { openRouterEndpoint, type OpenRouterConfig } from '@/integrations/llm/openrouter.js';
import { WorkerError } from '@/gateway/errors.js';

const MAX_AUDIO = 24 * 1024 * 1024;
const EXTENSIONS: Record<string, string> = { 'audio/webm':'webm', 'audio/ogg':'ogg', 'audio/mp4':'mp4', 'audio/wav':'wav', 'audio/mpeg':'mp3' };

export interface TranscriptionUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  audioSeconds: number | null;
  reportedCostUsd: number | null;
}
export interface MediaResult { output: string | Response; usage: TranscriptionUsage | null }

/** Keep only provider-reported numeric measurements; never infer missing tokens. */
function transcriptionUsage(value: unknown): TranscriptionUsage | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
  const measurement = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
  return { inputTokens: count(raw.input_tokens), outputTokens: count(raw.output_tokens), totalTokens: count(raw.total_tokens),
    audioSeconds: measurement(raw.seconds), reportedCostUsd: measurement(raw.cost) };
}

/** Build bounded provider input before recording dispatch. */
export function prepareOpenRouterMedia(config: OpenRouterConfig, media: NonNullable<CoreInput['media']>,
  model: string, metadata: Record<string, string>) {
  const endpoint = openRouterEndpoint(config, media.kind === 'transcribe' ? 'audio/transcriptions' : 'audio/speech', metadata);
  if (media.kind === 'speak') return { ...endpoint, headers: { ...endpoint.headers, 'Content-Type':'application/json' },
    body: JSON.stringify({ model, input: media.text, voice: SPEECH_OUTPUT.voice, response_format: SPEECH_OUTPUT.format,
      instructions: SPEECH_OUTPUT.instructions, provider: { only: [SPEECH_OUTPUT.provider] } }) };
  let binary: string;
  try { binary = atob(media.audio); } catch { throw new WorkerError('INVALID_INPUT', 'Invalid audio encoding'); }
  const extension = EXTENSIONS[media.mimeType];
  if (!extension || !binary.length || binary.length > 8 * 1024 * 1024) throw new WorkerError('INVALID_INPUT', 'Audio exceeds policy limit or has an unsupported format');
  const bytes = new Uint8Array(binary.length);
  for (let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
  const body = new FormData(); body.set('model',model);
  body.set('file',new Blob([bytes],{type:media.mimeType}),`question.${extension}`);
  body.set('language', SPEECH_OUTPUT.language);
  body.set('prompt', 'Transcribe the spoken English accurately.');
  body.set('temperature', '0');
  body.set('response_format', 'verbose_json');
  return { ...endpoint, body };
}

async function boundedBytes(response: Response, maximum: number) {
  if (!response.body) throw new WorkerError('INVALID_MODEL_OUTPUT','Empty media response');
  const reader=response.body.getReader(); const parts:Uint8Array[]=[];let size=0;
  try {
    for (;;) {
      const chunk=await reader.read();if(chunk.done)break;
      size+=chunk.value.byteLength;
      if(size>maximum)throw new WorkerError('INVALID_MODEL_OUTPUT','Media output exceeds policy limit');
      parts.push(chunk.value);
    }
  } finally {await reader.cancel().catch(()=>undefined);reader.releaseLock();}
  if(!size)throw new WorkerError('INVALID_MODEL_OUTPUT','Empty media response');
  const bytes=new Uint8Array(size);let offset=0;
  for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
  return bytes;
}

export async function readOpenRouterMedia(response:Response,kind:'speak'|'transcribe',executionId:string):Promise<MediaResult>{
  const type=response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase();
  if(kind==='transcribe'){
    if(type!=='application/json'){await response.body?.cancel();throw new WorkerError('INVALID_MODEL_OUTPUT','Invalid transcription response');}
    const bytes=await boundedBytes(response,1024*1024);
    let json:{text?:unknown;language?:unknown;usage?:unknown};
    try{json=JSON.parse(new TextDecoder().decode(bytes)) as typeof json;}catch{throw new WorkerError('INVALID_MODEL_OUTPUT','Invalid transcription response');}
    if(typeof json?.text!=='string'||!json.text.trim()||json.text.length>20000 ||
      json.language !== undefined && (typeof json.language !== 'string' || !['en','english'].includes(json.language.toLowerCase().trim())))throw new WorkerError('INVALID_MODEL_OUTPUT','No clear English transcription');
    return { output: json.text.trim(), usage: transcriptionUsage(json.usage) };
  }
  if(type!=='audio/mpeg'&&type!=='audio/mp3'){await response.body?.cancel();throw new WorkerError('INVALID_MODEL_OUTPUT','Expected MP3 speech response');}
  const audio=await boundedBytes(response,MAX_AUDIO);
  return { output: new Response(audio,{headers:{'Content-Type':'audio/mpeg','Cache-Control':'private, no-store','X-AI-Execution-ID':executionId,'X-Content-Type-Options':'nosniff'}}), usage: null };
}
