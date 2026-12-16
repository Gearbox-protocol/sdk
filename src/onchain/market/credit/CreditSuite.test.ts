import {
  type Address,
  encodeAbiParameters,
  getAddress,
  type Hex,
  stringToHex,
} from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signatureDegenNFTStateParams } from "../../../abi/signatureDegenNFT.js";
import type { Curator, Token, UnderlyingToken } from "../../../model/index.js";
import {
  ChainContractsRegister,
  type Construct,
  type CreditSuiteState,
} from "../../base/index.js";
import { ADDRESS_0X0 } from "../../constants/index.js";
import type { OnchainSDK } from "../../OnchainSDK.js";
import type { MultiCall } from "../../types/index.js";
import { AddressMap } from "../../utils/index.js";
import { FacadeDegenNFT } from "../degen-nft/FacadeDegenNFT.js";
import {
  DEGEN_NFT_SIGNATURE,
  SignatureDegenNFT,
} from "../degen-nft/SignatureDegenNFT.js";
import { DEGEN_NFT_MIDAS } from "../rwa/midas/constants.js";
import { MidasDegenNFT } from "../rwa/midas/MidasDegenNFT.js";
import { CreditSuite } from "./CreditSuite.js";
import createCreditConfigurator from "./createCreditConfigurator.js";
import createCreditFacade from "./createCreditFacade.js";
import createCreditManager from "./createCreditManager.js";
import type {
  ICreditConfiguratorContract,
  ICreditFacadeContract,
  ICreditManagerContract,
  LiquidationFees,
} from "./types.js";

vi.mock("./createCreditConfigurator.js", () => ({ default: vi.fn() }));
vi.mock("./createCreditFacade.js", () => ({ default: vi.fn() }));
vi.mock("./createCreditManager.js", () => ({ default: vi.fn() }));

const WETH = getAddress("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2");
const CBETH = getAddress("0xBe9895146f7AF43049ca1c1AE358B0541Ea49704");
const UNKNOWN_ACCOUNT = getAddress(
  "0x0000000000000000000000000000000000000001",
);
// Hardcoded Mainnet override in `chains.ts`.
const OVERRIDE_ACCOUNT = getAddress(
  "0x56631dcb1ea548d2629e82e01375090ed1f81b7e",
);
const OVERRIDE_TARGET = getAddress(
  "0x1a711a5bc48b5c1352c1882fa65dc14b5b9e829d",
);

function token(address: Token["address"], symbol: string): Token {
  return {
    chainId: 1,
    address,
    symbol,
    name: symbol,
    decimals: 18,
  };
}

const UNDERLYING: UnderlyingToken = {
  ...token(WETH, "WETH"),
  wrappedAddress: null,
};

function suite(strategyTarget: Token["address"] | undefined): CreditSuite {
  const known = new Map([
    [CBETH, token(CBETH, "cbETH")],
    [OVERRIDE_TARGET, token(OVERRIDE_TARGET, "stETH")],
  ]);
  const s = {
    chainId: 1,
    strategy: strategyTarget ? { token: known.get(strategyTarget) } : undefined,
    underlyingToken: UNDERLYING,
    tokensMeta: {
      mustGetToken: (addr: Token["address"]) => {
        const t = known.get(getAddress(addr));
        if (!t) {
          throw new Error(`token ${addr} not found`);
        }
        return t;
      },
    },
  };
  return Object.assign(s, {
    accountTargetCollateral: CreditSuite.prototype.accountTargetCollateral,
    accountStrategyName: CreditSuite.prototype.accountStrategyName,
  }) as unknown as CreditSuite;
}

describe("CreditSuite.accountTargetCollateral", () => {
  it("falls back to the suite's strategy target", () => {
    expect(suite(CBETH).accountTargetCollateral(UNKNOWN_ACCOUNT)).toEqual(
      token(CBETH, "cbETH"),
    );
  });

  it("prefers a hardcoded per-account override", () => {
    expect(suite(CBETH).accountTargetCollateral(OVERRIDE_ACCOUNT)).toEqual(
      token(OVERRIDE_TARGET, "stETH"),
    );
  });

  it("is null when neither an override nor a suite target exists", () => {
    expect(
      suite(undefined).accountTargetCollateral(UNKNOWN_ACCOUNT),
    ).toBeNull();
  });
});

