import { afterEach, expect, it, vi } from "vitest";
import type {
  CreditSuiteUpdate,
  PositionPendingUpdate,
} from "../../model/index.js";
import { GearboxSDK } from "../../sdk/GearboxSDK.js";
import { rateCurveFromUpdate } from "./rateCurveFromUpdate.js";

const creditManager = "0x1111111111111111111111111111111111111111";
const creditAccount = "0x2222222222222222222222222222222222222222";
const token: {
  address: typeof creditManager;
  symbol: string;
  name: string;
  decimals: number;
} = {
  address: creditManager,
  symbol: "TKN",
  name: "Token",
  decimals: 18,
};
const rate = {
  functionName: "setRate",
  token,
  stateChange: { old: 1, new: 1.5 },
} as const;
const netApy = { old: 12.5, new: 7.8 };
const healthFactor = { old: 1.25, new: 1 };
const pause = { functionName: "pause", target: "market" } as const;

function makeSdk() {
  return new GearboxSDK({
    mode: "offchain",
    networks: ["Mainnet"],
    offchain: { baseUrl: "https://example.test" },
  });
}

afterEach(() => vi.restoreAllMocks());

it("reads a manager without market and preserves its strategy projections", async () => {
  const strategies = [{ token, leverage: { old: 3, new: 3 }, netApy }];
  const updates: CreditSuiteUpdate[] = [
    {
      eta: 10,
      strategies,
      updates: [{ ...rate, strategies }, pause],
    },
  ];
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json(updates));
  await expect(
    makeSdk().pendingUpdates({ kind: "strategy", chainId: 1, creditManager }),
  ).resolves.toEqual(updates);
  expect(fetch).toHaveBeenCalledOnce();
  expect(
    Object.fromEntries(new URL(String(fetch.mock.calls[0]?.[0])).searchParams),
  ).toEqual({ chainId: "1", cm: creditManager });
});

it("reads a credit account directly and keeps the group and action projections in API units", async () => {
  const updates: PositionPendingUpdate[] = [
    {
      eta: 10,
      netApy,
      healthFactor,
      updates: [
        { ...rate, netApy },
        {
          functionName: "rampLiquidationThreshold",
          token,
          rampStart: 10,
          rampDuration: 3600,
          stateChange: { old: 85, new: 80 },
          healthFactor,
        },
        pause,
      ],
    },
    {
      eta: 20,
      healthFactor: null,
      updates: [
        {
          functionName: "setPriceFeed",
          token,
          stateChange: { old: null, new: creditManager },
          healthFactor: null,
        },
      ],
    },
  ];
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json(updates));
  await expect(
    makeSdk().pendingUpdates({ kind: "position", chainId: 1, creditAccount }),
  ).resolves.toEqual(updates);
  expect(fetch).toHaveBeenCalledOnce();
  expect(
    Object.fromEntries(new URL(String(fetch.mock.calls[0]?.[0])).searchParams),
  ).toEqual({ chainId: "1", creditAccount });
});

it("rejects a malformed position projection instead of dropping it", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
    Response.json([
      { eta: 10, healthFactor: { old: "1.25", new: 1 }, updates: [pause] },
    ]),
  );
  await expect(
    makeSdk().pendingUpdates({ kind: "position", chainId: 1, creditAccount }),
  ).rejects.toThrow();
});

it("converts queued IRM percentages to chart points and includes both kinks", () => {
  const curve = rateCurveFromUpdate({
    U_1: 73.5,
    U_2: 92.25,
    R_base: 1,
    R_slope1: 4,
    R_slope2: 8,
    R_slope3: 25,
    isBorrowingMoreU2Forbidden: true,
  });
  expect(curve.borrowingLimitUtilization).toBe(9_225);
  expect(curve.points).toEqual(
    expect.arrayContaining([
      { utilization: 0, borrowApy: 100, supplyApy: 0 },
      { utilization: 7_350, borrowApy: 500, supplyApy: 368 },
      { utilization: 9_225, borrowApy: 1_300, supplyApy: 1_199 },
    ]),
  );
});
