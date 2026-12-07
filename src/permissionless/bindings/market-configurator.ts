import {
  type Address,
  type Chain,
  type DecodeFunctionDataReturnType,
  decodeAbiParameters,
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  erc4626Abi,
  type Hex,
  hexToString,
  isAddressEqual,
  keccak256,
  type PublicClient,
  parseAbi,
  stringToHex,
  type Transport,
  toBytes,
} from "viem";
import {
  creditFacadeParamsAbi,
  creditManagerParamsAbi,
} from "../../abi/310/configure/creditSuiteParams.js";
import { iMarketConfiguratorV310Abi } from "../../abi/310/generated.js";
import { iKillSwitchProxyAbi } from "../../abi/310/iKillSwitchProxy.js";
import type { ParsedCallArgs, RawTx } from "../../onchain/index.js";
import {
  BaseContract,
  createRawTx,
  json_stringify,
} from "../../onchain/index.js";
import { Addresses } from "../deployment/addresses.js";
import {
  parseIrmDeployParams,
  parseLossPolicyDeployParams,
  parseRateKeeperDeployParams,
} from "../plugins/index.js";
import { handleSalt } from "../utils/create2.js";
import { convertPercent } from "../utils/format.js";
import { KILL_SWITCH_PROXY } from "../utils/literals.js";
import { AddressProviderContract } from "./address-provider.js";
import { CreditFactory } from "./factory/credit-factory.js";
import { LossPolicyFactory } from "./factory/loss-policy-factory.js";
import { PoolFactory } from "./factory/pool-factory.js";
import { PriceOracleFactory } from "./factory/price-oracle-factory.js";
import { RateKeeperFactory } from "./factory/rate-keeper-factory.js";
import type {
  AddAssetParams,
  AllowTokenParams,
  DeployParams,
  EmergencyAdmin,
  ForbidAdapterParams,
  ForbidTokenParams,
  Market,
  PauseCreditManagerParams,
  PeripheryDomain,
  SetExpirationDateParams,
  SetFeesParams,
  SetPriceFeedParams,
  SetReservePriceFeedParams,
  SetTokenQuotaIncreaseFeeParams,
  UnpauseCreditManagerParams,
} from "./types.js";

const PERIPHERY_DOMAINS: readonly PeripheryDomain[] = ["ZAPPER", "DEGEN_NFT"];

/** The ACL roles `admins()` reports in fields of their own. **/
const ADMIN_ROLE_IDS = new Set<string>(
  [
    "PAUSABLE_ADMIN",
    "UNPAUSABLE_ADMIN",
    "LOSS_LIQUIDATOR",
    "EMERGENCY_LIQUIDATOR",
  ].map(role => stringToHex(role, { size: 32 })),
);

/** Key of `otherRoles`: the role name when `bytes32` is that name, else the id. **/
export function aclRoleKey(role: Hex): string {
  const name = hexToString(role, { size: 32 });
  const id = role.toLowerCase();
  return stringToHex(name).padEnd(id.length, "0") === id ? name : id;
}

const aclRolesAbi = parseAbi([
  "function getRoles() view returns (bytes32[])",
  "function getRoleHolders(bytes32) view returns (address[])",
]);

const abi = iMarketConfiguratorV310Abi;

export class MarketConfiguratorContract extends BaseContract<typeof abi> {
  public readonly creditFactory: CreditFactory;
  public readonly poolFactory: PoolFactory;
  public readonly priceOracleFactory: PriceOracleFactory;
  public readonly lossPolicyFactory: LossPolicyFactory;
  public readonly rateKeeperFactory: RateKeeperFactory;

  constructor(addr: Address, client: PublicClient<Transport, Chain>) {
    super({ client }, { abi, addr, name: "MarketConfigurator" });
    this.creditFactory = new CreditFactory();
    this.poolFactory = new PoolFactory();
    this.priceOracleFactory = new PriceOracleFactory();
    this.lossPolicyFactory = new LossPolicyFactory();
    this.rateKeeperFactory = new RateKeeperFactory();
  }

  /**
   * The v3.1 address provider every market configurator is constructed with:
   * it sits at the same address on every chain (`Addresses.ADDRESS_PROVIDER`),
   * so it is not read from the configurator.
   **/
  async getAddressProvider(): Promise<AddressProviderContract> {
    return new AddressProviderContract(Addresses.ADDRESS_PROVIDER, this.client);
  }

