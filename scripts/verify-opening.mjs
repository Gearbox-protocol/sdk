import assert from "node:assert/strict";
import { GearboxSDK } from "@gearbox-protocol/sdk";
import {
  openingSignatureParams,
  openWithDataAbi,
} from "@gearbox-protocol/sdk/abi/signatureDegenNFT";
import { decodeAbiParameters, decodeFunctionData } from "viem";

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
  const gate = await chain.accounts.getOpeningApprovalRequirement(
    creditManager,
    wallet,
  );
  if (gate.status !== "signaturesRequired")
    throw new Error("Market does not require signatures");
  console.log(
    "Gate",
    gate.degenNFT,
    "threshold",
    gate.minSignaturesRequired,
    "authorized",
    gate.authorizedSigners,
  );
  const sim = await sdk.opportunities.prepare.openEmptyCreditAccount(strategy);
  if (!sim.ok) throw new Error(sim.error.code);
  const tx = await sdk.opportunities.execute.buildTx({
    ...strategy,
    kind: "openEmpty",
    wallet,
    sim,
  });
  const { args } = decodeFunctionData({
    abi: openWithDataAbi,
    data: tx.callData,
  });
  const [approvals] = decodeAbiParameters(openingSignatureParams, args[3]);
  assert.equal(gate.minSignaturesRequired, 2);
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
