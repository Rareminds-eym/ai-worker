import {WorkerError, toHttpStatus} from './errors.js';

/** Expected admission failures cross RPC as data, never uncaught exceptions. */
export async function careerRpc<T>(work: () => Promise<T>): Promise<T | Response> {
  try { return await work(); }
  catch (err) {
    const failure = err instanceof WorkerError ? err : new WorkerError('INTERNAL_ERROR', 'Career AI request failed.');
    if (!(err instanceof WorkerError)) console.error(JSON.stringify({kind: 'career-rpc', code: 'INTERNAL_ERROR'}));
    return Response.json({success: false, data: null, error: {code: failure.code, message: failure.message}}, {
      status: toHttpStatus(failure.code), headers: {'Cache-Control': 'no-store'},
    });
  }
}
