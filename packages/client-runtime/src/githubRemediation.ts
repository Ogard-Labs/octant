/**
 * The GitHub catalogue refuses with a remediation code; the code names what
 * the person has to do, not how to say it. Surfaces that showed the code
 * verbatim ("repository-access-or-scope-required") read as a stack trace.
 */
const REMEDIATION_COPY: Readonly<Record<string, string>> = {
  "repository-access-or-scope-required":
    "GitHub needs access to this repository, or the token is missing a scope.",
  "scope-or-authorization-required":
    "The GitHub token is missing a scope or authorization for this request.",
  "sso-authorization-required":
    "The organization requires single sign-on authorization for this token.",
  "unknown-repository-selection": "Choose a repository GitHub can find for this account.",
  "operation-probe-required": "GitHub has not confirmed this operation yet. Try again.",
};

export function describeGithubRemediation(remediation: string): string {
  const known = REMEDIATION_COPY[remediation];
  if (known !== undefined) return known;
  // A sentence already reads as one; a code does not.
  if (/\s/.test(remediation)) return remediation;
  const words = remediation.replaceAll("-", " ").trim();
  const firstWord = words[0];
  return firstWord === undefined ? remediation : `${firstWord.toUpperCase()}${words.slice(1)}.`;
}

/**
 * When GitHub says to wait, in the words a person uses. "Retry after 900
 * seconds" asked the reader to do the arithmetic.
 */
export function retryAfterWords(seconds: number): string {
  if (seconds < 60) return "Try again in a minute.";
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 120)
    return minutes === 1 ? "Try again in 1 minute." : `Try again in ${minutes} minutes.`;
  const hours = Math.ceil(minutes / 60);
  return `Try again in ${hours} hours.`;
}
