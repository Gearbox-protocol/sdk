# SDK Migration Guide

Migration notes between consecutive versions of `@gearbox-protocol/sdk` that
introduce consumer-visible breaking changes. New sections are appended below
as future releases ship.

## v17.x — rewards live on sdk.rewards

`RewardsService` and the `@gearbox-protocol/sdk/rewards` entry point are gone.
Rewards are read through the `rewards` namespace of `GearboxSDK`, which takes
the API keys in its options; the reward types moved to the model.

**Before:**

```typescript
import { RewardsService, type Reward } from "@gearbox-protocol/sdk/rewards";

const rewards = new RewardsService(multichainSdk, {
  merklApiKey,
  turtleApiKey,
});
const { data } = await rewards.list(wallet);
```

**After:**

```typescript
import { GearboxSDK } from "@gearbox-protocol/sdk";
import type { Reward } from "@gearbox-protocol/sdk/model";

const sdk = new GearboxSDK({
  ...options,
  rewards: { merklApiKey, turtleApiKey },
});
const { data } = await sdk.rewards.list(wallet);
```

```diff
- import type { MerklReward, PointsReward, Reward } from "@gearbox-protocol/sdk/rewards";
+ import type { MerklReward, PointsReward, Reward } from "@gearbox-protocol/sdk/model";
- import type { MerkleXYZUserRewardsV4Response, TurtleWalletRewards } from "@gearbox-protocol/sdk/rewards";
+ import type { MerkleXYZUserRewardsV4Response, TurtleWalletRewards } from "@gearbox-protocol/sdk";
- import { MerklRequestFailedError, TurtleRequestFailedError } from "@gearbox-protocol/sdk/rewards";
+ import { MerklRequestFailedError, TurtleRequestFailedError } from "@gearbox-protocol/sdk";
```

---

## v17.x — rewards are read through a service

`getRewardsMultichain` is replaced by `RewardsService`. The API keys move to
its constructor; `list` returns the same `DataResponse<Reward[]>`.

**Before:**

```typescript
const { data } = await getRewardsMultichain({
  sdk,
  wallet,
  merklApiKey,
  turtleApiKey,
});
```

**After:**

```typescript
const rewards = new RewardsService(sdk, { merklApiKey, turtleApiKey });
const { data } = await rewards.list(wallet);
```

---

## v17.x — one rewards read for every source

`getMerklRewardsMultichain` is replaced by `getRewardsMultichain`, which lists
Merkl campaigns and the Gearbox organisation's Turtle streams in one
`DataResponse<Reward[]>`. `toMerklRewards` and `MerklRewardsSdk` are no longer
exported.

**Before:**

```typescript
const { data } = await getMerklRewardsMultichain({ sdk, wallet, apiKey });
```

**After:**

```typescript
const { data } = await getRewardsMultichain({
  sdk,
  wallet,
  merklApiKey,
  turtleApiKey, // Turtle is skipped without one
});
```

Every reward carries `source: "merkl" | "turtle"`, which a consumer constructing
a `MerklReward` (a fixture or a mock) has to fill. A `Reward` is either a
`MerklReward` or a `PointsReward`, whose `points` replaces `amount`.

---

## v16.x — an opening that pays out is valued net of it

`OpenStrategyPositionPreview` gained `collateralWithdrawn`, the tokens the
opening hands back to the wallet, and the values beside it are now taken after
them: `estTotalValue` is what the account keeps, `estNetValue` that less the
debt, with `estBorrowRate` and `estLeverage` following from the corrected
total.

Before, an opening was valued as though everything it drew stayed behind. That
holds for a leveraged opening, which withdraws nothing, and its previews are
unchanged. It does not hold for a borrow, which sweeps the loan out to the
wallet: one previewed as worth collateral + debt with the collateral as its
equity, where it is worth the collateral and the wallet's share of it is the
collateral less the debt.

