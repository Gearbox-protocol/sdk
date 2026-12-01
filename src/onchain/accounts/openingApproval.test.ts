import { BaseError, ContractFunctionZeroDataError } from "viem";
import { describe, expect, it } from "vitest";
import type { OnchainSDK } from "../OnchainSDK.js";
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
