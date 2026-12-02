import { OffchainStatusError } from "./OffchainStatusError.js";
import {
  genericOpeningSignerFailure,
  type OpeningSignerPresentation,
} from "./openingSignerPresentation.js";
import { readResponseBody } from "./readResponseBody.js";

interface SignerProblem {
  type?: string;
  detail?: string;
  title?: string;
  requestId?: string;
}

const legacyProblemTypePrefix = "urn:gearbox:signer:";

function readProblem(body?: string): SignerProblem {
  try {
    const value = JSON.parse(body ?? "");
    const field = (name: string) =>
      typeof value?.[name] === "string" ? (value[name] as string) : undefined;
    return {
      type: field("type"),
      detail: field("detail"),
      title: field("title"),
      requestId: field("requestId"),
    };
  } catch {
    return {};
  }
}

function retrySeconds(header: string | null): number | undefined {
  if (!header) return undefined;
  if (/^\d+$/.test(header)) {
    const seconds = Number(header);
    return Number.isSafeInteger(seconds) ? seconds : undefined;
  }
  // Date.parse alone accepts unrelated values, including "-1" and "retry in 3".
  const httpDate =
    /^(?:[a-z]{3}, \d{2} [a-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT|[a-z]+, \d{2}-[a-z]{3}-\d{2} \d{2}:\d{2}:\d{2} GMT|[a-z]{3} [a-z]{3} [ \d]\d \d{2}:\d{2}:\d{2} \d{4})$/i;
  if (!httpDate.test(header)) return undefined;
  const time = Date.parse(header);
  if (Number.isFinite(time))
    return Math.max(0, Math.ceil((time - Date.now()) / 1000));
}

function formatInterval(seconds: number): string {
  if (seconds > 0 && seconds % 60 === 0)
    return `${seconds / 60} ${seconds === 60 ? "minute" : "minutes"}`;
  return `${seconds} ${seconds === 1 ? "second" : "seconds"}`;
}

function presentation(
  type: string | undefined,
  seconds?: number,
): OpeningSignerPresentation {
  const slug = type?.startsWith(legacyProblemTypePrefix)
    ? type.slice(legacyProblemTypePrefix.length)
    : type;
  const wait = seconds === undefined ? undefined : formatInterval(seconds);
  const retry = wait
    ? `Please try again in ${wait}.`
    : "Please try again later.";
  switch (slug) {
    case "opening-denied":
      return {
        kind: "denied",
        title: "Credit account opening denied",
        description:
          "This wallet did not pass the compliance screening required to open a credit account in this market",
      };
    case "daily-opening-limit":
      return {
        kind: "marketPaused",
        title: "Opening new accounts in this market is paused",
        description: wait ? `Try again later in ${wait}.` : "Try again later.",
      };
    case "recent-inflow": {
      const minutes =
        seconds === undefined ? undefined : Math.ceil(seconds / 60);
      return {
        kind: "securityCheck",
        title: "Security check in progress",
        description: `Your wallet recently received funds. ${minutes === undefined ? retry : `Please try again in about ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`}`,
      };
    }
    case "aml-score-pending":
    case "screening-deferred":
      return {
        kind: "securityCheck",
        title: "Security check in progress",
        description: `Wallet screening is pending. ${retry}`,
      };
    default:
      return genericOpeningSignerFailure;
  }
}

export class OpeningSignerError
  extends OffchainStatusError
  implements OpeningSignerPresentation
{
  override name = "OpeningSignerError";

  readonly kind: OpeningSignerPresentation["kind"];
  readonly title: string;
  readonly description: string;
  readonly problemType?: string;
  readonly requestId?: string;

  static async fromResponse(
    url: string,
    response: Response,
  ): Promise<OpeningSignerError> {
    return OpeningSignerError.fromStatus(
      url,
      response.status,
      await readResponseBody(response),
      retrySeconds(response.headers.get("retry-after")),
      response.headers.get("x-request-id") ??
        response.headers.get("x-amzn-requestid") ??
        undefined,
    );
  }

  static fromStatus(
    url: string,
    status: number,
    body: string | undefined,
    retryAfterSeconds?: number,
    requestId?: string,
  ): OpeningSignerError {
    const problem = readProblem(body);
    const display = presentation(problem.type, retryAfterSeconds);
    let ErrorClass: typeof OpeningSignerError;
    if (display.kind === "denied") ErrorClass = OpeningSignerDeniedError;
    else if (
      display.kind === "marketPaused" ||
      display.kind === "securityCheck" ||
      status === 429 ||
      status === 503
    )
      ErrorClass = OpeningSignerRetryableError;
    else if (status >= 400 && status < 500)
      ErrorClass = OpeningSignerRequestError;
    else ErrorClass = OpeningSignerServiceError;
    return new ErrorClass(
      url,
      status,
      body,
      retryAfterSeconds,
      problem,
      display,
      requestId,
    );
  }

  constructor(
    url: string,
    status: number,
    public readonly body: string | undefined,
    public readonly retryAfterSeconds?: number,
    problem: SignerProblem = readProblem(body),
    display = presentation(problem.type, retryAfterSeconds),
    headerRequestId?: string,
  ) {
    super(url, status, body, display.title, problem.detail ?? problem.title);
    this.kind = display.kind;
    this.title = display.title;
    this.description = display.description;
    this.problemType = problem.type;
    this.requestId = problem.requestId ?? headerRequestId;
  }
}

export class OpeningSignerDeniedError extends OpeningSignerError {
  override name = "OpeningSignerDeniedError";
}

export class OpeningSignerRetryableError extends OpeningSignerError {
  override name = "OpeningSignerRetryableError";
}

export class OpeningSignerRequestError extends OpeningSignerError {
  override name = "OpeningSignerRequestError";
}

export class OpeningSignerServiceError extends OpeningSignerError {
  override name = "OpeningSignerServiceError";
}
