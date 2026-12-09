import { describe, expect, it, vi } from "vitest";
import type {
  DataResponse,
  LiquidationPosition,
  Position,
  PositionPendingUpdate,
  PositionWithdrawals,
  StrategyPosition,
} from "../../model/index.js";
import {
  ANY,
  buildMarketSdk,
  CREDIT_ACCOUNT,
  CREDIT_MANAGER,
  UND,
} from "../../onchain/accounts/intents/testing/market.js";
import { GearboxSDK } from "../GearboxSDK.js";
import { readWalletNotifications } from "./readWalletNotifications.js";

const MGLOBAL = "0x7433806912eae67919e66aea853d46fa0aef98a8";
const WALLET = "0x1111111111111111111111111111111111111111";
const ETA = 1_800_000_000;

function testPositions() {
  const chain = buildMarketSdk();
  const underlyingToken = {
    ...chain.tokensMeta.mustGetToken(UND),
    wrappedAddress: null,
  };
  const target = chain.tokensMeta.mustGetToken(ANY);
  const amount = { token: underlyingToken, value: 1_000_000n, valueUsd: null };
  const strategy: StrategyPosition = {
    kind: "strategy",
    chainId: 1,
    creditManager: CREDIT_MANAGER,
    creditAccount: CREDIT_ACCOUNT,
    name: "Strategy",
    curator:
      chain.marketRegister.findCreditManager(CREDIT_MANAGER).market.curator,
    underlyingToken,
    targetCollateral: target,
    leverage: 2,
    borrowApy: 0,
    totalDebt: amount,
    totalValue: amount,
    healthFactor: 20_000,
    collaterals: [],
  };
  const midas: StrategyPosition = {
    ...strategy,
    creditAccount: "0x3333333333333333333333333333333333333333",
    targetCollateral: { ...target, address: MGLOBAL },
    totalDebt: { ...amount, value: 0n },
  };
  const liquidation: LiquidationPosition = {
    kind: "liquidation",
    chainId: 1,
    name: "Liquidation withdrawal",
    sourceToken: target,
    output: amount,
    claimableAt: ETA,
  };
  return { strategy, midas, liquidation, target };
}

function readers() {
  return {
    positions: {
      list: vi
        .fn<(wallet: typeof WALLET) => Promise<DataResponse<Position[]>>>()
        .mockResolvedValue({ data: [], meta: { chains: [] } }),
      getCurrentWithdrawals: vi
        .fn<
          Parameters<
            typeof readWalletNotifications
          >[0]["positions"]["getCurrentWithdrawals"]
        >()
        .mockResolvedValue({
          data: { claimable: [], pending: [] },
          meta: { chains: [] },
        }),
    },
    prepare: {
      getQuotaBufferState:
        vi.fn<
          Parameters<
            typeof readWalletNotifications
          >[0]["prepare"]["getQuotaBufferState"]
        >(),
    },
    readPendingUpdates: vi
      .fn<Parameters<typeof readWalletNotifications>[0]["readPendingUpdates"]>()
      .mockResolvedValue([]),
    chain: vi.fn().mockReturnValue({
      accounts: {
        getOpenAccountRequirements: vi.fn().mockResolvedValue({
          protocol: "midas",
          token: MGLOBAL,
          greenlisted: false,
        }),
      },
    }),
  };
}

