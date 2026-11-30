import {
  type Address,
  encodeAbiParameters,
  getAddress,
  hashTypedData,
  isAddressEqual,
  recoverAddress,
} from "viem";
import { openingSignatureParams } from "../../abi/signatureDegenNFT.js";
import type {
  OpeningApproval,
  OpeningSignerResponse,
  RequiredOpeningApproval,
} from "../../model/openingApproval.js";
import { openingSignerResponseSchema } from "../../model/openingApproval.schema.js";
import {
  genericOpeningSignerFailure,
  isOpeningSignerFailure,
  OffchainValidationError,
  OpeningSignerConfigurationError,
  OpeningSignerError,
  OpeningSignerVerificationError,
} from "../errors/index.js";
import { fetchOffchainResponse, readOffchainJson } from "../transport.js";
import type { OpeningSignerRegistry } from "../types.js";
import { defaultOpeningSignerRegistries } from "./openingSignerRegistries.js";

const types = {
  Mint: [
    { name: "creditManager", type: "address" },
    { name: "accountOwner", type: "address" },
    { name: "deadline", type: "uint32" },
    { name: "nonce", type: "uint32" },
  ],
} as const;

async function verifyApproval(
  url: string,
  primary: Address,
  response: OpeningSignerResponse,
  req: RequiredOpeningApproval,
): Promise<OpeningApproval> {
  const { chainId, creditManager, accountOwner, degenNFT } = req;
  const { nonce, deadline, degenNFTData } = response;
  const message = { creditManager, accountOwner, nonce, deadline };
  const digest = hashTypedData({
    domain: {
      name: "SignatureDegenNFT",
      version: "3_10",
      chainId,
      verifyingContract: degenNFT,
    },
    primaryType: "Mint",
    types,
    message,
  });
  if (
    !isAddressEqual(response.creditManager, creditManager) ||
    !isAddressEqual(response.accountOwner, accountOwner) ||
    !isAddressEqual(response.degenNFT, degenNFT) ||
    nonce !== req.nonce ||
    deadline <= Math.floor(Date.now() / 1000) ||
    digest !== response.digest.toLowerCase() ||
    response.signatures.length < req.minSignaturesRequired ||
    !response.signatures.some(s => isAddressEqual(s.signer, primary))
  )
    throw new OpeningSignerVerificationError(url, primary);

  const signatures = [];
  let previous = 0n;
  for (const { signer, signature } of response.signatures) {
    if (
      BigInt(signer) <= previous ||
      !req.authorizedSigners.some(a => isAddressEqual(a, signer))
    )
      throw new OpeningSignerVerificationError(url, signer);
    previous = BigInt(signer);
    let recovered: Address;
    try {
      recovered = await recoverAddress({ hash: digest, signature });
    } catch (cause) {
      throw new OpeningSignerVerificationError(
        url,
        signer,
        cause instanceof Error ? cause : undefined,
      );
    }
    if (!isAddressEqual(recovered, signer))
      throw new OpeningSignerVerificationError(url, signer);
    signatures.push({ ...message, signature });
  }
  if (
    encodeAbiParameters(openingSignatureParams, [signatures]).toLowerCase() !==
    degenNFTData.toLowerCase()
  )
    throw new OpeningSignerVerificationError(url, primary);
  return { chainId, degenNFT, signatures, degenNFTData };
}

export async function collectOpeningApproval(
  req: RequiredOpeningApproval,
  registries: readonly OpeningSignerRegistry[] = defaultOpeningSignerRegistries,
  timeout: number = 30_000,
): Promise<OpeningApproval> {
  try {
    return await requestOpeningApproval(req, registries, timeout);
  } catch (error) {
    if (isOpeningSignerFailure(error)) throw error;
    // Keep diagnostic subclasses (including transport causes and schema issues)
    // for existing callers while giving every signing failure a UI category.
    throw Object.assign(
      error instanceof Error
        ? error
        : new Error("Opening signer failed", { cause: error }),
      genericOpeningSignerFailure,
    );
  }
}

async function requestOpeningApproval(
  req: RequiredOpeningApproval,
  registries: readonly OpeningSignerRegistry[],
  timeout: number,
): Promise<OpeningApproval> {
  const { chainId, creditManager, accountOwner } = req;
  const endpoint = registries
    .filter(
      r =>
        r.chainId === chainId &&
        isAddressEqual(r.marketConfigurator, req.marketConfigurator),
    )
    .flatMap(r => r.signers)
    .find(s => req.authorizedSigners.some(a => isAddressEqual(a, s.address)));
  if (!endpoint || req.minSignaturesRequired < 1)
    throw new OpeningSignerConfigurationError(
      "No configured aggregator for this opening policy",
    );

  // Keep the stage prefix (including /prod/) for registries using the old route.
  const route = new URL(endpoint.url);
  route.pathname = route.pathname.replace(/\/sign\/?$/, "/opening-signatures");
  const url = route.toString();
  const res = await fetchOffchainResponse(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chainId,
      creditManager: getAddress(creditManager),
      accountOwner: getAddress(accountOwner),
    }),
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw await OpeningSignerError.fromResponse(url, res);
  const parsed = openingSignerResponseSchema.safeParse(
    await readOffchainJson(url, res),
  );
  if (!parsed.success) throw new OffchainValidationError(url, parsed.error);
  return verifyApproval(url, endpoint.address, parsed.data, req);
}
