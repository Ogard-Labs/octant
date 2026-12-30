import { personStopPrefix } from "@octant/contracts/thread-responses";
import type { FolderlessAttemptFailure, ReviewDecision } from "@octant/contracts";

/** "12s", "1m 5s", "2h 3m": how long a turn has run, from whole seconds. */
export function turnDurationLabel(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/**
 * A finished stretch as a person says it: a unit that is zero is left out, and
 * the seconds go once they no longer matter ("37s", "1m 5s", "2m", "12m",
 * "1h 5m"). The running clock keeps every place, so its digits do not jump.
 */
function finishedDurationLabel(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) {
    const hours = `${Math.floor(minutes / 60)}h`;
    return minutes % 60 === 0 ? hours : `${hours} ${minutes % 60}m`;
  }
  if (minutes >= 10 || (minutes > 0 && seconds % 60 === 0)) return `${minutes}m`;
  return turnDurationLabel(seconds);
}

/**
 * How long a finished turn took, from when it was created to its last change.
 * Only a completed turn reports it: for any other outcome the last change is
 * whatever ended it, which is not the same as time spent working.
 */
export function turnWorkedFor(
  outcome: string,
  createdAt: string,
  updatedAt: string,
): string | undefined {
  if (outcome !== "completed") return undefined;
  const started = Date.parse(createdAt);
  const ended = Date.parse(updatedAt);
  if (Number.isNaN(started) || Number.isNaN(ended)) return undefined;
  const seconds = Math.floor((ended - started) / 1000);
  if (seconds < 1) return undefined;
  return `Worked for ${finishedDurationLabel(seconds)}`;
}

/**
 * What a thread says when its agent's program ended before the turn did:
 * what happened, what may be left behind, and how to go on.
 */
export function agentStoppedEarly(agent = "The agent"): string {
  return `${agent} stopped before it finished. Files it was changing may be half done, so look them over, then send a message to go on.`;
}

/** What a chat says when its agent's program ended before the reply did. */
export const AGENT_STOPPED_REPLY =
  "The agent stopped before it finished its answer. Try again, or send a new message.";

/**
 * The transcript's own words for a failed folderless turn, keyed by the bounded
 * failure code the attempt carries. Provider categories and the runner's own
 * slugs share the one table; a code nobody wrote copy for still gets a
 * sentence rather than silence.
 */
const FOLDERLESS_FAILURE_SENTENCES: Readonly<Record<string, string>> = {
  "capacity-unavailable": "The provider could not take this turn right now.",
  "event-budget-exceeded": "The turn exceeded its event limit and was stopped.",
  exhausted: "The spend ceiling for this scope is exhausted.",
  incomplete: "The provider ended the turn without a result.",
  incompatible: "The provider is incompatible with this Octant version.",
  interrupted: "The provider interrupted this turn.",
  "invalid-configuration": "The provider refused its configured arguments.",
  "missing-turn-bound": "The spend ceiling refused this turn's cost estimate.",
  "no-visible-reply": "The provider finished without producing a reply.",
  "output-budget-exceeded":
    "The reply got longer than Octant keeps, so it was stopped. What came before is kept.",
  overrun: "The turn exceeded its spend ceiling.",
  "provider-failed": "The provider reported a failure.",
  protocol: "The model's answer could not be read. Try again.",
  "rate-limited": "The provider is rate-limited; retry shortly.",
  "research-failed": "Research failed during this turn.",
  "research-timed-out": "Research did not return before the turn deadline.",
  "stale-resume": "The provider could not resume its earlier session.",
  "stop-unconfirmed": "Stop was not confirmed. The provider may still be working.",
  "timed-out": "The provider stopped responding and the turn timed out.",
  "tool-failed": "An app-managed tool call failed during this turn.",
  "tool-timed-out": "A tool call did not finish before the time limit.",
  unauthenticated: "The provider requires authentication.",
  unauthorized: "The provider refused this turn's authorization.",
  unavailable: "The provider is unavailable.",
  "unknown-spend": "The spend ceiling could not account for this turn's cost.",
  unsupported: "The provider does not support this turn.",
};

/**
 * Why a folderless attempt failed: the host's own refusal text, then what the
 * provider's process said, then the sentence for its code.
 */
export function folderlessAttemptFailureSentence(failure: FolderlessAttemptFailure): string {
  return (
    failure.message ??
    failure.diagnostic?.stderrContext ??
    FOLDERLESS_FAILURE_SENTENCES[String(failure.code)] ??
    "The turn failed."
  );
}

/**
 * The host's sentence for a turn that was stopped, but not by the person here:
 * an agent's tool, Navigator, or access that another computer lost.
 */
export const STOPPED_BY_ANOTHER = "Octant, an agent or another computer stopped this turn.";

