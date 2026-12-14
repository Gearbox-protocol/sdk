import type { DecodeFunctionDataReturnType } from "viem";
import {
  iCreditFacadeMulticallV310Abi,
  iCreditFacadeV310Abi,
} from "../../../abi/310/generated.js";
import { iCreditFacadeV311Abi } from "../../../abi/311/iCreditFacadeV311.js";
import { iPausableAbi } from "../../../abi/iPausable.js";
import type { BaseContractArgs, ConstructOptions } from "../../base/index.js";
import { BaseContract } from "../../base/index.js";

const facadeActions = [
  ...iCreditFacadeMulticallV310Abi,
  ...iPausableAbi,
] as const;
export const creditFacadeV310Abi = [
  ...iCreditFacadeV310Abi,
  ...facadeActions,
] as const;
export const creditFacadeV311Abi = [
  ...iCreditFacadeV311Abi,
  ...facadeActions,
] as const;
export type CreditFacadeV310Abi = typeof creditFacadeV310Abi;
type abi = CreditFacadeV310Abi | typeof creditFacadeV311Abi;

/**
 * SDK-less facade contract, only needs address
 */
export class CreditFacadeV310BaseContract extends BaseContract<abi> {
  constructor(
    options: ConstructOptions,
    args: Omit<BaseContractArgs<abi>, "abi">,
  ) {
    super(options, {
      ...args,
      abi:
        Number(args.version) >= 311 ? creditFacadeV311Abi : creditFacadeV310Abi,
    });
  }

  protected override parseFunctionParamsV2(
    params: DecodeFunctionDataReturnType<abi>,
    strict?: boolean,
  ): Record<string, unknown> {
    switch (params.functionName) {
      case "openCreditAccount": {
        const [onBehalfOf, calls, referralCode] = params.args;
        return {
          onBehalfOf,
          calls: this.register.parseMultiCallV2([...calls], strict),
          referralCode,
          ...(params.args.length === 4 ? { degenNFTData: params.args[3] } : {}),
        };
      }
      case "closeCreditAccount": {
        const [creditAccount, calls] = params.args;
        return {
          creditAccount,
          calls: this.register.parseMultiCallV2([...calls], strict),
        };
      }
      case "botMulticall":
      case "multicall": {
        const [creditAccount, calls] = params.args;
        return {
          creditAccount,
          calls: this.register.parseMultiCallV2([...calls], strict),
        };
      }
      case "liquidateCreditAccount": {
        const [creditAccount, to, calls] = params.args;
        return {
          creditAccount,
          to,
          calls: this.register.parseMultiCallV2([...calls], strict),
        };
      }
      default:
        return super.parseFunctionParamsV2(params, strict);
    }
  }

  protected override stringifyFunctionParams(
    params: DecodeFunctionDataReturnType<abi>,
  ): string[] {
    switch (params.functionName) {
      case "openCreditAccount": {
        const [onBehalfOf, calls, referralCode] = params.args;
        return [
          this.labelAddress(onBehalfOf),
          this.register.stringifyMultiCall([...calls]).join(", "),
          `${referralCode}`,
          ...(params.args.length === 4 ? [params.args[3]] : []),
        ];
      }
      case "closeCreditAccount": {
        const [creditAccount, calls] = params.args;
        return [
          this.labelAddress(creditAccount),
          this.register.stringifyMultiCall([...calls]).join(", "),
        ];
      }
      case "liquidateCreditAccount": {
        const [creditAccount, to, calls] = params.args;
        return [
          this.labelAddress(creditAccount),
          this.labelAddress(to),
          this.register.stringifyMultiCall([...calls]).join(", "),
        ];
      }
      default:
        return super.stringifyFunctionParams(params);
    }
  }
}
