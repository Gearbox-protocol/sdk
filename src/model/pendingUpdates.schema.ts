import { z } from "zod/v4";
import { ZodAddress } from "../onchain/utils/zod.js";
import type { CreditSuiteUpdate, MarketUpdate } from "./pendingUpdates.js";
import { timestampSchema, tokenSchema } from "./primitives.schema.js";

const token = tokenSchema.omit({ chainId: true, assetType: true });
const numberChange = z.object({ old: z.number(), new: z.number() });
const fees = z.object({
  feeLiquidation: z.number(),
  liquidationPremium: z.number(),
  feeLiquidationExpired: z.number(),
  liquidationPremiumExpired: z.number(),
});
const irm = z.object({
  U_1: z.number(),
  U_2: z.number(),
  R_base: z.number(),
  R_slope1: z.number(),
  R_slope2: z.number(),
  R_slope3: z.number(),
  isBorrowingMoreU2Forbidden: z.boolean(),
});
const common = [
  z.object({
    functionName: z.literal("updateInterestRateModel"),
    stateChange: z.object({ old: irm, new: irm }),
  }),
  z.object({
    functionName: z.enum(["setPriceFeed", "setReservePriceFeed"]),
    token,
    stateChange: z.object({ old: ZodAddress().nullable(), new: ZodAddress() }),
  }),
  z.object({ functionName: z.enum(["pause", "unpause"]) }),
] as const;

export const marketUpdateSchema = z.object({
  eta: timestampSchema,
  affectedCreditSuites: z.array(ZodAddress()),
  updates: z.array(
    z.discriminatedUnion("functionName", [
      ...common,
      z.object({
        functionName: z.literal("setRate"),
        token,
        stateChange: z.object({ old: z.number().nullable(), new: z.number() }),
      }),
      z.object({
        functionName: z.literal("addToken"),
        token,
        priceFeed: ZodAddress(),
      }),
      z.object({
        functionName: z.literal("createCreditSuite"),
        name: z.string(),
      }),
      z.object({
        functionName: z.literal("setTokenLimit"),
        token,
        stateChange: numberChange,
      }),
      z.object({
        functionName: z.literal("setTotalDebtLimit"),
        stateChange: numberChange,
      }),
    ]),
  ),
}) satisfies z.ZodType<MarketUpdate>;

export const creditSuiteUpdateSchema = z.object({
  eta: timestampSchema,
  updates: z.array(
    z.discriminatedUnion("functionName", [
      ...common,
      z.object({
        functionName: z.literal("setCreditManagerDebtLimit"),
        stateChange: numberChange,
      }),
      z.object({
        functionName: z.literal("addCollateralToken"),
        token,
        lt: z.number(),
      }),
      z.object({
        functionName: z.literal("rampLiquidationThreshold"),
        token,
        rampStart: timestampSchema,
        rampDuration: z.number().nonnegative(),
        stateChange: numberChange,
      }),
      z.object({
        functionName: z.literal("setFees"),
        stateChange: z.object({ old: fees, new: fees }),
      }),
      z.object({ functionName: z.enum(["allowToken", "forbidToken"]), token }),
    ]),
  ),
}) satisfies z.ZodType<CreditSuiteUpdate>;
