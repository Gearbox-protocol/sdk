import { readFileSync } from "node:fs";
import {
  type Address,
  custom,
  decodeFunctionData,
  encodeAbiParameters,
  getAddress,
  type Hex,
  stringToHex,
  zeroAddress,
} from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  openWithDataAbi,
  signatureDegenNFTStateParams,
} from "../../abi/signatureDegenNFT.js";
import type {
  Curator,
  SDKResult,
  TokenAmount,
  UnderlyingToken,
} from "../../model/index.js";
import { GearboxAPI } from "../../offchain/GearboxAPI.js";
import {
  CreditSuite,
  json_parse,
  OnchainSDK,
  type RawTx,
} from "../../onchain/index.js";
import type {
  BorrowResult,
  EmptyCreditAccountResult,
  LpResult,
  OpenStrategyResult,
  StrategyResult,
} from "../prepare/index.js";
import { ExecuteApi } from "./ExecuteApi.js";

const CHAIN_ID = 1;
const POOL = "0x1000000000000000000000000000000000000001" as Address;
const UNDERLYING = "0x2000000000000000000000000000000000000002" as Address;
const DIESEL = "0x3000000000000000000000000000000000000003" as Address;
const WALLET = "0xf0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0" as Address;
const CREDIT_MANAGER = "0x4000000000000000000000000000000000000004" as Address;
const CURATOR: Curator = {
  address: "0x5000000000000000000000000000000000000005" as Address,
  name: undefined,
  url: null,
};
const CREDIT_ACCOUNT = "0x5000000000000000000000000000000000000005" as Address;

const rawTx = (tag: string): RawTx => ({
  to: POOL,
  value: "0",
  signature: tag,
  callData: `0x${tag}`,
  contractMethod: { name: tag, inputs: [], payable: false },
  contractInputsValues: {},
});

const UNDERLYING_TOKEN: UnderlyingToken = {
  chainId: CHAIN_ID,
  address: UNDERLYING,
  symbol: "TKN",
  name: "Token",
  decimals: 18,
  wrappedAddress: null,
};

/** The block stamp every prepared result carries; inert to `buildTx`. */
const AT = { blockNumber: 1, timestamp: 0 } as const;

const DEPOSIT_META = { type: "classic", zapper: undefined } as const;
const WITHDRAW_META = { type: "classic", zapper: undefined } as const;
const CALL = { target: POOL, callData: "0xdead" as const };

/** What every LP state carries beside the trade; inert to `buildTx`. */
const LP_MARKET = { curator: CURATOR, netValue: amount(UNDERLYING, 0n) };

/** A priced amount of `address`, which is what the simulations report in. */
function amount(address: Address, value: bigint): TokenAmount {
  return {
    token: {
      chainId: CHAIN_ID,
      address,
      symbol: "TKN",
      name: "Token",
      decimals: 18,
    },
    value,
    valueUsd: null,
  };
}

