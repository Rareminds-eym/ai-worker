/**
 * Pure budget arithmetic. The authoritative reservation lives in the
 * BudgetLedger DO; this module makes allocation decisions testable.
 */
export interface RequestBudget {
  capTokens: number;
  reservedTokens: number;
  spentTokens: number;
}

export function createBudget(capTokens: number): RequestBudget {
  return { capTokens, reservedTokens: 0, spentTokens: 0 };
}

/** Reserve a slice for one step. False means deny, never overspend. */
export function tryReserve(budget: RequestBudget, amount: number): boolean {
  if (amount <= 0 || budget.reservedTokens + amount > budget.capTokens) return false;
  budget.reservedTokens += amount;
  return true;
}

/** Settle actual metered spend; releases the unused reservation. */
export function settle(budget: RequestBudget, actualTokens: number): void {
  budget.spentTokens += Math.max(0, actualTokens);
  budget.reservedTokens = 0;
}

export function remaining(budget: RequestBudget): number {
  return Math.max(0, budget.capTokens - budget.spentTokens - budget.reservedTokens);
}
