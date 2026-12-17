import type { Abi, AbiParameter, CallParameters, Hex } from "viem";
import { getAddress, keccak256, slice, stringToHex } from "viem";

/**
 * Builds the argument list of a `cast call --trace` command reproducing the call,
 * without the leading `cast` binary, so that it can be spawned directly.
 */
export function getCastTraceArgs(
  params: CallParameters,
  rpcUrl?: string,
): string[] {
  const {
    to,
    data,
    account,
    blockNumber,
    gas,
    gasPrice,
    maxPriorityFeePerGas,
    value,
  } = params;
  const args = ["call", "--trace"];
  if (rpcUrl) {
    args.push("--rpc-url", rpcUrl);
  }
  if (account) {
    args.push(
      "--from",
      typeof account === "string" ? account : account.address,
    );
  }
  if (blockNumber) {
    args.push("--block", blockNumber.toString());
  }
  if (gas) {
    args.push("--gas-limit", gas.toString());
  }
  if (gasPrice) {
    args.push("--gas-price", gasPrice.toString());
  }
  if (maxPriorityFeePerGas) {
    args.push("--priority-gas-price", maxPriorityFeePerGas.toString());
  }
  if (value) {
    args.push("--value", value.toString());
  }
  return [...args, to, data].filter(Boolean) as string[];
}

export function generateCastTraceCall(
  params: CallParameters,
  rpcUrl?: string,
): string {
  return ["cast", ...getCastTraceArgs(params, rpcUrl)].join(" ");
}

/**
 * Contents of foundry's signatures cache (`~/.foundry/cache/signatures`),
 * which cast uses to decode selectors offline.
 */
export interface CastSignatures {
  /**
   * 4-byte selector to `name(types)`
   */
  functions: Record<Hex, string>;
  /**
   * 4-byte selector to `name(types)`
   */
  errors: Record<Hex, string>;
  /**
   * topic0 to `event Name(type indexed name, ...)`
   */
  events: Record<Hex, string>;
}

/**
 * Builds a foundry signatures cache from ABIs, so that cast decodes their
 * functions, errors and events without external lookups.
 * When several entries share a selector, the first one wins.
 * Anonymous events are skipped, they have no topic0.
 */
export function buildCastSignatures(abis: readonly Abi[]): CastSignatures {
  const result: CastSignatures = { functions: {}, errors: {}, events: {} };
  for (const abi of abis) {
    for (const item of abi) {
      if (item.type === "function" || item.type === "error") {
        const signature = `${item.name}(${formatCanonicalParams(item.inputs)})`;
        const selector = slice(keccak256(stringToHex(signature)), 0, 4);
        const target =
          item.type === "function" ? result.functions : result.errors;
        target[selector] ??= signature;
      } else if (item.type === "event" && !item.anonymous) {
        const topic0 = keccak256(
          stringToHex(`${item.name}(${formatCanonicalParams(item.inputs)})`),
        );
        const params = item.inputs
          .map(p =>
            [formatCanonicalType(p), p.indexed ? "indexed" : "", p.name]
              .filter(Boolean)
              .join(" "),
          )
          .join(", ");
        result.events[topic0] ??= `event ${item.name}(${params})`;
      }
    }
  }
  return result;
}

function formatCanonicalParams(params: readonly AbiParameter[]): string {
  return params.map(formatCanonicalType).join(",");
}

function formatCanonicalType(param: AbiParameter): string {
  if (param.type.startsWith("tuple") && "components" in param) {
    return `(${formatCanonicalParams(param.components)})${param.type.slice("tuple".length)}`;
  }
  return param.type;
}

export interface FoundryTracingConfigOptions {
  /**
   * `[address, label]` pairs. Addresses are compared case-insensitively,
   * on a duplicate the last label wins.
   */
  labels: Iterable<readonly [string, string]>;
}

/**
 * Formats a foundry config (pass its path in `FOUNDRY_CONFIG`) that makes
 * cast show labels instead of raw addresses in traces.
 */
export function formatFoundryTracingConfig(
  options: FoundryTracingConfigOptions,
): string {
  const labels = new Map<string, string>();
  for (const [address, label] of options.labels) {
    labels.set(getAddress(address), label);
  }
  const lines = ["[tracing.labels]"];
  for (const [address, label] of labels) {
    lines.push(`"${address}" = ${toTomlString(label)}`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * TOML basic string. Control characters are dropped rather than escaped:
 * a label is never meant to contain them.
 */
function toTomlString(value: string): string {
  const escaped = value
    // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"');
  return `"${escaped}"`;
}
