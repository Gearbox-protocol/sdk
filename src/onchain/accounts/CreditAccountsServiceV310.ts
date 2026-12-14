import type { Address, Hex } from "viem";
import {
  decodeAbiParameters,
  encodeAbiParameters,
  encodeFunctionData,
  isAddressEqual,
} from "viem";
import { rewardsCompressorAbi } from "../../abi/compressors/rewardsCompressor.js";
import { iBaseRewardPoolAbi } from "../../abi/iBaseRewardPool.js";
import { ierc4626AdapterAbi } from "../../abi/ierc4626Adapter.js";
import {
  openingSignatureParams,
  signatureDegenNFTAbi,
} from "../../abi/signatureDegenNFT.js";
import type { RWAOpenAccountRequirements } from "../../model/index.js";
import type { OpeningApproval } from "../../model/openingApproval.js";
import type {
  Asset,
  CreditAccountData,
  CreditAccountTokensSlice,
  PermitResult,
} from "../base/index.js";
import { SDKConstruct } from "../base/index.js";
import {
  ADDRESS_0X0,
  AP_REWARDS_COMPRESSOR,
  MAX_UINT256,
  VERSION_RANGE_310,
} from "../constants/index.js";
import { InvalidOpeningApprovalError } from "../market/credit/errors.js";
import {
  type CreditSuite,
  DEGEN_NFT_SIGNATURE,
  expectedBalanceDeltas,
  type PrepareUpdateQuotasProps,
  type PriceUpdate,
} from "../market/index.js";
import type { GetOpenAccountRequirementsProps } from "../market/rwa/index.js";
import type { OnchainSDK } from "../OnchainSDK.js";
import type { RouterCASlice } from "../router/index.js";
import type { RouterRewardsResult } from "../router/types.js";
import type { MultiCall, RawTx } from "../types/index.js";
import { createRawTx } from "../utils/createRawTx.js";
import { AccountBotsService } from "./bots/index.js";
import {
  CreditAccountCompressor,
  type GetCreditAccountsOptions,
} from "./credit-account-compressor/index.js";
import {
  extractPriceUpdates,
  extractQuotaTokens,
  mergePriceUpdates,
} from "./multicall-utils.js";
import { validateOpeningSignatures } from "./openingApproval.js";
import type {
  ApproveOpeningProps,
  AssembleCaOperationsProps,
  AssembleClaimDelayedCallsProps,
  AssembleCloseCreditAccountCallsProps,
  AssembleRepayCreditAccountCallsProps,
  AssembleStartDelayedWithdrawalCallsProps,
  ClaimFarmRewardsProps,
  GetApprovalAddressProps,
  ICreditAccountsService,
  OpenCAProps,
  PreviewDelayedWithdrawalProps,
  Rewards,
} from "./types.js";
import type {
  IWithdrawalCompressorContract,
  RequestableWithdrawal,
} from "./withdrawal-compressor/index.js";

/**
 * Service for querying and operating on Gearbox credit accounts.
 *
 * Provides methods to fetch account data, build transactions for common operations
 * (open, close, liquidate, swap, manage collateral/debt/quotas), and generate
 * the price feed updates required by the credit facade.
 *
 * @see {@link ICreditAccountsService}
 **/
