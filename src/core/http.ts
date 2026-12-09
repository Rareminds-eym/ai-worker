/** Server-to-server transport. The dispatcher verifies the signed platform contract. */
export async function handleCoreHttp(request: Request, dispatch: (input: unknown) => Promise<Response>): Promise<Response> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return Response.json({ error: { code: 'INVALID_INPUT', message: 'JSON body required' } }, { status: 415 });
  }
  const reader = request.body?.getReader();
  if (!reader) return Response.json({ error: { code: 'INVALID_INPUT' } }, { status: 400 });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1024 * 1024) {
        await reader.cancel();
        return Response.json({ error: { code: 'INVALID_INPUT', message: 'Request too large' } }, { status: 413 });
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let input: unknown;
  try { input = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { return Response.json({ error: { code: 'INVALID_INPUT', message: 'Invalid JSON' } }, { status: 400 }); }
  return dispatch(input);
}