function mockChain(overrides?: {
  addLiquidity?: unknown;
  account?: unknown;
  requirements?: unknown;
  gate?: Address;
  gateType?: string;
  facadeVersion?: number;
  rwaFactory?: object;
}) {
  const txs = {
    deposit: rawTx("deposit"),
    withdraw: rawTx("withdraw"),
    open: rawTx("open"),
    update: rawTx("multicall"),
  };
  const account = { creditAccount: CREDIT_ACCOUNT, tokens: [] };
  const sdk = {
    marketRegister: {
      findCreditManager: () => ({
        rwaFactory: overrides?.rwaFactory,
        assertSupportsInlineOpeningApproval:
          CreditSuite.prototype.assertSupportsInlineOpeningApproval,
        creditFacade: {
          address: POOL,
          version: overrides?.facadeVersion ?? 311,
          degenNFT:
            overrides?.gate && overrides.gate !== zeroAddress
              ? {
                  address: overrides.gate,
                  contractType: overrides.gateType,
                }
              : undefined,
        },
      }),
    },
    client: {
      readContract: vi.fn(
        async (_params: { functionName: string }): Promise<Hex> => zeroAddress,
      ),
    },
    pools: {
      getDepositMetadata: vi.fn(() => DEPOSIT_META),
      getWithdrawalMetadata: vi.fn(() => WITHDRAW_META),
      addLiquidity: vi.fn(() =>
        "addLiquidity" in (overrides ?? {})
          ? overrides?.addLiquidity
          : { tx: txs.deposit, calls: [CALL] },
      ),
      removeLiquidity: vi.fn(() => ({ tx: txs.withdraw, calls: [CALL] })),
    },
    accounts: {
      openCA: vi.fn(async () => txs.open),
      getCreditAccountData: vi.fn(async () =>
        "account" in (overrides ?? {}) ? overrides?.account : account,
      ),
      executeCaUpdate: vi.fn(async () => txs.update),
      getOpenAccountRequirements: vi.fn(async () =>
        "requirements" in (overrides ?? {})
          ? overrides?.requirements
          : undefined,
      ),
    },
  };
  const execute = new ExecuteApi(() => sdk as unknown as OnchainSDK);
  return { execute, sdk, txs, account };
}

describe("buildTx — pool", () => {
  const sim: SDKResult<LpResult> = {
    ok: true,
    data: {
      operations: [],
      state: {
        tokenIn: amount(UNDERLYING, 1_000n),
        tokenOut: amount(DIESEL, 990n),
        ...LP_MARKET,
      },
      calls: [],
      ...AT,
    },
  };

  it("deposit: metadata resolved inside, the tx is PoolService.addLiquidity's", async () => {
    const { execute, sdk, txs } = mockChain();

    const tx = await execute.buildTx({
      kind: "pool",
      chainId: CHAIN_ID,
      pool: POOL,
      wallet: WALLET,
      op: "deposit",
      sim,
    });

    expect(tx).toBe(txs.deposit);
    expect(sdk.pools.getDepositMetadata).toHaveBeenCalledWith(
      POOL,
      UNDERLYING,
      DIESEL,
    );
    expect(sdk.pools.addLiquidity).toHaveBeenCalledWith({
      pool: POOL,
      wallet: WALLET,
      collateral: {
        token: sim.data.state.tokenIn.token.address,
        balance: sim.data.state.tokenIn.value,
      },
      meta: DEPOSIT_META,
    });
  });

  it("withdraw: the tx is PoolService.removeLiquidity's on the underlying the sim priced", async () => {
    const { execute, sdk, txs } = mockChain();
    const withdrawSim: SDKResult<LpResult> = {
      ok: true,
      data: {
        operations: [],
        state: {
          tokenIn: amount(DIESEL, 500n),
          tokenOut: amount(UNDERLYING, 505n),
          ...LP_MARKET,
        },
        calls: [],
        ...AT,
      },
    };

    const tx = await execute.buildTx({
      kind: "pool",
      chainId: CHAIN_ID,
      pool: POOL,
      wallet: WALLET,
      op: "withdraw",
      sim: withdrawSim,
    });

    expect(tx).toBe(txs.withdraw);
    expect(sdk.pools.getWithdrawalMetadata).toHaveBeenCalledWith(
      POOL,
      DIESEL,
      UNDERLYING,
    );
    expect(sdk.pools.removeLiquidity).toHaveBeenCalledWith({
      pool: POOL,
      wallet: WALLET,
      amount: 505n,
      permit: undefined,
      meta: WITHDRAW_META,
      mode: "withdraw",
    });
  });

  it("redeem: the tx is PoolService.removeLiquidity's on the shares the sim priced", async () => {
    const { execute, sdk, txs } = mockChain();
    const redeemSim: SDKResult<LpResult> = {
      ok: true,
      data: {
        operations: [],
        state: {
          tokenIn: amount(DIESEL, 500n),
          tokenOut: amount(UNDERLYING, 505n),
          ...LP_MARKET,
        },
        calls: [],
        ...AT,
      },
    };

    const tx = await execute.buildTx({
      kind: "pool",
      chainId: CHAIN_ID,
      pool: POOL,
      wallet: WALLET,
      op: "redeem",
      sim: redeemSim,
    });

    expect(tx).toBe(txs.withdraw);
    expect(sdk.pools.removeLiquidity).toHaveBeenCalledWith({
      pool: POOL,
      wallet: WALLET,
      amount: 500n,
      permit: undefined,
      meta: WITHDRAW_META,
      mode: "redeem",
    });
  });

  it("an unknown route surfaces the SDK's own metadata error, no tx", async () => {
    const { execute, sdk } = mockChain();
    const boom = new Error("no deposit route");
    sdk.pools.getDepositMetadata.mockImplementation(() => {
      throw boom;
    });

    await expect(
      execute.buildTx({
        kind: "pool",
        chainId: CHAIN_ID,
        pool: POOL,
        wallet: WALLET,
        op: "deposit",
        sim,
      }),
    ).rejects.toBe(boom);
    expect(sdk.pools.addLiquidity).not.toHaveBeenCalled();
  });

  it("a pool that takes no deposit transaction (RWA on-demand) throws instead of returning nothing", async () => {
    const { execute } = mockChain({ addLiquidity: undefined });

    await expect(
      execute.buildTx({
        kind: "pool",
        chainId: CHAIN_ID,
        pool: POOL,
        wallet: WALLET,
        op: "deposit",
        sim,
      }),
    ).rejects.toThrow(/takes no deposit transaction/);
  });
});

