import type { Address } from "viem";
import type { ApyBreakdown, RateCurve } from "./opportunities.js";
import type {
  Bps,
  ChainId,
  Leverage,
  Timestamp,
  Token,
  TokenAmount,
} from "./primitives.js";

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

export type PendingUpdate =
  | MarketUpdate
  | CreditSuiteUpdate
  | PositionPendingUpdate;

/** A value before and after an update. */
export type StateChange<T> = {
  new: T;
  old: T;
};

export type MarketUpdate = {
  eta: number;
  updates: PoolTransaction[];
  affectedCreditSuites: Address[];
};

export type CreditSuiteUpdate = {
  eta: number;
  updates: (CreditSuiteTransaction & {
    /**
     * Only on updates that move a strategy's net APY or max leverage
     * (`updateInterestRateModel`, `setRate`, `rampLiquidationThreshold`,
     * `setFees`), for the strategies they move.
     */
    strategies?: StrategyApyChange[];
  })[];
  /**
   * Over the whole eta group, for every strategy one of its updates moves;
   * absent when none does.
   */
  strategies?: StrategyApyChange[];
};

/**
 * A strategy of the credit manager, i.e. one of its non-phantom collaterals
 * with a non-zero LT, at its max leverage before and after an update, with
 * the earlier queued updates already applied. `netApy` is
 * `L·y − (L − 1)·b − L·LT·q` at the pool's current utilization (the SDK's
 * `calcNetStrategyApy` in safe quota mode), see {@link StrategyApyModel}.
 */
export type StrategyApyChange = {
  token: Token;
  leverage: StateChange<Leverage>;
  netApy: StateChange<Bps>;
};

export type PositionPendingUpdate = {
  eta: number;
  updates: PositionPendingUpdateAction[];
  /**
   * Over the whole eta group; absent when no update in it moves the health
   * factor, `null` when one of them cannot be priced.
   */
  healthFactor?: HealthFactorChange | null;
  /** Over the whole eta group; absent when no update in it moves the net APY. */
  netApy?: NetApyChange;
};

/**
 * Account health factor in basis points (`10000` = liquidatable) before and
 * after an update, with the earlier queued updates already applied. For an LT
 * ramp, `new` is the value once the ramp ends.
 */
export type HealthFactorChange = StateChange<Bps>;

/**
 * Account net APY before and after an update, with the earlier queued updates
 * already applied: `(Σ Vᵢ·yᵢ − D·b − Σ Qᵢ·qᵢ) / E` at the pool's current
 * utilization, see {@link NetApyModel}. Organic only, so `totalApy` equals
 * `organicApy`.
 */
export type NetApyChange = StateChange<ApyBreakdown>;

export type PoolTransaction =
  | IrmTransaction
  | PriceOracleTransaction
  | RateKeeperTransaction
  | {
      functionName: "addToken";
      token: Token;
      priceFeed: Address;
    }
  | {
      functionName: "createCreditSuite";
      name: string;
    }
  | {
      functionName: "setTokenLimit";
      token: Token;
      /** Quota limit, denominated in the market's underlying. */
      stateChange: StateChange<TokenAmount>;
    }
  | {
      functionName: "setTotalDebtLimit";
      stateChange: StateChange<TokenAmount>;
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
      stateChange: StateChange<TokenAmount>;
    }
  | {
      functionName: "addCollateralToken";
      token: Token;
      lt: Bps;
    }
  | {
      functionName: "rampLiquidationThreshold";
      token: Token;
      rampStart: Timestamp;
      /** Seconds. */
      rampDuration: number;
      stateChange: StateChange<Bps>;
    }
  | {
      functionName: "setFees";
      stateChange: StateChange<CmFees>;
    }
  | {
      functionName: "allowToken" | "forbidToken";
      token: Token;
    }
  | {
      /**
       * Only when the update changes whether the credit facade is expirable
       * or its expiration date. `upgradeCreditFacade` keeps the date only
       * from an expirable facade to an expirable one; `setExpirationDate` is
       * moved to at least two weeks after `eta`, as the credit configurator
       * does when executed at `eta`.
       */
      functionName: "upgradeCreditFacade" | "setExpirationDate";
      stateChange: StateChange<CreditFacadeExpiration>;
    }
  | {
      functionName: "pause" | "unpause";
      target: "market" | "creditManager";
    };

export type PositionPendingUpdateAction = (
  | IrmTransaction
  | PriceOracleTransaction
  | RateKeeperTransaction
  | Extract<
      CreditSuiteTransaction,
      {
        functionName:
          | "rampLiquidationThreshold"
          | "setFees"
          | "allowToken"
          | "forbidToken"
          | "upgradeCreditFacade"
          | "setExpirationDate"
          | "pause"
          | "unpause";
      }
    >
) & {
  /**
   * Only on updates that move the health factor right away (`setPriceFeed`,
   * `setFees`, `rampLiquidationThreshold`); `null` when the new price feed
   * has no indexed price.
   */
  healthFactor?: HealthFactorChange | null;
  /**
   * Only on updates that move the net APY (`updateInterestRateModel` and
   * `setRate`), when the account's net APY can be valued.
   */
  netApy?: NetApyChange;
};

export type IrmTransaction = {
  functionName: "updateInterestRateModel";
  stateChange: StateChange<RateCurve>;
};

export type PriceOracleTransaction = {
  functionName: "setPriceFeed" | "setReservePriceFeed";
  token: Token;
  stateChange: {
    new: Address;
    old: Address | null;
  };
};

export type RateKeeperTransaction = {
  functionName: "setRate";
  token: Token;
  stateChange: StateChange<Bps>;
};

export interface CreditFacadeExpiration {
  expirable: boolean;
  /** `null` while no date is set, as on every non-expirable facade. */
  expirationDate: Timestamp | null;
}

/** Liquidation fees and premiums in basis points, named as in v2. */
export interface CmFees {
  liquidationFee: Bps;
  liquidationPremium: Bps;
  liquidationFeeExpired: Bps;
  liquidationPremiumExpired: Bps;
}
