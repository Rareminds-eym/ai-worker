import {WorkerError, toHttpStatus} from '@/gateway/errors.js';

/** Expected admission failures cross RPC as data, never uncaught exceptions. */
export async function rpcBoundary<T>(work: () => Promise<T>): Promise<T | Response> {
  try { return await work(); }
  catch (err) {
    const failure = err instanceof WorkerError ? err : new WorkerError('INTERNAL_ERROR', 'AI request failed.');
    if (!(err instanceof WorkerError)) console.error(JSON.stringify({kind: 'ai-rpc', code: 'INTERNAL_ERROR'}));
    return Response.json({success: false, data: null, error: {code: failure.code, message: failure.message}}, {
      status: toHttpStatus(failure.code), headers: {'Cache-Control': 'no-store'},
    });
  }
}