describe("buildTx — open", () => {
  const state = {
    creditManager: CREDIT_MANAGER,
    name: "Test CM",
    underlyingToken: UNDERLYING_TOKEN,
    totalDebt: amount(UNDERLYING, 2_000n),
    netValue: amount(UNDERLYING, 1_000n),
    totalValue: amount(UNDERLYING, 3_000n),
    leverage: 3,
    safeHealthFactor: 0,
    priceImpact: undefined,
    averageAssets: [],
    minAssets: [],
    averageQuota: [{ token: DIESEL, balance: 3_000n }],
    minQuota: [{ token: DIESEL, balance: 2_900n }],
    calls: [CALL],
    healthFactor: 0,
    borrowRate: { total: 0, totalOnDebt: 0, base: 0, quotas: [] },
    timeToLiquidation: null,
    liquidationPrice: null,
    currentPrice: null,
    curator: CURATOR,
    liquidationDiscount: 0,
  };
  const sim: SDKResult<OpenStrategyResult> = {
    ok: true,
    data: { state, ...AT },
  };
  const collateral = [{ token: UNDERLYING, balance: 1_000n }];

  it("hands the state's debt, path and quotas to openCA, with the wallet's collateral", async () => {
    const { execute, sdk, txs } = mockChain();

    const tx = await execute.buildTx({
      kind: "open",
      chainId: CHAIN_ID,
      creditManager: CREDIT_MANAGER,
      wallet: WALLET,
      sim,
      collateral,
      ethAmount: 0n,
    });

    expect(tx).toBe(txs.open);
    expect(sdk.accounts.openCA).toHaveBeenCalledWith({
      creditManager: CREDIT_MANAGER,
      to: WALLET,
      collateral,
      ethAmount: 0n,
      debt: state.totalDebt.value,
      calls: state.calls,
      averageQuota: state.averageQuota,
      minQuota: state.minQuota,
      permits: {},
      referralCode: 0n,
    });
  });

  it("throws on a refused preparation", async () => {
    const { execute, sdk } = mockChain();

    await expect(
      execute.buildTx({
        kind: "open",
        chainId: CHAIN_ID,
        creditManager: CREDIT_MANAGER,
        wallet: WALLET,
        sim: { ok: false, error: { code: "debtOutOfRange" } } as never,
        collateral,
        ethAmount: 0n,
      }),
    ).rejects.toThrow(/failed open preparation/);
    expect(sdk.accounts.openCA).not.toHaveBeenCalled();
  });

  it("attaches RWA requirements and the caller's cached signatures when a target token is named", async () => {
    const requirements = {
      protocol: "securitize" as const,
      tokensToRegister: [DIESEL],
      securitizeTokensToRegister: [] as Address[],
      requiredSignatures: [],
      factory: CREDIT_MANAGER,
    };
    const { execute, sdk } = mockChain({ requirements });
    const signature = {
      token: DIESEL,
      signature: { deadline: 1n, signature: "0xsign" as const },
    };

    await execute.buildTx({
      kind: "open",
      chainId: CHAIN_ID,
      creditManager: CREDIT_MANAGER,
      wallet: WALLET,
      sim,
      collateral,
      ethAmount: 0n,
      targetToken: DIESEL,
      signaturesToCache: [signature],
    });

    expect(sdk.accounts.getOpenAccountRequirements).toHaveBeenCalledWith(
      WALLET,
      CREDIT_MANAGER,
      { tokenOutAddress: DIESEL },
    );
    expect(sdk.accounts.openCA).toHaveBeenCalledWith(
      expect.objectContaining({
        rwaOptions: {
          protocol: "securitize",
          tokensToRegister: [DIESEL],
          signaturesToCache: [signature],
        },
      }),
    );
  });

  it("passes no rwaOptions when Midas requirements come back", async () => {
    const { execute, sdk } = mockChain({
      requirements: {
        protocol: "midas",
        token: DIESEL,
        greenlisted: false,
      },
    });

    await execute.buildTx({
      kind: "open",
      chainId: CHAIN_ID,
      creditManager: CREDIT_MANAGER,
      wallet: WALLET,
      sim,
      collateral,
      ethAmount: 0n,
      targetToken: DIESEL,
    });

    expect(sdk.accounts.openCA).toHaveBeenCalledWith(
      expect.objectContaining({ rwaOptions: undefined }),
    );
  });

  it("asks for requirements but passes no rwaOptions when the market is not RWA-gated", async () => {
    const { execute, sdk } = mockChain();

    await execute.buildTx({
      kind: "open",
      chainId: CHAIN_ID,
      creditManager: CREDIT_MANAGER,
      wallet: WALLET,
      sim,
      collateral,
      ethAmount: 0n,
      targetToken: DIESEL,
    });

    expect(sdk.accounts.getOpenAccountRequirements).toHaveBeenCalled();
    expect(sdk.accounts.openCA).toHaveBeenCalledWith(
      expect.objectContaining({ rwaOptions: undefined }),
    );
  });

  it("skips the requirements call without a target token", async () => {
    const { execute, sdk } = mockChain();

    await execute.buildTx({
      kind: "open",
      chainId: CHAIN_ID,
      creditManager: CREDIT_MANAGER,
      wallet: WALLET,
      sim,
      collateral,
      ethAmount: 0n,
    });

    expect(sdk.accounts.getOpenAccountRequirements).not.toHaveBeenCalled();
  });
});

