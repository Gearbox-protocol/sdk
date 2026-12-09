import type { IrmState, RateCurve } from "../../model/index.js";
import {
  borrowRateAtUtilization,
  type RateModelParams,
  rateCurveUtilizations,
  supplyRateAtUtilization,
} from "../../onchain/market/pool/math.js";

/** Evaluates an IRM returned by the pending-updates API into chart-ready basis points. */
export function rateCurveFromUpdate(state: IrmState): RateCurve {
  const params: RateModelParams = {
    U1: Math.round(state.U_1 * 100),
    U2: Math.round(state.U_2 * 100),
    Rbase: Math.round(state.R_base * 100),
    Rslope1: Math.round(state.R_slope1 * 100),
    Rslope2: Math.round(state.R_slope2 * 100),
    Rslope3: Math.round(state.R_slope3 * 100),
    isBorrowingMoreU2Forbidden: state.isBorrowingMoreU2Forbidden,
  };
  return {
    borrowingLimitUtilization: params.isBorrowingMoreU2Forbidden
      ? params.U2
      : null,
    points: rateCurveUtilizations(params).map(utilization => ({
      utilization,
      borrowApy: borrowRateAtUtilization(utilization, params),
      supplyApy: supplyRateAtUtilization(utilization, params),
    })),
  };
}
