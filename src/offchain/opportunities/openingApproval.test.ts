import { type Address, encodeAbiParameters, hashTypedData } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openingSignatureParams } from "../../abi/signatureDegenNFT.js";
import type {
  OpeningSignerResponse,
  RequiredOpeningApproval,
} from "../../model/openingApproval.js";
import {
  genericOpeningSignerFailure,
  isOpeningSignerFailure,
  OffchainInvalidJsonError,
  OffchainRequestFailedError,
  OffchainValidationError,
  OpeningSignerVerificationError,
} from "../errors/index.js";
import { GearboxAPI } from "../GearboxAPI.js";

const accounts = [1, 2].map(i =>
  privateKeyToAccount(
    i === 1 ? `0x${"01".repeat(32)}` : `0x${"02".repeat(32)}`,
  ),
);
const cm: Address = "0x1111111111111111111111111111111111111111";
const owner: Address = "0x2222222222222222222222222222222222222222";
const nft: Address = "0x3333333333333333333333333333333333333333";
const req: RequiredOpeningApproval = {
  status: "signaturesRequired",
  chainId: 1,
  marketConfigurator: cm,
  creditManager: cm,
  accountOwner: owner,
  degenNFT: nft,
  nonce: 1,
  minSignaturesRequired: 2,
  authorizedSigners: accounts.map(a => a.address),
};
const url = "https://signer.example/prod/opening-signatures";
const client = new GearboxAPI({
  chainIds: [1],
  openingSignerUrl: "https://signer.example/prod/sign",
}).opportunities;
async function response(
  deadline = Math.floor(Date.now() / 1000) + 900,
): Promise<OpeningSignerResponse> {
  const message = {
    creditManager: cm,
    accountOwner: owner,
    deadline,
    nonce: 1,
  };
  const data = {
    domain: {
      chainId: 1,
      name: "SignatureDegenNFT",
      version: "3_10",
      verifyingContract: nft,
    },
    types: {
      Mint: [
        { name: "creditManager", type: "address" },
        { name: "accountOwner", type: "address" },
        { name: "deadline", type: "uint32" },
        { name: "nonce", type: "uint32" },
      ],
    },
    primaryType: "Mint",
    message,
  } as const;
  const signatures = await Promise.all(
    accounts.map(async account => ({
      signer: account.address,
      signature: await account.signTypedData(data),
    })),
  );
  signatures.sort((a, b) => (BigInt(a.signer) < BigInt(b.signer) ? -1 : 1));
  return {
    ...message,
    degenNFT: nft,
    digest: hashTypedData(data),
    signatures,
    degenNFTData: encodeAbiParameters(openingSignatureParams, [
      signatures.map(({ signature }) => ({ ...message, signature })),
    ]),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
describe("aggregate opening approval", () => {
  it("requests one aggregate and retains the verified facade bytes", async () => {
    const ok = await response();
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json(ok));
    const approval = await client.requestOpeningApproval(req);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      url,
      expect.objectContaining({ method: "POST" }),
    );
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({
      chainId: 1,
      creditManager: cm,
      accountOwner: owner,
    });
    expect(approval.degenNFTData).toBe(ok.degenNFTData);
    expect(approval.signatures.map(s => s.signature)).toEqual(
      ok.signatures.map(s => s.signature),
    );
  });
  it("uses staging by default", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json(await response()));
    await new GearboxAPI({
      chainIds: [1],
    }).opportunities.requestOpeningApproval(req);
    expect(fetch).toHaveBeenCalledWith(
      "https://signer.gear-dev.dev/opening-signatures",
      expect.anything(),
    );
  });

  it("supports disabling the endpoint", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const api = new GearboxAPI({ chainIds: [1], openingSignerUrl: null });
    await expect(
      api.opportunities.requestOpeningApproval(req),
    ).rejects.toMatchObject({ name: "OpeningSignerConfigurationError" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not redirect a legacy endpoint configuration to staging", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const api = new GearboxAPI({
      chainIds: [1],
      ...{ openingSignerRegistries: [] },
    });
    await expect(api.opportunities.requestOpeningApproval(req)).rejects.toThrow(
      "Replace openingSignerRegistries with openingSignerUrl",
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    "wrong domain",
    "wrong owner",
    "wrong nonce",
    "expired",
    "insufficient",
    "unauthorized",
    "wrong signature",
    "out of order",
    "duplicate",
    "different calldata",
  ])("rejects %s", async reason => {
    const ok = await response();
    const requirement = { ...req };
    switch (reason) {
      case "wrong domain":
        ok.degenNFT = cm;
        break;
      case "wrong owner":
        ok.accountOwner = cm;
        break;
      case "wrong nonce":
        ok.nonce++;
        break;
      case "expired":
        ok.deadline = 0;
        break;
      case "insufficient":
        ok.signatures.pop();
        break;
      case "unauthorized":
        requirement.authorizedSigners = [accounts[0].address];
        break;
      case "wrong signature":
        ok.signatures[0].signature = ok.signatures[1].signature;
        break;
      case "out of order":
        ok.signatures.reverse();
        break;
      case "duplicate":
        ok.signatures[1] = ok.signatures[0];
        break;
      case "different calldata":
        ok.degenNFTData = "0x1234";
        break;
    }
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(ok));
    const failure = expect(client.requestOpeningApproval(requirement)).rejects;
    await failure.toBeInstanceOf(OpeningSignerVerificationError);
    await failure.toMatchObject(genericOpeningSignerFailure);
  });
  it.each([
    new TypeError("connection closed"),
    new DOMException("Timed out", "TimeoutError"),
  ])("retains network/timeout causes", async cause => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(cause);
    const failure = expect(client.requestOpeningApproval(req)).rejects;
    await failure.toBeInstanceOf(OffchainRequestFailedError);
    await failure.toMatchObject({ ...genericOpeningSignerFailure, url, cause });
    await failure.toSatisfy(isOpeningSignerFailure);
  });
  it.each([
    ["not JSON", OffchainInvalidJsonError],
    ["{}", OffchainValidationError],
  ] as const)("validates 2xx body %s", async (body, error) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(body));
    const failure = expect(client.requestOpeningApproval(req)).rejects;
    await failure.toBeInstanceOf(error);
    await failure.toMatchObject(genericOpeningSignerFailure);
  });
  it("preserves an unreadable 2xx body cause", async () => {
    const cause = new Error("read interrupted");
    const result = new Response();
    vi.spyOn(result, "json").mockRejectedValue(cause);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(result);
    await expect(client.requestOpeningApproval(req)).rejects.toMatchObject({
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
      /screening is pending/i,
    ],
    [
      "screening-deferred",
      409,
      "securityCheck",
      "Security check in progress",
      /screening is pending/i,
    ],
    ["request-rate-limited", 429, "generic", undefined, undefined],
    ["unknown-peer-error", 451, "generic", undefined, undefined],
  ] as const)(
    "maps %s by problem type across media types and statuses",
    async (suffix, status, kind, title, description) => {
      const problemType = `urn:gearbox:signer:${suffix}`;
      const body = JSON.stringify({
        type: problemType,
        requestId: "source-id",
        detail: "source diagnostic",
        extension: 42,
      });
      const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(body, {
          status,
          headers: { "Content-Type": "text/plain", "Retry-After": "180" },
        }),
      );
      const failure = expect(client.requestOpeningApproval(req)).rejects;
      await failure.toMatchObject({
        kind,
        status,
        problemType,
        requestId: "source-id",
        retryAfterSeconds: 180,
        body,
        details: "source diagnostic",
      });
      if (title)
        await failure.toMatchObject({
          title,
          description: expect.stringMatching(description),
        });
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
  it.each(["recent-inflow", "daily-opening-limit", "aml-score-pending"])(
    "does not invent a delay for %s",
    async type => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json(
          { type: `urn:gearbox:signer:${type}` },
          { status: 409, headers: { "retry-after": "-1" } },
        ),
      );
      await expect(client.requestOpeningApproval(req)).rejects.toMatchObject({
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
          { type: "urn:gearbox:signer:recent-inflow" },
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
      await expect(client.requestOpeningApproval(req)).rejects.toMatchObject({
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
      await expect(client.requestOpeningApproval(req)).rejects.toMatchObject({
        ...genericOpeningSignerFailure,
        body,
        status,
        requestId: "gateway-id",
        retryAfterSeconds: 60,
      });
    },
  );
});
