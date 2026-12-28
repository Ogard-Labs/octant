import type {
  IssueActionCommand,
  IssueActionContextQuery,
  IssueActionOutcome,
} from "@octant/contracts/issue-actions";
import { ISSUES_COPY } from "./issuesCopy";

export type IssueTracker = "github" | "linear";

/** One issue as its tracker names it, with no title: this is what a route keeps. */
export type MobileIssueRef =
  | {
      readonly forge: "github";
      readonly owner: string;
      readonly name: string;
      readonly number: number;
    }
  | {
      readonly forge: "linear";
      readonly issueId: string;
      readonly identifier: string;
      /** The connected account it was read with; absent is the computer's own. */
      readonly accountRef?: string | undefined;
    };

/** Route params of the phone's one issue page. */
export interface MobileIssueRouteParams {
  readonly hostId: string;
  readonly issue: MobileIssueRef;
}

export function issueRouteKey({ hostId, issue }: MobileIssueRouteParams): string {
  return issue.forge === "github"
    ? `${hostId}:github:${issue.owner}/${issue.name}#${issue.number}`.toLowerCase()
    : `${hostId}:linear:${issue.accountRef ?? ""}:${issue.issueId}`;
}

/** How a person names the issue: `acme/octant#41` or `ENG-12`. */
export function issueReference(issue: MobileIssueRef): string {
  return issue.forge === "github"
    ? `${issue.owner}/${issue.name}#${issue.number}`
    : issue.identifier;
}

export function issueActionTarget(issue: MobileIssueRef): IssueActionContextQuery {
  return issue.forge === "github"
    ? { forge: "github", owner: issue.owner, name: issue.name, number: issue.number }
    : {
        forge: "linear",
        issueId: issue.issueId,
        ...(issue.accountRef === undefined ? {} : { accountRef: issue.accountRef }),
      };
}

/** An issue's state as a list and a page show it. */
export interface IssueStateMark {
  readonly label: string;
  readonly look: "open" | "waiting" | "progress" | "done" | "dropped" | "closed";
}

export function githubIssueState(issue: {
  readonly state: "open" | "closed";
  readonly stateReason?: "completed" | "not-planned" | "duplicate" | undefined;
}): IssueStateMark {
  if (issue.state === "open") return { label: ISSUES_COPY.open, look: "open" };
  return {
    label:
      issue.stateReason === undefined
        ? ISSUES_COPY.closed
        : ISSUES_COPY.closedAs[issue.stateReason],
    // As on the computer: done work and declined work differ in shape, and
    // only a close nobody explained takes the negative ink.
    look:
      issue.stateReason === undefined
        ? "closed"
        : issue.stateReason === "completed"
          ? "done"
          : "dropped",
  };
}

export function linearIssueState(state: {
  readonly name: string;
  readonly type: string;
}): IssueStateMark {
  return {
    label: state.name,
    look:
      state.type === "completed"
        ? "done"
        : state.type === "canceled" || state.type === "duplicate"
          ? "dropped"
          : state.type === "started"
            ? "progress"
            : "waiting",
  };
}

const utf8 = new TextEncoder();

export function utf8Bytes(text: string): number {
  return utf8.encode(text).byteLength;
}

export interface IssueNotice {
  readonly tone: "done" | "failed" | "caution";
  readonly text: string;
}

/** What one answer came to, in words, and whether the same request may be sent again. */
export function issueOutcomeNotice(
  outcome: IssueActionOutcome,
  kind: IssueActionCommand["kind"],
  tracker: IssueTracker,
): IssueNotice {
  switch (outcome.status) {
    case "done":
      return { tone: "done", text: ISSUES_COPY.done[kind] };
    case "refused":
      return { tone: "failed", text: ISSUES_COPY.refusal(outcome.reason, tracker) };
    case "unavailable":
      return {
        tone: "failed",
        text:
          outcome.reason === "rate-limited"
            ? ISSUES_COPY.rateLimited(tracker)
            : ISSUES_COPY.unavailable(tracker),
      };
    case "unconfirmed":
      return {
        tone: "caution",
        text: kind === "create" ? ISSUES_COPY.createUnconfirmed : ISSUES_COPY.unconfirmed,
      };
  }
}

/** The difference between what an issue has and what the person ticked. */
export function choiceChanges(
  before: ReadonlyArray<string>,
  after: ReadonlySet<string>,
): { readonly add: ReadonlyArray<string>; readonly remove: ReadonlyArray<string> } {
  const had = new Set(before);
  return {
    add: [...after].filter((id) => !had.has(id)),
    remove: before.filter((id) => !after.has(id)),
  };
}