describe("CreditSuite.accountStrategyName", () => {
  it("joins the account target and the underlying", () => {
    expect(suite(CBETH).accountStrategyName(UNKNOWN_ACCOUNT)).toBe(
      "cbETH / WETH",
    );
  });

  it("is the underlying symbol when no target can be resolved", () => {
    expect(suite(undefined).accountStrategyName(UNKNOWN_ACCOUNT)).toBe("WETH");
  });
});

const CREDIT_MANAGER = getAddress("0x1000000000000000000000000000000000000001");
const CURATOR: Curator = {
  address: getAddress("0x2000000000000000000000000000000000000002"),
  name: "Chaos Labs",
  url: null,
};

interface MarketSuiteExtra {
  strategyName?: string;
}

/**
 * The three getters the market half is read off. `liquidationFees` is the pair
 * in effect right now — the suite resolves its own expiration behind it, so a
 * caller here cannot pick the wrong one.
 */
function marketSuite(
  fees: LiquidationFees,
  extra: MarketSuiteExtra = { strategyName: "wstETH / WETH" },
): CreditSuite {
  const s = {
    strategy:
      extra.strategyName === undefined
        ? undefined
        : { name: extra.strategyName },
    underlyingToken: UNDERLYING,
    creditManager: { address: CREDIT_MANAGER },
    market: { curator: CURATOR },
    liquidationFees: () => fees,
  };
  return Object.assign(s, {
    totalLiquidationDiscount: CreditSuite.prototype.totalLiquidationDiscount,
    creditOperationMarket: CreditSuite.prototype.creditOperationMarket,
  }) as unknown as CreditSuite;
}

describe("CreditSuite.totalLiquidationDiscount", () => {
  it("is the premium the liquidator keeps plus the protocol's fee", () => {
    // the manager reports the complement of a 3% premium; a 1.5% fee rides on
    // top of it, so a screen labels the pair 4.5%
    expect(
      marketSuite({
        liquidationDiscount: 9700,
        feeLiquidation: 150,
      }).totalLiquidationDiscount(),
    ).toBe(450);
  });

  it("follows the fees the suite reports, which is where expiration is resolved", () => {
    // an expired facade liquidates on harsher terms, and `liquidationFees`
    // hands those over without the caller asking
    expect(
      marketSuite({
        liquidationDiscount: 9600,
        feeLiquidation: 200,
      }).totalLiquidationDiscount(),
    ).toBe(600);
  });

  it("is not the manager's own figure", () => {
    const fees: LiquidationFees = {
      liquidationDiscount: 9700,
      feeLiquidation: 150,
    };
    expect(marketSuite(fees).totalLiquidationDiscount()).not.toBe(
      fees.liquidationDiscount,
    );
  });
});

describe("CreditSuite.creditOperationMarket", () => {
  it("names the market a result acts on, curator and discount included", () => {
    expect(
      marketSuite({
        liquidationDiscount: 9700,
        feeLiquidation: 150,
      }).creditOperationMarket(),
    ).toEqual({
      creditManager: CREDIT_MANAGER,
      name: "wstETH / WETH",
      underlyingToken: UNDERLYING,
      curator: CURATOR,
      liquidationDiscount: 450,
    });
  });

  it("falls back to the underlying symbol when the suite has no strategy", () => {
    expect(
      marketSuite(
        { liquidationDiscount: 9700, feeLiquidation: 150 },
        { strategyName: undefined },
      ).creditOperationMarket(),
    ).toMatchObject({
      name: "WETH",
      underlyingToken: UNDERLYING,
    });
  });
});

const CM = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as Address;

/**
 * `maxBorrowAmount` decides which limit a caller is told about, so each of its
 * terms has to be able to win and a tie has to keep the earlier one.
 *
 * The method is borrowed onto a plain object rather than run on a constructed
 * suite: it reads a handful of fields, and a real suite needs a loaded market
 * to exist.
 */
interface MaxBorrowOfArgs {
  availableLiquidity: bigint;
  maxDebt: bigint;
  multiplier: number;
  managerAvailable?: bigint;
  minDebt?: bigint;
}

