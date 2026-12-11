import { iCreditFacadeV310Abi } from "../310/generated.js";

export const openWithDataAbi = [
  {
    name: "openCreditAccount",
    type: "function",
    stateMutability: "payable",
    inputs: [
      { type: "address", name: "onBehalfOf" },
      {
        type: "tuple[]",
        name: "calls",
        components: [
          { type: "address", name: "target" },
          { type: "bytes", name: "callData" },
        ],
      },
      { type: "uint256", name: "referralCode" },
      { type: "bytes", name: "degenNFTData" },
    ],
    outputs: [{ type: "address", name: "creditAccount" }],
  },
] as const;

export const iCreditFacadeV311Abi = [
  ...iCreditFacadeV310Abi,
  ...openWithDataAbi,
] as const;
