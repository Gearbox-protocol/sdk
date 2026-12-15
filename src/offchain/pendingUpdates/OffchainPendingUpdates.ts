import { z } from "zod/v4";
import type {
  CreditManagerPendingUpdateSubject,
  CreditSuiteUpdate,
  MarketUpdate,
  PendingUpdate,
  PendingUpdateSubject,
  PoolPendingUpdateSubject,
  PositionPendingUpdate,
  PositionPendingUpdateSubject,
} from "../../model/pendingUpdates.js";
import {
  creditSuiteUpdateSchema,
  marketUpdateSchema,
  positionPendingUpdateSchema,
} from "../../model/pendingUpdates.schema.js";
import { responseSchema } from "../../model/response.schema.js";
import { AbstractOffchainNamespace } from "../AbstractOffchainNamespace.js";
import type { GearboxAPIOptions } from "../types.js";

// Older deployments return the array directly. Both formats decode to the same list.
function pendingUpdatesResponse<S extends z.ZodType>(schema: S) {
  return z.union([
    responseSchema(schema).transform(({ data }) => data),
    schema,
  ]);
}

/** Queued parameter changes; executed and cancelled operations are excluded by the backend. */
export class OffchainPendingUpdates extends AbstractOffchainNamespace {
  constructor(options: GearboxAPIOptions) {
    super("OffchainPendingUpdates", options);
  }

  public list(subject: PoolPendingUpdateSubject): Promise<MarketUpdate[]>;
  public list(
    subject: CreditManagerPendingUpdateSubject,
  ): Promise<CreditSuiteUpdate[]>;
  public list(
    subject: PositionPendingUpdateSubject,
  ): Promise<PositionPendingUpdate[]>;
  public list(subject: PendingUpdateSubject): Promise<PendingUpdate[]>;
  public async list(subject: PendingUpdateSubject): Promise<PendingUpdate[]> {
    if (!this.scopedChainIds({ chainIds: [subject.chainId] }).length) {
      throw new Error(
        `Pending updates chain ${subject.chainId} is outside configured chains`,
      );
    }
    const chainId = String(subject.chainId);
    const path = "/curators/transactions";
    if (subject.kind === "pool") {
      return this.getRaw({
        path,
        query: { chainId, market: subject.pool },
        schema: pendingUpdatesResponse(z.array(marketUpdateSchema)),
      });
    }
    if (subject.kind === "strategy") {
      return this.getRaw({
        path,
        query: { chainId, cm: subject.creditManager },
        schema: pendingUpdatesResponse(z.array(creditSuiteUpdateSchema)),
      });
    }
    return this.getRaw({
      path,
      query: { chainId, creditAccount: subject.creditAccount },
      schema: pendingUpdatesResponse(z.array(positionPendingUpdateSchema)),
    });
  }
}