function maxBorrowOf(args: MaxBorrowOfArgs) {
  const suite = {
    creditManager: { address: CM },
    creditFacade: {
      maxDebt: args.maxDebt,
      minDebt: args.minDebt ?? 0n,
      maxDebtPerBlockMultiplier: args.multiplier,
    },
    market: {
      toUnderlyingAmount: (value: bigint) => ({ value }),
      pool: {
        pool: {
          availableLiquidity: args.availableLiquidity,
          creditManagerDebtParams: {
            get: () =>
              args.managerAvailable === undefined
                ? undefined
                : { available: args.managerAvailable },
          },
        },
      },
    },
  } as unknown as CreditSuite;
  return CreditSuite.prototype.maxBorrowAmount.call(suite);
}

describe("CreditSuite.maxBorrowAmount", () => {
  it("reports the pool's available liquidity when it is the tightest", () => {
    expect(
      maxBorrowOf({
        availableLiquidity: 100n,
        maxDebt: 1000n,
        multiplier: 1,
        managerAvailable: 500n,
      }),
    ).toEqual({ amount: { value: 100n }, limit: "poolAvailableLiquidity" });
  });

  it("reports the facade's per-account maxDebt when it is the tightest", () => {
    expect(
      maxBorrowOf({
        availableLiquidity: 1000n,
        maxDebt: 50n,
        multiplier: 2,
        managerAvailable: 500n,
      }),
    ).toEqual({ amount: { value: 50n }, limit: "maxDebt" });
  });

  it("reports the manager's remaining allowance when it is the tightest", () => {
    expect(
      maxBorrowOf({
        availableLiquidity: 1000n,
        maxDebt: 1000n,
        multiplier: 1,
        managerAvailable: 7n,
      }),
    ).toEqual({ amount: { value: 7n }, limit: "managerDebtAvailable" });
  });

  it("keeps the earlier term when two limits tie", () => {
    expect(
      maxBorrowOf({
        availableLiquidity: 100n,
        maxDebt: 100n,
        multiplier: 1,
        managerAvailable: 100n,
      }),
    ).toEqual({ amount: { value: 100n }, limit: "poolAvailableLiquidity" });
  });

  it("omits the manager's allowance when the pool reports none for it", () => {
    expect(
      maxBorrowOf({ availableLiquidity: 1000n, maxDebt: 40n, multiplier: 1 }),
    ).toEqual({ amount: { value: 40n }, limit: "maxDebt" });
  });

  it("is zero when borrowing is switched off for the block", () => {
    expect(
      maxBorrowOf({
        availableLiquidity: 1000n,
        maxDebt: 1000n,
        multiplier: 0,
        managerAvailable: 1000n,
      }),
    ).toEqual({ amount: { value: 0n }, limit: "debtPerBlockLimit" });
  });

  it("is what the market lends, which the floor does not bound", () => {
    // An account that already exists has its debt over the floor, so a debt
    // increase the pool can cover is one `maxBorrowAmount` offers.
    expect(
      maxBorrowOf({
        availableLiquidity: 100n,
        maxDebt: 1000n,
        multiplier: 1,
        managerAvailable: 500n,
        minDebt: 1000n,
      }),
    ).toEqual({ amount: { value: 100n }, limit: "poolAvailableLiquidity" });
  });
});

const DEGEN = getAddress("0x1111111111111111111111111111111111111111");
const MIDAS_NFT = getAddress("0x4444444444444444444444444444444444444444");
const GATEWAY = getAddress("0x5555555555555555555555555555555555555555");
const SIGNER = getAddress("0x6666666666666666666666666666666666666666");
const GREENLISTED_ROLE: Hex = `0x${"77".repeat(32)}`;

function ok<T>(result: T): { status: "success"; result: T } {
  return { status: "success", result };
}

const load = vi.fn();

beforeEach(() => {
  load.mockReset();
});

function degenSuite(degenNFT: Address): CreditSuite {
  return gatedSuite(
    degenNFT === ADDRESS_0X0
      ? undefined
      : ({
          address: degenNFT,
          load: () => load(degenNFT),
          next: { address: WETH, load: () => load(WETH) },
        } as unknown as FacadeDegenNFT),
  );
}

