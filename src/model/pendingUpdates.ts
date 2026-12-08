import type { Address } from "viem";
import type { StrategyOpportunity } from "./opportunities.js";
import type { StrategyPosition } from "./positions.js";
import type { Bps, ChainId, Token } from "./primitives.js";

export interface PoolPendingUpdateSubject {
  kind: "pool";
  chainId: ChainId;
  pool: Address;
}

export interface CreditManagerPendingUpdateSubject {
  kind: "strategy";
  chainId: ChainId;
  creditManager: Address;
}

/** Backend subjects whose queues can be read directly. */
export type PendingUpdateSubject =
  | PoolPendingUpdateSubject
  | CreditManagerPendingUpdateSubject;

export interface OpportunityPendingUpdateSubject {
  kind: "opportunity";
  opportunity: StrategyOpportunity;
  updates?: readonly CreditSuiteUpdate[];
}

export interface PositionPendingUpdateSubject {
  kind: "position";
  position: StrategyPosition;
  updates?: readonly CreditSuiteUpdate[];
}

export type PositionPendingUpdate = {
  eta: number;
  updates: PositionPendingUpdateAction[];
};

export type PositionPendingUpdateAction =
  | Exclude<CreditSuiteTransaction, LiquidationThresholdRamp>
  | (LiquidationThresholdRamp & {
      /** Current position HF in basis points. */
      healthFactorFrom: Bps;
      /** HF in basis points at ramp end, holding prices, balances and debt fixed. */
      healthFactorTo: Bps | null;
    });

/** Values use the legacy API units: percentages and decimal token amounts. */
export type PendingUpdate = MarketUpdate | CreditSuiteUpdate;

export type MarketUpdate = {
  eta: number;
  updates: PoolTransaction[];
  affectedCreditSuites: Address[];
};

export type CreditSuiteUpdate = {
  eta: number;
  updates: CreditSuiteTransaction[];
};

export type PoolTransaction =
  | IrmTransaction
  | PriceOracleTransaction
  | {
      functionName: "setRate";
      token: TokenStateBase;
      stateChange: {
        new: number;
        old: number | null;
      };
    }
  | {
      functionName: "addToken";
      token: TokenStateBase;
      priceFeed: Address;
    }
  | {
      functionName: "createCreditSuite";
      name: string;
    }
  | {
      functionName: "setTokenLimit";
      token: TokenStateBase;
      stateChange: {
        new: number;
        old: number;
      };
    }
  | {
      functionName: "setTotalDebtLimit";
      stateChange: {
        new: number;
        old: number;
      };
    }
  | {
      functionName: "pause" | "unpause";
    };

export type CreditSuiteTransaction =
  | IrmTransaction
  | PriceOracleTransaction
  | {
      functionName: "setCreditManagerDebtLimit";
      stateChange: {
        new: number;
        old: number;
      };
    }
  | {
      functionName: "addCollateralToken";
      token: TokenStateBase;
      lt: number;
    }
  | LiquidationThresholdRamp
  | {
      functionName: "setFees";
      stateChange: {
        new: CmFees;
        old: CmFees;
      };
    }
  | {
      functionName: "allowToken" | "forbidToken";
      token: TokenStateBase;
    }
  | {
      functionName: "pause" | "unpause";
    };

export type LiquidationThresholdRamp = {
  functionName: "rampLiquidationThreshold";
  token: TokenStateBase;
  rampStart: number;
  rampDuration: number;
  stateChange: {
    new: number;
    old: number;
  };
};

export type IrmTransaction = {
  functionName: "updateInterestRateModel";
  stateChange: {
    new: IrmState;
    old: IrmState;
  };
};

export type PriceOracleTransaction = {
  functionName: "setPriceFeed" | "setReservePriceFeed";
  token: TokenStateBase;
  stateChange: {
    new: Address;
    old: Address | null;
  };
};

export interface CmFees {
  feeLiquidation: number;
  liquidationPremium: number;
  feeLiquidationExpired: number;
  liquidationPremiumExpired: number;
}

export type TokenStateBase = Omit<Token, "chainId" | "assetType">;

export interface IrmState {
  U_1: number;
  U_2: number;
  R_base: number;
  R_slope1: number;
  R_slope2: number;
  R_slope3: number;
  isBorrowingMoreU2Forbidden: boolean;
}
