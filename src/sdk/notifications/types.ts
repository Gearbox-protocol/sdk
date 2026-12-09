import type { Address } from "viem";
import type {
  Bps,
  LiquidationPosition,
  Position,
  PositionClaimableWithdrawal,
  PositionPendingUpdate,
  PositionPendingWithdrawal,
  StrategyPosition,
  StrategyPositionKey,
  Timestamp,
} from "../../model/index.js";
import type { QuotaBufferState } from "../prepare/types.js";

export interface NotificationsSubject {
  readonly wallet: Address;
  /** The wallet's already-loaded positions. An empty list skips position loading. */
  readonly positions?: readonly Position[];
  /** Target quota reserve, in basis points. Defaults to the SDK reserve. */
  readonly quotaBufferBps?: Bps;
}

export interface WalletNotifications {
  readonly quotaBuffers: (QuotaBufferState & {
    severity: "warning" | "error";
  })[];
  readonly liquidationWithdrawals: LiquidationPosition[];
  readonly delayedWithdrawals: {
    position: StrategyPosition;
    withdrawal: PositionClaimableWithdrawal | PositionPendingWithdrawal;
    blockTimestamp?: Timestamp;
  }[];
  readonly pendingUpdates: {
    position: StrategyPosition;
    update: PositionPendingUpdate;
  }[];
  readonly midasGreenlist: {
    position: StrategyPosition;
    approved: boolean | undefined;
  }[];
}

export interface NotificationsResponse {
  readonly data: WalletNotifications;
  readonly meta: {
    readonly errors: NotificationReadError[];
  };
}

export interface NotificationReadError {
  readonly source: keyof WalletNotifications | "positions";
  readonly chainId?: StrategyPositionKey["chainId"];
  readonly creditAccount?: StrategyPositionKey["creditAccount"];
  readonly error: unknown;
}

/** The full set of notifications requires both the chain and the backend. */
export interface INotificationsByMode {
  onchain: undefined;
  offchain: undefined;
  both: (subject: NotificationsSubject) => Promise<NotificationsResponse>;
}
