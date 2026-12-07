import { decodeAbiParameters, type Hex } from "viem";

// Define DegenNftType locally since we're in the SDK package
export type DegenNftType = "DEFAULT" | "MIDAS" | "SECURITIZE" | "SIGNATURE";

type AbiParameter = {
  type: string;
  name: string;
  components?: readonly AbiParameter[];
};

// Constructor ABIs of Degen NFTs, taken from the sources referenced by their bytecodes in the bytecode repository
export const DEFAULT_DEGEN_NFT_ABI = [
  { type: "address", name: "marketConfigurator" },
  { type: "string", name: "name" },
  { type: "string", name: "symbol" },
] as const;

export const MIDAS_DEGEN_NFT_ABI = [
  { type: "address", name: "gateway" },
] as const;

export const SECURITIZE_DEGEN_NFT_ABI = [
  { type: "address", name: "addressProvider" },
  { type: "address", name: "factory" },
] as const;

export const SIGNATURE_DEGEN_NFT_ABI = [
  { type: "address", name: "marketConfigurator" },
  { type: "uint16", name: "minSignaturesRequired" },
  { type: "address", name: "nextDegenNFT" },
] as const;

type VersionedAbi = Record<string, readonly AbiParameter[]>;

/**
 * Mapping from Degen NFT type to ABI for decoding deploy params
 * These ABIs correspond to the constructor parameters of each Degen NFT
 */
export const degenNftDeployParamsAbiMapping: Record<
  DegenNftType,
  VersionedAbi
> = {
  // Default Degen NFT - [marketConfigurator, name, symbol]
  DEFAULT: {
    "310": DEFAULT_DEGEN_NFT_ABI,
  },
  // Midas Degen NFT - [gateway]
  MIDAS: {
    "311": MIDAS_DEGEN_NFT_ABI,
  },
  // Securitize Degen NFT - [addressProvider, factory]
  SECURITIZE: {
    "310": SECURITIZE_DEGEN_NFT_ABI,
  },
  // Signature Degen NFT - [marketConfigurator, minSignaturesRequired, nextDegenNFT]
  SIGNATURE: {
    "310": SIGNATURE_DEGEN_NFT_ABI,
  },
} as const;

/**
 * Get the ABI for decoding deploy params for a specific Degen NFT type
 * @param degenNftType The Degen NFT type
 * @param version The version number (defaults to 310)
 * @returns The ABI array for decoding deploy params or null if not found
 */
export function getDegenNftDeployParamsAbi(
  degenNftType: DegenNftType,
  version: number = 310,
): readonly AbiParameter[] | null {
  const versionedMapping = degenNftDeployParamsAbiMapping[degenNftType];
  return versionedMapping?.[version.toString()] ?? null;
}

/**
 * Parse Degen NFT deploy parameters from encoded hex data
 * @param degenNftPostfix The Degen NFT type
 * @param version The version number
 * @param data The encoded hex data
 * @returns Parsed parameters as key-value pairs or null if parsing fails
 */
export function parseDegenNftDeployParams(
  degenNftPostfix: string,
  version: number,
  data: Hex,
): Record<string, string> | null {
  const cleanDegenNftPostfix = degenNftPostfix.replace(/\0/g, "").trim();
  if (!hasDegenNftDeployParamsAbi(cleanDegenNftPostfix)) return null;

  const degenNftType = cleanDegenNftPostfix as DegenNftType;
  const abi = getDegenNftDeployParamsAbi(degenNftType, version);
  if (!abi) return null;

  try {
    const decoded = decodeAbiParameters(abi, data);
    const result = {} as Record<string, string>;
    abi.forEach((param, index) => {
      result[param.name] = String(decoded[index]);
    });
    return result;
  } catch (error) {
    console.error(
      `Failed to parse Degen NFT deploy params for ${degenNftType}:`,
      error,
    );
    return null;
  }
}

/**
 * Check if a Degen NFT type has a deploy params ABI defined
 * @param degenNftType The Degen NFT type to check
 * @returns True if the Degen NFT type has an ABI defined
 */
export function hasDegenNftDeployParamsAbi(
  degenNftType: string,
): degenNftType is DegenNftType {
  return degenNftType in degenNftDeployParamsAbiMapping;
}

/**
 * Get all supported Degen NFT types
 * @returns Array of supported Degen NFT types
 */
export function getSupportedDegenNftTypes(): DegenNftType[] {
  return Object.keys(degenNftDeployParamsAbiMapping) as DegenNftType[];
}