A consumer that displays the preview needs no change and starts showing the
corrected figures. One that _constructs_ an `OpenStrategyPositionPreview` — a
fixture or a mock — has one field to fill.

---

## v16.x — an empty account is its own method

`openNewStrategy({ empty: true })` is gone. Opening an account that holds
nothing is `prepare.openEmptyCreditAccount(strategy)`, which takes the market
and nothing else, and `execute.buildTx` takes the matching
`kind: "openEmpty"` request.

**Before:**

```typescript
const sim = await prepare.openNewStrategy(strategy, { empty: true });
if (!sim.ok) return;
const tx = await execute.buildTx({
  kind: "open",
  chainId,
  creditManager,
  wallet,
  sim,
  collateral: [],
  ethAmount: 0n,
});
```

**After:**

```typescript
const sim = await prepare.openEmptyCreditAccount(strategy);
if (!sim.ok) return;
const tx = await execute.buildTx({
  kind: "openEmpty",
  chainId,
  creditManager,
  wallet,
  sim,
});
```

The result carries no state, only the block it was computed at: an account that
holds nothing and owes nothing has no collateral to value, no debt to weigh and
no health factor to read. Its failure half is narrower for the same reason —
`creditManagerPaused`, `marketExpired` and `unexpectedFailure`, and nothing
else.

`OpenStrategyParams` is a plain interface again rather than a union, so
`collateral` and `leverage` are always required. `params.creditAccount` is
untouched: an opening still runs on an account the wallet already holds, and
what it requires of one has not changed.

---

## v16.x — borrowing against collateral

`prepare.borrow` opens an account, puts up collateral, draws a loan and pays it
out to the wallet in one transaction, and `execute.buildTx` takes the matching
`kind: "borrow"` request. `prepare.maxBorrow` answers the largest loan a given
collateral carries, synchronously and outside the `SDKReturn` envelope, the way
`leverageBand` does. All three are additions: no existing method changed.

`borrow` takes `creditAccount` as `openNewStrategy` does, drawing the loan on an
account the wallet already holds instead of opening another, so it can answer
`creditAccountNotFound` and `creditAccountNotEmpty` too.

Only a consumer that _implements_ `IOpportunitiesPrepare` or switches
exhaustively over `PrepareRequest["kind"]` has anything to do — two methods and
one case respectively. Everyone else needs no change.

---

## v16.x — reusing a pre-opened account

`openNewStrategy` takes `params.creditAccount`, and it can be refused:
`creditAccountNotFound` when the SDK cannot find the account or it belongs to
another credit manager, `creditAccountNotEmpty` when it carries debt or quotas.
A consumer that dispatches exhaustively over the method's error union — a
`Record<code, …>` or a `switch` with a `never` check — has two cases to add. A
consumer that reads `error.message` needs no change.

---

## v16.x — wallet-wide Merkl rewards

`getMerklRewards` is gone. Rewards are read for the whole wallet at once, and
the read reports what happened on each chain.

### Summary of changes

- **`getMerklRewards`, `GetMerklRewardsProps` and its `reportError` callback removed.** Use `getMerklRewardsMultichain`, which fans out over the chains a `MultichainSDK` carries and answers the read model's `DataResponse` envelope.
- **A chain that could not be reached is now distinguishable from one with nothing to claim.** The old call resolved an empty list either way and only whispered the difference through `reportError`; the new one reports `status: "error"` in `meta.chains` for the first and `status: "success"` with no rewards for the second.
- **The Merkl transport no longer uses `axios`.** It is `fetch`, with a per-attempt timeout and a fallback to the Angle mirror on a non-2xx as well as on a transport failure.
- **`axios` is no longer a peer dependency.** Nothing in the SDK imports it any more, so consumers need not install it on the SDK's behalf. It still arrives transitively through `@redstone-finance/utils`, which is a regular dependency.
- **The APY/points types and `PoolPointsAPI` are removed** — everything the `./rewards` entry point exported besides the Merkl read. See below.

---

### Read every chain at once instead of fanning out yourself

