import { type Address, decodeFunctionData, encodeFunctionData } from "viem";
import type {
  PreviewOperationInput,
  RWAOperationArgs,
  SecuritizeRegisterMessage,
} from "../../model/index.js";
import { RWA_FACTORY_SECURITIZE } from "../../model/index.js";
import type { OffchainOpportunities } from "../../offchain/opportunities/OffchainOpportunities.js";
import { requestOpeningData } from "../../offchain/opportunities/openingApproval.js";
import { signatureOpeningGate } from "../../onchain/accounts/openingApproval.js";
import type {
  AccountCalculatorOperation,
  OnchainSDK,
  OpenCAProps,
  RawTx,
} from "../../onchain/index.js";
import {
  AddressMap,
  isRWAFactory,
  SecuritizeRWAFactory,
} from "../../onchain/index.js";
import type { ChainOf } from "../prepare/index.js";
import type {
  AccountPrepareRequest,
  BorrowPrepareRequest,
  IOpportunitiesExecute,
  OpenEmptyPrepareRequest,
  OpenPrepareRequest,
  PoolPrepareRequest,
  PrepareRequest,
} from "./types.js";

type OpeningSigner =
  | Pick<OffchainOpportunities, "requestOpeningData">
  | Pick<OffchainOpportunities, "requestOpeningApproval">;
type OpeningArgs = Pick<OpenCAProps, "openingApproval" | "degenNFTData">;

/**
 * {@inheritDoc IOpportunitiesExecute}
 **/
export class ExecuteApi implements IOpportunitiesExecute {
  readonly #chainOf: ChainOf;

  readonly #signer: OpeningSigner;

  constructor(
    chainOf: ChainOf,
    signer: OpeningSigner = {
      requestOpeningData,
    },
  ) {
    this.#signer = signer;
    this.#chainOf = chainOf;
  }

  /** {@inheritDoc IOpportunitiesExecute.withSecuritizeSignatures} */
  public withSecuritizeSignatures({
    tx,
    signatures,
  }: {
    tx: PreviewOperationInput;
    signatures: readonly SecuritizeRegisterMessage[];
  }): PreviewOperationInput {
    const factory = this.#chainOf(tx.chainId).getContract(tx.to);
    if (
      !(factory instanceof SecuritizeRWAFactory) ||
      !isRWAFactory(factory, RWA_FACTORY_SECURITIZE)
    ) {
      throw new Error(
        `transaction target ${tx.to} is not a Securitize RWA factory`,
      );
    }
    const decoded = decodeFunctionData({ abi: factory.abi, data: tx.calldata });
    if (
      decoded.functionName !== "openCreditAccount" &&
      decoded.functionName !== "multicall"
    ) {
      throw new Error(
        `expected openCreditAccount or multicall on SecuritizeRWAFactory ${tx.to}, got ${decoded.functionName}`,
      );
    }
    const [target, calls, tokensToRegister, existing] = decoded.args;
    const byToken = new AddressMap<SecuritizeRegisterMessage>();
    for (const message of [...existing, ...signatures]) {
      byToken.upsert(message.token, message);
    }
    const signaturesToCache = tokensToRegister.map(
      token =>
        byToken.get(token) ?? {
          token,
          signature: { deadline: 0n, signature: "0x" as const },
        },
    );
    const calldata = encodeFunctionData({
      abi: factory.abi,
      functionName: decoded.functionName,
      args: [target, calls, tokensToRegister, signaturesToCache],
    });
    return { ...tx, calldata };
  }

  /**
   * {@inheritDoc IOpportunitiesExecute.buildTx}
   **/
  public async buildTx(request: PrepareRequest): Promise<RawTx> {
    if (!request.sim.ok) {
      // the types rule this out; a caller that skipped them still gets no
      // transaction out of a `prepare` result that failed
      throw new Error(
        `cannot build a transaction from a failed ${request.kind} preparation`,
      );
    }
    const sdk = this.#chainOf(request.chainId);
    if (request.kind === "pool") return poolTx(sdk, request);
    if (request.kind === "account") return accountTx(sdk, request);
    const opening = await this.#openingArgs(sdk, request);
    switch (request.kind) {
      case "open":
        return openTx(sdk, request, opening);
      case "openEmpty":
        return openEmptyTx(sdk, request, opening);
      case "borrow":
        return borrowTx(sdk, request, opening);
    }
  }
  async #openingArgs(
    sdk: OnchainSDK,
    request:
      | OpenPrepareRequest
      | OpenEmptyPrepareRequest
      | BorrowPrepareRequest,
  ): Promise<OpeningArgs> {
    if (request.openingApproval)
      return { openingApproval: request.openingApproval };
    if (request.kind !== "openEmpty" && request.sim.data.state.creditAccount)
      return {};

    const { creditManager, wallet: accountOwner, chainId } = request;
    if ("requestOpeningData" in this.#signer) {
      if (!(await signatureOpeningGate(sdk, creditManager))) return {};
      const degenNFTData = await this.#signer.requestOpeningData({
        chainId,
        creditManager,
        accountOwner,
      });
      return { degenNFTData };
    }

    // Existing custom signers accept the full opening requirement and return structs.
    const requirement = await sdk.accounts.getOpeningApprovalRequirement(
      creditManager,
      accountOwner,
    );
    if (requirement.status !== "signaturesRequired") return {};
    return {
      openingApproval: await this.#signer.requestOpeningApproval(requirement),
    };
  }
}

