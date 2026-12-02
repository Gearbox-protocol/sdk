import { getAddress, type Hex } from "viem";
import type { OpeningSignaturesRequest } from "../../model/openingApproval.js";
import { openingSignerResponseSchema } from "../../model/openingApproval.schema.js";
import {
  genericOpeningSignerFailure,
  isOpeningSignerFailure,
  OffchainValidationError,
  OpeningSignerConfigurationError,
  OpeningSignerError,
} from "../errors/index.js";
import { fetchOffchainResponse, readOffchainJson } from "../transport.js";

const defaultOpeningSignerUrl =
  "https://signer.gearbox.finance/opening-signatures";

const openingDataSchema = openingSignerResponseSchema.pick({
  degenNFTData: true,
});

export async function requestOpeningData(
  req: OpeningSignaturesRequest,
  url: string | null = defaultOpeningSignerUrl,
  timeout: number = 30_000,
): Promise<Hex> {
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
    const parsed = openingDataSchema.safeParse(
      await readOffchainJson(aggregateUrl, res),
    );
    if (!parsed.success)
      throw new OffchainValidationError(aggregateUrl, parsed.error);
    return parsed.data.degenNFTData;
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
