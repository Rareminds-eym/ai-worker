import type { CoreInput } from '@rareminds-eym/ai-protocol';
import { SPEECH_OUTPUT } from '@/config/models.js';
import { openRouterGateway, type OpenRouterConfig } from '@/integrations/llm/openrouterGateway.js';
import { WorkerError } from '@/gateway/errors.js';

const MAX_AUDIO = 24 * 1024 * 1024;
const EXTENSIONS: Record<string, string> = { 'audio/webm':'webm', 'audio/ogg':'ogg', 'audio/mp4':'mp4', 'audio/wav':'wav', 'audio/mpeg':'mp3' };

/** Build bounded provider input before recording dispatch. */
export function prepareOpenRouterMedia(config: OpenRouterConfig, media: NonNullable<CoreInput['media']>,
  model: string, metadata: Record<string, string>) {
  const endpoint = openRouterGateway(config, media.kind === 'transcribe' ? 'audio/transcriptions' : 'audio/speech', metadata);
  if (media.kind === 'speak') return { ...endpoint, headers: { ...endpoint.headers, 'Content-Type':'application/json' },
    body: JSON.stringify({ model, input: media.text, voice: SPEECH_OUTPUT.voice, response_format: SPEECH_OUTPUT.format }) };
  let binary: string;
  try { binary = atob(media.audio); } catch { throw new WorkerError('INVALID_INPUT', 'Invalid audio encoding'); }
  const extension = EXTENSIONS[media.mimeType];
  if (!extension || !binary.length || binary.length > 8 * 1024 * 1024) throw new WorkerError('INVALID_INPUT', 'Audio exceeds policy limit or has an unsupported format');
  const bytes = new Uint8Array(binary.length);
  for (let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
  const body = new FormData(); body.set('model',model);
  body.set('file',new Blob([bytes],{type:media.mimeType}),`question.${extension}`);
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

/** Signed 16-bit little-endian mono PCM -> browser-decodable WAV. */
export function pcmWave(pcm: Uint8Array): Uint8Array {
  if (!pcm.byteLength || pcm.byteLength % 2 || pcm.byteLength > MAX_AUDIO-44) throw new WorkerError('INVALID_MODEL_OUTPUT','Invalid PCM audio');
  const result=new Uint8Array(44+pcm.byteLength); const view=new DataView(result.buffer);
  const word=(offset:number,value:string)=>{for(let i=0;i<value.length;i++)view.setUint8(offset+i,value.charCodeAt(i));};
  word(0,'RIFF');view.setUint32(4,36+pcm.byteLength,true);word(8,'WAVE');word(12,'fmt ');
  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);
  view.setUint32(24,SPEECH_OUTPUT.sampleRate,true);view.setUint32(28,SPEECH_OUTPUT.sampleRate*2,true);
  view.setUint16(32,2,true);view.setUint16(34,16,true);word(36,'data');view.setUint32(40,pcm.byteLength,true);
  result.set(pcm,44);return result;
}

export async function readOpenRouterMedia(response:Response,kind:'speak'|'transcribe',executionId:string):Promise<string|Response>{
  const type=response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase();
  if(kind==='transcribe'){
    if(type!=='application/json'){await response.body?.cancel();throw new WorkerError('INVALID_MODEL_OUTPUT','Invalid transcription response');}
    const bytes=await boundedBytes(response,1024*1024);
    let json:{text?:unknown};
    try{json=JSON.parse(new TextDecoder().decode(bytes)) as {text?:unknown};}catch{throw new WorkerError('INVALID_MODEL_OUTPUT','Invalid transcription response');}
    if(typeof json?.text!=='string'||!json.text.trim()||json.text.length>20000)throw new WorkerError('INVALID_MODEL_OUTPUT','No clear transcription');
    return json.text.trim();
  }
  if(type!=='audio/pcm'&&type!=='audio/x-pcm'){await response.body?.cancel();throw new WorkerError('INVALID_MODEL_OUTPUT','Expected PCM speech response');}
  const audio=pcmWave(await boundedBytes(response,MAX_AUDIO-44));
  return new Response(audio,{headers:{'Content-Type':'audio/wav','Cache-Control':'private, no-store','X-AI-Execution-ID':executionId,'X-Content-Type-Options':'nosniff'}});
}