export class CreditAccountsServiceV310
  extends SDKConstruct
  implements ICreditAccountsService
{
  readonly #compressor: CreditAccountCompressor;

  /**
   * {@inheritDoc ICreditAccountsService.bots}
   **/
  public readonly bots: AccountBotsService;

  constructor(sdk: OnchainSDK) {
    super(sdk);
    this.#compressor = new CreditAccountCompressor(sdk);
    this.bots = new AccountBotsService(sdk);
  }
  /**
   * {@inheritDoc ICreditAccountsService.getCreditAccountData}
   **/
  public async getCreditAccountData(
    account: Address,
    blockNumber?: bigint,
  ): Promise<CreditAccountData<true> | undefined> {
    return this.#compressor.getCreditAccountData(account, blockNumber);
  }

  /**
   * {@inheritDoc ICreditAccountsService.getCreditAccounts}
   **/
  public async getCreditAccounts(
    options?: GetCreditAccountsOptions,
    blockNumber?: bigint,
  ): Promise<Array<CreditAccountData>> {
    return this.#compressor.getCreditAccounts(options, blockNumber);
  }

  /**
   * {@inheritDoc ICreditAccountsService.getBorrowerCreditAccounts}
   **/
  public async getBorrowerCreditAccounts(
    borrower: Address,
    options?: GetCreditAccountsOptions,
    blockNumber?: bigint,
  ): Promise<Array<CreditAccountData<true>>> {
    return this.#compressor.getBorrowerCreditAccounts(
      borrower,
      options,
      blockNumber,
    );
  }

  /**
   * {@inheritDoc ICreditAccountsService.getRewards}
   **/
  public async getRewards(creditAccount: Address): Promise<Array<Rewards>> {
    const rewards = await this.client.readContract({
      abi: rewardsCompressorAbi,
      address: this.rewardCompressor,
      functionName: "getRewards",
      args: [creditAccount],
    });

    const callData = encodeFunctionData({
      abi: iBaseRewardPoolAbi,
      functionName: "getReward",
      args: [],
    });

    const r = rewards.reduce<Record<string, Rewards>>((acc, r) => {
      const adapter = r.adapter.toLowerCase() as Address;
      const stakedPhantomToken = r.stakedPhantomToken.toLowerCase() as Address;
      const rewardToken = r.rewardToken.toLowerCase() as Address;

      // it is possible that the same adapter can have multiple rewards
      // but all of them will have the same stakedPhantomToken and call to claim
      // can be changed in future (ex. adapter can have multiple stakedPhantomTokens)
      const key = [adapter, stakedPhantomToken].join("-");

      if (!acc[key]) {
        acc[key] = {
          adapter,
          stakedPhantomToken,
          calls: [
            {
              target: adapter,
              callData,
            },
          ],
          rewards: [],
        };
      }

      acc[key].rewards.push({
        token: rewardToken,
        balance: r.amount,
      });

      return acc;
    }, {});

    return Object.values(r);
  }

  /**
   * {@inheritDoc ICreditAccountsService.assembleCloseCreditAccountCalls}
   */
  public async assembleCloseCreditAccountCalls({
    creditAccount: ca,
    routerCalls,
    assetsToWithdraw,
    to,
  }: AssembleCloseCreditAccountCallsProps): Promise<Array<MultiCall>> {
    // RWA: after debt repay, redeem leftover vault shares so withdraw can take rwa.asset
    const unwrapCalls =
      (await this.assembleRedeemDiffCalls(1n, ca.creditManager)) ?? [];
    const { creditFacade } = this.sdk.marketRegister.findCreditManager(
      ca.creditManager,
    );

    return [
      ...routerCalls,
      ...creditFacade.prepareDisableQuotas([...ca.tokens]),
      ...(ca.debt > 0n ? [creditFacade.prepareDecreaseDebtFull()] : []),
      ...unwrapCalls,
      ...assetsToWithdraw.map(t =>
        creditFacade.prepareWithdrawCollateral(t, MAX_UINT256, to),
      ),
    ];
  }

  /**
   * {@inheritDoc ICreditAccountsService.previewDelayedWithdrawal}
   **/
  public async previewDelayedWithdrawal({
    creditAccount,
    amount,
    token,
    withdrawalPhantomToken,
    intent,
  }: PreviewDelayedWithdrawalProps): Promise<RequestableWithdrawal> {
    return this.#withdrawalCompressor.getWithdrawalRequestResult({
      creditAccount,
      token,
      amount,
      withdrawalPhantomToken,
      intent,
    });
  }

  /**
   * {@inheritDoc ICreditAccountsService.assembleStartDelayedWithdrawalCalls}
   **/
  public assembleStartDelayedWithdrawalCalls({
    creditFacade,
    preview,
  }: AssembleStartDelayedWithdrawalCallsProps): Array<MultiCall> {
    return this.sdk.marketRegister
      .findCreditFacade(creditFacade)
      .prepareWithBalanceCheck(
        expectedBalanceDeltas({
          outputs: preview.outputs,
          spentToken: preview.token,
          spentAmount: preview.amountIn,
        }),
        preview.requestCalls,
      );
  }

  /**
   * {@inheritDoc ICreditAccountsService.assembleClaimDelayedCalls}
   **/
  public assembleClaimDelayedCalls({
    creditFacade,
    claimableNow,
  }: AssembleClaimDelayedCallsProps): Array<MultiCall> {
    return this.sdk.marketRegister
      .findCreditFacade(creditFacade)
      .prepareWithBalanceCheck(
        expectedBalanceDeltas({
          outputs: claimableNow.outputs,
          spentToken: claimableNow.withdrawalPhantomToken,
          spentAmount: claimableNow.withdrawalTokenSpent,
        }),
        claimableNow.claimCalls,
      );
  }

  /**
   * {@inheritDoc ICreditAccountsService.getApprovalAddress}
   **/
  public async getApprovalAddress(
    options: GetApprovalAddressProps,
  ): Promise<Address> {
    const { creditManager } = options;
    const suite = this.sdk.marketRegister.findCreditManager(creditManager);

    return suite.rwaFactory
      ? suite.rwaFactory.getApprovalAddress(options)
      : suite.creditManager.address;
  }

  /**
   * {@inheritDoc ICreditAccountsService.getOpenAccountRequirements}
   */
  public async getOpenAccountRequirements(
    borrower: Address,
    creditManager: Address,
    props: GetOpenAccountRequirementsProps,
  ): Promise<RWAOpenAccountRequirements | undefined> {
    const nft = await this.sdk.marketRegister
      .findCreditManager(creditManager)
      .degenNFT();
    return nft?.getOpenAccountRequirements(borrower, props);
  }

  async #validateApproval(
    approval: OpeningApproval,
    suite: CreditSuite,
    owner: Address,
  ): Promise<void> {
    if (approval.chainId !== this.sdk.chainId)
      throw new InvalidOpeningApprovalError(
        "Opening approval is for a different chain",
      );
    const gate = suite.creditFacade.degenNFT;
    if (
      !gate ||
      !isAddressEqual(gate.address, approval.degenNFT) ||
      (gate.contractType ?? (await gate.loadContractType())) !==
        DEGEN_NFT_SIGNATURE
    )
      throw new InvalidOpeningApprovalError(
        "Opening approval does not match account request",
      );
    suite.assertSupportsInlineOpeningApproval();
    validateOpeningSignatures(
      approval.signatures,
      suite.creditManager.address,
      owner,
    );
  }

  /** {@inheritDoc ICreditAccountsService.approveOpening} */
  public async approveOpening({
    creditManager,
    accountOwner,
    degenNFTData,
  }: ApproveOpeningProps): Promise<RawTx> {
    const [signatures] = decodeAbiParameters(
      openingSignatureParams,
      degenNFTData,
    );
    validateOpeningSignatures(signatures, creditManager, accountOwner);
    const { degenNFT } =
      this.sdk.marketRegister.findCreditManager(creditManager).creditFacade;
    if (
      !degenNFT ||
      (degenNFT.contractType ?? (await degenNFT.loadContractType())) !==
        DEGEN_NFT_SIGNATURE
    )
      throw new InvalidOpeningApprovalError(
        "Credit manager has no signature opening gate",
      );
    return createRawTx(degenNFT.address, {
      abi: signatureDegenNFTAbi,
      functionName: "approveOpening",
      args: [signatures],
    });
  }

  /** {@inheritDoc ICreditAccountsService.openCA} */
  public async openCA(props: OpenCAProps): Promise<RawTx> {
    const {
      ethAmount,
      creditManager,
      reopenCreditAccount,
      collateral,
      permits,
      debt,
      withdrawToken,
      referralCode,
      to,
      calls: openPathCalls,
      callsAfter,

      minQuota,
      averageQuota,

      rwaOptions,
    } = props;
    const cmSuite = this.sdk.marketRegister.findCreditManager(creditManager);
    let { degenNFTData } = props;
    if (
      (props.openingApproval || degenNFTData !== undefined) &&
      reopenCreditAccount
    )
      throw new InvalidOpeningApprovalError(
        "Cannot attach an opening approval to a reopen",
      );
    if (props.openingApproval) {
      if (degenNFTData !== undefined)
        throw new InvalidOpeningApprovalError(
          "Supply either openingApproval or degenNFTData",
        );
      await this.#validateApproval(props.openingApproval, cmSuite, to);
      const encoded = encodeAbiParameters(openingSignatureParams, [
        props.openingApproval.signatures,
      ]);
      degenNFTData = props.openingApproval.degenNFTData ?? encoded;
      if (degenNFTData.toLowerCase() !== encoded.toLowerCase())
        throw new InvalidOpeningApprovalError(
          "Encoded opening approval does not match signatures",
        );
    }
    const cm = cmSuite.creditManager;
    let tokenToWithdraw: Address | undefined;
    if (withdrawToken === true) {
      tokenToWithdraw = cm.underlying;
    } else if (typeof withdrawToken === "string") {
      tokenToWithdraw = withdrawToken;
    }

    const { creditFacade } = cmSuite;
    let calls = [
      // A zero-debt open borrows nothing, and `increaseDebt(0)` is a call the
      // facade would run for no reason.
      ...(debt > 0n ? [creditFacade.prepareIncreaseDebt(debt)] : []),
      ...creditFacade.prepareAddCollateral(collateral, permits),
      ...openPathCalls, // path from underlying to withdrawal token
      ...(tokenToWithdraw
        ? [
            creditFacade.prepareWithdrawCollateral(
              tokenToWithdraw,
              MAX_UINT256,
              to,
            ),
          ]
        : []),
      ...creditFacade.prepareUpdateQuotas({
        minQuota,
        averageQuota,
      }),
      ...(callsAfter ?? []),
    ];

    calls = [...(await cmSuite.openingCalls()), ...calls];
    calls = await this.prependPriceUpdates(cm.address, calls);
    const tx: RawTx = reopenCreditAccount
      ? cmSuite.multicallTx(reopenCreditAccount, calls, rwaOptions)
      : cmSuite.openCreditAccountTx(
          to,
          calls,
          referralCode,
          rwaOptions,
          degenNFTData,
        );
    tx.value = ethAmount.toString(10);

    return tx;
  }

  /**
   * Encodes one ERC-4626 adapter call for an RWA market's underlying vault.
   *
   * @param functionName - Adapter function to call
   * @param amount - Amount passed to the adapter, in the units the function expects
   * @param creditManager - Credit manager address
   * @returns Array of MultiCall to pass to credit facade multicall, or undefined
   * if the underlying is not RWA-gated or no adapter is configured for it
   */
  #rwaVaultCalls(
    functionName: "deposit" | "redeem" | "depositDiff" | "redeemDiff",
    amount: bigint,
    creditManager: Address,
  ): Array<MultiCall> | undefined {
    const suite = this.sdk.marketRegister.findCreditManager(creditManager);
    const meta = this.sdk.tokensMeta.mustGet(suite.underlying);
    if (!this.sdk.tokensMeta.isRWAUnderlying(meta)) {
      return undefined;
    }

    const target = suite.creditManager.adapters.get(meta.addr)?.address;
    if (!target) {
      return undefined;
    }

    let callData: Hex;
    switch (functionName) {
      case "deposit":
        callData = encodeFunctionData({
          abi: ierc4626AdapterAbi,
          functionName,
          // receiver is ignored by the adapter
          args: [amount, ADDRESS_0X0],
        });
        break;
      case "redeem":
        callData = encodeFunctionData({
          abi: ierc4626AdapterAbi,
          functionName,
          // receiver and owner are ignored by the adapter
          args: [amount, ADDRESS_0X0, ADDRESS_0X0],
        });
        break;
      default:
        callData = encodeFunctionData({
          abi: ierc4626AdapterAbi,
          functionName,
          args: [amount],
        });
    }

    return [{ target, callData }];
  }

  /**
   * {@inheritDoc ICreditAccountsService.assembleRWAUnwrapCalls}
   */
  public async assembleRWAUnwrapCalls(
    amount: bigint,
    creditManager: Address,
  ): Promise<Array<MultiCall> | undefined> {
    return this.#rwaVaultCalls("redeem", amount, creditManager);
  }

  /**
   * {@inheritDoc ICreditAccountsService.assembleRWAWrapCalls}
   */
  public async assembleRWAWrapCalls(
    amount: bigint,
    creditManager: Address,
  ): Promise<Array<MultiCall> | undefined> {
    return this.#rwaVaultCalls("deposit", amount, creditManager);
  }

  /**
   * {@inheritDoc ICreditAccountsService.assembleRedeemDiffCalls}
   */
  public async assembleRedeemDiffCalls(
    amount: bigint,
    creditManager: Address,
  ): Promise<Array<MultiCall> | undefined> {
    return this.#rwaVaultCalls("redeemDiff", amount, creditManager);
  }

  /**
   * {@inheritDoc ICreditAccountsService.assembleDepositDiffCalls}
   */
  public async assembleDepositDiffCalls(
    amount: bigint,
    creditManager: Address,
  ): Promise<Array<MultiCall> | undefined> {
    return this.#rwaVaultCalls("depositDiff", amount, creditManager);
  }

  /**
   * {@inheritDoc ICreditAccountsService.assembleRepayCreditAccountCalls}
   */
  public async assembleRepayCreditAccountCalls({
    collateralAssets,
    assetsToWithdraw,
    creditAccount: ca,
    permits,
    to,
    tokensToClaim,
    calls: wrapCalls = [],
  }: AssembleRepayCreditAccountCallsProps): Promise<Array<MultiCall>> {
    const addCollateral = collateralAssets.filter(a => a.balance > 0);

    const router = this.sdk.routerFor(ca);

    const unwrapCalls =
      (await this.assembleRedeemDiffCalls(1n, ca.creditManager)) ?? [];

    const claimPath = await router.findClaimAllRewards({
      tokensToClaim,
      creditAccount: ca,
    });

    const { creditFacade } = this.sdk.marketRegister.findCreditManager(
      ca.creditManager,
    );

    const operationCalls: Array<MultiCall> = [
      ...creditFacade.prepareAddCollateral(addCollateral, permits),
      ...wrapCalls,
      ...creditFacade.prepareDisableQuotas([...ca.tokens]),
      ...(ca.debt > 0n ? [creditFacade.prepareDecreaseDebtFull()] : []),
      ...unwrapCalls,
      ...claimPath.calls,
      ...assetsToWithdraw.map(t =>
        creditFacade.prepareWithdrawCollateral(t.token, MAX_UINT256, to),
      ),
    ];

    return operationCalls;
  }

  /**
   * {@inheritDoc ICreditAccountsService.claimFarmRewards}
   */
  public async claimFarmRewards({
    calls: externalCalls,
    creditAccount: ca,

    minQuota,
    averageQuota,
    tokensToClaim,
  }: ClaimFarmRewardsProps): Promise<RawTx> {
    const cm = this.sdk.marketRegister.findCreditManager(ca.creditManager);

    const router = this.sdk.routerFor(ca);
    let claimPath: RouterRewardsResult;
    if (externalCalls) {
      claimPath = { calls: externalCalls };
    } else {
      claimPath = await router.findClaimAllRewards({
        tokensToClaim,
        creditAccount: ca,
      });
    }
    if (claimPath.calls.length === 0) throw new Error("No path to execute");

    const operationCalls = [
      ...claimPath.calls,
      ...cm.creditFacade.prepareUpdateQuotas({ minQuota, averageQuota }),
    ];

    const calls = await this.prependPriceUpdates(
      ca.creditManager,
      operationCalls,
      ca,
    );

    return cm.multicallTx(ca.creditAccount, calls);
  }

  /**
   * Returns raw txs that are needed to update all price feeds so that all credit accounts (possibly from different markets) compute
   * {@inheritDoc ICreditAccountsService.getOnDemandPriceUpdates}
   **/
  public async getOnDemandPriceUpdates(
    account: CreditAccountTokensSlice,
    ignoreReservePrices?: boolean,
  ): Promise<PriceUpdate[]> {
    const { priceOracle } = this.sdk.marketRegister.findByCreditManager(
      account.creditManager,
    );
    return priceOracle.priceUpdatesForAccount(account, {
      reserve: !ignoreReservePrices,
    });
  }
  /**
   * {@inheritDoc ICreditAccountsService.prependPriceUpdates}
   */
  public async prependPriceUpdates(
    creditManager: Address,
    calls: MultiCall[],
    creditAccount?: RouterCASlice,
    options?: { ignoreReservePrices?: boolean },
  ): Promise<MultiCall[]> {
    const { priceOracle } =
      this.sdk.marketRegister.findByCreditManager(creditManager);
    const suite = this.sdk.marketRegister.findCreditManager(creditManager);

    const { priceUpdates: existingUpdates, remainingCalls } =
      extractPriceUpdates(calls);
    // tokens from `updateQuota` calls
    const extraTokens = extractQuotaTokens(calls).asArray();
    const opts = {
      reserve: !options?.ignoreReservePrices,
      extraTokens,
    };
    // there's no account when opening one, or when setting a bot on the credit manager
    const generatedUpdates = creditAccount
      ? await priceOracle.priceUpdatesForAccount(creditAccount, opts)
      : await priceOracle.priceUpdatesForTokens(
          [suite.creditManager.underlying, ...extraTokens],
          opts,
        );

    const merged = mergePriceUpdates(existingUpdates, generatedUpdates);
    if (merged.length === 0) {
      return remainingCalls;
    }

    return [
      suite.creditFacade.prepareOnDemandPriceUpdates(merged),
      ...remainingCalls,
    ];
  }

  /**
   * {@inheritDoc ICreditAccountsService.assembleCaOperations}
   */
  public assembleCaOperations({
    operations,
    creditFacade,
  }: AssembleCaOperationsProps): MultiCall[] {
    const facade = this.sdk.marketRegister.findCreditFacade(creditFacade);
    const calls: MultiCall[] = [];

    for (const op of operations) {
      switch (op.type) {
        case "increaseDebt":
          calls.push(facade.prepareIncreaseDebt(op.amount));
          break;

        case "decreaseDebt":
          calls.push(
            op.full
              ? facade.prepareDecreaseDebtFull()
              : facade.prepareChangeDebt(op.amount, true),
          );
          break;

        case "addCollateral":
          calls.push(
            ...facade.prepareAddCollateral(
              [{ token: op.token, balance: op.amount }],
              {},
            ),
          );
          break;

        case "withdrawCollateral":
          calls.push(
            facade.prepareWithdrawCollateral(
              op.token,
              op.all ? MAX_UINT256 : op.amount,
              op.to,
            ),
          );
          break;

        case "swap":
        case "wrapRwaCollateral":
        case "unwrapRwaCollateral":
          calls.push(...op.calls);
          break;

        case "changeQuota": {
          const quotaAssets = [...op.quotaIncrease, ...op.quotaDecrease];
          if (quotaAssets.length === 0) {
            break;
          }
          calls.push(
            ...facade.prepareUpdateQuotas({
              averageQuota: quotaAssets,
              minQuota: quotaAssets,
            }),
          );
          break;
        }

        default: {
          const _exhaustive: never = op;
          throw new Error(
            `assembleCaOperations: unsupported operation ${JSON.stringify(_exhaustive)}`,
          );
        }
      }
    }

    return calls;
  }

  /**
   * {@inheritDoc ICreditAccountsService.executeCaUpdate}
   */
  public async executeCaUpdate(
    creditAccount: RouterCASlice,
    calls: MultiCall[],
    options?: { ignoreReservePrices?: boolean; ethAmount?: bigint },
  ): Promise<RawTx> {
    const cm = this.sdk.marketRegister.findCreditManager(
      creditAccount.creditManager,
    );
    const callsWithPrices = await this.prependPriceUpdates(
      creditAccount.creditManager,
      calls,
      creditAccount,
      { ignoreReservePrices: options?.ignoreReservePrices },
    );
    const tx = cm.multicallTx(creditAccount.creditAccount, callsWithPrices);

    if (options?.ethAmount && options.ethAmount > 0n) {
      tx.value = options.ethAmount.toString(10);
    }

    return tx;
  }

  /**
   * {@inheritDoc ICreditAccountsService.prepareUpdateQuotas}
   */
  public prepareUpdateQuotas(
    creditFacade: Address,
    props: PrepareUpdateQuotasProps,
  ): Array<MultiCall> {
    return this.sdk.marketRegister
      .findCreditFacade(creditFacade)
      .prepareUpdateQuotas(props);
  }

  /**
   * {@inheritDoc ICreditAccountsService.prepareWithdrawToken}
   */
  public prepareWithdrawToken(
    creditFacade: Address,
    token: Address,
    amount: bigint,
    to: Address,
  ): MultiCall {
    return this.sdk.marketRegister
      .findCreditFacade(creditFacade)
      .prepareWithdrawCollateral(token, amount, to);
  }

  /**
   * {@inheritDoc ICreditAccountsService.prepareIncreaseDebt}
   */
  public prepareIncreaseDebt(creditFacade: Address, debt: bigint): MultiCall {
    return this.sdk.marketRegister
      .findCreditFacade(creditFacade)
      .prepareIncreaseDebt(debt);
  }

  /**
   * {@inheritDoc ICreditAccountsService.prepareChangeDebt}
   */
  public prepareChangeDebt(
    creditFacade: Address,
    change: bigint,
    isDecrease: boolean,
  ): MultiCall {
    return this.sdk.marketRegister
      .findCreditFacade(creditFacade)
      .prepareChangeDebt(change, isDecrease);
  }

  /**
   * {@inheritDoc ICreditAccountsService.prepareAddCollateral}
   */
  public prepareAddCollateral(
    creditFacade: Address,
    assets: Array<Asset>,
    permits: Record<string, PermitResult>,
  ): Array<MultiCall> {
    return this.sdk.marketRegister
      .findCreditFacade(creditFacade)
      .prepareAddCollateral(assets, permits);
  }

  private get rewardCompressor(): Address {
    return this.sdk.addressProvider.mustGetLatest(
      AP_REWARDS_COMPRESSOR,
      VERSION_RANGE_310,
    )[0];
  }

  /**
   * Withdrawal compressor of the current chain.
   * @throws If no withdrawal compressor is supported on the current chain.
   **/
  get #withdrawalCompressor(): IWithdrawalCompressorContract {
    const compressor = this.sdk.withdrawalCompressor;
    if (!compressor) {
      throw new Error(`no withdrawal compressor on ${this.sdk.networkType}`);
    }
    return compressor;
  }
}
