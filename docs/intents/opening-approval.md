# Signature-gated account opening

Prepare a strategy, loan or empty credit account using the opportunities API. Pass the successful preparation to `sdk.opportunities.execute.buildTx(request)`. For fresh signature-gated openings, the builder reads the facade’s gate, the owner’s next nonce, the ACL and the threshold. Existing-account operations skip signing.

The SDK posts exactly `chainId`, `creditManager` and `accountOwner` to the aggregator. It verifies the EIP-712 digest, recovers each signer, checks their authorization, order and threshold, and checks that the encoded bytes agree with the signatures. The facade’s fourth `openCreditAccount` argument is the returned `degenNFTData`. Previously assembled approvals containing just the signature structs remain usable.

The default aggregate endpoint is `https://signer.gear-dev.dev/opening-signatures`. For another deployment, set `openingSignerUrl` on a `GearboxAPI` instance or `offchain.openingSignerUrl` in combined mode. Pass the full aggregate URL, including any deployment prefix such as `/prod/`. Set the option to `null` to disable requests. Applications migrating from `openingSignerRegistries` should replace it with their deployment’s aggregate URL.

## Handling failures

Both `execute.buildTx` and `GearboxAPI.opportunities.requestOpeningApproval` reject on signing failure. Import `isOpeningSignerFailure` from `@gearbox-protocol/sdk/offchain`. After narrowing with this guard, use `error.kind` for branching and `error.title` and `error.description` for display.

| Kind | Trigger |
| --- | --- |
| `denied` | The signer reports `opening-denied`. |
| `marketPaused` | The signer reports `daily-opening-limit` for this wallet and credit manager. |
| `securityCheck` | Recent inflow, AML score pending or deferred screening. The description identifies recent funds only for `recent-inflow`. |
| `generic` | Other signing failures, including gateway throttling, unknown or malformed bodies, timeouts, invalid approvals and insufficient signatures. |

For an HTTP failure, `error instanceof OpeningSignerError` exposes the HTTP status, original body, problem type, request ID and parsed `retryAfterSeconds` when available. A retry interval can be seconds or an HTTP date. The SDK returns the failure immediately so the caller can show the decision. Transport and verification exceptions retain their diagnostic classes and causes.

## Verify the staging fork

With the signer-degen-nft fork RPC available in `ETHEREUM_RPC_URL`, run the following from the SDK checkout.

```sh
pnpm install --frozen-lockfile
pnpm build
node scripts/verify-opening.mjs
```

The script imports the built public SDK, attaches to the fork as chain ID 1, prepares an empty mF-ONE account for the screened Anvil #5 borrower, builds the transaction and simulates it with `eth_call`. Override `CREDIT_MANAGER` and `ACCOUNT_OWNER` to check another market or wallet. For the fork’s two mGLOBAL suites, set `ACCOUNT_OWNER=0xfAA7744b9Ed973290A36eE815b5AcC76856583a0` to use the greenlisted test wallet.
