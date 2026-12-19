export type GroundedAnswerClaim = { text: string };

/**
 * Build the visible synthesis only from claims that have already passed
 * evidence-reference validation. Never display the model's free-form summary.
 */
export function buildGroundedAnswer(claims: GroundedAnswerClaim[]): string {
  return claims
    .map((claim) => claim.text.trim())
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 8000);
}
