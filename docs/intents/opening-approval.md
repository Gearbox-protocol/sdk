# Signature-gated account opening

Prepare a strategy, loan or empty credit account using the opportunities API. Pass the successful preparation to `sdk.opportunities.execute.buildTx(request)`. For a fresh opening, the builder reads the facade’s current gate and checks its contract type. A signature gate requires a compatible direct facade. Existing-account operations skip signing.

For a signature gate, the SDK posts exactly `chainId`, `creditManager` and `accountOwner` to the aggregator. It accepts a successful JSON response with a nonempty, byte-aligned hex `degenNFTData` and passes those bytes unchanged as the fourth argument to `openCreditAccount`. The contract verifies the nonce, deadline and signatures during simulation or execution.

Callers that need to inspect and verify signatures before building can use `getOpeningApprovalRequirement` and `GearboxAPI.opportunities.requestOpeningApproval`. Explicit `openingApproval` structs and custom signers implementing that helper keep their existing behavior.

The default aggregate endpoint is `https://signer.gear-dev.dev/opening-signatures`. For another deployment, set `openingSignerUrl` on a `GearboxAPI` instance or `offchain.openingSignerUrl` in combined mode. Pass the full aggregate URL, including any deployment prefix such as `/prod/`. Set the option to `null` to disable requests. Applications migrating from `openingSignerRegistries` should replace it with their deployment’s aggregate URL.

## Handling failures

Both `execute.buildTx` and `GearboxAPI.opportunities.requestOpeningApproval` reject on signing failure. Import `isOpeningSignerFailure` from `@gearbox-protocol/sdk/offchain`. After narrowing with this guard, use `error.kind` for branching and `error.title` and `error.description` for display.

| Kind | Trigger |
| --- | --- |
| `denied` | The signer reports `opening-denied`. |
| `marketPaused` | The signer reports `daily-opening-limit` for this wallet and credit manager. |
| `securityCheck` | Recent inflow, AML score pending or deferred screening. The description identifies recent funds only for `recent-inflow`. |
| `generic` | Other signing failures, including gateway throttling, unknown or malformed bodies, timeouts, a missing or malformed encoded payload, and threshold errors reported by the signer. The explicit verification helper also uses this category for invalid approvals. |

For an HTTP failure, `error instanceof OpeningSignerError` exposes the HTTP status, original body, problem type, request ID and parsed `retryAfterSeconds` when available. A retry interval can be seconds or an HTTP date. The SDK returns the failure immediately so the caller can show the decision. Transport and verification exceptions retain their diagnostic classes and causes.

## Verify the staging fork

With the signer-degen-nft fork RPC available in `ETHEREUM_RPC_URL`, run the following from the SDK checkout.

```sh
pnpm install --frozen-lockfile
pnpm build
node scripts/verify-opening.mjs
```

The script imports the built public SDK, attaches to the fork as chain ID 1, prepares an empty mF-ONE account for the screened Anvil #5 borrower, builds the transaction and simulates it with `eth_call`. Override `CREDIT_MANAGER` and `ACCOUNT_OWNER` to check another market or wallet. It asserts one signer POST, compares the response bytes with the decoded facade argument, and simulates each signature alone to check threshold enforcement.

To reproduce the mGLOBAL check with the fork’s greenlisted test wallet, run the verifier with these overrides.

```sh
CREDIT_MANAGER=0x24cCb70bCd6B5962F99eF84FC201a9D2143B9DDd \
ACCOUNT_OWNER=0xfAA7744b9Ed973290A36eE815b5AcC76856583a0 \
node scripts/verify-opening.mjs
```
