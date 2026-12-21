import type { Address } from "viem";
import type { OnchainSDK } from "../../onchain/index.js";
import type { AnvilClient } from "../createAnvilClient.js";
import { DealMinter } from "./DealMinter.js";
import { DirectMinter } from "./DirectMinter.js";
import { FallbackMinter } from "./FallbackMinter.js";
import { TransferMinter } from "./TransferMinter.js";
import type { IMinter, MinterOptions } from "./types.js";

export function createMinter(
  sdk: OnchainSDK,
  anvil: AnvilClient,
  _token: Address,
  options?: MinterOptions,
): IMinter {
  // Put recipies for other tokens here
  return new FallbackMinter(sdk, anvil, [
    new DealMinter(sdk, anvil),
    new DirectMinter(sdk, anvil, options),
    new TransferMinter(sdk, anvil, options),
  ]);
}
