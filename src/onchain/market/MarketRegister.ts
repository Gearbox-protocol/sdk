import {
  type Address,
  type ContractFunctionReturnType,
  isAddressEqual,
} from "viem";
import {
  marketCompressorAbi,
  marketCompressorV311Abi,
} from "../../abi/compressors/marketCompressor.js";
import type { MarketData, MarketFilter } from "../base/index.js";
import {
  ADDRESS_0X0,
  AP_MARKET_COMPRESSOR,
  VERSION_RANGE_310,
} from "../constants/index.js";
import type { OnchainSDK } from "../OnchainSDK.js";
import type {
  IPriceUpdateTx,
  MarketStateHuman,
  ZapperStateHuman,
} from "../types/index.js";
import { AddressMap, AddressSet } from "../utils/index.js";
import {
  type DelegatedMulticall,
  executeDelegatedMulticalls,
} from "../utils/viem/index.js";
import type { CreditSuite, ICreditFacadeContract } from "./credit/index.js";
import { MarketConfiguratorContract } from "./MarketConfiguratorContract.js";
import { MarketSuite } from "./MarketSuite.js";
import type { IPriceOracleContract } from "./oracle/index.js";
import type { PoolSuite } from "./pool/index.js";
import type { ZapperData } from "./types.js";
import { ZapperRegister } from "./ZapperRegister.js";

/** @internal */
export interface MarketRegistryState {
  markets: MarketData[];
  zappers?: ZapperData[];
}

/** @internal */
export interface MarketRegistryStateHuman {
  markets: MarketStateHuman[];
  zappers?: ZapperStateHuman[];
}

/**
 * Central registry of all Gearbox markets on the current chain.
 *
 * A market groups a lending pool, a price oracle, and one or more credit
 * managers into a single unit. The `MarketRegister` loads this data from the
 * on-chain market compressor and exposes convenience lookup methods
 **/
