export interface OpeningSignerPresentation {
  readonly kind: "denied" | "marketPaused" | "securityCheck" | "generic";
  readonly title: string;
  readonly description: string;
}

export const genericOpeningSignerFailure = {
  kind: "generic",
  title: "Could not obtain opening signatures",
  description:
    "The signing service could not complete this request. Please try again later.",
} as const satisfies OpeningSignerPresentation;

/** Narrows errors from either public signing entry point, including transport and verification errors. */
export function isOpeningSignerFailure(
  error: unknown,
): error is Error & OpeningSignerPresentation {
  return (
    error instanceof Error &&
    "kind" in error &&
    ["denied", "marketPaused", "securityCheck", "generic"].some(
      kind => kind === error.kind,
    ) &&
    "title" in error &&
    typeof error.title === "string" &&
    "description" in error &&
    typeof error.description === "string"
  );
}
