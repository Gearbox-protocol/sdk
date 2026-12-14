import {
  type Address,
  decodeErrorResult,
  decodeFunctionData,
  encodeAbiParameters,
  zeroAddress,
} from "viem";
import { describe, expect, it } from "vitest";
import { errorAbis } from "../../abi/errors.js";
import {
  openingSignatureParams,
  signatureDegenNFTAbi,
} from "../../abi/signatureDegenNFT.js";
import type { OnchainSDK } from "../OnchainSDK.js";
import { CreditAccountsServiceV310 } from "./CreditAccountsServiceV310.js";

const address = "0x1111111111111111111111111111111111111111";

describe("opening approval errors", () => {
  it("decodes the NFT's opening and authorization errors through the shared error ABI", () => {
    expect(
      decodeErrorResult({ abi: errorAbis, data: "0xfa215c96" }).errorName,
    ).toBe("CannotOpenException");
    expect(
      decodeErrorResult({
        abi: errorAbis,
        data: `0x02ba9b88${address.slice(2).padStart(64, "0")}`,
      }),
    ).toMatchObject({
      errorName: "CallerIsNotCreditFacadeException",
      args: [address],
    });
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
    return new CreditAccountsServiceV310({
      marketRegister: {
        findCreditManager: () => ({
          creditFacade: {
            address,
            version: 310,
            degenNFT:
              degenNFT === zeroAddress
                ? undefined
                : {
                    address: degenNFT,
                    contractType: "DEGEN_NFT::SIGNATURE",
                  },
          },
        }),
      },
      client: {},
    } as unknown as OnchainSDK);
  }

  it("builds a standalone NFT transaction on a v310 facade and preserves signature order", async () => {
    const tx = await accountsWithGate(gate).approveOpening(props);
    expect(tx.to).toBe(gate);
    expect(tx.value).toBe("0");
    expect(tx.callData.slice(0, 10)).toBe("0xa6484df7");
    expect(
      decodeFunctionData({ abi: signatureDegenNFTAbi, data: tx.callData }),
    ).toEqual({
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
