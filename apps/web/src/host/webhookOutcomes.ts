const OUTCOME_COPY: Readonly<Record<string, string>> = {
  accepted: "Accepted",
  duplicate: "Already received, so it starts nothing",
  "bad-signature": "Refused: the signature did not match",
  "missing-signature": "Refused: no signature",
  "stale-timestamp": "Refused: too old",
  "unknown-endpoint": "Refused: no such endpoint",
  "public-not-granted": "Refused: Public is not ticked",
  busy: "Held for later: the automation has not caught up",
  paused: "Held for later: remote access is paused",
};

/** What became of a webhook delivery as it arrived, the same in Settings and on an automation's page. */
export function webhookOutcomeText(outcome: string): string {
  return Object.hasOwn(OUTCOME_COPY, outcome)
    ? (OUTCOME_COPY[outcome] ?? outcome)
    : `Refused: ${outcome.replaceAll("-", " ")}`;
}
