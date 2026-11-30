import { BaseError } from "viem";
import { genericOpeningSignerFailure } from "./openingSignerPresentation.js";

export class OpeningSignerConfigurationError extends BaseError {
  readonly kind = genericOpeningSignerFailure.kind;
  readonly title = genericOpeningSignerFailure.title;
  readonly description = genericOpeningSignerFailure.description;
  override name = "OpeningSignerConfigurationError";
}
