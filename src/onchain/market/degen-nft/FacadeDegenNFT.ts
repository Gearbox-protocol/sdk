import {
  type Address,
  BaseError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  getAddress,
  type Hex,
  hexToString,
  isAddressEqual,
  zeroAddress,
} from "viem";
import { iStateSerializerAbi } from "../../../abi/iStateSerializer.js";
import { iVersionAbi } from "../../../abi/iVersion.js";
import {
  type BaseParams,
  Construct,
  type ConstructOptions,
} from "../../base/index.js";
import { AddressMap, AddressSet } from "../../utils/index.js";
import {
  executeMulticallBatches,
  type MulticallBatch,
} from "../../utils/viem/index.js";
import { createDegenNFT, type DegenNFT } from "./createDegenNFT.js";
import { SignatureDegenNFT } from "./SignatureDegenNFT.js";

type Loaded = { data: BaseParams } & (
  | { contract?: DegenNFT; next?: FacadeDegenNFT }
  | { error: unknown }
);

/** The gate configured on a facade, or the next gate in its burn chain. */
export class FacadeDegenNFT extends Construct {
  #loaded?: Loaded;
  #type?: Hex;
  #loading?: Promise<void>;

  public readonly address: Address;

  constructor(
    private readonly options: ConstructOptions,
    address: Address,
  ) {
    super(options);
    this.address = getAddress(address);
  }

  public get contractType(): string | undefined {
    return this.#type && hexToString(this.#type, { size: 32 });
  }

  /** Parsed wrapper for a recognized NFT. Malformed metadata is reported on access. */
  public get contract(): DegenNFT | undefined {
    if (this.#loaded && "error" in this.#loaded) throw this.#loaded.error;
    return this.#loaded?.contract;
  }

  public get next(): FacadeDegenNFT | undefined {
    return this.#loaded && "next" in this.#loaded
      ? this.#loaded.next
      : undefined;
  }

  public get state(): BaseParams[] {
    const chain: BaseParams[] = [];
    let node: FacadeDegenNFT | undefined = this;
    const seen = new AddressSet();
    while (node && node.#loaded && !seen.has(node.address)) {
      seen.add(node.address);
      chain.push(node.#loaded.data);
      node = node.next;
    }
    return chain;
  }

  /** Restores loaded nodes after RWA factories have been hydrated. */
  public hydrate(params: readonly BaseParams[]): void {
    let node: FacadeDegenNFT | undefined = this;
    const seen = new AddressSet();
    while (node && !seen.has(node.address)) {
      const address = node.address;
      const data = params.find(p => isAddressEqual(p.addr, address));
      if (!data) break;
      seen.add(address);
      node.#set(data);
      node = node.next;
    }
  }

  /** Older snapshots can lack metadata. Opening only needs the type in that case. */
  public async loadContractType(): Promise<string | undefined> {
    try {
      this.#type ??= await this.client.readContract({
        address: this.address,
        abi: iVersionAbi,
        functionName: "contractType",
      });
      return this.contractType;
    } catch (cause) {
      if (
        cause instanceof BaseError &&
        cause.walk(
          error =>
            error instanceof ContractFunctionRevertedError ||
            error instanceof ContractFunctionZeroDataError,
        )
      )
        return undefined;
      throw cause;
    }
  }

  public async load(): Promise<DegenNFT | undefined> {
    if (!this.#loaded) {
      this.#loading ??= executeMulticallBatches(this.client, [
        this.#batch([this]),
      ]).finally(() => {
        this.#loading = undefined;
      });
      await this.#loading;
    }
    return this.contract;
  }

  /** Group only for this warmup. Facades sharing a gate receive the same parsed result. */
  public static warmupBatches(
    gates: readonly (FacadeDegenNFT | undefined)[],
  ): MulticallBatch[] {
    const groups = new AddressMap<FacadeDegenNFT[]>();
    for (const gate of gates) {
      if (!gate) continue;
      const group = groups.get(gate.address);
      if (group) group.push(gate);
      else groups.upsert(gate.address, [gate]);
    }
    return groups.values().map(group => group[0].#batch(group, groups));
  }

  #batch(
    group: FacadeDegenNFT[],
    known?: AddressMap<FacadeDegenNFT[]>,
  ): MulticallBatch {
    const address = this.address;
    return {
      contracts: [
        { abi: iVersionAbi, address, functionName: "contractType" },
        { abi: iVersionAbi, address, functionName: "version" },
        { abi: iStateSerializerAbi, address, functionName: "serialize" },
      ],
      onResults: ([type, version, serialized]) => {
        if (type.status !== "success") return;
        this.#type = type.result as Hex;
        if (version.status === "success" && serialized.status === "success") {
          this.#set(
            {
              addr: address,
              contractType: this.#type,
              version: version.result as bigint,
              serializedParams: serialized.result as Hex,
            },
            known,
          );
        }
        for (const gate of group) {
          gate.#type = this.#type;
          gate.#loaded = this.#loaded;
        }
      },
    };
  }

  #set(data: BaseParams, known?: AddressMap<FacadeDegenNFT[]>): void {
    this.#type = data.contractType;
    try {
      const contract = createDegenNFT(this.options, data);
      const next =
        contract instanceof SignatureDegenNFT &&
        contract.nextDegenNFT !== zeroAddress
          ? (known?.get(contract.nextDegenNFT)?.[0] ??
            new FacadeDegenNFT(this.options, contract.nextDegenNFT))
          : undefined;
      this.#loaded = { data, contract, next };
    } catch (error) {
      this.#loaded = { data, error };
      this.logger?.warn(
        { address: this.address, error },
        "failed to decode Degen NFT metadata",
      );
    }
  }
}
