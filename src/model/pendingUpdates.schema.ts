import { z } from "zod/v4";
import { ZodAddress } from "../onchain/utils/zod.js";
import { apyBreakdownSchema, rateCurveSchema } from "./opportunities.schema.js";
import type {
  CreditSuiteUpdate,
  MarketUpdate,
  PositionPendingUpdate,
} from "./pendingUpdates.js";
import {
  bpsSchema,
  leverageSchema,
  timestampSchema,
  tokenAmountSchema,
  tokenSchema,
} from "./primitives.schema.js";

const fees = z.object({
  liquidationFee: bpsSchema,
  liquidationPremium: bpsSchema,
  liquidationFeeExpired: bpsSchema,
  liquidationPremiumExpired: bpsSchema,
});

function change<S extends z.ZodType>(schema: S) {
  return z.object({ old: schema, new: schema });
}

const common = [
  z.object({
    functionName: z.literal("updateInterestRateModel"),
    stateChange: change(rateCurveSchema),
  }),
  z.object({
    functionName: z.enum(["setPriceFeed", "setReservePriceFeed"]),
    token: tokenSchema,
    stateChange: z.object({
      old: ZodAddress().nullable(),
      new: ZodAddress(),
    }),
  }),
  z.object({
    functionName: z.literal("setRate"),
    token: tokenSchema,
    stateChange: change(bpsSchema),
  }),
] as const;

export const marketUpdateSchema = z.object({
  eta: timestampSchema,
  affectedCreditSuites: z.array(ZodAddress()),
  updates: z.array(
    z.discriminatedUnion("functionName", [
      ...common,
      z.object({ functionName: z.enum(["pause", "unpause"]) }),
      z.object({
        functionName: z.literal("addToken"),
        token: tokenSchema,
        priceFeed: ZodAddress(),
      }),
      z.object({
        functionName: z.literal("createCreditSuite"),
        name: z.string(),
      }),
      z.object({
        functionName: z.literal("setTokenLimit"),
        token: tokenSchema,
        stateChange: change(tokenAmountSchema),
      }),
      z.object({
        functionName: z.literal("setTotalDebtLimit"),
        stateChange: change(tokenAmountSchema),
      }),
    ]),
  ),
}) satisfies z.ZodType<MarketUpdate>;

const accountActions = [
  ...common,
  z.object({
    functionName: z.enum(["pause", "unpause"]),
    target: z.enum(["market", "creditManager"]),
  }),
  z.object({
    functionName: z.literal("rampLiquidationThreshold"),
    token: tokenSchema,
    rampStart: timestampSchema,
    rampDuration: z.number().nonnegative(),
    stateChange: change(bpsSchema),
  }),
  z.object({
    functionName: z.literal("setFees"),
    stateChange: change(fees),
  }),
  z.object({
    functionName: z.enum(["allowToken", "forbidToken"]),
    token: tokenSchema,
  }),
  z.object({
    functionName: z.enum(["upgradeCreditFacade", "setExpirationDate"]),
    stateChange: change(
      z.object({
        expirable: z.boolean(),
        expirationDate: timestampSchema.nullable(),
      }),
    ),
  }),
] as const;
const strategies = z
  .array(
    z.object({
      token: tokenSchema,
      leverage: change(leverageSchema),
      netApy: change(bpsSchema),
    }),
  )
  .optional();

export const creditSuiteUpdateSchema = z.object({
  eta: timestampSchema,
  strategies,
  updates: z.array(
    z
      .discriminatedUnion("functionName", [
        ...accountActions,
        z.object({
          functionName: z.literal("setCreditManagerDebtLimit"),
          stateChange: change(tokenAmountSchema),
        }),
        z.object({
          functionName: z.literal("addCollateralToken"),
          token: tokenSchema,
          lt: bpsSchema,
        }),
      ])
      .and(z.object({ strategies })),
  ),
}) satisfies z.ZodType<CreditSuiteUpdate>;

const accountMetrics = {
  healthFactor: change(bpsSchema).nullable().optional(),
  netApy: change(apyBreakdownSchema).optional(),
};
export const positionPendingUpdateSchema = z.object({
  eta: timestampSchema,
  ...accountMetrics,
  updates: z.array(
    z
      .discriminatedUnion("functionName", accountActions)
      .and(z.object(accountMetrics)),
  ),
}) satisfies z.ZodType<PositionPendingUpdate>;
