import { afterEach, expect, it, vi } from "vitest";
import type {
  CreditSuiteUpdate,
  PositionPendingUpdate,
} from "../../model/index.js";
import { GearboxSDK } from "../../sdk/GearboxSDK.js";

const creditManager = "0x1111111111111111111111111111111111111111";
const creditAccount = "0x2222222222222222222222222222222222222222";
const token: {
  chainId: number;
  address: typeof creditManager;
  symbol: string;
  name: string;
  decimals: number;
} = {
  chainId: 1,
  address: creditManager,
  symbol: "TKN",
  name: "Token",
  decimals: 18,
};
const rate = {
  functionName: "setRate",
  token,
  stateChange: { old: 100, new: 150 },
} as const;
const netApy = { old: { organicApy: 1250 }, new: { organicApy: 780 } };
const meta = {
  chains: [{ chainId: 1, status: "success", blockNumber: 1, timestamp: 10 }],
};
const healthFactor = { old: 12500, new: 10000 };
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
  const strategies = [
    { token, leverage: { old: 3, new: 3 }, netApy: { old: 1250, new: 780 } },
  ];
  const updates: CreditSuiteUpdate[] = [
    {
      eta: 10,
      strategies,
      updates: [{ ...rate, strategies }, pause],
    },
  ];
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ data: updates, meta }));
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
          stateChange: { old: 8500, new: 8000 },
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
    .mockResolvedValueOnce(Response.json({ data: updates, meta }));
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
    Response.json({
      meta,
      data: [
        {
          eta: 10,
          healthFactor: { old: "12500", new: 10000 },
          updates: [pause],
        },
      ],
    }),
  );
  await expect(
    makeSdk().pendingUpdates({ kind: "position", chainId: 1, creditAccount }),
  ).rejects.toThrow();
});
