import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  CreditSuiteUpdate,
  StrategyOpportunity,
  StrategyPosition,
  Token,
} from "../../model/index.js";
import { MultichainSDK, type OnchainSDK } from "../../onchain/index.js";
import { PositionsService } from "../../onchain/positions/PositionsService.js";
import { GearboxSDK } from "../GearboxSDK.js";

const creditManager = "0x1111111111111111111111111111111111111111" as const;
const underlying = {
  chainId: 1,
  address: "0x3333333333333333333333333333333333333333",
  symbol: "USD",
  name: "USD",
  decimals: 18,
  wrappedAddress: null,
} as const;
const target: Token = {
  ...underlying,
  address: "0x4444444444444444444444444444444444444444",
};
const unrelated: Token = {
  ...underlying,
  address: "0x5555555555555555555555555555555555555555",
};
const amount = { token: underlying, value: 50n * 10n ** 18n, valueUsd: 50 };
const opportunity: StrategyOpportunity = {
  kind: "strategy",
  chainId: 1,
  name: "Strategy",
  creditManager,
  curator: { address: creditManager, url: null },
  underlyingToken: underlying,
  targetCollateral: target,
  borrowApy: 0,
  allowedDepositTokens: [underlying],
  paused: false,
  rwa: false,
  sunset: false,
  totalBorrowed: amount,
  liquidationThreshold: 8500,
  liquidationPremium: 0,
  liquidationFee: 0,
  expirationDate: null,
  quotaRate: 0,
  availableLiquidity: amount,
  minDebt: amount,
  totalDebtLimit: amount,
  maxBorrowAmount: amount,
  maxLeverage: 2,
};

const ramp = {
  functionName: "rampLiquidationThreshold",
  token: target,
  rampStart: 20,
  rampDuration: 60,
  stateChange: { old: 85, new: 80 },
} as const;
const updates: CreditSuiteUpdate[] = [
  { eta: 10, updates: [{ ...ramp, token: unrelated }] },
  {
    eta: 20,
    updates: [ramp, { functionName: "pause" }, { ...ramp, token: unrelated }],
  },
];

function makeSdk() {
  return new GearboxSDK({
    mode: "offchain",
    networks: ["Mainnet"],
    offchain: { baseUrl: "https://example.test" },
  });
}

afterEach(() => vi.restoreAllMocks());