  //
  // MARKET CONFIG
  //

  async previewCreateMarket(params: {
    minorVersion: number;
    underlying: Address;
    name: string;
    symbol: string;
  }): Promise<Address> {
    return this.contract.read.previewCreateMarket([
      BigInt(params.minorVersion),
      params.underlying,
      params.name,
      params.symbol,
    ]);
  }

  async createMarket(params: {
    minorVersion: number;
    underlying: Address;
    name: string;
    symbol: string;
    interestRateModelParams: DeployParams;
    rateKeeperParams: DeployParams;
    lossPolicyParams: DeployParams;
    underlyingPriceFeed: Address;
  }): Promise<{ tx: RawTx; pool: Address }> {
    const pool = await this.contract.read.previewCreateMarket([
      BigInt(params.minorVersion),
      params.underlying,
      params.name,
      params.symbol,
    ]);

    const tx = this.createRawTx({
      functionName: "createMarket",
      args: [
        BigInt(params.minorVersion),
        params.underlying,
        params.name,
        params.symbol,
        params.interestRateModelParams,
        params.rateKeeperParams,
        params.lossPolicyParams,
        params.underlyingPriceFeed,
      ],
    });

    return {
      tx,
      pool,
    };
  }

  addAsset(pool: Address, args: AddAssetParams): RawTx {
    return this.createRawTx({
      functionName: "addToken",
      args: [pool, args.token, args.priceFeed],
    });
  }

  //
  // PRICE ORACLE CONFIG
  //

  configurePriceOracle(pool: Address, config: Hex): RawTx {
    return this.createRawTx({
      functionName: "configurePriceOracle",
      args: [pool, config],
    });
  }

  setPriceFeed(pool: Address, params: SetPriceFeedParams): RawTx {
    return this.configurePriceOracle(
      pool,
      this.priceOracleFactory.setPriceFeed(params),
    );
  }

  setReservePriceFeed(pool: Address, params: SetReservePriceFeedParams): RawTx {
    return this.configurePriceOracle(
      pool,
      this.priceOracleFactory.setReservePriceFeed(params),
    );
  }

  //
  // POOL CONFIG
  //

  configurePool(pool: Address, calldata: Hex): RawTx {
    return this.createRawTx({
      functionName: "configurePool",
      args: [pool, calldata],
    });
  }

  setTokenLimit(
    pool: Address,
    params: {
      token: Address;
      limit: bigint;
    },
  ): RawTx {
    return this.configurePool(pool, this.poolFactory.setTokenLimit(params));
  }

  setTokenQuotaIncreaseFee(
    pool: Address,
    params: SetTokenQuotaIncreaseFeeParams,
  ): RawTx {
    return this.configurePool(
      pool,
      this.poolFactory.setTokenQuotaIncreaseFee(params),
    );
  }

  setTotalDebtLimit(
    pool: Address,
    params: {
      limit: bigint;
    },
  ): RawTx {
    return this.configurePool(pool, this.poolFactory.setTotalDebtLimit(params));
  }

  setCreditManagerDebtLimit(
    pool: Address,
    args: {
      creditManager: Address;
      limit: bigint;
    },
  ): RawTx {
    return this.configurePool(
      pool,
      this.poolFactory.setCreditManagerDebtLimit(args),
    );
  }

  /// INTEREST RATE MODEL CONFIG

  updateInterestRateModel(
    pool: Address,
    args: {
      deployParams: DeployParams;
    },
  ): RawTx {
    return this.createRawTx({
      functionName: "updateInterestRateModel",
      args: [pool, args.deployParams],
    });
  }

  //
  // CREDIT MANAGER CONFIG
  //

