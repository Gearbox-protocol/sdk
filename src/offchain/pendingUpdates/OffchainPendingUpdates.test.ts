import { afterEach, describe, expect, it, vi } from "vitest";
import { MultichainSDK } from "../../onchain/index.js";
import { GearboxSDK } from "../../sdk/GearboxSDK.js";
import { OffchainPendingUpdates } from "./OffchainPendingUpdates.js";

const pool = "0x1111111111111111111111111111111111111111";
const cm = "0x2222222222222222222222222222222222222222";
const token = {
  chainId: 1,
  address: pool,
  name: "Token",
  symbol: "TKN",
  decimals: 18,
};
const stateChange = { old: 100, new: 200 };
const amount = { token, valueUsd: null };
const limitChange = {
  old: { ...amount, value: "1000000000000000000" },
  new: { ...amount, value: "2250000000000000000" },
};
const decodedLimitChange = {
  old: { ...amount, value: 1_000_000_000_000_000_000n },
  new: { ...amount, value: 2_250_000_000_000_000_000n },
};
const curve = {
  points: [{ utilization: 0, supplyApy: 0, borrowApy: 150 }],
  borrowingLimitUtilization: null,
};
const meta = {
  chains: [{ chainId: 1, status: "success", blockNumber: 100, timestamp: 120 }],
};
const fees = {
  liquidationFee: 100,
  liquidationPremium: 200,
  liquidationFeeExpired: 3,
  liquidationPremiumExpired: 4,
};
const shared = [
  { functionName: "pause" },
  { functionName: "unpause" },
  {
    functionName: "updateInterestRateModel",
    stateChange: { old: curve, new: curve },
  },
  ...["setPriceFeed", "setReservePriceFeed"].map(functionName => ({
    functionName,
    token,
    stateChange: { old: null, new: cm },
  })),
];
const options = { baseUrl: "https://example.test/", chainIds: [1] };
afterEach(() => vi.restoreAllMocks());

function respond(body: unknown, status = 200) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(JSON.stringify(body), { status }));
}

