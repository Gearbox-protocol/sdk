import type { CreditSuiteUpdate, StrategyOpportunity } from "../model/index.js";

export function filterStrategyPendingUpdates(
  groups: readonly CreditSuiteUpdate[],
  opportunity: StrategyOpportunity,
): CreditSuiteUpdate[] {
  const tokens = new Set([opportunity.underlyingToken.address.toLowerCase()]);
  if (opportunity.underlyingToken.wrappedAddress) {
    tokens.add(opportunity.underlyingToken.wrappedAddress.toLowerCase());
  }
  tokens.add(opportunity.targetCollateral.address.toLowerCase());

  return groups
    .map(group => ({
      eta: group.eta,
      updates: group.updates.filter(
        action =>
          !("token" in action) ||
          tokens.has(action.token.address.toLowerCase()),
      ),
    }))
    .filter(group => group.updates.length > 0)
    .sort((a, b) => a.eta - b.eta);
}