describe("wallet notifications", () => {
  it("reuses the supplied positions and returns the five categories separately", async () => {
    const { strategy, midas, liquidation, target } = testPositions();
    const sources = readers();
    const withdrawal: PositionWithdrawals["pending"][number] = {
      sourceToken: target,
      withdrawalPhantomToken: target,
      expectedOutputs: [],
      claimableAt: ETA,
    };
    sources.positions.getCurrentWithdrawals.mockResolvedValueOnce({
      data: { claimable: [], pending: [withdrawal] },
      meta: {
        chains: [
          {
            chainId: 1,
            status: "success",
            source: "onchain",
            blockNumber: 10,
            timestamp: ETA - 60,
          },
        ],
      },
    });
    const update: PositionPendingUpdate = {
      eta: ETA,
      updates: [{ functionName: "pause", target: "creditManager" }],
    };
    sources.readPendingUpdates.mockResolvedValueOnce([update]);
    const quota = {
      position: { ...strategy, targetCollateral: target },
      baseQuota: 100_000n,
      currentQuota: 100_000n,
      quotaIncrease: 5_000n,
    };
    sources.prepare.getQuotaBufferState.mockReturnValueOnce(quota);

    const result = await readWalletNotifications(sources, {
      wallet: WALLET,
      positions: [strategy, midas, liquidation],
    });

    expect(sources.positions.list).not.toHaveBeenCalled();
    expect(sources.readPendingUpdates).toHaveBeenCalledWith({
      chainId: strategy.chainId,
      creditAccount: strategy.creditAccount,
    });
    expect(sources.positions.getCurrentWithdrawals).toHaveBeenCalledWith({
      chainId: strategy.chainId,
      creditAccount: strategy.creditAccount,
      creditManager: strategy.creditManager,
    });
    expect(sources.chain).toHaveBeenCalledExactlyOnceWith(midas.chainId);
    expect(result).toEqual({
      data: {
        quotaBuffers: [{ ...quota, severity: "warning" }],
        liquidationWithdrawals: [liquidation],
        delayedWithdrawals: [
          { position: strategy, withdrawal, blockTimestamp: ETA - 60 },
        ],
        pendingUpdates: [{ position: strategy, update }],
        midasGreenlist: [{ position: midas, approved: false }],
      },
      meta: { errors: [] },
    });
  });

  it("loads positions only when omitted and retains wallet liquidation withdrawals", async () => {
    const { liquidation } = testPositions();
    const sources = readers();
    sources.positions.list.mockResolvedValue({
      data: [liquidation],
      meta: {
        chains: [{ chainId: 42161, status: "error", error: "RPC unavailable" }],
      },
    });

    const loaded = await readWalletNotifications(sources, { wallet: WALLET });
    const empty = await readWalletNotifications(sources, {
      wallet: WALLET,
      positions: [],
    });

    expect(sources.positions.list).toHaveBeenCalledExactlyOnceWith(WALLET);
    expect(loaded.data.liquidationWithdrawals).toEqual([liquidation]);
    expect(loaded.meta.errors).toEqual([
      { source: "positions", chainId: 42161, error: "RPC unavailable" },
    ]);
    expect(empty.data.liquidationWithdrawals).toEqual([]);
  });

  it("keeps other notifications when a read rejects or reports a chain failure", async () => {
    const { strategy, liquidation } = testPositions();
    const sources = readers();
    const error = new Error("backend unavailable");
    sources.readPendingUpdates.mockRejectedValueOnce(error);
    sources.positions.getCurrentWithdrawals.mockResolvedValueOnce({
      data: { claimable: [], pending: [] },
      meta: {
        chains: [
          {
            chainId: strategy.chainId,
            status: "error",
            error: "RPC unavailable",
          },
        ],
      },
    });

    const result = await readWalletNotifications(sources, {
      wallet: WALLET,
      positions: [strategy, liquidation],
    });

    expect(result.data.liquidationWithdrawals).toEqual([liquidation]);
    expect(result.meta.errors).toEqual(
      expect.arrayContaining([
        {
          source: "pendingUpdates",
          chainId: strategy.chainId,
          creditAccount: strategy.creditAccount,
          error,
        },
        {
          source: "delayedWithdrawals",
          chainId: strategy.chainId,
          creditAccount: strategy.creditAccount,
          error: "RPC unavailable",
        },
      ]),
    );
  });

  it("keeps a Midas row with unknown approval if its read fails", async () => {
    const { midas } = testPositions();
    const sources = readers();
    const error = new Error("Midas approval unavailable");
    sources.chain.mockReturnValue({
      accounts: {
        getOpenAccountRequirements: vi.fn().mockRejectedValue(error),
      },
    });
    const result = await readWalletNotifications(sources, {
      wallet: WALLET,
      positions: [midas],
    });

    expect(result.data.midasGreenlist).toEqual([
      { position: midas, approved: undefined },
    ]);
    expect(result.meta.errors).toEqual([
      {
        source: "midasGreenlist",
        chainId: midas.chainId,
        creditAccount: midas.creditAccount,
        error,
      },
    ]);
  });

  it("uses the same custom reserve for the quota read and alert threshold", async () => {
    const { strategy, target } = testPositions();
    const sources = readers();
    sources.prepare.getQuotaBufferState.mockReturnValue({
      position: { ...strategy, targetCollateral: target },
      baseQuota: 100_000n,
      currentQuota: 100_000n,
      quotaIncrease: 10_000n,
    });
    const result = await readWalletNotifications(sources, {
      wallet: WALLET,
      positions: [strategy],
      quotaBufferBps: 1_000,
    });

    expect(sources.prepare.getQuotaBufferState).toHaveBeenCalledWith(
      strategy,
      [],
      1_000,
    );
    expect(result.data.quotaBuffers[0]?.severity).toBe("error");
  });

  it("routes a populated public SDK call to position, backend and Midas readers", async () => {
    const { strategy, midas, liquidation, target } = testPositions();
    const sdk = new GearboxSDK({
      mode: "both",
      networks: ["Mainnet"],
      maxStateAgeSeconds: 0,
      onchain: { chains: { Mainnet: { rpcURLs: ["http://127.0.0.1:1"] } } },
      offchain: { baseUrl: "https://unused.example" },
    });
    vi.spyOn(sdk.onchain, "attach").mockResolvedValue(undefined);
    const chain = sdk.onchain.chain(1);
    vi.spyOn(chain, "timestamp", "get").mockReturnValue(1n);
    const sync = vi.spyOn(chain, "syncState").mockResolvedValue(true);
    const positions = vi.spyOn(sdk.positions, "list").mockResolvedValue({
      data: [strategy, midas, liquidation],
      meta: { chains: [] },
    });
    vi.spyOn(sdk.opportunities.prepare, "getQuotaBufferState").mockReturnValue(
      undefined,
    );
    const withdrawal = {
      sourceToken: target,
      withdrawalPhantomToken: target,
      expectedOutputs: [],
      claimableAt: ETA,
    };
    const withdrawals = vi
      .spyOn(sdk.positions, "getCurrentWithdrawals")
      .mockResolvedValue({
        data: { claimable: [], pending: [] },
        meta: { chains: [] },
      })
      .mockResolvedValueOnce({
        data: { claimable: [], pending: [withdrawal] },
        meta: { chains: [] },
      });
    const update: PositionPendingUpdate = {
      eta: ETA,
      updates: [{ functionName: "pause", target: "creditManager" }],
    };
    const pending = vi
      .spyOn(sdk.offchain.pendingUpdates, "list")
      .mockResolvedValue([])
      .mockResolvedValueOnce([update]);
    const midasApproval = vi
      .spyOn(sdk.onchain.chain(1).accounts, "getOpenAccountRequirements")
      .mockResolvedValue({
        protocol: "midas",
        token: MGLOBAL,
        greenlisted: true,
      });

    const { data, meta } = await sdk.notifications({ wallet: WALLET });

    expect(sync).not.toHaveBeenCalled();
    expect(positions).toHaveBeenCalledExactlyOnceWith(WALLET);
    expect(withdrawals).toHaveBeenCalledWith({
      chainId: strategy.chainId,
      creditAccount: strategy.creditAccount,
      creditManager: strategy.creditManager,
    });
    expect(pending).toHaveBeenCalledWith({
      kind: "position",
      chainId: strategy.chainId,
      creditAccount: strategy.creditAccount,
    });
    expect(midasApproval).toHaveBeenCalledExactlyOnceWith(
      midas.creditAccount,
      midas.creditManager,
      { tokenOutAddress: MGLOBAL },
    );
    expect(data.pendingUpdates).toEqual([{ position: strategy, update }]);
    expect(data.delayedWithdrawals).toEqual([
      { position: strategy, withdrawal, blockTimestamp: undefined },
    ]);
    expect(data.midasGreenlist).toEqual([{ position: midas, approved: true }]);
    expect(data.liquidationWithdrawals).toEqual([liquidation]);
    expect(meta.errors).toEqual([]);
  });

  it("exposes the full aggregator through GearboxSDK only in both mode", async () => {
    const onchain = {
      chains: { Mainnet: { rpcURLs: ["http://127.0.0.1:1"] } },
    };
    const offchain = { baseUrl: "https://unused.example" };
    const both = new GearboxSDK({
      mode: "both",
      networks: ["Mainnet"],
      onchain,
      offchain,
    });

    expect(
      new GearboxSDK({ mode: "onchain", networks: ["Mainnet"], onchain })
        .notifications,
    ).toBeUndefined();
    expect(
      new GearboxSDK({ mode: "offchain", networks: ["Mainnet"], offchain })
        .notifications,
    ).toBeUndefined();
    await expect(
      both.notifications({ wallet: WALLET, positions: [] }),
    ).resolves.toMatchObject({
      data: {
        quotaBuffers: [],
        liquidationWithdrawals: [],
        delayedWithdrawals: [],
        pendingUpdates: [],
        midasGreenlist: [],
      },
      meta: { errors: [] },
    });
  });
});