describe("opportunity pending updates", () => {
  it("filters a supplied manager queue without another backend read", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");

    await expect(
      makeSdk().pendingUpdates({ kind: "opportunity", opportunity, updates }),
    ).resolves.toEqual([
      { eta: 20, updates: [ramp, { functionName: "pause" }] },
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("only reads the manager queue when updates were omitted", async () => {
    const sdk = makeSdk();
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json(updates));

    await expect(
      sdk.pendingUpdates({ kind: "opportunity", opportunity, updates: [] }),
    ).resolves.toEqual([]);
    expect(fetch).not.toHaveBeenCalled();

    await expect(
      sdk.pendingUpdates({ kind: "opportunity", opportunity }),
    ).resolves.toHaveLength(1);
    const url = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(Object.fromEntries(url.searchParams)).toEqual({
      chainId: "1",
      cm: creditManager,
    });
  });
});

function makePositionSdk() {
  const market = {
    pool: {
      underlying: underlying.address,
      pool: { baseInterestRate: 0 },
      pqk: {
        hasActiveQuota: (_token: Token["address"]) => false,
        quotaRate: () => 0,
      },
    },
    priceOracle: {
      mainPrice: () => 100_000_000n,
      reservePrice: () => 100_000_000n,
    },
  };
  const chain = Object.assign(Object.create(null) as OnchainSDK, {
    chainId: 1,
    // Pending ramps can use a loaded snapshot without syncing it.
    timestamp: 1,
    syncState: vi.fn(async () => undefined),
    marketRegister: {
      findByCreditManager: () => market,
      findCreditManager: () => ({
        market,
        creditManager: {
          liquidationThresholds: { get: () => 8500 },
          feeInterest: 0,
        },
      }),
    },
    tokensMeta: { get: () => ({ decimals: 18 }) },
  });
  Object.assign(chain, { positions: new PositionsService(chain) });
  const onchain = Object.defineProperties(
    Object.create(MultichainSDK.prototype) as MultichainSDK,
    {
      chains: { value: new Map([["Mainnet", chain]]) },
      chain: { value: () => chain },
      opportunities: { value: {} },
      positions: { value: {} },
    },
  );
  const sdk = new GearboxSDK({
    mode: "both",
    networks: ["Mainnet"],
    onchain,
    offchain: { baseUrl: "https://example.test" },
  });
  return { sdk, market, chain };
}

describe("position pending updates", () => {
  const position: StrategyPosition = {
    ...opportunity,
    creditAccount: "0x2222222222222222222222222222222222222222",
    leverage: 2,
    totalDebt: amount,
    totalValue: { ...amount, value: 4n * amount.value },
    healthFactor: 34_000,
    collaterals: [target, unrelated].map(token => ({
      collateral: { ...amount, token, value: 2n * amount.value, valueUsd: 100 },
      quota: { ...amount, value: 0n },
      withdrawals: [],
    })),
  };
  const secondRamp = {
    ...ramp,
    token: unrelated,
    stateChange: { old: 85, new: 70 },
  };
  const groups: CreditSuiteUpdate[] = [
    { eta: 10, updates: [ramp, secondRamp] },
  ];

  it("projects each ramp separately from the same snapshot using the supplied queue", async () => {
    const { sdk, chain } = makePositionSdk();
    const fetch = vi.spyOn(globalThis, "fetch");

    await expect(
      sdk.pendingUpdates({
        kind: "position",
        position: { ...position, healthFactor: 34_100 },
        updates: groups,
      }),
    ).resolves.toEqual([
      {
        eta: 10,
        updates: [
          { ...ramp, healthFactorFrom: 34_100, healthFactorTo: 33_000 },
          { ...secondRamp, healthFactorFrom: 34_100, healthFactorTo: 31_000 },
        ],
      },
    ]);
    expect(fetch).not.toHaveBeenCalled();
    expect(chain.syncState).not.toHaveBeenCalled();
  });

  it("uses a supplied empty queue and otherwise reads the manager queue", async () => {
    const { sdk } = makePositionSdk();
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json(groups));

    await expect(
      sdk.pendingUpdates({ kind: "position", position, updates: [] }),
    ).resolves.toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    await expect(
      sdk.pendingUpdates({ kind: "position", position }),
    ).resolves.toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(Object.fromEntries(url.searchParams)).toEqual({
      chainId: "1",
      cm: creditManager,
    });
  });

  it.each([
    { quota: 0n, from: 17_000, to: 17_000 },
    { quota: 82n * 10n ** 18n, from: 33_400, to: 33_000 },
  ])(
    "applies an active quota of $quota before and after a ramp",
    async ({ quota, from, to }) => {
      const { sdk, market } = makePositionSdk();
      vi.spyOn(market.pool.pqk, "hasActiveQuota").mockImplementation(
        token => token === target.address,
      );
      const quotedPosition = {
        ...position,
        healthFactor: from,
        collaterals: position.collaterals.map(row =>
          row.collateral.token.address === target.address
            ? {
                ...row,
                quota: {
                  ...row.quota,
                  value: quota,
                  valueUsd: Number(quota / 10n ** 18n),
                },
              }
            : row,
        ),
      };

      await expect(
        sdk.pendingUpdates({
          kind: "position",
          position: quotedPosition,
          updates: [{ eta: 10, updates: [ramp] }],
        }),
      ).resolves.toEqual([
        {
          eta: 10,
          updates: [{ ...ramp, healthFactorFrom: from, healthFactorTo: to }],
        },
      ]);
    },
  );

  it("keeps the HF unchanged for a relevant token with no balance", async () => {
    const { sdk } = makePositionSdk();
    await expect(
      sdk.pendingUpdates({
        kind: "position",
        position: {
          ...position,
          healthFactor: 17_000,
          collaterals: position.collaterals.filter(
            row => row.collateral.token.address !== target.address,
          ),
        },
        updates: [{ eta: 10, updates: [ramp] }],
      }),
    ).resolves.toEqual([
      {
        eta: 10,
        updates: [
          { ...ramp, healthFactorFrom: 17_000, healthFactorTo: 17_000 },
        ],
      },
    ]);
  });

  it.each([
    { name: "zero debt", override: { totalDebt: { ...amount, value: 0n } } },
    {
      name: "valuation error",
      override: { error: "Account valuation unavailable" },
    },
  ])(
    "keeps ramp actions even when the position cannot be projected ($name)",
    async ({ override }) => {
      const { sdk } = makePositionSdk();
      await expect(
        sdk.pendingUpdates({
          kind: "position",
          position: { ...position, ...override },
          updates: [{ eta: 10, updates: [ramp] }],
        }),
      ).resolves.toEqual([
        {
          eta: 10,
          updates: [
            {
              ...ramp,
              healthFactorFrom: position.healthFactor,
              healthFactorTo: null,
            },
          ],
        },
      ]);
    },
  );

  it("uses the calculator defaults when a market price is unavailable", async () => {
    const { sdk, market } = makePositionSdk();
    vi.spyOn(market.priceOracle, "mainPrice").mockImplementation(() => {
      throw new Error("Price unavailable");
    });

    await expect(
      sdk.pendingUpdates({ kind: "position", position, updates: groups }),
    ).resolves.toEqual([
      {
        eta: 10,
        updates: [ramp, secondRamp].map(action => ({
          ...action,
          healthFactorFrom: position.healthFactor,
          healthFactorTo: 0,
        })),
      },
    ]);
  });
});
