import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout } from "node:timers/promises";

export const InternalErrorResponse = {
  jsonrpc: "2.0",
  id: 1,
  error: {
    code: -32603,
    message: "Internal error",
  },
};

export class RpcServerMock {
  // shared between all mock servers
  private static blockNumber = 0n;

  #server: Server;
  #port: number;
  #jsonRpcError?: Record<string, unknown>;
  #errorStatus = 200;
  #brokenUntil = 0n; // block number
  #randomDelay = false;

  public static reset(): void {
    RpcServerMock.blockNumber = 0n;
  }

  /**
   * @param port Port to listen on, defaults to 0 (ephemeral port assigned by OS)
   */
  constructor(port = 0) {
    this.#port = port;
    this.#server = createServer(this.#handleRequest.bind(this));
  }

  async #handleRequest(_req: IncomingMessage, res: ServerResponse) {
    if (this.#randomDelay) {
      await setTimeout(Math.random() * 300);
    }
    if (this.jsonRpcError) {
      res.writeHead(this.#errorStatus, { "Content-Type": "application/json" });
      res.end(JSON.stringify(this.jsonRpcError));
      return;
    }

    // Normal response with growing block number
    RpcServerMock.blockNumber++;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: `0x${RpcServerMock.blockNumber.toString(16)}`,
      }),
    );
  }

  private get jsonRpcError(): Record<string, unknown> | undefined {
    if (RpcServerMock.blockNumber > this.#brokenUntil) {
      return undefined;
    }
    return this.#jsonRpcError;
  }

  public enableRandomDelay() {
    this.#randomDelay = true;
  }

  public start(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.#server.once("error", reject);
      this.#server.listen(this.#port, "127.0.0.1", () => {
        // remember the port assigned by OS, `address()` returns null once stopped
        this.#port = (this.#server.address() as AddressInfo).port;
        resolve();
      });
    });
  }

  public stop(): Promise<void> {
    return new Promise(resolve => {
      this.#server.close(() => {
        resolve();
      });
    });
  }

  public get url(): string {
    return `http://127.0.0.1:${this.#port}`;
  }

  /**
   * Make the server return json rpc error for a certain number of blocks
   * @param durationInBlocks
   * @param error
   * @param status HTTP status of the error response
   * @returns
   */
  public break(
    durationInBlocks: bigint,
    error: Record<string, unknown> = InternalErrorResponse,
    status = 200,
  ): bigint {
    this.#jsonRpcError = error;
    this.#errorStatus = status;
    this.#brokenUntil = RpcServerMock.blockNumber + durationInBlocks;
    return RpcServerMock.blockNumber;
  }
}
