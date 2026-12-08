import type { Address } from "viem";
import type { ChainId, Token } from "./primitives.js";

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

export interface PositionPendingUpdateSubject {
  kind: "position";
  chainId: ChainId;
  creditAccount: Address;
}

export type PendingUpdateSubject =
  | PoolPendingUpdateSubject
  | CreditManagerPendingUpdateSubject
  | PositionPendingUpdateSubject;

/** Values use the API units: HF ratio, percentages and decimal token amounts. */
export type PendingUpdate =
  | MarketUpdate
  | CreditSuiteUpdate
  | PositionPendingUpdate;

interface NumberChange {
  old: number;
  new: number;
}

interface StrategyApyChange {
  token: TokenStateBase;
  leverage: NumberChange;
  netApy: NumberChange;
}

export interface PositionPendingUpdate {
  eta: number;
  updates: PositionPendingUpdateAction[];
  healthFactor?: NumberChange | null;
  netApy?: NumberChange;
}

export type PositionPendingUpdateAction = Exclude<
  CreditSuiteTransaction,
  { functionName: "setCreditManagerDebtLimit" | "addCollateralToken" }
> & {
  healthFactor?: NumberChange | null;
  netApy?: NumberChange;
};

export type MarketUpdate = {
  eta: number;
  updates: PoolTransaction[];
  affectedCreditSuites: Address[];
};

export type CreditSuiteUpdate = {
  eta: number;
  updates: (CreditSuiteTransaction & { strategies?: StrategyApyChange[] })[];
  strategies?: StrategyApyChange[];
};

export type PoolTransaction =
  | IrmTransaction
  | PriceOracleTransaction
  | RateKeeperTransaction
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
  | RateKeeperTransaction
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
      target: "market" | "creditManager";
    };

type LiquidationThresholdRamp = {
  functionName: "rampLiquidationThreshold";
  token: TokenStateBase;
  rampStart: number;
  rampDuration: number;
  stateChange: {
    new: number;
    old: number;
  };
};

interface RateKeeperTransaction {
  functionName: "setRate";
  token: TokenStateBase;
  stateChange: { old: number | null; new: number };
}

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