describe("buildTx — borrow", () => {
  const state = {
    creditManager: CREDIT_MANAGER,
    name: "Test CM",
    underlyingToken: UNDERLYING_TOKEN,
    curator: CURATOR,
    liquidationDiscount: 0,
    totalValue: amount(UNDERLYING, 3_000n),
    totalDebt: amount(UNDERLYING, 2_000n),
    netValue: amount(UNDERLYING, 1_000n),
    assets: [amount(DIESEL, 3_000n)],
    quotas: [],
    leverage: 3,
    healthFactor: 0,
    safeHealthFactor: 0,
    borrowRate: { total: 0, totalOnDebt: 0, base: 0, quotas: [] },
    timeToLiquidation: null,
    liquidationPrice: null,
    currentPrice: null,
    priceImpact: undefined,
    executionCost: undefined,
    collateral: amount(DIESEL, 3_000n),
    borrowed: amount(UNDERLYING, 2_000n),
    minBorrowed: amount(UNDERLYING, 2_000n),
    slippage: 0,
    quotaIncrease: [{ token: DIESEL, balance: 3_000n }],
    calls: [CALL],
  };
  const sim: SDKResult<BorrowResult> = { ok: true, data: { state, ...AT } };

  it("opens on the state's collateral and names the payout as the token to withdraw", async () => {
    const { execute, sdk, txs } = mockChain();

    const tx = await execute.buildTx({
      kind: "borrow",
      chainId: CHAIN_ID,
      creditManager: CREDIT_MANAGER,
      wallet: WALLET,
      sim,
      ethAmount: 0n,
    });

    expect(tx).toBe(txs.open);
    expect(sdk.accounts.openCA).toHaveBeenCalledWith({
      creditManager: CREDIT_MANAGER,
      to: WALLET,
      collateral: [{ token: DIESEL, balance: 3_000n }],
      ethAmount: 0n,
      debt: 2_000n,
      calls: state.calls,
      withdrawToken: UNDERLYING,
      averageQuota: state.quotaIncrease,
      minQuota: state.quotaIncrease,
      permits: {},
      referralCode: 0n,
    });
  });

  it("resolves RWA requirements against the collateral, which is what the account keeps", async () => {
    const { execute, sdk } = mockChain();

    await execute.buildTx({
      kind: "borrow",
      chainId: CHAIN_ID,
      creditManager: CREDIT_MANAGER,
      wallet: WALLET,
      sim,
      ethAmount: 0n,
    });

    expect(sdk.accounts.getOpenAccountRequirements).toHaveBeenCalledWith(
      WALLET,
      CREDIT_MANAGER,
      { tokenOutAddress: DIESEL },
    );
  });

  it("throws on a refused preparation", async () => {
    const { execute, sdk } = mockChain();

    await expect(
      execute.buildTx({
        kind: "borrow",
        chainId: CHAIN_ID,
        creditManager: CREDIT_MANAGER,
        wallet: WALLET,
        sim: { ok: false, error: { code: "debtOutOfRange" } } as never,
        ethAmount: 0n,
      }),
    ).rejects.toThrow(/failed borrow preparation/);
    expect(sdk.accounts.openCA).not.toHaveBeenCalled();
  });

  it("builds the loan against the account the preparation reused", async () => {
    const { execute, sdk } = mockChain();

    await execute.buildTx({
      kind: "borrow",
      chainId: CHAIN_ID,
      creditManager: CREDIT_MANAGER,
      wallet: WALLET,
      sim: {
        ok: true,
        data: { state: { ...state, creditAccount: CREDIT_ACCOUNT }, ...AT },
      },
      ethAmount: 0n,
    });

    expect(sdk.client.readContract).not.toHaveBeenCalled();
    expect(sdk.accounts.openCA).toHaveBeenCalledWith(
      expect.objectContaining({ reopenCreditAccount: CREDIT_ACCOUNT }),
    );
  });
});