  async createCreditSuite(
    marketInfo: {
      pool: Address;
      name: string;
      symbol: string;
      underlyingAsset: Address;
      minorVersion: number;
    },
    args: {
      params: {
        minorVersion: number;
        maxEnabledTokens: number;
        feeInterest: number;
        feeLiquidation: number;
        feeLiquidationPremium: number;
        feeLiquidationExpired: number;
        feeLiquidationPremiumExpired: number;
        minDebt: bigint;
        maxDebt: bigint;
        name: string;
        accountFactoryType: string;
        accountFactorySalt?: string;
        whitelistPolicy: Address;
        isExpired: boolean;
      };
    },
  ): Promise<{ tx: RawTx; creditManager: Address }> {
    const addressProvider = Addresses.ADDRESS_PROVIDER;
    const creditSuiteParams = encodeAbiParameters(
      [
        {
          type: "tuple",
          components: [
            { type: "uint8", name: "maxEnabledTokens" },
            { type: "uint16", name: "feeInterest" },
            { type: "uint16", name: "feeLiquidation" },
            { type: "uint16", name: "liquidationPremium" },
            { type: "uint16", name: "feeLiquidationExpired" },
            { type: "uint16", name: "liquidationPremiumExpired" },
            { type: "uint128", name: "minDebt" },
            { type: "uint128", name: "maxDebt" },
            { type: "string", name: "name" },

            {
              type: "tuple",
              name: "accountFactoryParams",
              components: [
                {
                  type: "bytes32",
                  name: "postfix",
                },
                {
                  type: "bytes32",
                  name: "salt",
                },
                {
                  type: "bytes",
                  name: "constructorParams",
                },
              ],
            },
          ],
        },
        {
          type: "tuple",
          name: "creditFacadeParams",
          components: [
            { type: "address", name: "degenNFT" },
            { type: "bool", name: "isExpirable" },
            { type: "bool", name: "migrateBotList" },
          ],
        },
      ],
      [
        {
          maxEnabledTokens: args.params.maxEnabledTokens,
          feeInterest: convertPercent(args.params.feeInterest),
          feeLiquidation: convertPercent(args.params.feeLiquidation),
          liquidationPremium: convertPercent(args.params.feeLiquidationPremium),
          feeLiquidationExpired: convertPercent(
            args.params.feeLiquidationExpired,
          ),
          liquidationPremiumExpired: convertPercent(
            args.params.feeLiquidationPremiumExpired,
          ),
          minDebt: args.params.minDebt,
          maxDebt: args.params.maxDebt,
          name: args.params.name,
          accountFactoryParams: {
            postfix: stringToHex(args.params.accountFactoryType, { size: 32 }),
            salt: args.params.accountFactorySalt
              ? handleSalt(args.params.accountFactorySalt)
              : handleSalt(
                  keccak256(toBytes(marketInfo.name + args.params.name)),
                ),
            constructorParams: encodeAbiParameters(
              [{ type: "address" }],
              [addressProvider],
            ),
          },
        },
        {
          degenNFT: args.params.whitelistPolicy,
          isExpirable: args.params.isExpired,
          migrateBotList: false,
        },
      ],
    );

    const creditManagerAddress: Address =
      await this.contract.read.previewCreateCreditSuite([
        BigInt(marketInfo.minorVersion),
        BigInt(args.params.minorVersion),
        marketInfo.underlyingAsset,
        marketInfo.name,
        marketInfo.symbol,
        creditSuiteParams,
      ]);

    const tx = this.createRawTx({
      functionName: "createCreditSuite",
      args: [
        BigInt(args.params.minorVersion),
        marketInfo.pool,
        creditSuiteParams,
      ],
    });
    return {
      tx,
      creditManager: creditManagerAddress,
    };
  }

  configureCreditManager(creditManager: Address, calldata: Hex): RawTx {
    return this.createRawTx({
      functionName: "configureCreditSuite",
      args: [creditManager, calldata],
    });
  }

  configureAdapterFor(
    creditManager: Address,
    targetContract: Address,
    data: `0x${string}`,
  ): RawTx {
    return this.configureCreditManager(
      creditManager,
      this.creditFactory.configureAdapterFor(targetContract, data),
    );
  }

  addCollateralToken(
    creditManager: Address,
    args: {
      token: Address;
      liquidationThreshold: number;
    },
  ): RawTx {
    return this.configureCreditManager(
      creditManager,
      this.creditFactory.addCollateralToken(args),
    );
  }

  setFees(params: SetFeesParams): RawTx {
    return this.configureCreditManager(
      params.creditManager,
      this.creditFactory.setFees(params),
    );
  }

  rampLiquidationThreshold(
    creditManager: Address,
    args: {
      token: Address;
      liquidationThresholdFinal: number;
      rampStart: number;
      rampDuration: number;
    },
  ): RawTx {
    return this.configureCreditManager(
      creditManager,
      this.creditFactory.rampLiquidationThreshold(args),
    );
  }