/**
 * Whether an interrupted checkout turn is one the person stopped: the host's record
 * holds their request. `text` is the reason the host gave for the end, never
 * the reply, and its sentence says the same for a host that does not send the
 * record. A running turn's record comes without who asked, so the sentence for
 * another's stop wins over it. Such a turn is one quiet line, never a failure.
 */
export function stoppedByPerson(turn: {
  readonly status?: string | undefined;
  readonly stopRequested?: true | undefined;
  readonly text: string;
}): boolean {
  return (
    turn.status === "interrupted" &&
    !turn.text.startsWith(STOPPED_BY_ANOTHER) &&
    (turn.stopRequested === true || personStopPrefix(turn.text) !== undefined)
  );
}

/**
 * The host's sentences for a checkout turn it ended because the person approved
 * what the agent asked: to plan first, or to carry its plan out.
 */
export const TURN_ENDED_FOR_LEVEL = {
  enterPlan:
    "The thread moved to Plan at the agent's request. Its next turn runs in Plan, read-only.",
  leavePlan: "The plan was approved and the thread left Plan. Its next turn carries the plan out.",
} as const;

/**
 * Whether an interrupted turn ended on purpose at the person's yes. The record
 * says interrupted because the session was closed; nothing went wrong, so no
 * client draws it as a fault. `text` is the reason the host gave for the end.
 */
export function endedForLevelChange(turn: {
  readonly status?: string | undefined;
  readonly text: string | undefined;
}): boolean {
  return (
    turn.status === "interrupted" &&
    Object.values(TURN_ENDED_FOR_LEVEL).some((sentence) => turn.text?.startsWith(sentence) === true)
  );
}

/** A stopped turn's text without the host's sentence, which its heading already says. */
export function withoutPersonStop(text: string): string {
  const prefix = personStopPrefix(text);
  return prefix === undefined ? text : text.slice(prefix.length).trimStart();
}

/**
 * Whether a failed turn's own sentence says the account is what stopped it: a
 * billing problem, or no sign-in. Sending the message again meets the same
 * answer, so the way on is the provider's settings. The sentence is read
 * because a turn's record keeps no cause of its own.
 */
export function stoppedByAccount(text: string): boolean {
  return /\b(?:billing problem on this account|authentication is required)\./.test(text);
}

/** The host's sentence for a call that Stop ended. */
const STOPPED_CALL = "App-managed action was cancelled.";

/**
 * Whether Stop ended this tool call. The host records it as failed, but the
 * person asked for it, so it is neither drawn nor counted as a failure.
 */
export function toolCallStopped(call: {
  readonly state: string;
  readonly summary?: string | undefined;
}): boolean {
  return call.state === "failed" && call.summary?.trim() === STOPPED_CALL;
}

/** The host's sentence for a call whose approval was denied. */
const DENIED_CALL = "Denied, so it did not run.";

/** One line of the reason: the whole of it went to the agent. */
const DENIED_REASON_MAX_CHARACTERS = 240;

const DENIED_REASON_LEAD = " Reason: ";

/** What a denied call's row says, with the reason given for the denial, if any. */
export function deniedCallSentence(reason?: string): string {
  const said = reason?.replace(/\s+/g, " ").trim() ?? "";
  if (said === "") return DENIED_CALL;
  const characters = Array.from(said);
  const shown =
    characters.length <= DENIED_REASON_MAX_CHARACTERS
      ? said
      : `${characters
          .slice(0, DENIED_REASON_MAX_CHARACTERS - 1)
          .join("")
          .trimEnd()}…`;
  return `${DENIED_CALL}${DENIED_REASON_LEAD}${shown}`;
}

/**
 * Whether this tool call was denied and so never ran. The host records it as
 * failed, but nothing went wrong, so it is neither drawn nor counted as a
 * failure.
 */
export function toolCallDenied(call: {
  readonly state: string;
  readonly summary?: string | undefined;
}): boolean {
  return call.state === "failed" && call.summary?.trimStart().startsWith(DENIED_CALL) === true;
}

/** The reason a denied call's sentence carries, where the row already says it was denied. */
export function deniedCallReason(summary: string): string | undefined {
  const [, reason] = summary.split(`${DENIED_CALL}${DENIED_REASON_LEAD}`);
  return reason;
}

const SHIELD_VERDICT_WORDS = {
  allow: "Octant Shield allowed",
  ask: "Octant Shield asked you",
  deny: "Octant Shield denied",
} as const;

/** The provider's own reviewer, named as the provider's and never as Shield's. */
const PROVIDER_VERDICT_WORDS = {
  allow: "Approved by the provider's review",
  deny: "Denied by the provider's review",
} as const;

/** What a reviewer answered for one call, in that reviewer's own name. */
export function reviewVerdictWords(decision: ReviewDecision): string {
  return decision.reviewer === "provider"
    ? PROVIDER_VERDICT_WORDS[decision.verdict]
    : SHIELD_VERDICT_WORDS[decision.verdict];
}
