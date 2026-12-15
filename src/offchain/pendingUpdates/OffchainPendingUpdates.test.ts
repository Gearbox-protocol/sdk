import { afterEach, describe, expect, it, vi } from "vitest";
import { MultichainSDK } from "../../onchain/index.js";
import { GearboxSDK } from "../../sdk/GearboxSDK.js";
import { OffchainPendingUpdates } from "./OffchainPendingUpdates.js";

const pool = "0x1111111111111111111111111111111111111111";
const cm = "0x2222222222222222222222222222222222222222";
const token = { address: pool, name: "Token", symbol: "TKN", decimals: 18 };
const stateChange = { old: 1, new: 2 };
const irm = {
  U_1: 1,
  U_2: 2,
  R_base: 3,
  R_slope1: 4,
  R_slope2: 5,
  R_slope3: 6,
  isBorrowingMoreU2Forbidden: false,
};
const fees = {
  feeLiquidation: 1,
  liquidationPremium: 2,
  feeLiquidationExpired: 3,
  liquidationPremiumExpired: 4,
};
const shared = [
  { functionName: "pause" },
  { functionName: "unpause" },
  {
    functionName: "updateInterestRateModel",
    stateChange: { old: irm, new: irm },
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
            stateChange: { old: null, new: 2.5 },
          },
          { functionName: "addToken", token, priceFeed: cm },
          { functionName: "createCreditSuite", name: "Strategy" },
          { functionName: "setTokenLimit", token, stateChange },
          { functionName: "setTotalDebtLimit", stateChange },
        ],
      },
    ];
    const fetch = respond(data);
    expect(
      await new OffchainPendingUpdates(options).list({
        kind: "pool",
        chainId: 1,
        pool,
      }),
    ).toEqual(data);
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
          { functionName: "setCreditManagerDebtLimit", stateChange },
          { functionName: "addCollateralToken", token, lt: 80 },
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
    const fetch = respond(data);
    expect(
      await new OffchainPendingUpdates(options).list({
        kind: "strategy",
        chainId: 1,
        creditManager: cm,
      }),
    ).toEqual(data);
    expect(
      Object.fromEntries(
        new URL(String(fetch.mock.calls[0]?.[0])).searchParams,
      ),
    ).toEqual({ chainId: "1", cm });
  });

  it("reads position updates from the backend response envelope", async () => {
    const data = [{ eta: 123, updates: [] }];
    const fetch = respond({
      data,
      meta: {
        chains: [
          { chainId: 1, status: "success", blockNumber: 100, timestamp: 120 },
        ],
      },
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
    ).toEqual(data);
    expect(
      Object.fromEntries(
        new URL(String(fetch.mock.calls[0]?.[0])).searchParams,
      ),
    ).toEqual({ chainId: "1", creditAccount: cm });
  });

  it("preserves an empty result", async () => {
    respond([]);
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
    [
      200,
      [
        {
          eta: 1,
          updates: [{ functionName: "unknown" }],
          affectedCreditSuites: [],
        },
      ],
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
    const fetch = respond([]);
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
    respond([]);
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
  const fetch = respond([]);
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
