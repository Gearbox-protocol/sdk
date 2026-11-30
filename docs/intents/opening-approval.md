# Signature-gated account opening

Prepare a strategy, loan or empty credit account using the opportunities API. Pass the successful preparation to `sdk.opportunities.execute.buildTx(request)`. For fresh signature-gated openings, the builder reads the facade’s gate, the owner’s next nonce, the ACL and the threshold. Existing-account operations skip signing.

The SDK selects the first endpoint configured for the chain and market configurator whose primary signer holds the on-chain role. It posts exactly `chainId`, `creditManager` and `accountOwner` to the aggregator. It verifies the EIP-712 digest, recovers each signer, checks their authorization, order and threshold, and checks that the encoded bytes agree with the signatures. The facade’s fourth `openCreditAccount` argument is the returned `degenNFTData`. Previously assembled approvals containing just the signature structs remain usable.

Both onchain and combined mode use the default registry. For custom endpoints, set `offchain.openingSignerRegistries` in combined mode or on a `GearboxAPI` instance. Supply the deployment’s complete aggregate URL and primary signer address. For example, staging uses `https://signer.gear-dev.dev/opening-signatures`. A configured production gateway retains its `/prod/` prefix. Existing URLs ending in `/sign` are migrated to the aggregate route.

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
