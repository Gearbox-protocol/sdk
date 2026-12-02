import { afterEach, describe, expect, it, vi } from "vitest";
import type { OpeningSignaturesRequest } from "../../model/openingApproval.js";
import {
  genericOpeningSignerFailure,
  isOpeningSignerFailure,
  OffchainInvalidJsonError,
  OffchainRequestFailedError,
  OffchainValidationError,
} from "../errors/index.js";
import { GearboxAPI } from "../GearboxAPI.js";

const req: OpeningSignaturesRequest = {
  chainId: 1,
  creditManager: "0x1111111111111111111111111111111111111111",
  accountOwner: "0x2222222222222222222222222222222222222222",
};
const url = "https://signer.example/prod/opening-signatures";
const client = new GearboxAPI({
  chainIds: [1],
  openingSignerUrl: "https://signer.example/prod/sign",
}).opportunities;
const payload = { degenNFTData: "0x1234" };
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
describe("aggregate opening data", () => {
  it("requests one aggregate and returns the facade bytes", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json(payload));
    const data = await client.requestOpeningData(req);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      url,
      expect.objectContaining({ method: "POST" }),
    );
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual(req);
    expect(data).toBe(payload.degenNFTData);
  });
  it("uses the production signer by default", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json(payload));
    await new GearboxAPI({
      chainIds: [1],
    }).opportunities.requestOpeningData(req);
    expect(fetch).toHaveBeenCalledWith(
      "https://signer.gearbox.finance/opening-signatures",
      expect.anything(),
    );
  });

  it("supports disabling the endpoint", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const api = new GearboxAPI({ chainIds: [1], openingSignerUrl: null });
    await expect(
      api.opportunities.requestOpeningData(req),
    ).rejects.toMatchObject({ name: "OpeningSignerConfigurationError" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects legacy registry configuration before sending a request", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const api = new GearboxAPI({
      chainIds: [1],
      ...{ openingSignerRegistries: [] },
    });
    await expect(api.opportunities.requestOpeningData(req)).rejects.toThrow(
      "Replace openingSignerRegistries with openingSignerUrl",
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    new TypeError("connection closed"),
    new DOMException("Timed out", "TimeoutError"),
  ])("retains network/timeout causes", async cause => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(cause);
    const failure = expect(client.requestOpeningData(req)).rejects;
    await failure.toBeInstanceOf(OffchainRequestFailedError);
    await failure.toMatchObject({ ...genericOpeningSignerFailure, url, cause });
    await failure.toSatisfy(isOpeningSignerFailure);
  });
  it.each([
    ["not JSON", OffchainInvalidJsonError],
    ["{}", OffchainValidationError],
  ] as const)("validates 2xx body %s", async (body, error) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(body));
    const failure = expect(client.requestOpeningData(req)).rejects;
    await failure.toBeInstanceOf(error);
    await failure.toMatchObject(genericOpeningSignerFailure);
  });
  it("preserves an unreadable 2xx body cause", async () => {
    const cause = new Error("read interrupted");
    const result = new Response();
    vi.spyOn(result, "json").mockRejectedValue(cause);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(result);
    await expect(client.requestOpeningData(req)).rejects.toMatchObject({
      ...genericOpeningSignerFailure,
      cause,
    });
  });
  it.each([
    [
      "opening-denied",
      500,
      "denied",
      "Credit account opening denied",
      /did not pass the compliance screening/,
    ],
    [
      "daily-opening-limit",
      429,
      "marketPaused",
      "Opening new accounts in this market is paused",
      /Try again later in 3 minutes\./,
    ],
    [
      "recent-inflow",
      409,
      "securityCheck",
      "Security check in progress",
      /recently received funds.*in about 3 minutes/i,
    ],
    [
      "aml-score-pending",
      409,
      "securityCheck",
      "Security check in progress",
      /screening is pending.*try again in 3 minutes/i,
    ],
    [
      "screening-deferred",
      409,
      "securityCheck",
      "Security check in progress",
      /screening is pending.*try again in 3 minutes/i,
    ],
    ["request-rate-limited", 429, "generic", undefined, undefined],
    ["unknown-peer-error", 451, "generic", undefined, undefined],
  ] as const)(
    "maps short and legacy forms of %s and preserves diagnostics",
    async (slug, status, kind, title, description) => {
      const fetch = vi.spyOn(globalThis, "fetch");
      for (const problemType of [slug, `urn:gearbox:signer:${slug}`]) {
        const body = JSON.stringify({
          type: problemType,
          requestId: "source-id",
          detail: "source diagnostic",
          extension: 42,
        });
        fetch.mockResolvedValueOnce(
          new Response(body, {
            status,
            headers: { "Content-Type": "text/plain", "Retry-After": "180" },
          }),
        );
        const failure = expect(client.requestOpeningData(req)).rejects;
        await failure.toMatchObject({
          kind,
          url,
          status,
          problemType,
          requestId: "source-id",
          retryAfterSeconds: 180,
          body,
          details: "source diagnostic",
        });
        await failure.toMatchObject(
          title
            ? { title, description: expect.stringMatching(description) }
            : genericOpeningSignerFailure,
        );
      }
      expect(fetch).toHaveBeenCalledTimes(2);
    },
  );
  it.each([
    "urn:other:signer:opening-denied",
    "https://signer.example/problems/opening-denied",
    "urn:gearbox:signer:other:opening-denied",
    " opening-denied",
    "OPENING-DENIED",
  ])("treats the unrecognized type %s as generic", async problemType => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ type: problemType }, { status: 451 }),
    );
    await expect(client.requestOpeningData(req)).rejects.toMatchObject({
      ...genericOpeningSignerFailure,
      problemType,
    });
  });
  it.each(["recent-inflow", "daily-opening-limit", "aml-score-pending"])(
    "does not invent a delay for %s",
    async type => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json(
          { type },
          { status: 409, headers: { "retry-after": "-1" } },
        ),
      );
      await expect(client.requestOpeningData(req)).rejects.toMatchObject({
        retryAfterSeconds: undefined,
        description: expect.stringMatching(/try again later/i),
      });
    },
  );
  it.each([
    [178, "3 minutes"],
    [1, "1 minute"],
    [0, "0 minutes"],
  ] as const)(
    "rounds %s seconds up for recent-inflow copy",
    async (seconds, duration) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-01-02T00:00:00Z"));
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json(
          { type: "recent-inflow" },
          {
            status: 409,
            headers: {
              "Retry-After": new Date(
                Date.now() + seconds * 1000,
              ).toUTCString(),
            },
          },
        ),
      );
      await expect(client.requestOpeningData(req)).rejects.toMatchObject({
        kind: "securityCheck",
        retryAfterSeconds: seconds,
        description: `Your wallet recently received funds. Please try again in about ${duration}.`,
      });
    },
  );
  it.each([
    [500, "diagnostic", "text/plain"],
    [503, "{broken", "application/json"],
    [418, "", "text/html"],
  ] as const)(
    "preserves arbitrary peer response %s",
    async (status, body, mediaType) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-01-02T00:00:00Z"));
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(body, {
          status,
          headers: {
            "Content-Type": mediaType,
            "Retry-After": "Fri, 02 Jan 2026 00:01:00 GMT",
            "x-request-id": "gateway-id",
          },
        }),
      );
      await expect(client.requestOpeningData(req)).rejects.toMatchObject({
        ...genericOpeningSignerFailure,
        body,
        status,
        requestId: "gateway-id",
        retryAfterSeconds: 60,
      });
    },
  );
});