  forbidToken(params: ForbidTokenParams): RawTx {
    return this.configureCreditManager(
      params.creditManager,
      this.creditFactory.forbidToken(params.token),
    );
  }

  allowToken(params: AllowTokenParams): RawTx {
    return this.configureCreditManager(
      params.creditManager,
      this.creditFactory.allowToken(params.token),
    );
  }

  setExpirationDate(params: SetExpirationDateParams): RawTx {
    return this.configureCreditManager(
      params.creditManager,
      this.creditFactory.setExpirationDate(params),
    );
  }

  pauseCreditManager(params: PauseCreditManagerParams): RawTx {
    return this.configureCreditManager(
      params.creditManager,
      this.creditFactory.pause(),
    );
  }

  unpauseCreditManager(params: UnpauseCreditManagerParams): RawTx {
    return this.configureCreditManager(
      params.creditManager,
      this.creditFactory.unpause(),
    );
  }

  forbidAdapter(params: ForbidAdapterParams): RawTx {
    return this.configureCreditManager(
      params.creditManager,
      this.creditFactory.forbidAdapter(params.target),
    );
  }

  //
  // RATE KEEPER CONFIG
  //

  async updateRateKeeper(
    pool: Address,
    args: {
      deployParams: DeployParams;
    },
  ): Promise<RawTx> {
    return this.createRawTx({
      functionName: "updateRateKeeper",
      args: [pool, args.deployParams],
    });
  }

  configureRateKeeper(pool: Address, calldata: Hex): RawTx {
    return this.createRawTx({
      functionName: "configureRateKeeper",
      args: [pool, calldata],
    });
  }

  //
  // LOSS POLICY CONFIG
  //

  configureLossPolicy(pool: Address, calldata: Hex): RawTx {
    return this.createRawTx({
      functionName: "configureLossPolicy",
      args: [pool, calldata],
    });
  }

  updateLossPolicy(pool: Address, deployParams: DeployParams): RawTx {
    return this.createRawTx({
      functionName: "updateLossPolicy",
      args: [pool, deployParams],
    });
  }

  enableLossPolicy(pool: Address): RawTx {
    return this.createRawTx({
      functionName: "configureLossPolicy",
      args: [
        pool,
        encodeFunctionData({
          abi: parseAbi(["function enable() external"]),
          functionName: "enable",
        }),
      ],
    });
  }

  disableLossPolicy(pool: Address): RawTx {
    return this.createRawTx({
      functionName: "configureLossPolicy",
      args: [
        pool,
        encodeFunctionData({
          abi: parseAbi(["function disable() external"]),
          functionName: "disable",
        }),
      ],
    });
  }

  //
  // ROLES
  //

  async treasury(): Promise<Address> {
    return await this.contract.read.treasury();
  }

  /**
   * Who holds each role of the configurator's ACL: the four admin roles in
   * their own fields, every other role in `otherRoles`, by role name.
   **/
  async admins(): Promise<{
    admin: Address;
    emergencyAdmin: Address;
    treasury: Address;
    pausableAdmins: Address[];
    unpausableAdmins: Address[];
    lossLiquidators: Address[];
    emergencyLiquidators: Address[];
    otherRoles: Record<string, Address[]>;
  }> {
    const [admin, emergencyAdmin, treasury, acl] = await Promise.all([
      this.contract.read.admin(),
      this.contract.read.emergencyAdmin(),
      this.contract.read.treasury(),
      this.contract.read.acl(),
    ]);
    const holders = (role: Hex) =>
      ({
        address: acl,
        abi: aclRolesAbi,
        functionName: "getRoleHolders",
        args: [role],
      }) as const;
    const roleHex = (role: string) => stringToHex(role, { size: 32 });

    const [
      roles,
      pausableAdmins,
      unpausableAdmins,
      lossLiquidators,
      emergencyLiquidators,
    ] = await this.client.multicall({
      allowFailure: false,
      contracts: [
        { address: acl, abi: aclRolesAbi, functionName: "getRoles" },
        holders(roleHex("PAUSABLE_ADMIN")),
        holders(roleHex("UNPAUSABLE_ADMIN")),
        holders(roleHex("LOSS_LIQUIDATOR")),
        holders(roleHex("EMERGENCY_LIQUIDATOR")),
      ],
      batchSize: 0,
    });

    const otherRoles = roles.filter(
      role => !ADMIN_ROLE_IDS.has(role.toLowerCase()),
    );
    const otherHolders =
      otherRoles.length === 0
        ? []
        : await this.client.multicall({
            allowFailure: false,
            contracts: otherRoles.map(holders),
            batchSize: 0,
          });

    return {
      admin,
      emergencyAdmin,
      treasury,
      pausableAdmins: [...pausableAdmins],
      unpausableAdmins: [...unpausableAdmins],
      lossLiquidators: [...lossLiquidators],
      emergencyLiquidators: [...emergencyLiquidators],
      otherRoles: Object.fromEntries(
        otherRoles.map((role, i) => [aclRoleKey(role), [...otherHolders[i]]]),
      ),
    };
  }

