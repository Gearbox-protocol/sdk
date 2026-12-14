import { type Address, decodeAbiParameters } from "viem";
import {
  signatureDegenNFTAbi,
  signatureDegenNFTStateParams,
} from "../../../abi/signatureDegenNFT.js";
import {
  BaseContract,
  type BaseParams,
  type ConstructOptions,
} from "../../base/index.js";

export const DEGEN_NFT_SIGNATURE = "DEGEN_NFT::SIGNATURE";

export class SignatureDegenNFT extends BaseContract<
  typeof signatureDegenNFTAbi
> {
  public readonly marketConfigurator: Address;
  public readonly contractsRegister: Address;
  public readonly minSignaturesRequired: number;
  public readonly nextDegenNFT: Address;

  constructor(options: ConstructOptions, data: BaseParams) {
    const params = decodeAbiParameters(
      signatureDegenNFTStateParams,
      data.serializedParams,
    );
    super(options, {
      ...data,
      abi: signatureDegenNFTAbi,
      name: "SignatureDegenNFT",
    });
    [
      this.marketConfigurator,
      this.contractsRegister,
      this.minSignaturesRequired,
      this.nextDegenNFT,
    ] = params;
  }
}