**Before:**

```typescript
import {
  getMerklRewards,
  type MerklReward,
} from "@gearbox-protocol/sdk/rewards";

const rewards: MerklReward[] = [];
for (const chain of multichainSDK.chains.values()) {
  rewards.push(
    ...(await getMerklRewards({
      sdk: chain,
      account: wallet,
      apiKey,
      // the only way to learn a chain was down: it resolves `[]` regardless
      reportError: error => report(chain.chainId, error),
    })),
  );
}
```

**After:**

```typescript
import { getMerklRewardsMultichain } from "@gearbox-protocol/sdk/rewards";

const { data, meta } = await getMerklRewardsMultichain({
  sdk: multichainSDK,
  wallet,
  apiKey,
});

for (const chain of meta.chains) {
  if (chain.status === "error") report(chain.chainId, chain.error);
}
```

`chainIds` narrows the fan-out to a subset; omit it to ask every chain the
handle carries. An id the handle has no chain for is dropped rather than
reported — absence from `meta.chains` means the chain was never asked.

---

### The APY and points surface is gone

Removed from `@gearbox-protocol/sdk/rewards`, with no replacement in the SDK:

- the output schema — `Output`, `DataResult`, `GearAPY`, `GearAPYDetails`, `TokenOutputDetails`, `PoolOutputDetails`, `Apy`, `ApyDetails`, `FarmInfo`, `DebtReward`, `ExtraCollateralAPY`, `ExternalApy`, `PoolExtraApy`, `PointsReward`, `PointsInfo`, `PoolPointsInfo`, `ExtraCollateralPointsInfo`
- the points helper — `PoolPointsAPI` (`getTotalTokensOnProtocol`, `getPointsByPool`), `PoolPointsBase`, `getKeyForPoolPointsInfo`, `GetPointsByPoolProps`, `GetTotalTokensOnProtocolProps`, `TokenData`

None of it was reachable from the SDK's own read model: these types described the JSON the
separate APY service publishes, and the helper called that service's `/v1/getBalanceAt` route
directly. A consumer that still needs them should own them — the shape belongs to whoever
produces the payload, not to the SDK, and at least one consumer already keeps its own copy.

`./rewards` now exports the Merkl read and nothing else.

---

## v14.x → v14.10

> Despite being a minor bump, `v14.10.0` introduced consumer-visible breaking
> changes. A short-lived `v15.0.0-next.{1,2,3}` prerelease line carried the
> same changes but was never released as stable — `^14.10.0` is the supported
> upgrade target.

### Summary of changes

- **`sdk.accounts` and `sdk.pools` are now built for you.** `OnchainSDK` instantiates a `CreditAccountsServiceV310` and a `PoolService` in its constructor and exposes them as `sdk.accounts` (`ICreditAccountsService`) and `sdk.pools` (`IPoolsService`). You no longer create these services manually.
- **`createCreditAccountService` factory removed.** Use `sdk.accounts` directly.
- **`AbstractCreditAccountService` removed.** Its functionality was merged into `CreditAccountsServiceV310`.
- **`CreditAccountServiceV310` renamed to `CreditAccountsServiceV310`** (note the plural `Accounts`).

---

### Use `sdk.accounts` instead of `createCreditAccountService`

**Before:**

```typescript
import { createCreditAccountService } from "@gearbox-protocol/sdk";

const accounts = createCreditAccountService(sdk, 310);
const data = await accounts.getCreditAccountData(account);
```

**After:**

```typescript
const data = await sdk.accounts.getCreditAccountData(account);
```

### Use `sdk.pools` instead of `new PoolService(sdk)`

**Before:**

```typescript
import { PoolService } from "@gearbox-protocol/sdk";

const pools = new PoolService(sdk);
pools.getDepositTokensIn(pool);
```

**After:**

```typescript
sdk.pools.getDepositTokensIn(pool);
```

### Rename `CreditAccountServiceV310` → `CreditAccountsServiceV310`