describe("pending updates", () => {
  it("decodes every market action without changing API units", async () => {
    const data = [
      {
        eta: 123,
        affectedCreditSuites: [cm],
        updates: [
          ...shared,
          {
            functionName: "setRate",
            token,
            stateChange: { old: 0, new: 250 },
          },
          { functionName: "addToken", token, priceFeed: cm },
          { functionName: "createCreditSuite", name: "Strategy" },
          { functionName: "setTokenLimit", token, stateChange: limitChange },
          { functionName: "setTotalDebtLimit", stateChange: limitChange },
        ],
      },
    ];
    const fetch = respond({ meta, data });
    expect(
      await new OffchainPendingUpdates(options).list({
        kind: "pool",
        chainId: 1,
        pool,
      }),
    ).toEqual(
      data.map(group => ({
        ...group,
        updates: group.updates.map(action =>
          "stateChange" in action && action.stateChange === limitChange
            ? { ...action, stateChange: decodedLimitChange }
            : action,
        ),
      })),
    );
    const url = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/curators/transactions");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      chainId: "1",
      market: pool,
    });
  });

  it("reads a credit manager without market and decodes all its actions", async () => {
    const data = [
      {
        eta: 123,
        updates: [
          ...shared.map(action =>
            action.functionName === "pause" || action.functionName === "unpause"
              ? { ...action, target: "creditManager" }
              : action,
          ),
          {
            functionName: "setCreditManagerDebtLimit",
            stateChange: limitChange,
          },
          { functionName: "addCollateralToken", token, lt: 8000 },
          {
            functionName: "rampLiquidationThreshold",
            token,
            rampStart: 100,
            rampDuration: 3600,
            stateChange,
          },
          { functionName: "setFees", stateChange: { old: fees, new: fees } },
          { functionName: "allowToken", token },
          { functionName: "forbidToken", token },
        ],
      },
    ];
    const fetch = respond({ meta, data });
    expect(
      await new OffchainPendingUpdates(options).list({
        kind: "strategy",
        chainId: 1,
        creditManager: cm,
      }),
    ).toEqual(
      data.map(group => ({
        ...group,
        updates: group.updates.map(action =>
          "stateChange" in action && action.stateChange === limitChange
            ? { ...action, stateChange: decodedLimitChange }
            : action,
        ),
      })),
    );
    expect(
      Object.fromEntries(
        new URL(String(fetch.mock.calls[0]?.[0])).searchParams,
      ),
    ).toEqual({ chainId: "1", cm });
  });

  const rateModelUpdate = {
    functionName: "updateInterestRateModel",
    stateChange: { old: curve, new: curve },
  };

  it("decodes position projections from the backend envelope", async () => {
    const netApy = {
      old: { organicApy: 1250, totalApy: 1250 },
      new: { organicApy: -780, totalApy: -780 },
    };
    const fetch = respond({
      data: [
        {
          eta: 123,
          healthFactor: { old: 12500, new: 10300 },
          netApy,
          updates: [
            { ...rateModelUpdate, netApy },
            {
              functionName: "rampLiquidationThreshold",
              token,
              rampStart: 123,
              rampDuration: 3600,
              stateChange: { old: 8600, new: 8000 },
              healthFactor: null,
            },
            {
              functionName: "setExpirationDate",
              stateChange: {
                old: { expirable: true, expirationDate: null },
                new: { expirable: true, expirationDate: 456 },
              },
            },
          ],
        },
      ],
      meta,
    });
    const sdk = new GearboxSDK({
      mode: "offchain",
      networks: ["Mainnet"],
      offchain: { baseUrl: options.baseUrl },
    });

    expect(
      await sdk.pendingUpdates({
        kind: "position",
        chainId: 1,
        creditAccount: cm,
      }),
    ).toMatchObject([
      {
        eta: 123,
        healthFactor: { old: 12500, new: 10300 },
        netApy,
        updates: [
          { ...rateModelUpdate, netApy },
          { stateChange: { old: 8600, new: 8000 }, healthFactor: null },
          {
            functionName: "setExpirationDate",
            stateChange: { new: { expirationDate: 456 } },
          },
        ],
      },
    ]);
    expect(
      Object.fromEntries(
        new URL(String(fetch.mock.calls[0]?.[0])).searchParams,
      ),
    ).toEqual({ chainId: "1", creditAccount: cm });
  });

  it("decodes pool limits and quota rates from the backend envelope", async () => {
    respond({
      meta,
      data: [
        {
          eta: 123,
          affectedCreditSuites: [cm],
          updates: [
            { functionName: "setTokenLimit", token, stateChange: limitChange },
            { functionName: "setTotalDebtLimit", stateChange: limitChange },
            {
              functionName: "setRate",
              token,
              stateChange: { old: 100, new: 250 },
            },
          ],
        },
      ],
    });
    expect(
      await new OffchainPendingUpdates(options).list({
        kind: "pool",
        chainId: 1,
        pool,
      }),
    ).toMatchObject([
      {
        updates: [
          { stateChange: decodedLimitChange },
          { stateChange: decodedLimitChange },
          { stateChange: { old: 100, new: 250 } },
        ],
      },
    ]);
  });

  it("decodes credit manager fees, limits and strategy projections", async () => {
    const wireFee = {
      liquidationFee: 100,
      liquidationPremium: 200,
      liquidationFeeExpired: 50,
      liquidationPremiumExpired: 75,
    };
    const strategies = [
      { token, leverage: { old: 7, new: 6 }, netApy: { old: 1000, new: 950 } },
    ];
    respond({
      meta,
      data: [
        {
          eta: 123,
          strategies,
          updates: [
            {
              functionName: "setFees",
              stateChange: { old: wireFee, new: wireFee },
              strategies,
            },
            {
              functionName: "setCreditManagerDebtLimit",
              stateChange: limitChange,
            },
            { functionName: "addCollateralToken", token, lt: 8500 },
          ],
        },
      ],
    });
    const projections = [
      { leverage: { old: 7, new: 6 }, netApy: { old: 1000, new: 950 } },
    ];
    expect(
      await new OffchainPendingUpdates(options).list({
        kind: "strategy",
        chainId: 1,
        creditManager: cm,
      }),
    ).toMatchObject([
      {
        strategies: projections,
        updates: [
          {
            stateChange: {
              new: {
                liquidationFee: 100,
                liquidationPremium: 200,
                liquidationFeeExpired: 50,
                liquidationPremiumExpired: 75,
              },
            },
            strategies: projections,
          },
          { stateChange: decodedLimitChange },
          { lt: 8500 },
        ],
      },
    ]);
  });

  it.each([
    { chains: [{ chainId: 1, status: "error", error: "Backend unavailable" }] },
    {
      chains: [
        { chainId: 42161, status: "success", blockNumber: 100, timestamp: 120 },
      ],
    },
  ])(
    "rejects an empty envelope without success for the requested chain",
    async meta => {
      respond({ data: [], meta });

      await expect(
        new OffchainPendingUpdates(options).list({
          kind: "position",
          chainId: 1,
          creditAccount: cm,
        }),
      ).rejects.toThrow(/pending updates for chain 1/i);
    },
  );

  it("preserves an empty result", async () => {
    respond({ meta, data: [] });
    expect(
      await new OffchainPendingUpdates(options).list({
        kind: "pool",
        chainId: 1,
        pool,
      }),
    ).toEqual([]);
  });

  it.each([
    [500, { message: "failed" }],
    [200, { data: [] }],
    [200, []],
    [
      200,
      {
        meta,
        data: [
          {
            eta: 1,
            updates: [{ functionName: "unknown" }],
            affectedCreditSuites: [],
          },
        ],
      },
    ],
  ])("rejects HTTP/schema failure %s %j", async (status, body) => {
    respond(body, status);
    await expect(
      new OffchainPendingUpdates(options).list({
        kind: "pool",
        chainId: 1,
        pool,
      }),
    ).rejects.toThrow();
  });

  it("rejects an unconfigured chain without making a request", async () => {
    const fetch = respond({ meta, data: [] });
    await expect(
      new OffchainPendingUpdates(options).list({
        kind: "pool",
        chainId: 42161,
        pool,
      }),
    ).rejects.toThrow(/outside configured/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("exposes the SDK function in offchain mode", async () => {
    respond({ meta, data: [] });
    const sdk = new GearboxSDK({
      mode: "offchain",
      networks: ["Mainnet"],
      offchain: { baseUrl: options.baseUrl },
    });
    expect(
      await sdk.pendingUpdates({ kind: "pool", chainId: 1, pool }),
    ).toEqual([]);
  });
});

it("exposes pending updates in both mode without attaching onchain", async () => {
  const fetch = respond({ meta, data: [] });
  const onchain = new MultichainSDK({
    chains: { Mainnet: { rpcURLs: ["http://localhost:1"] } },
  });
  const sdk = new GearboxSDK({
    mode: "both",
    networks: ["Mainnet"],
    onchain,
    offchain: { baseUrl: options.baseUrl },
  });
  expect(await sdk.pendingUpdates({ kind: "pool", chainId: 1, pool })).toEqual(
    [],
  );
  expect(fetch).toHaveBeenCalledOnce();
  const chainOnly = new GearboxSDK({
    mode: "onchain",
    networks: ["Mainnet"],
    onchain,
  });
  expect(chainOnly.pendingUpdates).toBeUndefined();
});

it("rejects invalid JSON and transport failures", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response("not json"));
  const api = new OffchainPendingUpdates(options);
  await expect(api.list({ kind: "pool", chainId: 1, pool })).rejects.toThrow();
  fetch.mockRejectedValue(new TypeError("network unavailable"));
  await expect(api.list({ kind: "pool", chainId: 1, pool })).rejects.toThrow();
});
