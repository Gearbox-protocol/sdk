import type {
  CreditSuiteUpdate,
  StrategyOpportunity,
  StrategyPosition,
} from "../../model/index.js";

export function filterStrategyPendingUpdates(
  groups: readonly CreditSuiteUpdate[],
  opportunity: StrategyOpportunity | StrategyPosition,
): CreditSuiteUpdate[] {
  const tokens = new Set([opportunity.underlyingToken.address.toLowerCase()]);
  if (opportunity.underlyingToken.wrappedAddress) {
    tokens.add(opportunity.underlyingToken.wrappedAddress.toLowerCase());
  }
  if (opportunity.targetCollateral) {
    tokens.add(opportunity.targetCollateral.address.toLowerCase());
  }

  if ("creditAccount" in opportunity) {
    for (const { collateral } of opportunity.collaterals) {
      if (collateral.value > 10n) {
        tokens.add(collateral.token.address.toLowerCase());
      }
    }
  }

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
