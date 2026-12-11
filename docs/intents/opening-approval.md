# Signature-gated account opening

Prepare a strategy, loan or empty credit account using the opportunities API. Pass the successful preparation to `sdk.opportunities.execute.buildTx(request)`. For a fresh opening, the builder uses the facade’s gate address from market state. It reads the NFT type on demand only if warmup or the snapshot did not supply it. Inline approvals require a direct facade at v3.11 or later. Existing-account operations skip signing.

On a loaded credit suite, `creditFacade.degenNFT` is a contract wrapper, or `undefined` for an ungated facade. Use `degenNFT.address` for the address and `degenNFT.contract` for the parsed provider contract. `await degenNFT.load()` loads missing metadata. The wrapper’s `next` property exposes a signature gate’s child. Snapshots retain the raw facade address and save loaded NFT metadata in `creditFacade.degenNFTChain`.

For a signature gate, the SDK posts exactly `chainId`, `creditManager` and `accountOwner` to the aggregator. It accepts a successful JSON response with a nonempty, byte-aligned hex `degenNFTData` and passes those bytes unchanged as the fourth argument to `openCreditAccount`. The contract verifies the nonce, deadline and signatures during simulation or execution.

Custom signers implement `requestOpeningData({ chainId, creditManager, accountOwner })` and return the encoded hex payload. Callers with an existing `openingApproval` can still supply it explicitly.

The default aggregate endpoint is `https://signer.gearbox.finance/opening-signatures`. For another deployment, set `openingSignerUrl` on a `GearboxAPI` instance or `offchain.openingSignerUrl` in combined mode. Pass the full aggregate URL, including any deployment prefix such as `/prod/`. Set the option to `null` to disable requests. Applications migrating from `openingSignerRegistries` should replace it with their deployment’s aggregate URL.

For a standalone approval, pass the signer payload to `onchainSdk.accounts.approveOpening({ creditManager, accountOwner, degenNFTData })`. Submit the returned transaction to the NFT and wait for confirmation. Then build the opening with `onchainSdk.accounts.openCA` and omit the approval data. This flow also works on v3.10 facades.

## Handling failures

Both `execute.buildTx` and `GearboxAPI.opportunities.requestOpeningData` reject on signing failure. Import `isOpeningSignerFailure` from `@gearbox-protocol/sdk/offchain`. After narrowing with this guard, use `error.kind` for branching and `error.title` and `error.description` for display.

The SDK matches the Problem Details `type` directly against the codes below. Unknown types use the generic signing error.

| Kind            | Trigger                                                                                                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `denied`        | The signer reports `opening-denied`.                                                                                                                                              |
| `marketPaused`  | The signer reports `daily-opening-limit` for this wallet and credit manager.                                                                                                      |
| `securityCheck` | The signer reports `recent-inflow`, `aml-score-pending` or `screening-deferred`. The description identifies recent funds only for `recent-inflow`.                                |
| `generic`       | Other signing failures, including gateway throttling, unknown or malformed bodies, timeouts, a missing or malformed encoded payload, and threshold errors reported by the signer. |

For an HTTP failure, `error instanceof OpeningSignerError` exposes the HTTP status, original body, `problemType` as sent, request ID and parsed `retryAfterSeconds` when available. A retry interval can be seconds or an HTTP date. The SDK returns the failure immediately so the caller can show the decision. Transport exceptions retain their diagnostic classes and causes.
