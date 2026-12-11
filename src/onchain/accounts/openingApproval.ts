import { type Address, isAddressEqual } from "viem";
import type { OpeningSignature } from "../../model/openingApproval.js";
import { InvalidOpeningApprovalError } from "../market/credit/errors.js";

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
