import { readFileSync } from "node:fs";
import {
  custom,
  decodeFunctionResult,
  encodeFunctionResult,
  zeroAddress,
} from "viem";
import { expect, it, vi } from "vitest";
import {
  marketCompressorAbi,
  marketCompressorV311Abi,
} from "../../abi/compressors/marketCompressor.js";
import { json_parse, OnchainSDK } from "../index.js";

it.each([310, 311])(
  "loads the gate address from MarketCompressor %i",
  version => {
    const snapshot = json_parse(
      readFileSync(
        new URL(
          "../preview/__fixtures__/Mainnet-25432463-securitize.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const sdk = new OnchainSDK("Mainnet", {
      transport: custom({
        request: () => {
          throw new Error("unexpected RPC");
        },
      }),
    });
    sdk.hydrate(snapshot);
    const [market] = sdk.marketRegister.state.markets;
    const [suite] = market.creditManagers;
    const expected = suite.creditFacade.degenNFT;
    expect(expected).not.toBe(zeroAddress);

    // Replay the two wire layouts through the real register load callback.
    const data =
      version === 310
        ? encodeFunctionResult({
            abi: marketCompressorAbi,
            functionName: "getMarkets",
            result: [market],
          })
        : encodeFunctionResult({
            abi: marketCompressorV311Abi,
            functionName: "getMarkets",
            result: [
              {
                ...market,
                creditManagers: market.creditManagers.map(cm => ({
                  ...cm,
                  creditFacade: {
                    ...cm.creditFacade,
                    degenNFTParams: {
                      ...cm.creditFacade.baseParams,
                      addr: cm.creditFacade.degenNFT,
                    },
                  },
                })),
              },
            ],
          });
    vi.spyOn(sdk.addressProvider, "mustGetLatest").mockReturnValue([
      zeroAddress,
      version,
    ]);
    const [load] = sdk.marketRegister.getLoadMulticalls([market.configurator]);
    load.onResult(
      decodeFunctionResult({
        abi: load.call.abi,
        functionName: "getMarkets",
        data,
      }),
    );
    expect(
      sdk.marketRegister.findCreditManager(suite.creditManager.baseParams.addr)
        .creditFacade.degenNFT,
    ).toBe(expected);
  },
);