function gatedSuite(gate: FacadeDegenNFT | undefined): CreditSuite {
  vi.mocked(createCreditFacade).mockReturnValue({
    degenNFT: gate,
  } as unknown as ICreditFacadeContract);
  vi.mocked(createCreditManager).mockReturnValue(
    {} as unknown as ICreditManagerContract,
  );
  vi.mocked(createCreditConfigurator).mockReturnValue(
    {} as unknown as ICreditConfiguratorContract,
  );
  const sdk = {
    client: {},
    marketRegister: {
      findByCreditManager: () => ({ rwaFactory: undefined }),
    },
  } as unknown as OnchainSDK;
  return new CreditSuite(sdk, {
    creditManager: { name: "TestCM", pool: ADDRESS_0X0 },
  } as unknown as CreditSuiteState);
}

describe("CreditSuite.degenNFT", () => {
  it("returns undefined without RPC when the facade has no degen NFT", async () => {
    await expect(degenSuite(ADDRESS_0X0).degenNFT()).resolves.toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  });

  it("retries an unresolved child and shares the resolved KYC gate", async () => {
    const signatureGate = Object.assign(
      Object.create(SignatureDegenNFT.prototype),
      { address: DEGEN, nextDegenNFT: WETH },
    );
    const kyc = { protocol: "midas" };
    load.mockResolvedValueOnce(signatureGate).mockResolvedValueOnce(undefined);
    const suite = degenSuite(DEGEN);
    await expect(suite.degenNFT()).resolves.toBeUndefined();
    load
      .mockClear()
      .mockResolvedValueOnce(signatureGate)
      .mockResolvedValueOnce(kyc);
    const lookup = suite.degenNFT();
    expect(suite.degenNFT()).toBe(lookup);
    await expect(lookup).resolves.toBe(kyc);
    await expect(suite.degenNFT()).resolves.toBe(kyc);
    expect(load.mock.calls).toEqual([[DEGEN], [WETH]]);
  });

  it("resolves a Midas NFT chained behind a signature gate", async () => {
    const multicall = vi
      .fn()
      .mockResolvedValueOnce([
        ok(stringToHex(DEGEN_NFT_SIGNATURE, { size: 32 })),
        ok(310n),
        ok(
          encodeAbiParameters(signatureDegenNFTStateParams, [
            SIGNER,
            SIGNER,
            1,
            MIDAS_NFT,
          ]),
        ),
      ])
      .mockResolvedValueOnce([
        ok(stringToHex(DEGEN_NFT_MIDAS, { size: 32 })),
        ok(311n),
        ok(
          encodeAbiParameters(
            [{ type: "address" }, { type: "address" }, { type: "bytes32" }],
            [GATEWAY, SIGNER, GREENLISTED_ROLE],
          ),
        ),
      ]);
    const register = new ChainContractsRegister({
      multicall,
    } as unknown as Construct["client"]);
    const suite = gatedSuite(new FacadeDegenNFT(register, DEGEN));

    const nft = await suite.degenNFT();

    expect(nft).toBeInstanceOf(MidasDegenNFT);
    expect(nft).toMatchObject({
      address: MIDAS_NFT,
      protocol: "midas",
      gateway: GATEWAY,
    });
    expect(multicall).toHaveBeenCalledTimes(2);
  });
});

describe("CreditSuite.openingCalls", () => {
  const A = getAddress("0x1111111111111111111111111111111111111111");
  const B = getAddress("0x2222222222222222222222222222222222222222");
  const CALL_A: MultiCall = { target: A, callData: "0xaaaa" };
  const CALL_B: MultiCall = { target: B, callData: "0xbbbb" };

  it("flattens adapter opening calls", async () => {
    const suite = {
      creditManager: {
        adapters: AddressMap.fromMappedArray(
          [
            { address: A, openingCalls: async () => [CALL_A] },
            { address: B, openingCalls: async () => [CALL_B] },
          ],
          a => a.address,
        ),
      },
    } as unknown as CreditSuite;

    expect(await CreditSuite.prototype.openingCalls.call(suite)).toEqual([
      CALL_A,
      CALL_B,
    ]);
  });
});