```diff
- import { CreditAccountServiceV310 } from "@gearbox-protocol/sdk";
+ import { CreditAccountsServiceV310 } from "@gearbox-protocol/sdk";
```

### Automated migration

An agent skill ships with this repo at
[`skills/gearbox-sdk-v14.x-to-v14.10`](skills/gearbox-sdk-v14.x-to-v14.10/SKILL.md).

```bash
npx skills add Gearbox-protocol/sdk --skill gearbox-sdk-v14.x-to-v14.10
```

---

## v13 → v14

### Summary of changes

- **`OnchainSDK`** — renamed from `GearboxSDK`, single-chain entry point
- **Instantiation is now two steps**: `new OnchainSDK(network, clientOptions, options)` then `await sdk.attach()` or `sdk.hydrate(state)`
- **Network is explicit**: you pass a `NetworkType` string (e.g. `"Mainnet"`) to the constructor instead of relying on auto-detection
- **`blockNumber`, `addressProvider`, `marketConfigurators`** moved out of constructor options into `AttachOptions`
- **`reattach()` / `rehydrate()`** — dropped entirely (create a new instance instead)
- **hooks** dropped from OnchainSDK
- **`MultichainSDK`** — new class wrapping multiple `OnchainSDK` instances (one per chain)

---

### Imports

```diff
- import { GearboxSDK } from "@gearbox-protocol/sdk";
+ import { OnchainSDK } from "@gearbox-protocol/sdk";
```

### Creating and attaching the SDK

**Before:**

```typescript
const sdk = await GearboxSDK.attach({
  rpcURLs: [RPC_URL],
  timeout: 480_000,
  logger,
  blockNumber: 24736900,
  plugins: {
    bots: new BotsPlugin(),
  },
});
```

**After:**

```typescript
const sdk = new OnchainSDK(
  "Mainnet", // explicit network
  { rpcURLs: [RPC_URL], timeout: 480_000 }, // client options
  {
    // SDK options
    logger,
    plugins: {
      bots: new BotsPlugin(),
    },
  },
);
await sdk.attach({ blockNumber: 24736900 }); // attach options
```

Key differences:

- Network type (`"Mainnet"`, `"Arbitrum"`, etc.) is now a **required** constructor argument
- Client connection config and SDK options are separate arguments
- `blockNumber`, `addressProvider`, `marketConfigurators` move to `attach()`
- Constructor is sync; `attach()` is async

### Hydrating from saved state

**Before:**

```typescript
const sdk = await GearboxSDK.hydrate(savedState, {
  rpcURLs: [RPC_URL],
  logger,
});
```

**After:**

```typescript
const sdk = new OnchainSDK("Mainnet", { rpcURLs: [RPC_URL] }, { logger });
sdk.hydrate(savedState, { redstone, pyth }); // synchronous
```

### Removed methods

| Old                  | Replacement                        |
| -------------------- | ---------------------------------- |
| `sdk.reattach(...)`  | Create a new `OnchainSDK` instance |
| `sdk.rehydrate(...)` | Create a new `OnchainSDK` instance |

### Removed hooks

Instead of `sdk.addHook('syncState', handler)` await sync and run your code:

```
const success = await sdk.syncState()
if (success) {
  await myFn(sdk.currentBlock);
}
```

If you need to subscribe to block changes there's now new async helper that acts as mutex for onBlock callback

```
const unwatch = watchBlocksAsync(client, {
  onBlock: async (block, prevBlock) => {
    console.log("new block", block.number);
  },
  onDrop: (block) => {
    console.log("dropped block", block.number);
  },
  onError: (err) => {
    console.error(err);
  },
});
```

### Automated migration

An agent skill ships with this repo at
[`skills/gearbox-sdk-v13-to-v14`](skills/gearbox-sdk-v13-to-v14/SKILL.md).

```bash
npx skills add Gearbox-protocol/sdk --skill gearbox-sdk-v13-to-v14
```
