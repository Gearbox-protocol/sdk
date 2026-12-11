import {
  type Address,
  BaseError,
  ContractFunctionZeroDataError,
  decodeFunctionData,
  encodeAbiParameters,
  parseAbi,
  stringToHex,
  zeroAddress,
} from "viem";
import { describe, expect, it, vi } from "vitest";
import { openingSignatureParams } from "../../abi/signatureDegenNFT.js";
import type { OnchainSDK } from "../OnchainSDK.js";
import { CreditAccountsServiceV310 } from "./CreditAccountsServiceV310.js";
import { signatureOpeningGate } from "./openingApproval.js";

const address = "0x1111111111111111111111111111111111111111";

function sdkWithFailedTypeRead(error: Error): OnchainSDK {
  return {
    marketRegister: {
      findCreditManager: () => ({
        creditFacade: {
          address,
          degenNFT: "0x00000000000000000000000000000000000001e0",
        },
      }),
    },
    client: {
      readContract: async ({ functionName }: { functionName: string }) => {
        if (functionName === "degenNFT") return address;
        throw error;
      },
    },
  } as unknown as OnchainSDK;
}

describe("opening approval discovery", () => {
  it("recognizes a legacy NFT with no contractType result", async () => {
    const error = new ContractFunctionZeroDataError({
      functionName: "contractType",
    });
    const sdk = sdkWithFailedTypeRead(
      new BaseError("Contract read failed", { cause: error }),
    );
    await expect(signatureOpeningGate(sdk, address)).resolves.toBeUndefined();
  });

  it("propagates an RPC failure when checking the gate", async () => {
    const error = new BaseError("RPC unavailable");
    await expect(
      signatureOpeningGate(sdkWithFailedTypeRead(error), address),
    ).rejects.toBe(error);
  });
});

describe("accounts.approveOpening", () => {
  const accountOwner = "0x2222222222222222222222222222222222222222";
  const gate = "0x3333333333333333333333333333333333333333";
  const first = {
    creditManager: address,
    accountOwner,
    nonce: 3,
    deadline: 150,
    signature: "0x1234",
  } as const;
  const signatures = [first, { ...first, signature: "0xabcd" }] as const;
  const props = {
    creditManager: address,
    accountOwner,
    degenNFTData: encodeAbiParameters(openingSignatureParams, [signatures]),
  } as const;

  function accountsWithGate(degenNFT: Address) {
    const readContract = vi
      .fn()
      .mockResolvedValueOnce(degenNFT)
      .mockResolvedValueOnce(stringToHex("DEGEN_NFT::SIGNATURE", { size: 32 }));
    return new CreditAccountsServiceV310({
      marketRegister: {
        findCreditManager: () => ({ creditFacade: { address, version: 310 } }),
      },
      client: { readContract },
    } as unknown as OnchainSDK);
  }

  it("builds a standalone NFT transaction on a v310 facade and preserves signature order", async () => {
    const tx = await accountsWithGate(gate).approveOpening(props);
    expect(tx.to).toBe(gate);
    expect(tx.value).toBe("0");
    const abi = parseAbi([
      "function approveOpening((address creditManager,address accountOwner,uint32 deadline,uint32 nonce,bytes signature)[] openingSignatures)",
    ]);
    expect(decodeFunctionData({ abi, data: tx.callData })).toEqual({
      functionName: "approveOpening",
      args: [signatures],
    });
  });

  it("rejects signatures for a different account owner", async () => {
    await expect(
      accountsWithGate(gate).approveOpening({ ...props, accountOwner: gate }),
    ).rejects.toThrow("does not match account request");
  });

  it("rejects a manager without a signature gate", async () => {
    await expect(
      accountsWithGate(zeroAddress).approveOpening(props),
    ).rejects.toThrow("no signature opening gate");
  });
});
