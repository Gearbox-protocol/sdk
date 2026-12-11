import type { Address, Hex } from "viem";
import {
  BaseError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  isAddressEqual,
  stringToHex,
  zeroAddress,
} from "viem";
import { iCreditFacadeV310Abi } from "../../abi/310/generated.js";
import { iVersionAbi } from "../../abi/iVersion.js";
import type { OpeningSignature } from "../../model/openingApproval.js";
import {
  InvalidOpeningApprovalError,
  UnsupportedOpeningApprovalError,
} from "../market/credit/errors.js";
import type { OnchainSDK } from "../OnchainSDK.js";

/** The facade owns the current gate, including when a caller hydrated an older snapshot. */
export function readOpeningGate(sdk: OnchainSDK, facade: Address) {
  return sdk.client.readContract({
    address: facade,
    abi: iCreditFacadeV310Abi,
    functionName: "degenNFT",
  });
}

export async function signatureOpeningGate(
  sdk: OnchainSDK,
  creditManager: Address,
  mode: "inline" | "standalone" = "inline",
): Promise<Address | undefined> {
  const suite = sdk.marketRegister.findCreditManager(creditManager);
  const { address: facade, version } = suite.creditFacade;
  const degenNFT = await readOpeningGate(sdk, facade);
  if (isAddressEqual(degenNFT, zeroAddress)) return undefined;
  let contractType: Hex;
  try {
    contractType = await sdk.client.readContract({
      address: degenNFT,
      abi: iVersionAbi,
      functionName: "contractType",
    });
  } catch (cause) {
    // Older NFTs may omit contractType(). An RPC failure must reach the caller.
    if (
      cause instanceof BaseError &&
      cause.walk(
        error =>
          error instanceof ContractFunctionRevertedError ||
          error instanceof ContractFunctionZeroDataError,
      )
    ) {
      return undefined;
    }
    throw cause;
  }
  if (contractType !== stringToHex("DEGEN_NFT::SIGNATURE", { size: 32 }))
    return undefined;
  if (mode === "inline" && (version < 311 || suite.rwaFactory))
    throw new UnsupportedOpeningApprovalError(suite.creditFacade.address);
  return degenNFT;
}

export function validateOpeningSignatures(
  signatures: readonly OpeningSignature[],
  creditManager: Address,
  accountOwner: Address,
): void {
  const first = signatures[0];
  if (
    !first ||
    signatures.some(
      s =>
        !isAddressEqual(s.creditManager, creditManager) ||
        !isAddressEqual(s.accountOwner, accountOwner) ||
        s.deadline !== first.deadline ||
        s.nonce !== first.nonce,
    )
  ) {
    throw new InvalidOpeningApprovalError(
      "Opening approval does not match account request",
    );
  }
}
