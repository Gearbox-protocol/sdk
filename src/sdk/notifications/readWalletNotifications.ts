import { isAddressEqual } from "viem";
import type {
  Bps,
  ChainId,
  PositionPendingUpdate,
  StrategyPosition,
  StrategyPositionKey,
} from "../../model/index.js";
import {
  chains,
  DEFAULT_QUOTA_BUFFER_BPS,
  DIRECT_TRANSFERS_QUOTA,
  getDirectTransferToken,
  type OnchainSDK,
  PERCENTAGE_FACTOR,
} from "../../onchain/index.js";
import type {
  IPositionsBase,
  IPositionsOnchainOnly,
} from "../positions/types.js";
import type { IOpportunitiesPrepare } from "../prepare/types.js";
import type {
  NotificationReadError,
  NotificationsResponse,
  NotificationsSubject,
  WalletNotifications,
} from "./types.js";

const MGLOBAL = "0x7433806912eae67919e66aea853d46fa0aef98a8";

interface NotificationReaders {
  positions: Pick<
    IPositionsBase & IPositionsOnchainOnly,
    "list" | "getCurrentWithdrawals"
  >;
  prepare: Pick<IOpportunitiesPrepare, "getQuotaBufferState">;
  readPendingUpdates: (
    key: StrategyPositionKey,
  ) => Promise<PositionPendingUpdate[]>;
  chain: (chainId: ChainId) => {
    accounts: Pick<OnchainSDK["accounts"], "getOpenAccountRequirements">;
  };
}

export async function readWalletNotifications(
  readers: NotificationReaders,
  {
    wallet,
    positions,
    quotaBufferBps = DEFAULT_QUOTA_BUFFER_BPS,
  }: NotificationsSubject,
): Promise<NotificationsResponse> {
  const errors: NotificationReadError[] = [];
  const data: WalletNotifications = {
    quotaBuffers: [],
    liquidationWithdrawals: [],
    delayedWithdrawals: [],
    pendingUpdates: [],
    midasGreenlist: [],
  };
  const response = { data, meta: { errors } };

  if (!positions) {
    try {
      const result = await readers.positions.list(wallet);
      positions = result.data;
      for (const chain of result.meta.chains) {
        if (chain.status === "error") {
          errors.push({
            source: "positions",
            chainId: chain.chainId,
            error: chain.error,
          });
        }
      }
    } catch (error) {
      errors.push({ source: "positions", error });
      return response;
    }
  }

  data.liquidationWithdrawals.push(
    ...positions.filter(p => p.kind === "liquidation"),
  );

  const strategies = positions.filter(p => p.kind === "strategy");

  const results = await Promise.all(
    strategies.map(async position => {
      const { chainId, creditAccount, creditManager, targetCollateral } =
        position;
      const key = { chainId, creditAccount };
      const read = async <T>(
        source: keyof WalletNotifications,
        fetch: () => T | Promise<T>,
      ) => {
        try {
          return await fetch();
        } catch (error) {
          errors.push({ source, ...key, error });
          return undefined;
        }
      };

      const midasToken =
        chainId === chains.Mainnet.id &&
        position.totalDebt.value === 0n &&
        targetCollateral &&
        isAddressEqual(targetCollateral.address, MGLOBAL)
          ? targetCollateral.address
          : undefined;

      const [quota, delayed, updates, approval] = await Promise.all([
        read("quotaBuffers", () => {
          if (position.totalDebt.value <= 0n || !targetCollateral) {
            return undefined;
          }
          return quotaNotification(readers.prepare, position, quotaBufferBps);
        }),
        read("delayedWithdrawals", async () => {
          const result = await readers.positions.getCurrentWithdrawals({
            ...key,
            creditManager,
          });
          const chain = result.meta.chains.find(
            chain => chain.chainId === chainId,
          );
          if (chain?.status === "error") {
            errors.push({
              source: "delayedWithdrawals",
              ...key,
              error: chain.error,
            });
          }
          return {
            withdrawals: [...result.data.claimable, ...result.data.pending],
            blockTimestamp:
              chain?.status === "success" ? chain.timestamp : undefined,
          };
        }),
        read("pendingUpdates", () => readers.readPendingUpdates(key)),
        midasToken
          ? read("midasGreenlist", async () => {
              const requirements = await readers
                .chain(chainId)
                .accounts.getOpenAccountRequirements(
                  creditAccount,
                  creditManager,
                  { tokenOutAddress: midasToken },
                );
              return (
                requirements?.protocol !== "midas" || requirements.greenlisted
              );
            })
          : undefined,
      ]);
      return {
        position,
        quota,
        delayed,
        updates,
        midas: midasToken ? { position, approved: approval } : undefined,
      };
    }),
  );

  for (const { position, quota, delayed, updates, midas } of results) {
    if (quota) {
      data.quotaBuffers.push(quota);
    }
    for (const withdrawal of delayed?.withdrawals ?? []) {
      data.delayedWithdrawals.push({
        position,
        withdrawal,
        blockTimestamp: delayed?.blockTimestamp,
      });
    }
    for (const update of updates ?? []) {
      if (update.updates.length > 0) {
        data.pendingUpdates.push({ position, update });
      }
    }
    if (midas) {
      data.midasGreenlist.push(midas);
    }
  }
  return response;
}

function quotaNotification(
  prepare: NotificationReaders["prepare"],
  position: StrategyPosition,
  quotaBufferBps: Bps,
): WalletNotifications["quotaBuffers"][number] | undefined {
  const target = position.targetCollateral;
  const reserved =
    target && getDirectTransferToken(target.address, position.chainId);
  const extraQuotas =
    reserved &&
    !position.collaterals.some(({ collateral }) =>
      isAddressEqual(collateral.token.address, reserved),
    )
      ? [{ token: reserved, quota: DIRECT_TRANSFERS_QUOTA }]
      : [];
  const state = prepare.getQuotaBufferState(
    position,
    extraQuotas,
    quotaBufferBps,
  );
  if (!state) {
    return undefined;
  }
  const bufferedBase =
    state.baseQuota * (PERCENTAGE_FACTOR + BigInt(quotaBufferBps));
  if (bufferedBase < state.currentQuota * 10_450n) {
    return undefined;
  }
  return {
    ...state,
    severity:
      bufferedBase >= state.currentQuota * 10_550n ? "error" : "warning",
  };
}
