export const midasDepositSubcompressorAbi = [
  {
    type: "function",
    name: "contractType",
    inputs: [],
    outputs: [{ name: "", type: "bytes32", internalType: "bytes32" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "getCurrentDeposits",
    inputs: [
      { name: "creditAccount", type: "address", internalType: "address" },
      { name: "token", type: "address", internalType: "address" },
    ],
    outputs: [
      {
        name: "",
        type: "tuple[]",
        internalType: "struct ClaimableDeposit[]",
        components: [
          { name: "token", type: "address", internalType: "address" },
          {
            name: "depositPhantomToken",
            type: "address",
            internalType: "address",
          },
          {
            name: "depositTokenSpent",
            type: "uint256",
            internalType: "uint256",
          },
          {
            name: "outputs",
            type: "tuple[]",
            internalType: "struct DepositOutput[]",
            components: [
              { name: "token", type: "address", internalType: "address" },
              { name: "isDelayed", type: "bool", internalType: "bool" },
              { name: "amount", type: "uint256", internalType: "uint256" },
            ],
          },
          {
            name: "claimCalls",
            type: "tuple[]",
            internalType: "struct MultiCall[]",
            components: [
              { name: "target", type: "address", internalType: "address" },
              { name: "callData", type: "bytes", internalType: "bytes" },
            ],
          },
          { name: "depositor", type: "address", internalType: "address" },
          { name: "extraData", type: "bytes", internalType: "bytes" },
        ],
      },
      {
        name: "",
        type: "tuple[]",
        internalType: "struct PendingDeposit[]",
        components: [
          { name: "token", type: "address", internalType: "address" },
          {
            name: "depositPhantomToken",
            type: "address",
            internalType: "address",
          },
          {
            name: "expectedOutputs",
            type: "tuple[]",
            internalType: "struct DepositOutput[]",
            components: [
              { name: "token", type: "address", internalType: "address" },
              { name: "isDelayed", type: "bool", internalType: "bool" },
              { name: "amount", type: "uint256", internalType: "uint256" },
            ],
          },
          { name: "claimableAt", type: "uint256", internalType: "uint256" },
          { name: "depositor", type: "address", internalType: "address" },
          { name: "extraData", type: "bytes", internalType: "bytes" },
        ],
      },
    ],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "getDepositRequestResult",
    inputs: [
      { name: "creditAccount", type: "address", internalType: "address" },
      { name: "token", type: "address", internalType: "address" },
      { name: "depositToken", type: "address", internalType: "address" },
      { name: "amount", type: "uint256", internalType: "uint256" },
    ],
    outputs: [
      {
        name: "requestableDeposit",
        type: "tuple",
        internalType: "struct RequestableDeposit",
        components: [
          { name: "token", type: "address", internalType: "address" },
          { name: "amountIn", type: "uint256", internalType: "uint256" },
          {
            name: "outputs",
            type: "tuple[]",
            internalType: "struct DepositOutput[]",
            components: [
              { name: "token", type: "address", internalType: "address" },
              { name: "isDelayed", type: "bool", internalType: "bool" },
              { name: "amount", type: "uint256", internalType: "uint256" },
            ],
          },
          {
            name: "requestCalls",
            type: "tuple[]",
            internalType: "struct MultiCall[]",
            components: [
              { name: "target", type: "address", internalType: "address" },
              { name: "callData", type: "bytes", internalType: "bytes" },
            ],
          },
          { name: "claimableAt", type: "uint256", internalType: "uint256" },
        ],
      },
    ],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "getDepositRequestResult",
    inputs: [
      { name: "creditAccount", type: "address", internalType: "address" },
      { name: "token", type: "address", internalType: "address" },
      { name: "depositToken", type: "address", internalType: "address" },
      { name: "amount", type: "uint256", internalType: "uint256" },
      { name: "extraData", type: "bytes", internalType: "bytes" },
    ],
    outputs: [
      {
        name: "requestableDeposit",
        type: "tuple",
        internalType: "struct RequestableDeposit",
        components: [
          { name: "token", type: "address", internalType: "address" },
          { name: "amountIn", type: "uint256", internalType: "uint256" },
          {
            name: "outputs",
            type: "tuple[]",
            internalType: "struct DepositOutput[]",
            components: [
              { name: "token", type: "address", internalType: "address" },
              { name: "isDelayed", type: "bool", internalType: "bool" },
              { name: "amount", type: "uint256", internalType: "uint256" },
            ],
          },
          {
            name: "requestCalls",
            type: "tuple[]",
            internalType: "struct MultiCall[]",
            components: [
              { name: "target", type: "address", internalType: "address" },
              { name: "callData", type: "bytes", internalType: "bytes" },
            ],
          },
          { name: "claimableAt", type: "uint256", internalType: "uint256" },
        ],
      },
    ],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "getDepositStatus",
    inputs: [{ name: "depositor", type: "address", internalType: "address" }],
    outputs: [{ name: "", type: "uint8", internalType: "enum DepositStatus" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "getDepositableAssets",
    inputs: [
      { name: "", type: "address", internalType: "address" },
      { name: "token", type: "address", internalType: "address" },
    ],
    outputs: [
      {
        name: "",
        type: "tuple[]",
        internalType: "struct DepositableAsset[]",
        components: [
          { name: "token", type: "address", internalType: "address" },
          {
            name: "depositPhantomToken",
            type: "address",
            internalType: "address",
          },
          { name: "underlying", type: "address", internalType: "address" },
          { name: "depositLength", type: "uint256", internalType: "uint256" },
          { name: "maxDeposits", type: "uint256", internalType: "uint256" },
        ],
      },
    ],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "getExternalAccountCurrentDeposits",
    inputs: [
      { name: "account", type: "address", internalType: "address" },
      { name: "token", type: "address", internalType: "address" },
    ],
    outputs: [
      {
        name: "",
        type: "tuple[]",
        internalType: "struct ClaimableDeposit[]",
        components: [
          { name: "token", type: "address", internalType: "address" },
          {
            name: "depositPhantomToken",
            type: "address",
            internalType: "address",
          },
          {
            name: "depositTokenSpent",
            type: "uint256",
            internalType: "uint256",
          },
          {
            name: "outputs",
            type: "tuple[]",
            internalType: "struct DepositOutput[]",
            components: [
              { name: "token", type: "address", internalType: "address" },
              { name: "isDelayed", type: "bool", internalType: "bool" },
              { name: "amount", type: "uint256", internalType: "uint256" },
            ],
          },
          {
            name: "claimCalls",
            type: "tuple[]",
            internalType: "struct MultiCall[]",
            components: [
              { name: "target", type: "address", internalType: "address" },
              { name: "callData", type: "bytes", internalType: "bytes" },
            ],
          },
          { name: "depositor", type: "address", internalType: "address" },
          { name: "extraData", type: "bytes", internalType: "bytes" },
        ],
      },
      {
        name: "",
        type: "tuple[]",
        internalType: "struct PendingDeposit[]",
        components: [
          { name: "token", type: "address", internalType: "address" },
          {
            name: "depositPhantomToken",
            type: "address",
            internalType: "address",
          },
          {
            name: "expectedOutputs",
            type: "tuple[]",
            internalType: "struct DepositOutput[]",
            components: [
              { name: "token", type: "address", internalType: "address" },
              { name: "isDelayed", type: "bool", internalType: "bool" },
              { name: "amount", type: "uint256", internalType: "uint256" },
            ],
          },
          { name: "claimableAt", type: "uint256", internalType: "uint256" },
          { name: "depositor", type: "address", internalType: "address" },
          { name: "extraData", type: "bytes", internalType: "bytes" },
        ],
      },
    ],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "version",
    inputs: [],
    outputs: [{ name: "", type: "uint256", internalType: "uint256" }],
    stateMutability: "view",
  },
] as const;