  async multipause(): Promise<Address | undefined> {
    const acl = await this.contract.read.acl();
    const pausableAdmins = await this.client.readContract({
      address: acl,
      abi: parseAbi([
        "function getRoleHolders(bytes32) view returns (address[])",
      ]),
      functionName: "getRoleHolders",
      args: [stringToHex("PAUSABLE_ADMIN", { size: 32 })],
    });

    try {
      const result = await this.client.multicall({
        allowFailure: true,
        contracts: pausableAdmins.map(admin => ({
          address: admin,
          abi: parseAbi(["function contractType() view returns (bytes32)"]),
          functionName: "contractType",
        })),
        batchSize: 0,
      });

      const pause = result
        .map((r, i) => ({
          ...r,
          address: pausableAdmins[i],
        }))
        .find(({ status, result }) => {
          try {
            return (
              status === "success" &&
              hexToString(result as Hex, { size: 32 }) === "MULTI_PAUSE"
            );
          } catch {
            return false;
          }
        });

      return pause?.address;
    } catch {
      return undefined;
    }
  }

  /**
   * Returns emergency admin of the market configurator.
   * If it is a `KILL_SWITCH_PROXY`, emergency transactions must be sent by proxy's caller via `proxyCall`,
   * otherwise directly by emergency admin itself
   * @param emergencyAdmin - emergency admin address, read from the market configurator if not provided
   */
  async getEmergencyAdmin(emergencyAdmin?: Address): Promise<EmergencyAdmin> {
    const address =
      emergencyAdmin ?? (await this.contract.read.emergencyAdmin());

    const [contractType, caller, owner, isKilled] = await this.client.multicall(
      {
        allowFailure: true,
        contracts: [
          { address, abi: iKillSwitchProxyAbi, functionName: "contractType" },
          { address, abi: iKillSwitchProxyAbi, functionName: "caller" },
          { address, abi: iKillSwitchProxyAbi, functionName: "owner" },
          { address, abi: iKillSwitchProxyAbi, functionName: "isKilled" },
        ],
        batchSize: 0,
      },
    );

    // EOAs and Safes fail to return contract type
    let isKillSwitch = false;
    if (contractType.status === "success") {
      try {
        isKillSwitch =
          hexToString(contractType.result, { size: 32 }) === KILL_SWITCH_PROXY;
      } catch {}
    }
    if (!isKillSwitch) {
      return { type: "direct", address, executor: address };
    }

    if (
      caller.status !== "success" ||
      owner.status !== "success" ||
      isKilled.status !== "success"
    ) {
      throw new Error(
        `failed to read state of ${KILL_SWITCH_PROXY} emergency admin ${address}`,
      );
    }
    return {
      type: "killSwitch",
      address,
      caller: caller.result,
      owner: owner.result,
      isKilled: isKilled.result,
      executor: caller.result,
    };
  }

  /**
   * Routes emergency transaction to the market configurator through its emergency admin:
   * returns transaction as is for direct emergency admin, or wraps it into `proxyCall` of kill switch proxy
   * @param tx - emergency transaction to the market configurator, e.g. built by `emergencyConfigurePool`
   * @param emergencyAdmin - result of {@link getEmergencyAdmin}
   * @throws if transaction is not addressed to this market configurator or kill switch proxy is killed
   */
  wrapEmergencyTx(tx: RawTx, emergencyAdmin: EmergencyAdmin): RawTx {
    if (!isAddressEqual(tx.to, this.address)) {
      throw new Error(
        `emergency tx target ${tx.to} is not market configurator ${this.address}`,
      );
    }
    if (emergencyAdmin.type === "direct") {
      return tx;
    }
    if (emergencyAdmin.isKilled) {
      throw new Error(
        `${KILL_SWITCH_PROXY} ${emergencyAdmin.address} of market configurator ${this.address} is killed`,
      );
    }
    return createRawTx(
      emergencyAdmin.address,
      {
        abi: iKillSwitchProxyAbi,
        functionName: "proxyCall",
        args: [this.address, tx.callData],
      },
      tx.description
        ? `KillSwitchProxy.proxyCall(${tx.description})`
        : undefined,
    );
  }

