import type {
  Bps,
  CreditSuiteUpdate,
  PositionPendingUpdate,
  StrategyPosition,
} from "../../model/index.js";
import type { ILogger, MultichainSDK } from "../../onchain/index.js";
import { filterStrategyPendingUpdates } from "./filterStrategyPendingUpdates.js";

export function projectPositionPendingUpdates(
  position: StrategyPosition,
  updates: readonly CreditSuiteUpdate[],
  onchain: MultichainSDK | undefined,
  logger: ILogger | undefined,
): PositionPendingUpdate[] {
  return filterStrategyPendingUpdates(updates, position).map(group => ({
    ...group,
    updates: group.updates.map(action => {
      if (action.functionName !== "rampLiquidationThreshold") {
        return action;
      }

      let healthFactorTo: Bps | null = null;
      try {
        healthFactorTo =
          onchain
            ?.chain(position.chainId)
            .positions.healthFactorAfterRamp(position, action) ?? null;
      } catch (error) {
        logger?.warn(
          error,
          "Could not project health factor for pending updates",
        );
      }
      return {
        ...action,
        healthFactorFrom: position.healthFactor,
        healthFactorTo,
      };
    }),
  }));
}
