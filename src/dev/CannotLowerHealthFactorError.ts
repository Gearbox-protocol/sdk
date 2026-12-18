/**
 * Thrown when no change of liquidation thresholds can bring the account's health factor to the target
 */
export class CannotLowerHealthFactorError extends Error {
  override name = "CannotLowerHealthFactorError";
}