describe("buildTx — openEmpty", () => {
  const sim: SDKResult<EmptyCreditAccountResult> = { ok: true, data: AT };

  const openingRequest = {
    kind: "openEmpty",
    chainId: CHAIN_ID,
    creditManager: CREDIT_MANAGER,
    wallet: WALLET,
    sim,
  } as const;
  function gatedChain() {
    return mockChain({
      gate: POOL,
      gateType: "DEGEN_NFT::SIGNATURE",
    });
  }
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["no gate", zeroAddress],
    ["a non-signature NFT", POOL],
  ] as const)(
    "builds without a signer when the facade has %s",
    async (_label, gate) => {
      const { sdk, txs } = mockChain({
        gate,
        gateType: gate === zeroAddress ? undefined : "DEGEN_NFT::MIDAS",
      });
      const signer = new GearboxAPI({
        chainIds: [CHAIN_ID],
        openingSignerUrl: null,
      }).opportunities;
      const signing = vi.spyOn(signer, "requestOpeningData");
      const execute = new ExecuteApi(
        () => sdk as unknown as OnchainSDK,
        signer,
      );
      await expect(execute.buildTx(openingRequest)).resolves.toBe(txs.open);
      expect(signing).not.toHaveBeenCalled();
      expect(sdk.client.readContract).not.toHaveBeenCalled();
      expect(sdk.accounts.openCA).toHaveBeenCalledWith(
        expect.not.objectContaining({ degenNFTData: expect.anything() }),
      );
    },
  );

  it.each([{ facadeVersion: 310 }, { rwaFactory: {} }])(
    "rejects an unsupported inline opening before requesting a signature",
    async overrides => {
      const { execute } = mockChain({
        gate: POOL,
        gateType: "DEGEN_NFT::SIGNATURE",
        ...overrides,
      });
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("unexpected signer request"));
      await expect(execute.buildTx(openingRequest)).rejects.toThrow(
        "Inline opening signatures",
      );
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["default", "legacy", ["contractType"]],
    ["configured", "warm", []],
    ["default", "chain-level metadata", []],
  ] as const)(
    "forwards the opaque payload from the %s signer with a %s snapshot",
    async (mode, snapshotKind, expectedReads) => {
      const sdk = new OnchainSDK("Mainnet", {
        transport: custom({
          request: async () => {
            throw new Error("Unexpected RPC read");
          },
        }),
      });
      const snapshot = json_parse(
        readFileSync(
          new URL(
            "../../onchain/preview/__fixtures__/Mainnet-25452438-open-credit-account.json",
            import.meta.url,
          ),
          "utf8",
        ),
      );
      const suite = snapshot.markets[0].creditManagers[0];
      suite.creditFacade.baseParams.version = 311n;
      const creditManager = suite.creditManager.baseParams.addr;
      const gateType = stringToHex("DEGEN_NFT::SIGNATURE", { size: 32 });
      suite.creditFacade.degenNFT = POOL;
      if (snapshotKind !== "legacy") {
        const chain = [
          {
            addr: POOL,
            version: 310n,
            contractType: gateType,
            serializedParams: encodeAbiParameters(
              signatureDegenNFTStateParams,
              [POOL, CREDIT_MANAGER, 1, zeroAddress],
            ),
          },
        ];
        if (snapshotKind === "warm") suite.creditFacade.degenNFTChain = chain;
        else snapshot.degenNFTs = chain;
      }
      sdk.hydrate(snapshot);
      const runtimeGate =
        sdk.marketRegister.findCreditManager(creditManager).creditFacade
          .degenNFT;
      expect(runtimeGate?.address).toBe(POOL);
      if (snapshotKind !== "legacy") {
        expect(runtimeGate?.contract?.contractType).toBe(
          "DEGEN_NFT::SIGNATURE",
        );
        const saved = sdk.state;
        expect(saved.degenNFTs).toBeUndefined();
        expect(
          saved.markets[0].creditManagers[0].creditFacade.degenNFTChain,
        ).toEqual(runtimeGate?.state);
      }
      const reads = vi.spyOn(sdk.client, "readContract");
      if (snapshotKind === "legacy") reads.mockResolvedValueOnce(gateType);
      const customUrl = "https://example.test/prod/opening-signatures";
      const signer =
        mode === "configured"
          ? new GearboxAPI({ chainIds: [1], openingSignerUrl: customUrl })
              .opportunities
          : undefined;
      const execute = new ExecuteApi(() => sdk, signer);
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(Response.json({ degenNFTData: "0xBeEf" }));
      const tx = await execute.buildTx({ ...openingRequest, creditManager });
      expect(reads.mock.calls.map(([p]) => p.functionName)).toEqual(
        expectedReads,
      );
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(fetch).toHaveBeenCalledWith(
        mode === "configured"
          ? customUrl
          : "https://signer.gearbox.finance/opening-signatures",
        expect.objectContaining({ method: "POST" }),
      );
      expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({
        chainId: 1,
        creditManager: getAddress(creditManager),
        accountOwner: getAddress(WALLET),
      });
      const { args } = decodeFunctionData({
        abi: openWithDataAbi,
        data: tx.callData,
      });
      expect(tx.to.toLowerCase()).toBe(
        suite.creditFacade.baseParams.addr.toLowerCase(),
      );
      expect(args[3].toLowerCase()).toBe("0xbeef");
    },
  );

  it.each([
    [451, "opening-denied", "denied"],
    [429, "daily-opening-limit", "marketPaused"],
    [409, "recent-inflow", "securityCheck"],
    [500, "internal-error", "generic"],
  ] as const)(
    "propagates %s signer failures during build",
    async (status, type, kind) => {
      const { sdk, execute } = gatedChain();
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json(
          { type, requestId: "signer-id" },
          { status, headers: { "Retry-After": "120" } },
        ),
      );
      await expect(execute.buildTx(openingRequest)).rejects.toMatchObject({
        kind,
        status,
        problemType: type,
        requestId: "signer-id",
        retryAfterSeconds: 120,
      });
      expect(sdk.accounts.openCA).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, null, "", "0x", "0xf", "0xgg", 123])(
    "rejects malformed degenNFTData %s",
    async degenNFTData => {
      const { sdk, execute } = gatedChain();
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json({ degenNFTData }),
      );
      await expect(execute.buildTx(openingRequest)).rejects.toMatchObject({
        kind: "generic",
        name: "OffchainValidationError",
      });
      expect(sdk.accounts.openCA).not.toHaveBeenCalled();
    },
  );
  it("passes explicitly supplied approvals directly to openCA", async () => {
    const { sdk, execute } = mockChain();
    const approval = { chainId: CHAIN_ID, degenNFT: POOL, signatures: [] };
    await execute.buildTx({ ...openingRequest, openingApproval: approval });
    expect(sdk.client.readContract).not.toHaveBeenCalled();
    expect(sdk.accounts.openCA).toHaveBeenCalledWith(
      expect.objectContaining({ openingApproval: approval }),
    );
  });

  it("opens on nothing: no collateral, no debt, no path, no quota", async () => {
    const { execute, sdk, txs } = mockChain();

    const tx = await execute.buildTx({
      kind: "openEmpty",
      chainId: CHAIN_ID,
      creditManager: CREDIT_MANAGER,
      wallet: WALLET,
      sim,
    });

    expect(tx).toBe(txs.open);
    expect(sdk.accounts.openCA).toHaveBeenCalledWith({
      creditManager: CREDIT_MANAGER,
      to: WALLET,
      collateral: [],
      ethAmount: 0n,
      debt: 0n,
      calls: [],
      averageQuota: [],
      minQuota: [],
      permits: {},
      referralCode: 0n,
    });
    // the account holds no token, so an RWA market has none to gate on
    expect(sdk.accounts.getOpenAccountRequirements).not.toHaveBeenCalled();
  });

  it("throws on a refused preparation", async () => {
    const { execute, sdk } = mockChain();

    await expect(
      execute.buildTx({
        kind: "openEmpty",
        chainId: CHAIN_ID,
        creditManager: CREDIT_MANAGER,
        wallet: WALLET,
        sim: { ok: false, error: { code: "creditManagerPaused" } } as never,
      }),
    ).rejects.toThrow(/failed openEmpty preparation/);
    expect(sdk.accounts.openCA).not.toHaveBeenCalled();
  });
});

