import assert from "node:assert/strict";
import { GearboxSDK } from "@gearbox-protocol/sdk";
import {
  openingSignatureParams,
  openWithDataAbi,
} from "@gearbox-protocol/sdk/abi/signatureDegenNFT";
import {
  BaseError,
  decodeAbiParameters,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  getAddress,
  toFunctionSelector,
} from "viem";

const rpc = process.env.ETHEREUM_RPC_URL;
if (!rpc)
  throw new Error("Set ETHEREUM_RPC_URL to the signer-degen-nft fork RPC");
const sdk = new GearboxSDK({
  mode: "onchain",
  networks: ["Mainnet"],
  onchain: { chains: { Mainnet: { rpcURLs: [rpc] } } },
  attach: {
    perChain: {
      Mainnet: {
        marketConfigurators: ["0x1B265B97EB169fB6668E3258007C3b0242C7bDBE"],
        ignoreUpdateablePrices: true,
      },
    },
  },
});
try {
  await sdk.attach();
  const chain = sdk.onchain.chain(1);
  const wallet =
    process.env.ACCOUNT_OWNER ?? "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc";
  const creditManager =
    process.env.CREDIT_MANAGER ?? "0xBAdfE155662646A1A668c00276220B02FB7f1b23";
  const strategy = { chainId: 1, creditManager };
  const sim = await sdk.opportunities.prepare.openEmptyCreditAccount(strategy);
  if (!sim.ok) throw new Error(sim.error.code);
  const signerRequests = [];
  let aggregate;
  const fetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const response = await fetch(input, init);
    if (url.origin === "https://signer.gear-dev.dev") {
      signerRequests.push({
        path: url.pathname,
        method: init?.method,
        body: JSON.parse(init.body),
      });
      if (response.ok) aggregate = await response.clone().json();
    }
    return response;
  };
  let tx;
  try {
    tx = await sdk.opportunities.execute.buildTx({
      ...strategy,
      kind: "openEmpty",
      wallet,
      sim,
    });
  } finally {
    globalThis.fetch = fetch;
  }
  assert.deepEqual(signerRequests, [
    {
      path: "/opening-signatures",
      method: "POST",
      body: {
        chainId: 1,
        creditManager: getAddress(creditManager),
        accountOwner: getAddress(wallet),
      },
    },
  ]);
  const { args } = decodeFunctionData({
    abi: openWithDataAbi,
    data: tx.callData,
  });
  const [approvals] = decodeAbiParameters(openingSignatureParams, args[3]);
  assert.equal(args[3].toLowerCase(), aggregate.degenNFTData.toLowerCase());
  assert.equal(approvals.length, 2);
  console.log(
    "Facade",
    tx.to,
    "signatures",
    approvals.length,
    "nonce",
    approvals[0].nonce,
  );
  const blockNumber = await chain.client.getBlockNumber({ cacheTime: 0 });
  const result = await chain.client.call({
    blockNumber,
    account: wallet,
    to: tx.to,
    data: tx.callData,
    value: BigInt(tx.value),
  });
  assert.match(result.data ?? "", /^0x[0-9a-f]{64}$/i);
  assert(BigInt(result.data) > 0n);
  console.log(
    "eth_call at block",
    blockNumber.toString(),
    "returned",
    result.data,
  );
  for (const approval of approvals) {
    const oneSignature = encodeAbiParameters(openingSignatureParams, [
      [approval],
    ]);
    const data = encodeFunctionData({
      abi: openWithDataAbi,
      functionName: "openCreditAccount",
      args: [args[0], args[1], args[2], oneSignature],
    });
    await assert.rejects(
      chain.client.call({
        blockNumber,
        account: wallet,
        to: tx.to,
        data,
        value: BigInt(tx.value),
      }),
      error =>
        error instanceof BaseError &&
        Boolean(
          error.walk(
            cause =>
              cause.data === toFunctionSelector("NotEnoughSignersException()"),
          ),
        ),
    );
  }
  console.log(
    "Both single-signature calls reverted with NotEnoughSignersException().",
  );
} catch (error) {
  // RPC errors can include the provider URL. Emit only sanitized diagnostics.
  console.error(
    error.name,
    String(error.shortMessage ?? error.message).replaceAll(rpc, "[RPC]"),
    error.problemType ?? "",
    error.requestId ?? "",
  );
  process.exitCode = 1;
}
