import type { Address, Hex } from "viem";
import {
  BaseError,
  ContractFunctionZeroDataError,
  encodeAbiParameters,
  getAddress,
  stringToHex,
} from "viem";
import { describe, expect, it, vi } from "vitest";
import { iStateSerializerAbi } from "../../../abi/iStateSerializer.js";
import { iVersionAbi } from "../../../abi/iVersion.js";
import { signatureDegenNFTStateParams } from "../../../abi/signatureDegenNFT.js";
import {
  BaseContract,
  ChainContractsRegister,
  type Construct,
} from "../../base/index.js";
import { DEGEN_NFT_MIDAS, DEGEN_NFT_SECURITIZE } from "../rwa/index.js";
import { MidasDegenNFT } from "../rwa/midas/MidasDegenNFT.js";
import type { SecuritizeRWAFactory } from "../rwa/securitize/index.js";
import { FacadeDegenNFT } from "./FacadeDegenNFT.js";
import { DEGEN_NFT_SIGNATURE, SignatureDegenNFT } from "./SignatureDegenNFT.js";

const DEGEN = "0x1111111111111111111111111111111111111111" as Address;
const GATEWAY = "0x2222222222222222222222222222222222222222" as Address;
const ACCESS = "0x3333333333333333333333333333333333333333" as Address;
const FACTORY = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as Address;
const ROLE =
  "0x1111111111111111111111111111111111111111111111111111111111111111" as Hex;

function contractTypeBytes(name: string): Hex {
  return stringToHex(name, { size: 32 });
}

function serializeMidas(
  gateway: Address,
  accessControl: Address,
  role: Hex,
): Hex {
  return encodeAbiParameters(
    [{ type: "address" }, { type: "address" }, { type: "bytes32" }],
    [gateway, accessControl, role],
  );
}

function serializeSecuritize(factory: Address): Hex {
  return encodeAbiParameters(
    [
      { type: "address" },
      {
        type: "tuple[]",
        components: [
          { type: "address" },
          { type: "address" },
          { type: "address[]" },
        ],
      },
    ],
    [factory, []],
  );
}

function ok<T>(result: T): { status: "success"; result: T } {
  return { status: "success", result };
}

function fail(message = "revert"): { status: "failure"; error: Error } {
  return { status: "failure", error: new Error(message) };
}

function factoryMock(): SecuritizeRWAFactory {
  return {
    address: FACTORY,
    contractType: "RWA_FACTORY::SECURITIZE",
    degenNFT: { address: DEGEN, protocol: "securitize" },
  } as unknown as SecuritizeRWAFactory;
}

function sdkMock(over: {
  identify?: unknown[];
  throwOnMulticall?: Error;
  factories?: SecuritizeRWAFactory[];
}): ChainContractsRegister {
  const multicall = vi.fn();
  if (over.throwOnMulticall) multicall.mockRejectedValue(over.throwOnMulticall);
  else multicall.mockResolvedValue(over.identify);
  const register = new ChainContractsRegister({
    multicall,
  } as unknown as Construct["client"]);
  for (const factory of over.factories ?? []) {
    Object.assign(
      new BaseContract(register, {
        addr: factory.address,
        contractType: factory.contractType,
        abi: [],
      }),
      { degenNFT: factory.degenNFT },
    );
  }
  return register;
}

const identifyContracts = [
  { abi: iVersionAbi, address: DEGEN, functionName: "contractType" },
  { abi: iVersionAbi, address: DEGEN, functionName: "version" },
  { abi: iStateSerializerAbi, address: DEGEN, functionName: "serialize" },
];

