import type { Bps } from "../../model/index.js";
import {
  DEFAULT_QUOTA_BUFFER_BPS,
  PERCENTAGE_FACTOR,
} from "../../onchain/index.js";
import type { QuotaBufferState } from "../prepare/types.js";

/** Severity of the consumed quota reserve, evaluated without float division. */
export function getQuotaBufferSeverity(
  {
    baseQuota,
    currentQuota,
  }: Pick<QuotaBufferState, "baseQuota" | "currentQuota">,
  quotaBufferBps: Bps = DEFAULT_QUOTA_BUFFER_BPS,
): "warning" | "error" | undefined {
  const bufferedBase = baseQuota * (PERCENTAGE_FACTOR + BigInt(quotaBufferBps));
  if (bufferedBase < currentQuota * 10_450n) {
    return undefined;
  }
  return bufferedBase >= currentQuota * 10_550n ? "error" : "warning";
}
