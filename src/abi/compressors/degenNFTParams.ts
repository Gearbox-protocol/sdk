import type { Abi, AbiParameter } from "abitype";

const degenNFTParams = {
  name: "degenNFTParams",
  type: "tuple",
  internalType: "struct BaseParams",
  components: [
    { name: "addr", type: "address", internalType: "address" },
    { name: "version", type: "uint256", internalType: "uint256" },
    { name: "contractType", type: "bytes32", internalType: "bytes32" },
    { name: "serializedParams", type: "bytes", internalType: "bytes" },
  ],
} as const;

// MarketCompressor 311 and CreditSuiteCompressor 312 share this change to
// CreditFacadeState. Keep the two layouts in sync for every read overload.
type WithDegenNFTParams<T> = T extends { name: "degenNFT"; type: "address" }
  ? typeof degenNFTParams
  : T extends object
    ? { [K in keyof T]: WithDegenNFTParams<T[K]> }
    : T;

function updateParam(param: AbiParameter): AbiParameter {
  if ("components" in param)
    return { ...param, components: param.components.map(updateParam) };
  return param.name === "degenNFT" && param.type === "address"
    ? degenNFTParams
    : param;
}

export function withDegenNFTParams<T extends Abi>(
  abi: T,
): WithDegenNFTParams<T> {
  return abi.map(item =>
    item.type === "function"
      ? { ...item, outputs: item.outputs.map(updateParam) }
      : item,
  ) as unknown as WithDegenNFTParams<T>;
}