export class MarketRegister extends ZapperRegister {
  /**
   * Mapping pool.address -> MarketSuite
   */
  #markets = new AddressMap<MarketSuite>(undefined, "markets");
  #marketFilter?: MarketFilter;
  #marketConfigurators = new AddressMap<MarketConfiguratorContract>(
    undefined,
    "marketConfigurators",
  );
  #ignoreMarkets: AddressSet;

  /**
   * @param sdk - Top-level SDK instance.
   * @param ignoreMarkets - Pool addresses of markets to exclude from loading.
   **/
  constructor(sdk: OnchainSDK, ignoreMarkets: Address[] = []) {
    super(sdk);
    this.#ignoreMarkets = new AddressSet(ignoreMarkets);
  }

  /**
   * Restores market state from a previously serialized snapshot,
   * bypassing on-chain reads.
   * @param state - Array of market data snapshots.
   **/
  public hydrate({ markets, zappers }: MarketRegistryState): void {
    const configurators = new Set<Address>(markets.map(m => m.configurator));
    this.#setMarketFilter([...configurators]);
    this.#setMarkets(markets);
    this.hydrateZappers(zappers);
  }

  /**
   * @internal
   * Returns delegated multicalls for loading all markets from the on-chain
   * market compressor. Used by the SDK to compose batched RPC calls.
   *
   * @param configurators - Addresses of market configurator contracts to query.
   **/
  public getLoadMulticalls(configurators: Address[]): DelegatedMulticall[] {
    this.#setMarketFilter(configurators);
    const [marketCompressorAddress, version] =
      this.sdk.addressProvider.mustGetLatest(
        AP_MARKET_COMPRESSOR,
        VERSION_RANGE_310,
      );
    return [
      {
        call: {
          abi: version >= 311 ? marketCompressorV311Abi : marketCompressorAbi,
          address: marketCompressorAddress,
          functionName: "getMarkets",
          args: [this.marketFilter],
        },
        onResult: (resp: unknown) => {
          if (version >= 311) {
            const markets = resp as ContractFunctionReturnType<
              typeof marketCompressorV311Abi,
              "view",
              "getMarkets"
            >;
            this.#setMarkets(
              markets.map(market => ({
                ...market,
                creditManagers: market.creditManagers.map(suite => {
                  const { degenNFTParams, ...facade } = suite.creditFacade;
                  return {
                    ...suite,
                    creditFacade: { ...facade, degenNFT: degenNFTParams.addr },
                  };
                }),
              })),
            );
          } else {
            this.#setMarkets(resp as MarketData[]);
          }
          this.logger?.info(
            `loaded ${this.#markets.size} markets in block ${this.sdk.currentBlock}`,
          );
        },
      },
    ];
  }

  #setMarketFilter(configurators: readonly Address[]): void {
    for (const c of configurators) {
      this.#marketConfigurators.upsert(
        c,
        new MarketConfiguratorContract(this.sdk, c),
      );
    }
    this.#marketFilter = {
      configurators,
      pools: [],
      underlying: ADDRESS_0X0,
    };
  }

  /**
   * The active filter used to scope market compressor queries.
   * @throws If the register has not been hydrated or attached yet.
   **/
  public get marketFilter(): MarketFilter {
    if (!this.#marketFilter) {
      throw new Error(
        "market filter is not set, check if market register was properly attached or hydrated",
      );
    }
    return this.#marketFilter;
  }

  /**
   * Re-synchronizes market state with the chain. If during sdk synchronization
   * we detected that some markets or market configurators were changed,
   * we reload everything.
   *
   * Otherwise only prices are refreshed.
   *
   * @param ignoreUpdateablePrices - When `true`, skips off-chain price updates.
   * @param extra - Additional multicalls to execute in the same batch, so that
   *   other registries can be synced without an extra request.
   * @returns `true` when markets were fully reloaded, so that callers can
   *   refresh the caches derived from the market set.
   **/
  public async syncState(
    ignoreUpdateablePrices?: boolean,
    extra: DelegatedMulticall[] = [],
  ): Promise<boolean> {
    // marketCompressor does not have granularity
    // if we have one market configurator with some dirty markets and another market configurator with new markets
    // we cannot just reload dirty markets in first and load new ones in second
    //
    // so the policy is - if anything is dirty, reload everything. otherwise reload only prices
    const dirty =
      this.markets.some(m => m.dirty) ||
      this.marketConfigurators.some(c => c.dirty);

    let multicalls: DelegatedMulticall[];
    let txs: IPriceUpdateTx[] = [];

    if (dirty) {
      this.logger?.debug(
        "some markets or market configurators are dirty, reloading everything",
      );
      multicalls = [
        ...this.getLoadMulticalls([...this.marketFilter.configurators]),
        ...extra,
      ];
      if (!ignoreUpdateablePrices) {
        // currently there are no updatable price feeds (pyth and redstone are removed)
        // so this becomes synchronous no-op, but it's easy to bring it back
        const updatables =
          await this.sdk.priceFeeds.getPartialUpdatablePriceFeeds([
            ...this.marketFilter.configurators,
          ]);
        const updates =
          await this.sdk.priceFeeds.generatePriceFeedsUpdateTxs(updatables);
        txs = updates.txs;
      }
    } else if (!ignoreUpdateablePrices) {
      const oracles = this.#getOracleSyncMulticalls();
      multicalls = [...oracles, ...extra];
      if (!multicalls.length) {
        return false;
      }
      if (oracles.length) {
        this.logger?.debug(`syncing prices on ${oracles.length} oracles`);
        const updates = await this.sdk.priceFeeds.generatePriceFeedsUpdateTxs();
        txs = updates.txs;
      }
    } else if (extra.length) {
      multicalls = extra;
    } else {
      return false;
    }

    await executeDelegatedMulticalls(this.client, multicalls, {
      priceUpdates: txs,
      blockNumber: this.sdk.currentBlock,
      gas: this.sdk.gasLimit,
    });
    return dirty;
  }

  #getOracleSyncMulticalls(oracles?: Address[]): DelegatedMulticall[] {
    const uniqOracles = new AddressMap<IPriceOracleContract>();
    for (const m of this.markets) {
      if (!oracles || oracles.includes(m.priceOracle.address)) {
        uniqOracles.upsert(m.priceOracle.address, m.priceOracle);
      }
    }
    return uniqOracles.values().map(o => o.syncStateMulticall());
  }

  public override get watchAddresses(): Set<Address> {
    return new Set([
      ...this.markets.flatMap(m => Array.from(m.watchAddresses)),
      // this is needed to handle edge case of market configurator without markets, to detect CreateMarket event
      ...this.marketFilter.configurators,
    ]);
  }

  /**
   * Serializable snapshot of all loaded markets, suitable for hydration.
   **/
  public get state(): MarketRegistryState {
    return {
      markets: this.markets.map(market => market.state),
      zappers: this.zappersState,
    };
  }

  /**
   * Returns a human-readable snapshot of all markets.
   * @param raw - When `true`, includes raw/unformatted values.
   **/
  public stateHuman(raw = true): MarketRegistryStateHuman {
    return {
      markets: this.markets.map(market => market.stateHuman(raw)),
      zappers: this.zappersStateHuman(raw),
    };
  }

  /**
   * All pool suites across loaded markets.
   **/
  public get pools(): PoolSuite[] {
    return this.markets.map(market => market.pool);
  }

  /**
   * All price oracles across loaded markets.
   **/
  public get priceOracles(): IPriceOracleContract[] {
    return this.markets.map(market => market.priceOracle);
  }

  /**
   * All credit manager suites across loaded markets.
   **/
  public get creditManagers(): CreditSuite[] {
    return this.markets.flatMap(market => market.creditManagers);
  }

  /**
   * All known market configurator contracts.
   **/
  public get marketConfigurators(): MarketConfiguratorContract[] {
    return this.#marketConfigurators.values();
  }

  /**
   * Finds a credit manager suite by its on-chain address.
   * @param creditManager - Credit manager contract address.
   * @throws If no loaded market contains the given credit manager.
   **/
  public findCreditManager(creditManager: Address): CreditSuite {
    const addr = creditManager.toLowerCase();
    for (const market of this.markets) {
      for (const cm of market.creditManagers) {
        if (cm.creditManager.address.toLowerCase() === addr) {
          return cm;
        }
      }
    }
    throw new Error(`cannot find credit manager ${creditManager}`);
  }

  /**
   * Finds a credit facade by its on-chain address.
   * @param creditFacade - Credit facade contract address.
   * @throws If no loaded market contains the given credit facade.
   **/
  public findCreditFacade(creditFacade: Address): ICreditFacadeContract {
    for (const cm of this.creditManagers) {
      if (isAddressEqual(cm.creditFacade.address, creditFacade)) {
        return cm.creditFacade;
      }
    }
    throw new Error(`cannot find credit facade ${creditFacade}`);
  }

  /**
   * Finds the market that contains the given credit manager.
   * @param creditManager - Credit manager contract address.
   * @throws If no loaded market contains the given credit manager.
   **/
  public findByCreditManager(creditManager: Address): MarketSuite {
    const addr = creditManager.toLowerCase();
    const market = this.markets.find(m =>
      m.creditManagers.some(
        cm => cm.creditManager.address.toLowerCase() === addr,
      ),
    );
    if (!market) {
      throw new Error(`cannot find market for credit manager ${creditManager}`);
    }
    return market;
  }

  /**
   * Finds the market that uses the given price oracle.
   * @param address - Price oracle contract address.
   * @throws If no loaded market uses the given oracle.
   **/
  public findByPriceOracle(address: Address): MarketSuite {
    const addr = address.toLowerCase();
    for (const market of this.markets) {
      if (market.priceOracle.address.toLowerCase() === addr) {
        return market;
      }
    }
    throw new Error(`cannot find market for price oracle ${address}`);
  }

  /**
   * Finds the market associated with the given pool.
   * @param address - Pool contract address.
   * @throws If no loaded market uses the given pool.
   **/
  public findByPool(address: Address): MarketSuite {
    const addr = address.toLowerCase();
    for (const market of this.markets) {
      if (market.pool.pool.address.toLowerCase() === addr) {
        return market;
      }
    }
    throw new Error(`cannot find market for pool ${address}`);
  }

  /**
   * Underlying address map of pool address to market suite
   **/
  public get marketsMap(): AddressMap<MarketSuite> {
    return this.#markets;
  }

  /**
   * All loaded market suites.
   **/
  public get markets(): MarketSuite[] {
    return this.#markets.values();
  }

  #setMarkets(markets: readonly MarketData[]): void {
    this.#markets.clear();
    for (const data of markets) {
      const pool = data.pool.baseParams.addr;
      if (this.#ignoreMarkets.has(pool)) {
        this.logger?.debug(
          `ignoring market of pool ${pool} (${data.pool.name})`,
        );
        continue;
      }
      this.#markets.upsert(pool, new MarketSuite(this.sdk, data));
    }
  }
}