describe("buildTx — account", () => {
  const sim: SDKResult<StrategyResult> = {
    ok: true,
    data: {
      operations: [],
      state: {
        creditManager: CREDIT_MANAGER,
        name: "Test CM",
        underlyingToken: UNDERLYING_TOKEN,
        curator: CURATOR,
        liquidationDiscount: 0,
        currentPrice: null,
        totalValue: amount(UNDERLYING, 3_000n),
        totalDebt: amount(UNDERLYING, 2_000n),
        netValue: amount(UNDERLYING, 1_000n),
        leverage: 2,
        assets: [],
        quotas: [],
        priceImpact: undefined,
        executionCost: undefined,
        healthFactor: 0,
        safeHealthFactor: 0,
        borrowRate: { total: 0, totalOnDebt: 0, base: 0, quotas: [] },
        timeToLiquidation: null,
        liquidationPrice: null,
      },
      calls: [CALL, { target: POOL, callData: "0xbeef" }],
      ...AT,
    },
  };

  it("submits the simulation's own multicall through executeCaUpdate on the re-read account", async () => {
    const { execute, sdk, txs, account } = mockChain();

    const tx = await execute.buildTx({
      kind: "account",
      chainId: CHAIN_ID,
      creditAccount: CREDIT_ACCOUNT,
      wallet: WALLET,
      sim,
    });

    expect(tx).toBe(txs.update);
    expect(sdk.accounts.getCreditAccountData).toHaveBeenCalledWith(
      CREDIT_ACCOUNT,
    );
    expect(sdk.accounts.executeCaUpdate).toHaveBeenCalledWith(
      account,
      sim.data.calls,
      { ethAmount: 0n },
    );
  });

  it("attaches the native value the collateral step recorded", async () => {
    const { execute, sdk, account } = mockChain();

    await execute.buildTx({
      kind: "account",
      chainId: CHAIN_ID,
      creditAccount: CREDIT_ACCOUNT,
      wallet: WALLET,
      sim: {
        ...sim,
        data: {
          ...sim.data,
          operations: [
            {
              type: "addCollateral",
              token: POOL,
              amount: 1_000n,
              value: 1_000n,
              calls: [CALL],
            },
          ],
        },
      },
    });

    expect(sdk.accounts.executeCaUpdate).toHaveBeenCalledWith(
      account,
      sim.data.calls,
      { ethAmount: 1_000n },
    );
  });

  it("sends a quota-only preparation with no native value", async () => {
    const { execute, sdk, account } = mockChain();

    await execute.buildTx({
      kind: "account",
      chainId: CHAIN_ID,
      creditAccount: CREDIT_ACCOUNT,
      wallet: WALLET,
      sim: {
        ...sim,
        data: {
          ...sim.data,
          operations: [
            {
              type: "changeQuota",
              desiredQuota: {},
              quotaIncrease: [{ token: POOL, balance: 10_000n }],
              quotaDecrease: [],
              calls: [CALL],
            },
          ],
        },
      },
    });

    expect(sdk.accounts.executeCaUpdate).toHaveBeenCalledWith(
      account,
      sim.data.calls,
      { ethAmount: 0n },
    );
  });

  it("throws when the account is gone", async () => {
    const { execute } = mockChain({ account: undefined });

    await expect(
      execute.buildTx({
        kind: "account",
        chainId: CHAIN_ID,
        creditAccount: CREDIT_ACCOUNT,
        wallet: WALLET,
        sim,
      }),
    ).rejects.toThrow(/credit account not found/);
  });

  it("throws on a refused preparation", async () => {
    const { execute, sdk } = mockChain();

    await expect(
      execute.buildTx({
        kind: "account",
        chainId: CHAIN_ID,
        creditAccount: CREDIT_ACCOUNT,
        wallet: WALLET,
        sim: { ok: false, error: { code: "debtOutOfRange" } } as never,
      }),
    ).rejects.toThrow(/failed account preparation/);
    expect(sdk.accounts.executeCaUpdate).not.toHaveBeenCalled();
  });
});
