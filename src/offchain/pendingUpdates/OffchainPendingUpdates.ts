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
import type { DataResponse } from "../../model/response.js";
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
    let response: DataResponse<PendingUpdate[]>;
    if (subject.kind === "pool") {
      response = await this.get({
        path,
        query: { chainId, market: subject.pool },
        schema: z.array(marketUpdateSchema),
      });
    } else if (subject.kind === "strategy") {
      response = await this.get({
        path,
        query: { chainId, cm: subject.creditManager },
        schema: z.array(creditSuiteUpdateSchema),
      });
    } else {
      response = await this.get({
        path,
        query: { chainId, creditAccount: subject.creditAccount },
        schema: z.array(positionPendingUpdateSchema),
      });
    }
    const chain = response.meta.chains.find(
      ({ chainId }) => chainId === subject.chainId,
    );
    if (chain?.status !== "success") {
      throw new Error(`Could not read pending updates for chain ${chainId}`, {
        cause: chain?.error,
      });
    }
    return response.data;
  }
}
