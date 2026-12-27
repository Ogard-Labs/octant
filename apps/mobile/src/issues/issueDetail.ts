import type { MobileRemoteTransport } from "@octant/client-runtime";
import { IntegrationClientFailure } from "@octant/client-runtime/integration-client";
import { readMobileGithubCatalogue } from "@octant/client-runtime/mobile-github-clone-client";
import {
  createMobileLinearClient,
  readMobileIssueActionContext,
} from "@octant/client-runtime/mobile-issues-client";
import type { IssueActionContext } from "@octant/contracts/issue-actions";
import type { IssueRead } from "./issueList";
import {
  githubIssueState,
  issueActionTarget,
  linearIssueState,
  type IssueStateMark,
  type IssueTracker,
  type MobileIssueRef,
} from "./issuePresentation";
import { ISSUES_COPY } from "./issuesCopy";

export interface IssueComment {
  readonly author: string;
  readonly at: string;
  readonly body: string;
  readonly cut: boolean;
}

/** One issue as its page shows it, from either tracker. */
export interface IssueDetail {
  readonly title: string;
  readonly state: IssueStateMark;
  readonly url: string;
  readonly author: string | undefined;
  readonly createdAt: string | undefined;
  /** Linear names one person; GitHub's come with what can be changed. */
  readonly assignee: string | undefined;
  readonly labels: ReadonlyArray<string> | undefined;
  readonly body: string;
  readonly bodyCut: boolean;
  readonly comments: ReadonlyArray<IssueComment>;
  /** Comments older than those shown, where the tracker says how many. */
  readonly older: number;
  readonly stale: boolean;
}

export async function readIssueDetail(
  transport: MobileRemoteTransport,
  issue: MobileIssueRef,
  signal?: AbortSignal,
): Promise<IssueRead<IssueDetail>> {
  if (issue.forge === "linear") return readLinearDetail(transport, issue);
  const answer = await readMobileGithubCatalogue(
    transport,
    { kind: "issue", owner: issue.owner, name: issue.name, number: issue.number },
    signal,
  );
  if (answer.status === "refused")
    return { status: "unread", text: ISSUES_COPY.needsFullAccess, again: false };
  if (answer.status === "unavailable" || answer.value.kind === "unavailable") {
    const reason =
      answer.status === "ready" && answer.value.kind === "unavailable"
        ? answer.value.reason
        : undefined;
    return {
      status: "unread",
      text:
        reason === undefined || reason === "unavailable"
          ? ISSUES_COPY.unread
          : ISSUES_COPY.githubUnavailable[reason],
      again: true,
    };
  }
  if (answer.value.kind !== "issue")
    return { status: "unread", text: ISSUES_COPY.unread, again: true };
  const { issue: read, freshness } = answer.value;
  return {
    status: "read",
    value: {
      title: read.title,
      state: githubIssueState(read),
      url: read.url,
      author: read.author,
      createdAt: read.createdAt,
      assignee: undefined,
      labels: read.labels,
      body: read.body,
      bodyCut: read.bodyTruncated,
      comments: read.comments.map(comment),
      older: read.commentsOmitted ?? 0,
      stale: freshness.status === "stale",
    },
  };
}

async function readLinearDetail(
  transport: MobileRemoteTransport,
  issue: Extract<MobileIssueRef, { readonly forge: "linear" }>,
): Promise<IssueRead<IssueDetail>> {
  try {
    const read = await createMobileLinearClient(transport).getIssue(
      { id: issue.issueId },
      issue.accountRef,
    );
    return {
      status: "read",
      value: {
        title: read.title,
        state: linearIssueState(read.state),
        url: read.url,
        author: undefined,
        createdAt: undefined,
        assignee: read.assignee,
        labels: undefined,
        body: read.description,
        bodyCut: read.descriptionTruncated,
        comments: read.comments.map(comment),
        older: 0,
        stale: false,
      },
    };
  } catch (cause) {
    const refused =
      cause instanceof IntegrationClientFailure && (cause.status === 401 || cause.status === 403);
    return {
      status: "unread",
      text: refused ? ISSUES_COPY.needsFullAccess : ISSUES_COPY.unread,
      again: !refused,
    };
  }
}

function comment(entry: {
  readonly author: string;
  readonly createdAt: string;
  readonly body: string;
  readonly truncated: boolean;
}): IssueComment {
  return {
    author: entry.author,
    at: entry.createdAt,
    body: entry.body,
    cut: entry.truncated,
  };
}

/** What the person may do on an issue, or the sentence that says why nothing is offered. */
export type IssueAnswers =
  | {
      readonly status: "offered";
      readonly context: Extract<IssueActionContext, { readonly status: "read" }>;
    }
  | { readonly status: "withheld"; readonly text: string; readonly again: boolean };

export async function readIssueAnswers(
  transport: MobileRemoteTransport,
  issue: MobileIssueRef,
  signal?: AbortSignal,
): Promise<IssueAnswers> {
  const tracker: IssueTracker = issue.forge;
  const reply = await readMobileIssueActionContext(transport, issueActionTarget(issue), signal);
  if (reply.status === "needs-update")
    return { status: "withheld", text: ISSUES_COPY.needsUpdate, again: false };
  if (reply.status === "refused")
    return { status: "withheld", text: ISSUES_COPY.actionsNeedFullAccess, again: false };
  if (reply.status === "no-answer")
    return { status: "withheld", text: ISSUES_COPY.actionsUnread, again: true };
  const context = reply.value;
  if (context.status === "read") return { status: "offered", context };
  return {
    status: "withheld",
    text:
      context.status === "refused"
        ? ISSUES_COPY.refusal(context.reason, tracker)
        : context.reason === "rate-limited"
          ? ISSUES_COPY.actionsPaused(tracker)
          : ISSUES_COPY.actionsUnread,
    again: context.status === "unavailable",
  };
}
