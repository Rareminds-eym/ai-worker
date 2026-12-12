import { expect, it } from 'vitest';
import { publicExecutionFailure, WorkerError } from '@/gateway/errors.js';
it('preserves a timeout code through the public stream boundary without provider details',()=>{
 expect(publicExecutionFailure(new WorkerError('DOWNSTREAM_TIMEOUT','private upstream error')))
   .toEqual({code:'DOWNSTREAM_TIMEOUT',message:'The AI response timed out; usage verification is pending'});
});

it('preserves authored Gateway failures without exposing arbitrary provider text', () => {
  expect(publicExecutionFailure(new WorkerError('INVALID_MODEL_OUTPUT', 'OpenRouter rejected the request (401)')))
    .toEqual({ code: 'INVALID_MODEL_OUTPUT', message: 'OpenRouter rejected the request (401)' });
  expect(publicExecutionFailure(new WorkerError('DEPENDENCY_UNAVAILABLE', 'OpenRouter API key is not configured')).message)
    .toBe('OpenRouter API key is not configured');
  for (const failure of [new Error('private key'), new WorkerError('INVALID_MODEL_OUTPUT', 'private provider response')]) {
    expect(publicExecutionFailure(failure)).toEqual({ code: 'DEPENDENCY_UNAVAILABLE', message: 'AI execution failed; check execution status before retrying' });
  }
});

it('preserves safe credit-denial codes without leaking arbitrary messages',()=>{
 expect(publicExecutionFailure(new WorkerError('AI_CREDITS_EXHAUSTED','private account data'))).toEqual({code:'AI_CREDITS_EXHAUSTED',message:'AI credits are exhausted or reserved by pending requests'});
 expect(publicExecutionFailure(new WorkerError('AI_CREDITS_PENDING','private details')).message).not.toContain('private');
});
