import { PREVIOUS_STOP_PREFIXES, WIRE_THREAD_RESPONSES } from "./threadResponseWire";

export const THREAD_RESPONSE_MESSAGES = {
  missing: "Thread was not found.",
  deleting: "Thread is being deleted.",
  alreadyExists: "Thread already exists.",
  terminalElsewhere: "Terminal belongs to another thread.",
} as const;

export const THREAD_STOP_MESSAGES = {
  cancelled: "Turn was cancelled.",
  beforeLaunch: "Turn was cancelled before provider launch.",
  duringAcquisition: "Turn was cancelled during provider acquisition.",
  beforeSend: "Turn was cancelled before provider send.",
  forced: "The provider attempt was stopped by force.",
} as const;

const stopPrefixes = [...Object.values(THREAD_STOP_MESSAGES), ...PREVIOUS_STOP_PREFIXES];

/** Return the prefix in the record so callers keep any following explanation. */
export function personStopPrefix(text: string): string | undefined {
  return stopPrefixes.find((message) => text.startsWith(message));
}

const replies = new Map<string, string>(
  (Object.keys(WIRE_THREAD_RESPONSES) as Array<keyof typeof WIRE_THREAD_RESPONSES>).map((key) => [
    WIRE_THREAD_RESPONSES[key],
    THREAD_RESPONSE_MESSAGES[key],
  ]),
);

export function threadFailureWords(message: string): string {
  return replies.get(message) ?? message;
}

/** Only these endpoint-specific replies prove a phone can discard a saved draft.
 * A generic missing-resource message is insufficient. */
export function isGoneThreadReply(message: unknown): boolean {
  return message === WIRE_THREAD_RESPONSES.missing || message === WIRE_THREAD_RESPONSES.deleting;
}

export function isPendingThreadCreationReply(message: unknown): boolean {
  return message === WIRE_THREAD_RESPONSES.alreadyExists;
}

/** The shell belongs to another window or a checkout the thread left. */
export function terminalHeldElsewhere(message: string): boolean {
  return threadFailureWords(message) === THREAD_RESPONSE_MESSAGES.terminalElsewhere;
}

interface Failure {
  readonly category: string;
  readonly message: string;
}

export function encodeFolderlessFailure<T extends Failure>(failure: T) {
  if (failure.category !== "invalid") return failure;
  if (failure.message === THREAD_RESPONSE_MESSAGES.missing)
    return { ...failure, message: WIRE_THREAD_RESPONSES.missing };
  if (failure.message === THREAD_RESPONSE_MESSAGES.deleting)
    return { ...failure, message: WIRE_THREAD_RESPONSES.deleting };
  return failure;
}

export function encodeCheckoutFailure<T extends Failure>(failure: T) {
  if (failure.category === "conflict" && failure.message === THREAD_RESPONSE_MESSAGES.alreadyExists)
    return { ...failure, message: WIRE_THREAD_RESPONSES.alreadyExists };
  if (
    failure.category === "unauthorized" &&
    failure.message === THREAD_RESPONSE_MESSAGES.terminalElsewhere
  )
    return { ...failure, message: WIRE_THREAD_RESPONSES.terminalElsewhere };
  return failure;
}