  /**
   * Reads emergency admin and routes emergency transaction through it, see {@link wrapEmergencyTx}
   * @param tx - emergency transaction to the market configurator, e.g. built by `emergencyConfigurePool`
   */
  async emergencyTx(tx: RawTx): Promise<RawTx> {
    return this.wrapEmergencyTx(tx, await this.getEmergencyAdmin());
  }

  grantRole(role: string, address: Address): RawTx {
    return this.createRawTx({
      functionName: "grantRole",
      args: [stringToHex(role, { size: 32 }), address],
    });
  }

  revokeRole(role: string, address: Address): RawTx {
    return this.createRawTx({
      functionName: "revokeRole",
      args: [stringToHex(role, { size: 32 }), address],
    });
  }

  setEmergencyAdmin(newEmergencyAdmin: Address): RawTx {
    return this.createRawTx({
      functionName: "setEmergencyAdmin",
      args: [newEmergencyAdmin],
    });
  }

  addPeripheryContract(peripheryContract: Address): RawTx {
    return this.createRawTx({
      functionName: "addPeripheryContract",
      args: [peripheryContract],
    });
  }

  removePeripheryContract(peripheryContract: Address): RawTx {
    return this.createRawTx({
      functionName: "removePeripheryContract",
      args: [peripheryContract],
    });
  }

  getPeripheryDomains(): readonly PeripheryDomain[] {
    return PERIPHERY_DOMAINS;
  }

  async getPeripheryContracts(): Promise<{
    [key in PeripheryDomain]: Address[];
  }> {
    const entries = await Promise.all(
      PERIPHERY_DOMAINS.map(async domain => {
        const contracts = await this.contract.read.getPeripheryContracts([
          stringToHex(domain, { size: 32 }),
        ]);
        return [domain, contracts] as const;
      }),
    );
    return Object.fromEntries(entries) as {
      [key in PeripheryDomain]: Address[];
    };
  }

  //
  // SYNC
  //

  async syncSetEmergencyAdmin(
    fromBlock: bigint,
    toBlock: bigint,
  ): Promise<
    Array<{
      emergencyAdmin: Address;
      atBlock: number;
    }>
  > {
    const events = await this.getEvents(
      "SetEmergencyAdmin",
      fromBlock,
      toBlock,
    );

    return (events || [])
      .map(event => ({
        emergencyAdmin: event.args.newEmergencyAdmin as Address,
        atBlock: Number(event.blockNumber),
      }))
      .filter(event => event.emergencyAdmin !== undefined);
  }

  async syncMarkets({
    fromBlock,
    toBlock,
  }: {
    fromBlock: bigint;
    toBlock: bigint;
  }): Promise<Market[]> {
    const events = await this.getEvents("CreateMarket", fromBlock, toBlock);

    const _chainId = await this.client.getChainId();

    const markets: Market[] = [];
    for (const event of events) {
      const pool = event.args.pool!;

      const [underlyingAsset, name, symbol] = await Promise.all([
        this.client.readContract({
          address: pool,
          abi: erc4626Abi,
          functionName: "asset",
        }),
        this.client.readContract({
          address: pool,
          abi: erc20Abi,
          functionName: "name",
        }),
        this.client.readContract({
          address: pool,
          abi: erc20Abi,
          functionName: "symbol",
        }),
      ]);

      markets.push({
        address: pool,
        underlyingAsset,
        name,
        symbol,
        isDeployed: true,
      });
    }

    return markets;
  }

