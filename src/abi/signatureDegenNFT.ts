import { signatureDegenNFTErrorsAbi } from "./errors.js";
import { iStateSerializerAbi } from "./iStateSerializer.js";
import { iVersionAbi } from "./iVersion.js";

export const openingSignatureParams = [
  {
    type: "tuple[]",
    components: [
      { type: "address", name: "creditManager" },
      { type: "address", name: "accountOwner" },
      { type: "uint32", name: "deadline" },
      { type: "uint32", name: "nonce" },
      { type: "bytes", name: "signature" },
    ],
  },
] as const;

export const signatureDegenNFTStateParams = [
  { type: "address", name: "marketConfigurator" },
  { type: "address", name: "contractsRegister" },
  { type: "uint16", name: "minSignaturesRequired" },
  { type: "address", name: "nextDegenNFT" },
] as const;

export const signatureDegenNFTAbi = [
  ...signatureDegenNFTErrorsAbi,
  {
    type: "constructor",
    stateMutability: "nonpayable",
    inputs: [
      { type: "address", name: "marketConfigurator_" },
      { type: "uint16", name: "_minSignaturesRequired" },
      { type: "address", name: "_nextDegenNFT" },
    ],
  },
  ...iVersionAbi,
  ...iStateSerializerAbi,
  {
    name: "MINT_TYPEHASH",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "bytes32" }],
  },
  {
    name: "marketConfigurator",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "address" }],
  },
  {
    name: "acl",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "address" }],
  },
  {
    name: "contractsRegister",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "address" }],
  },
  {
    name: "minSignaturesRequired",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint16" }],
  },
  {
    name: "nextDegenNFT",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "address" }],
  },
  {
    name: "openingDeadlines",
    type: "function",
    stateMutability: "view",
    inputs: [
      { type: "address", name: "accountOwner" },
      { type: "address", name: "creditManager" },
    ],
    outputs: [
      { type: "uint32", name: "deadline" },
      { type: "uint32", name: "nonce" },
    ],
  },
  {
    name: "eip712Domain",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { type: "bytes1", name: "fields" },
      { type: "string", name: "name" },
      { type: "string", name: "version" },
      { type: "uint256", name: "chainId" },
      { type: "address", name: "verifyingContract" },
      { type: "bytes32", name: "salt" },
      { type: "uint256[]", name: "extensions" },
    ],
  },
  {
    name: "approveOpening",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ ...openingSignatureParams[0], name: "openingSignatures" }],
    outputs: [],
  },
  {
    name: "revokeOpening",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { type: "address", name: "accountOwner" },
      { type: "address", name: "creditManager" },
    ],
    outputs: [],
  },
  {
    name: "burn",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ type: "address", name: "onBehalfOf" }, { type: "uint256" }],
    outputs: [],
  },
  {
    name: "burn",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { type: "address", name: "onBehalfOf" },
      { type: "uint256" },
      { type: "bytes", name: "openingSignaturesEncoded" },
    ],
    outputs: [],
  },
  {
    name: "ApproveOpening",
    type: "event",
    inputs: [
      { type: "address", name: "accountOwner", indexed: true },
      { type: "address", name: "creditManager", indexed: true },
      { type: "uint32", name: "deadline" },
    ],
  },
  {
    name: "Burn",
    type: "event",
    inputs: [
      { type: "address", name: "accountOwner", indexed: true },
      { type: "address", name: "creditManager", indexed: true },
    ],
  },
  {
    name: "RevokeOpening",
    type: "event",
    inputs: [
      { type: "address", name: "accountOwner", indexed: true },
      { type: "address", name: "creditManager", indexed: true },
    ],
  },
  { name: "EIP712DomainChanged", type: "event", inputs: [] },
] as const;

// Kept for consumers of the original ABI subpath.
export { openWithDataAbi } from "./311/iCreditFacadeV311.js";
