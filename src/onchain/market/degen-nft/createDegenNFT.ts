import { decodeAbiParameters, isAddressEqual } from "viem";
import { RWA_FACTORY_SECURITIZE } from "../../../model/index.js";
import {
  type BaseParams,
  ChainContractsRegister,
  type ConstructOptions,
} from "../../base/index.js";
import { bytes32ToString } from "../../utils/index.js";
import { DEGEN_NFT_MIDAS } from "../rwa/midas/constants.js";
import { MidasDegenNFT } from "../rwa/midas/MidasDegenNFT.js";
import { DEGEN_NFT_SECURITIZE } from "../rwa/securitize/constants.js";
import type { SecuritizeRWAFactory } from "../rwa/securitize/SecuritizeRWAFactory.js";
import type { IDegenNFT } from "../rwa/types.js";
import { DEGEN_NFT_SIGNATURE, SignatureDegenNFT } from "./SignatureDegenNFT.js";

export type DegenNFT = IDegenNFT | SignatureDegenNFT;

export function createDegenNFT(
  options: ConstructOptions,
  data: BaseParams,
): DegenNFT | undefined {
  switch (bytes32ToString(data.contractType)) {
    case DEGEN_NFT_SIGNATURE:
      return new SignatureDegenNFT(options, data);
    case DEGEN_NFT_MIDAS:
      return new MidasDegenNFT(options, data);
    case DEGEN_NFT_SECURITIZE: {
      const [factoryAddress] = decodeAbiParameters(
        [{ type: "address" }],
        data.serializedParams,
      );
      const register =
        options instanceof ChainContractsRegister
          ? options
          : "register" in options
            ? options.register
            : undefined;
      const factory =
        register?.getContract<SecuritizeRWAFactory>(factoryAddress);
      if (
        factory?.contractType === RWA_FACTORY_SECURITIZE &&
        isAddressEqual(factory.degenNFT.address, data.addr)
      )
        return factory.degenNFT;
      return undefined;
    }
    default:
      return undefined;
  }
}
