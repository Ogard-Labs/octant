/**
 * Native attention surfacing for threads the user is not currently watching.
 *
 * The renderer owns the decision of *what* deserves attention; this module owns
 * the native presentation of it: the notification text and the dock badge. Both
 * sides stay pure so the policy is testable without Electron.
 */

import { displayText } from "@octant/domain/display-masking-policy";
import { desktopDisplayMask, type DesktopDisplayMask } from "./desktopDisplayMask";

export const ATTENTION_NOTIFICATION_TITLE_LIMIT = 120;
export const ATTENTION_NOTIFICATION_BODY_LIMIT = 240;
export const ATTENTION_BADGE_LIMIT = 99;

export type AttentionReason =
  | "turn-finished"
  | "approval-required"
  | "question-asked"
  | "follow-up-due"
  | "turn-failed"
  | "usage-limited";

export interface AttentionNotificationRequest {
  readonly reason: AttentionReason;
  readonly threadTitle: string;
  readonly detail?: string;
  /**
   * The renderer plays Octant's own sound for this banner, so the system
   * sound must not play on top of it. Absent keeps the reason's own sound.
   */
  readonly silent?: true;
}

export interface AttentionNotificationPresentation {
  readonly title: string;
  readonly body: string;
  /** macOS only plays a sound for the interactions that block the agent. */
  readonly silent: boolean;
}

const REASON_TITLES: Readonly<Record<AttentionReason, string>> = {
  "approval-required": "Approval needed",
  "question-asked": "Question for you",
  "follow-up-due": "Follow-up due",
  "turn-finished": "Turn finished",
  "turn-failed": "Turn failed",
  "usage-limited": "Usage limit reached",
};

const REASON_SILENT: Readonly<Record<AttentionReason, boolean>> = {
  "approval-required": false,
  "question-asked": false,
  // A reminder waits on the person's calendar, not on the agent, so it stays
  // quiet like a finished turn.
  "follow-up-due": true,
  "turn-finished": true,
  // A stopped turn takes the place of a finished one, so it is as quiet.
  "turn-failed": true,
  "usage-limited": true,
};

function isAttentionReason(value: unknown): value is AttentionReason {
  return (
    value === "turn-finished" ||
    value === "approval-required" ||
    value === "question-asked" ||
    value === "follow-up-due" ||
    value === "turn-failed" ||
    value === "usage-limited"
  );
}

function clamp(value: string, limit: number, mask?: DesktopDisplayMask): string {
  // Detect multi-line secrets before flattening. Check newly joined words
  // (for example a person's name) before clipping can split a match.
  const projected = displayText(value, mask);
  const line = projected.replace(/\s+/g, " ").trim();
  const collapsed = line === projected ? line : displayText(line, mask);
  if (collapsed.length <= limit) return collapsed;
  return `${collapsed.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}

export function decodeAttentionNotificationRequest(
  value: unknown,
  mask = desktopDisplayMask,
): AttentionNotificationRequest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Octant rejected an invalid attention notification request.");
  }
  const candidate = value as Record<string, unknown>;
  if (
    !isAttentionReason(candidate.reason) ||
    typeof candidate.threadTitle !== "string" ||
    candidate.threadTitle.trim() === "" ||
    (candidate.silent !== undefined && candidate.silent !== true)
  ) {
    throw new Error("Octant rejected an invalid attention notification request.");
  }
  const threadTitle = clamp(candidate.threadTitle, ATTENTION_NOTIFICATION_TITLE_LIMIT, mask);
  const detail = typeof candidate.detail === "string" ? clamp(candidate.detail, 400, mask) : "";
  return {
    reason: candidate.reason,
    threadTitle,
    ...(detail === "" ? {} : { detail }),
    ...(candidate.silent === true ? { silent: true as const } : {}),
  };
}

export function attentionNotificationPresentation(
  request: AttentionNotificationRequest,
): AttentionNotificationPresentation {
  const detail = request.detail === undefined ? "" : ` — ${request.detail}`;
  return {
    title: REASON_TITLES[request.reason],
    body: clamp(`${request.threadTitle}${detail}`, ATTENTION_NOTIFICATION_BODY_LIMIT),
    silent: request.silent === true || REASON_SILENT[request.reason],
  };
}

export function decodeAttentionBadgeCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error("Octant rejected an invalid attention badge count.");
  }
  return Math.max(0, Math.floor(value));
}

/** Electron clears the badge on an empty string, so zero must render as one. */
export function attentionBadgeLabel(count: number): string {
  if (count <= 0) return "";
  if (count > ATTENTION_BADGE_LIMIT) return `${ATTENTION_BADGE_LIMIT}+`;
  return String(count);
}
