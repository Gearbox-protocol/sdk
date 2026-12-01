import type { Address, Hex } from "viem";

export interface OpeningSignature {
  creditManager: Address;
  accountOwner: Address;
  deadline: number;
  nonce: number;
  signature: Hex;
}

export interface OpeningApproval {
  chainId: number;
  degenNFT: Address;
  signatures: readonly OpeningSignature[];
  /** Aggregator-supplied facade calldata. Optional for manually assembled approvals. */
  degenNFTData?: Hex;
}

export interface OpeningSignaturesRequest {
  chainId: number;
  creditManager: Address;
  accountOwner: Address;
}

/** JSON response from POST /opening-signatures. */
export interface OpeningSignerResponse
  extends Omit<OpeningSignature, "signature"> {
  degenNFT: Address;
  digest: Hex;
  signatures: { signer: Address; signature: Hex }[];
  degenNFTData: Hex;
}
