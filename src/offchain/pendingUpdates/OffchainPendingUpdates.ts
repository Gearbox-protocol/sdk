import { z } from "zod/v4";
import type {
  CreditManagerPendingUpdateSubject,
  CreditSuiteUpdate,
  MarketUpdate,
  PendingUpdate,
  PendingUpdateSubject,
  PoolPendingUpdateSubject,
} from "../../model/pendingUpdates.js";
import {
  creditSuiteUpdateSchema,
  marketUpdateSchema,
} from "../../model/pendingUpdates.schema.js";
import { AbstractOffchainNamespace } from "../AbstractOffchainNamespace.js";
import type { GearboxAPIOptions } from "../types.js";

/** Queued parameter changes; executed and cancelled operations are excluded by the backend. */
export class OffchainPendingUpdates extends AbstractOffchainNamespace {
  constructor(options: GearboxAPIOptions) {
    super("OffchainPendingUpdates", options);
  }

  public list(subject: PoolPendingUpdateSubject): Promise<MarketUpdate[]>;
  public list(
    subject: CreditManagerPendingUpdateSubject,
  ): Promise<CreditSuiteUpdate[]>;
  public list(subject: PendingUpdateSubject): Promise<PendingUpdate[]>;
  public async list(subject: PendingUpdateSubject): Promise<PendingUpdate[]> {
    if (!this.scopedChainIds({ chainIds: [subject.chainId] }).length) {
      throw new Error(
        `Pending updates chain ${subject.chainId} is outside configured chains`,
      );
    }
    const chainId = String(subject.chainId);
    return subject.kind === "pool"
      ? this.getRaw({
          path: "/curators/transactions",
          query: {
            chainId,
            market: subject.pool,
          },
          schema: z.array(marketUpdateSchema),
        })
      : this.getRaw({
          path: "/curators/transactions",
          query: {
            chainId,
            cm: subject.creditManager,
          },
          schema: z.array(creditSuiteUpdateSchema),
        });
  }
}
