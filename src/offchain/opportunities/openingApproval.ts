import {
  type Address,
  encodeAbiParameters,
  getAddress,
  type Hex,
  hashTypedData,
  isAddressEqual,
  recoverAddress,
} from "viem";
import { openingSignatureParams } from "../../abi/signatureDegenNFT.js";
import type {
  OpeningApproval,
  OpeningSignaturesRequest,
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

const defaultOpeningSignerUrl =
  "https://signer.gear-dev.dev/opening-signatures";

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
    response.signatures.length < req.minSignaturesRequired
  )
    throw new OpeningSignerVerificationError(url);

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
    throw new OpeningSignerVerificationError(url);
  return { chainId, degenNFT, signatures, degenNFTData };
}

export async function collectOpeningApproval(
  req: RequiredOpeningApproval,
  url: string | null = defaultOpeningSignerUrl,
  timeout: number = 30_000,
): Promise<OpeningApproval> {
  if (req.minSignaturesRequired < 1)
    throw new OpeningSignerConfigurationError(
      "Opening signer threshold must be positive",
    );
  return requestOpeningSignatures(req, url, timeout, (endpoint, json) => {
    const parsed = openingSignerResponseSchema.safeParse(json);
    if (!parsed.success)
      throw new OffchainValidationError(endpoint, parsed.error);
    return verifyApproval(endpoint, parsed.data, req);
  });
}

const openingDataSchema = openingSignerResponseSchema.pick({
  degenNFTData: true,
});

export function requestOpeningData(
  req: OpeningSignaturesRequest,
  url: string | null = defaultOpeningSignerUrl,
  timeout: number = 30_000,
): Promise<Hex> {
  return requestOpeningSignatures(req, url, timeout, (endpoint, json) => {
    const parsed = openingDataSchema.safeParse(json);
    if (!parsed.success)
      throw new OffchainValidationError(endpoint, parsed.error);
    return parsed.data.degenNFTData;
  });
}

async function requestOpeningSignatures<T>(
  req: OpeningSignaturesRequest,
  url: string | null,
  timeout: number,
  decode: (url: string, json: unknown) => T | Promise<T>,
): Promise<T> {
  try {
    const { chainId, creditManager, accountOwner } = req;
    if (!url)
      throw new OpeningSignerConfigurationError(
        "Opening signer URL is not configured",
      );
    const endpoint = new URL(url);
    endpoint.pathname = endpoint.pathname.replace(
      /\/sign\/?$/,
      "/opening-signatures",
    );
    const aggregateUrl = endpoint.toString();
    const res = await fetchOffchainResponse(aggregateUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chainId,
        creditManager: getAddress(creditManager),
        accountOwner: getAddress(accountOwner),
      }),
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) throw await OpeningSignerError.fromResponse(aggregateUrl, res);
    return await decode(
      aggregateUrl,
      await readOffchainJson(aggregateUrl, res),
    );
  } catch (error) {
    if (isOpeningSignerFailure(error)) throw error;
    throw Object.assign(
      error instanceof Error
        ? error
        : new Error("Opening signer failed", { cause: error }),
      genericOpeningSignerFailure,
    );
  }
}