function poolTx(sdk: OnchainSDK, request: PoolPrepareRequest): RawTx {
  const { pool, wallet, sim } = request;
  const { tokenIn, tokenOut } = sim.data.state;
  if (request.op === "deposit") {
    const meta = sdk.pools.getDepositMetadata(
      pool,
      tokenIn.token.address,
      tokenOut.token.address,
    );
    const result = sdk.pools.addLiquidity({
      pool,
      wallet,
      collateral: { token: tokenIn.token.address, balance: tokenIn.value },
      meta,
    });
    if (!result) {
      throw new Error(
        `pool ${pool} takes no deposit transaction for ${tokenIn.token.address} (${meta.type})`,
      );
    }
    return result.tx;
  }
  const meta = sdk.pools.getWithdrawalMetadata(
    pool,
    tokenIn.token.address,
    tokenOut.token.address,
  );
  return sdk.pools.removeLiquidity({
    pool,
    wallet,
    amount: request.op === "withdraw" ? tokenOut.value : tokenIn.value,
    permit: undefined,
    meta,
    mode: request.op === "withdraw" ? "withdraw" : "redeem",
  }).tx;
}

async function openTx(
  sdk: OnchainSDK,
  request: OpenPrepareRequest,
  opening: OpeningArgs,
): Promise<RawTx> {
  const { creditManager, wallet, collateral, ethAmount, sim } = request;
  const { state } = sim.data;
  return sdk.accounts.openCA({
    ...opening,
    creditManager,
    to: wallet,
    collateral,
    ethAmount,
    debt: state.totalDebt.value,
    calls: state.calls,
    averageQuota: state.averageQuota,
    minQuota: state.minQuota,
    reopenCreditAccount: state.creditAccount,
    permits: {},
    referralCode: 0n,
    rwaOptions: await openRwaOptions(sdk, request, request.targetToken),
  });
}

/**
 * The opening with nothing in it: no debt to draw, no collateral to take, no
 * path to run and no quota to buy, so `openCA` is left with the price updates
 * the market demands and the facade's own `openCreditAccount`.
 *
 * Nothing is read off the preparation because there is nothing on it. The
 * account holds no token, so an RWA market has none to gate on either.
 **/
function openEmptyTx(
  sdk: OnchainSDK,
  request: OpenEmptyPrepareRequest,
  opening: OpeningArgs,
): Promise<RawTx> {
  return sdk.accounts.openCA({
    ...opening,
    creditManager: request.creditManager,
    to: request.wallet,
    collateral: [],
    ethAmount: 0n,
    debt: 0n,
    calls: [],
    averageQuota: [],
    minQuota: [],
    permits: {},
    referralCode: 0n,
  });
}

/**
 * A loan is an opening whose debt leaves again, so it is the same `openCA`
 * with `withdrawToken` set: the facade draws the debt, takes the collateral,
 * runs whatever path buys the payout, and sweeps that payout to the wallet.
 *
 * Both quota branches are the one the state carries. An opening has two
 * because the balances it lands on are a router quote; here the account is
 * left holding the collateral the caller named, and a named amount has no
 * floor to differ from.
 **/
async function borrowTx(
  sdk: OnchainSDK,
  request: BorrowPrepareRequest,
  opening: OpeningArgs,
): Promise<RawTx> {
  const { creditManager, wallet, ethAmount, sim } = request;
  const { state } = sim.data;
  const collateral = {
    token: state.collateral.token.address,
    balance: state.collateral.value,
  };
  return sdk.accounts.openCA({
    ...opening,
    creditManager,
    to: wallet,
    collateral: [collateral],
    ethAmount,
    debt: state.totalDebt.value,
    calls: state.calls,
    withdrawToken: state.borrowed.token.address,
    averageQuota: state.quotaIncrease,
    minQuota: state.quotaIncrease,
    reopenCreditAccount: state.creditAccount,
    permits: {},
    referralCode: 0n,
    rwaOptions: await openRwaOptions(sdk, request, collateral.token),
  });
}

/**
 * The documented `openCA` contract: ask the market for its open requirements
 * and hand them back as operation args, with the caller's cached signatures
 * attached. `undefined` on non-RWA markets and when no token is named.
 *
 * `token` is the one the account ends up holding, which is what an RWA market
 * gates on: the opening's target, and the borrow's collateral.
 **/
async function openRwaOptions(
  sdk: OnchainSDK,
  request: Pick<
    OpenPrepareRequest,
    "wallet" | "creditManager" | "signaturesToCache"
  >,
  token: Address | undefined,
): Promise<RWAOperationArgs | undefined> {
  if (!token) {
    return undefined;
  }
  const requirements = await sdk.accounts.getOpenAccountRequirements(
    request.wallet,
    request.creditManager,
    { tokenOutAddress: token },
  );
  if (requirements?.protocol !== "securitize") {
    return undefined;
  }
  return {
    protocol: "securitize",
    tokensToRegister: requirements.tokensToRegister,
    signaturesToCache: request.signaturesToCache ?? [],
  };
}

async function accountTx(
  sdk: OnchainSDK,
  request: AccountPrepareRequest,
): Promise<RawTx> {
  const account = await sdk.accounts.getCreditAccountData(
    request.creditAccount,
  );
  if (!account) {
    throw new Error(`credit account not found: ${request.creditAccount}`);
  }
  return sdk.accounts.executeCaUpdate(account, request.sim.data.calls, {
    ethAmount: nativeValue(request.sim.data.operations),
  });
}

/**
 * The coin the preparation asked the wallet for, which the facade wraps out of
 * `msg.value` before running the multicall. Taken off the collateral step that
 * recorded it rather than from the caller, so it cannot disagree with what was
 * prepared.
 **/
function nativeValue(operations: AccountCalculatorOperation[]): bigint {
  return operations.reduce(
    (total, op) =>
      total + (op.type === "addCollateral" ? (op.value ?? 0n) : 0n),
    0n,
  );
}