  protected override parseFunctionParams(
    params: DecodeFunctionDataReturnType<typeof abi>,
  ): ParsedCallArgs {
    const { functionName, args } = params;

    switch (functionName) {
      case "createMarket": {
        const [
          minorVersion,
          underlying,
          name,
          symbol,
          interestRateModelParams,
          rateKeeperParams,
          lossPolicyParams,
          underlyingPriceFeed,
        ] = args as [
          bigint,
          Address,
          string,
          string,
          DeployParams,
          DeployParams,
          DeployParams,
          Address,
        ];
        const irmParsedPostfix = hexToString(
          interestRateModelParams.postfix,
        ).replace(/\0/g, "");
        const irmParsedParams = parseIrmDeployParams(
          irmParsedPostfix,
          Number(minorVersion),
          interestRateModelParams.constructorParams,
        );
        const rateKeeperParsedPostfix = hexToString(
          rateKeeperParams.postfix,
        ).replace(/\0/g, "");
        const rateKeeperParsedParams = parseRateKeeperDeployParams(
          rateKeeperParsedPostfix,
          Number(minorVersion),
          rateKeeperParams.constructorParams,
        );
        const lossPolicyParsedPostfix = hexToString(
          lossPolicyParams.postfix,
        ).replace(/\0/g, "");
        const lossPolicyParsedParams = parseLossPolicyDeployParams(
          lossPolicyParsedPostfix,
          Number(minorVersion),
          lossPolicyParams.constructorParams,
        );
        return {
          minorVersion: minorVersion.toString(),
          underlying,
          name,
          symbol,
          interestRateModelParams: json_stringify({
            postfix: irmParsedPostfix,
            salt: interestRateModelParams.salt,
            constructorParams: irmParsedParams,
          }),
          rateKeeperParams: json_stringify({
            postfix: rateKeeperParsedPostfix,
            salt: rateKeeperParams.salt,
            constructorParams: rateKeeperParsedParams,
          }),
          lossPolicyParams: json_stringify({
            postfix: lossPolicyParsedPostfix,
            salt: lossPolicyParams.salt,
            constructorParams: lossPolicyParsedParams,
          }),
          underlyingPriceFeed,
        };
      }

      case "createCreditSuite": {
        const [minorVersion, pool, creditSuiteParams] = args as [
          bigint,
          Address,
          Hex,
        ];
        const decoded = decodeAbiParameters(
          [creditManagerParamsAbi, creditFacadeParamsAbi],
          creditSuiteParams,
        );
        const accountFactoryParams = decoded[0].accountFactoryParams;
        return {
          minorVersion: minorVersion.toString(),
          pool,
          creditSuiteParams: json_stringify({
            ...decoded[0],
            minDebt: decoded[0].minDebt.toString(),
            maxDebt: decoded[0].maxDebt.toString(),
            accountFactoryParams: {
              postfix: hexToString(accountFactoryParams.postfix).replace(
                /\0/g,
                "",
              ),
              salt: accountFactoryParams.salt,
              // TODO: tmp solution, move AccountFactory decoding to plugins
              constructorParams: {
                addressProvider: decodeAbiParameters(
                  [{ type: "address" }],
                  accountFactoryParams.constructorParams,
                )[0],
              },
            },
            creditFacadeParams: json_stringify(decoded[1]),
          }),
        };
      }

      case "configurePriceOracle": {
        const [pool, config] = args as [Address, Hex];
        const decoded = this.priceOracleFactory.decodeConfig(config);
        if (decoded) {
          return {
            pool,
            data: json_stringify(decoded),
          };
        }
        return {
          pool,
          config,
        };
      }

      case "configurePool": {
        const [pool, calldata] = args as [Address, Hex];
        const decoded = this.poolFactory.decodeConfig(calldata);
        if (decoded) {
          return {
            pool,
            data: json_stringify(decoded),
          };
        }
        return {
          pool,
          calldata,
        };
      }

      case "configureCreditSuite": {
        const [creditManager, calldata] = args as [Address, Hex];
        const decoded = this.creditFactory.decodeConfig(calldata);
        if (decoded) {
          return {
            creditManager,
            data: json_stringify(decoded),
          };
        }
        return {
          creditManager,
          calldata,
        };
      }

      case "configureLossPolicy": {
        const [pool, calldata] = args;
        const decoded = this.lossPolicyFactory.decodeConfig(calldata);
        return {
          pool,
          data: json_stringify(decoded),
        };
      }

      case "configureRateKeeper": {
        const [pool, calldata] = args;
        const decoded = this.rateKeeperFactory.decodeConfig(calldata);
        return {
          pool,
          data: json_stringify(decoded),
        };
      }

      case "updateInterestRateModel": {
        const [pool, deployParams] = args as [Address, DeployParams];
        return {
          pool,
          deployParams: json_stringify(deployParams),
        };
      }

      case "updateRateKeeper": {
        const [pool, deployParams] = args as [Address, DeployParams];
        return {
          pool,
          deployParams: json_stringify(deployParams),
        };
      }

      case "updateLossPolicy": {
        const [pool, deployParams] = args as [Address, DeployParams];
        return {
          pool,
          deployParams: json_stringify(deployParams),
        };
      }

      case "revokeRole":
      case "grantRole":
      case "emergencyRevokeRole": {
        const [role, address] = args;
        return {
          address,
          role: aclRoleKey(role),
        };
      }

      case "emergencyConfigurePool":
      case "emergencyConfigurePriceOracle":
      case "emergencyConfigureLossPolicy":
      case "emergencyConfigureRateKeeper":
      case "emergencyConfigureInterestRateModel": {
        const [pool, calldata] = args;
        const decoded = this.#decodeEmergencyConfig(functionName, calldata);
        return decoded
          ? { pool, data: json_stringify(decoded) }
          : { pool, calldata };
      }

      case "emergencyConfigureCreditSuite": {
        const [creditManager, calldata] = args;
        const decoded = this.#decodeEmergencyConfig(functionName, calldata);
        return decoded
          ? { creditManager, data: json_stringify(decoded) }
          : { creditManager, calldata };
      }

      default:
        return super.parseFunctionParams(params);
    }
  }