describe("createDegenNFT", () => {
  it.each([
    {
      name: "legacy NFT without IVersion",
      identify: [fail(), fail(), fail()],
      factories: [] as SecuritizeRWAFactory[],
      expected: "undefined" as const,
    },
    {
      name: "contractType ok, serialize failed",
      identify: [ok(contractTypeBytes(DEGEN_NFT_MIDAS)), ok(311n), fail()],
      factories: [],
      expected: "undefined" as const,
    },
    {
      name: "default degen NFT",
      identify: [
        ok(contractTypeBytes("DEGEN_NFT::DEFAULT")),
        ok(310n),
        ok("0x"),
      ],
      factories: [],
      expected: "undefined" as const,
    },
    {
      name: "Midas degen NFT",
      identify: [
        ok(contractTypeBytes(DEGEN_NFT_MIDAS)),
        ok(311n),
        ok(serializeMidas(GATEWAY, ACCESS, ROLE)),
      ],
      factories: [],
      expected: "midas" as const,
    },
    {
      name: "Securitize degen NFT with loaded factory",
      identify: [
        ok(contractTypeBytes(DEGEN_NFT_SECURITIZE)),
        ok(310n),
        ok(serializeSecuritize(getAddress(FACTORY))),
      ],
      factories: [factoryMock()],
      expected: "securitize" as const,
    },
    {
      name: "Securitize degen NFT whose factory is not loaded",
      identify: [
        ok(contractTypeBytes(DEGEN_NFT_SECURITIZE)),
        ok(310n),
        ok(serializeSecuritize(FACTORY)),
      ],
      factories: [],
      expected: "undefined" as const,
    },
  ])("$name", async ({ identify, factories, expected }) => {
    const sdk = sdkMock({ identify, factories });
    const nft = await new FacadeDegenNFT(sdk, DEGEN).load();
    if (expected === "undefined") {
      expect(nft).toBeUndefined();
    } else if (expected === "midas") {
      expect(nft).toBeInstanceOf(MidasDegenNFT);
      expect(nft).toMatchObject({
        protocol: "midas",
        gateway: getAddress(GATEWAY),
        accessControl: getAddress(ACCESS),
        greenlistedRole: ROLE,
      });
    } else {
      expect(nft).toBe(factories[0].degenNFT);
    }
    expect(sdk.client.multicall).toHaveBeenCalledWith({
      allowFailure: true,
      batchSize: 0,
      blockNumber: undefined,
      contracts: identifyContracts,
    });
  });

  it("warms a shared signature gate once and restores its immutable configuration offline", async () => {
    const sdk = sdkMock({ throwOnMulticall: new Error("unexpected RPC") });
    const first = new FacadeDegenNFT(sdk, DEGEN);
    const second = new FacadeDegenNFT(sdk, DEGEN);
    const batches = FacadeDegenNFT.warmupBatches([undefined, first, second]);
    expect(batches).toHaveLength(1);
    expect(batches[0].contracts).toEqual(identifyContracts);
    const serialized = encodeAbiParameters(signatureDegenNFTStateParams, [
      ACCESS,
      GATEWAY,
      2,
      FACTORY,
    ]);
    batches[0].onResults([
      ok(contractTypeBytes(DEGEN_NFT_SIGNATURE)),
      ok(310n),
      ok(serialized),
    ]);
    expect(second.contract).toBe(first.contract);
    const restored = new FacadeDegenNFT(sdk, DEGEN);
    restored.hydrate(first.state);
    for (const cache of [first, second, restored]) {
      const gate = await cache.load();
      expect(gate).toBeInstanceOf(SignatureDegenNFT);
      expect(gate).toMatchObject({
        marketConfigurator: ACCESS,
        contractsRegister: GATEWAY,
        minSignaturesRequired: 2,
        nextDegenNFT: getAddress(FACTORY),
      });
      expect(cache.contractType).toBe(DEGEN_NFT_SIGNATURE);
    }
    const child = first.next;
    expect(child?.address).toBe(getAddress(FACTORY));
    vi.mocked(sdk.client.multicall).mockResolvedValueOnce([
      ok(contractTypeBytes(DEGEN_NFT_MIDAS)),
      ok(311n),
      ok(serializeMidas(GATEWAY, ACCESS, ROLE)),
    ]);
    const [midas, sharedMidas] = await Promise.all([
      child?.load(),
      second.next?.load(),
    ]);
    expect(midas).toBeInstanceOf(MidasDegenNFT);
    expect(sharedMidas).toBe(midas);
    expect(sdk.client.multicall).toHaveBeenCalledTimes(1);
    restored.hydrate(first.state);
    expect(restored.next?.contract).toMatchObject({
      gateway: GATEWAY,
      accessControl: ACCESS,
      greenlistedRole: ROLE,
    });
    expect(restored.state).toEqual(first.state);
  });

  it("reuses a child already loaded for another facade", async () => {
    const register = sdkMock({ throwOnMulticall: new Error("unexpected RPC") });
    const parent = new FacadeDegenNFT(register, DEGEN);
    const child = new FacadeDegenNFT(register, FACTORY);
    const [parentBatch, childBatch] = FacadeDegenNFT.warmupBatches([
      parent,
      child,
    ]);
    parentBatch.onResults([
      ok(contractTypeBytes(DEGEN_NFT_SIGNATURE)),
      ok(310n),
      ok(
        encodeAbiParameters(signatureDegenNFTStateParams, [
          ACCESS,
          GATEWAY,
          1,
          FACTORY,
        ]),
      ),
    ]);
    childBatch.onResults([
      ok(contractTypeBytes(DEGEN_NFT_MIDAS)),
      ok(311n),
      ok(serializeMidas(GATEWAY, ACCESS, ROLE)),
    ]);
    expect(parent.next).toBe(child);
    await expect(parent.next?.load()).resolves.toBe(child.contract);
    expect(register.client.multicall).not.toHaveBeenCalled();
  });

  it("isolates malformed signature metadata to the gate that returned it", async () => {
    const sdk = sdkMock({});
    const gate = new FacadeDegenNFT(sdk, DEGEN);
    const [batch] = FacadeDegenNFT.warmupBatches([gate]);
    batch.onResults([
      ok(contractTypeBytes(DEGEN_NFT_SIGNATURE)),
      ok(310n),
      ok("0x"),
    ]);
    await expect(gate.load()).rejects.toThrow();
    expect(gate.contractType).toBe(DEGEN_NFT_SIGNATURE);
  });

  it("recognizes a legacy NFT and propagates transport failures on uncached type reads", async () => {
    const unavailable = new BaseError("RPC unavailable");
    const readContract = vi
      .fn()
      .mockRejectedValueOnce(
        new BaseError("Contract read failed", {
          cause: new ContractFunctionZeroDataError({
            functionName: "contractType",
          }),
        }),
      )
      .mockRejectedValueOnce(unavailable);
    const sdk = new ChainContractsRegister({
      readContract,
    } as unknown as Construct["client"]);
    const gate = new FacadeDegenNFT(sdk, DEGEN);
    await expect(gate.loadContractType()).resolves.toBeUndefined();
    await expect(gate.loadContractType()).rejects.toBe(unavailable);
  });

  it("does not swallow a rejected identify multicall", async () => {
    const sdk = sdkMock({ throwOnMulticall: new Error("rpc down") });
    await expect(new FacadeDegenNFT(sdk, DEGEN).load()).rejects.toThrow(
      "rpc down",
    );
  });
});
