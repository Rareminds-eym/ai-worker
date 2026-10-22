import type { AssertionClaims } from '../security/executionAuth.js';

/** Call only after assertion verification/admission. Unknown roles get no knowledge audience. */
export function knowledgeAudience(claims: AssertionClaims): 'learner' | null {
  if (claims.issuer !== 'skillpassport' || claims.product !== 'skillpassport') return null;
  return claims.roles?.includes('learner') ? 'learner' : null;
}