  /**
   * Emergency actions share selectors with regular configuration actions only partially
   * (e.g., `pause`, `forbidToken`, `setPriceFeed`), so decoding is best-effort
   */
  #decodeEmergencyConfig(
    functionName: string,
    calldata: Hex,
  ): { functionName: string; args: Record<string, string> } | null {
    const factory = {
      emergencyConfigurePool: this.poolFactory,
      emergencyConfigureCreditSuite: this.creditFactory,
      emergencyConfigurePriceOracle: this.priceOracleFactory,
      emergencyConfigureLossPolicy: this.lossPolicyFactory,
      emergencyConfigureRateKeeper: this.rateKeeperFactory,
    }[functionName];
    try {
      return factory?.decodeConfig(calldata) ?? null;
    } catch {
      return null;
    }
  }

  //
  // EMERGENCY CONFIG
  //
  // Builders below produce calls to the market configurator which only its emergency admin can execute.
  // Before sending, route them through emergency admin with `emergencyTx` or `wrapEmergencyTx`,
  // since emergency admin might be a kill switch proxy.
  //

  /**
   * Revokes `role` from `account` at once, without the timelock that
   * `revokeRole` goes through
   */
  emergencyRevokeRole(role: string, account: Address): RawTx {
    return this.createRawTx({
      functionName: "emergencyRevokeRole",
      args: [stringToHex(role, { size: 32 }), account],
    });
  }

  emergencyConfigurePool(pool: Address, calldata: Hex): RawTx {
    return this.createRawTx({
      functionName: "emergencyConfigurePool",
      args: [pool, calldata],
    });
  }

  emergencyConfigureCreditSuite(creditManager: Address, calldata: Hex): RawTx {
    return this.createRawTx({
      functionName: "emergencyConfigureCreditSuite",
      args: [creditManager, calldata],
    });
  }

  emergencyConfigurePriceOracle(pool: Address, calldata: Hex): RawTx {
    return this.createRawTx({
      functionName: "emergencyConfigurePriceOracle",
      args: [pool, calldata],
    });
  }

  emergencyConfigureLossPolicy(pool: Address, calldata: Hex): RawTx {
    return this.createRawTx({
      functionName: "emergencyConfigureLossPolicy",
      args: [pool, calldata],
    });
  }

  /**
   * Note: current interest rate model factory forbids all emergency configuration calls
   */
  emergencyConfigureInterestRateModel(pool: Address, calldata: Hex): RawTx {
    return this.createRawTx({
      functionName: "emergencyConfigureInterestRateModel",
      args: [pool, calldata],
    });
  }

  /**
   * Note: current rate keeper factory forbids all emergency configuration calls
   */
  emergencyConfigureRateKeeper(pool: Address, calldata: Hex): RawTx {
    return this.createRawTx({
      functionName: "emergencyConfigureRateKeeper",
      args: [pool, calldata],
    });
  }
}
