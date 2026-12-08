import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  CreditSuiteUpdate,
  StrategyOpportunity,
  Token,
} from "../model/index.js";
import { GearboxSDK } from "./GearboxSDK.js";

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
