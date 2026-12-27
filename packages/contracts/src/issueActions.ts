import { Schema } from "effect";
import {
  GithubIssueClosedReasonFilter,
  GithubRepositoryName,
  GithubRepositoryOwner,
} from "./githubCatalogue";
import { IntegrationAccountRef } from "./integration";
import {
  LinearIssueIdentifier,
  LinearIssueUrl,
  LinearNodeId,
  LinearWorkflowState,
  MAX_TRACKER_COMMENT_BYTES,
} from "./linearIssues";
import { GuidString, NonNegativeInt, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

/**
 * The person's own answers to an issue: a comment, its state, labels and
 * assignees, and a new issue. The person's click is the approval, so only a
 * local window or a device the host's own person paired at Full sends one;
 * agents keep their own tools and a thread's linked issues.
 */
export const ISSUE_ACTION_CONTEXT_PATH = "/api/issues/action-context";
export const ISSUE_ACTIONS_PATH = "/api/issues/actions";

/** The most bytes of one request: the longest text there is, with room for JSON's escapes. */
export const MAX_ISSUE_ACTION_REQUEST_BYTES = 40 * 1024;

/** The most UTF-8 bytes of a comment the person sends to each tracker. */
export const MAX_ISSUE_ACTION_COMMENT_BYTES = {
  github: 16 * 1024,
  linear: MAX_TRACKER_COMMENT_BYTES,
} as const;
/** The most UTF-8 bytes of a new issue's description. */
export const MAX_ISSUE_ACTION_DESCRIPTION_BYTES = 16 * 1024;
export const MAX_ISSUE_ACTION_TITLE_LENGTH = 256;
/** The most labels or assignees one change adds, and the most it removes. */
export const MAX_ISSUE_ACTION_CHANGES = 10;
/** The most labels, people or states one context offers. */
export const MAX_ISSUE_ACTION_CHOICES = 200;

const isOneLine = (value: string) => !["\0", "\r", "\n"].some((mark) => value.includes(mark));
const utf8ByteLength = (value: string) => new TextEncoder().encode(value).byteLength;

const writtenText = (maxBytes: number) =>
  Schema.String.check(
    Schema.makeFilter(
      (value) =>
        value.trim().length > 0 && !value.includes("\0") && utf8ByteLength(value) <= maxBytes,
    ),
  );
const titleText = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(MAX_ISSUE_ACTION_TITLE_LENGTH),
  // A title is one line on both trackers.
  Schema.makeFilter(isOneLine),
);

/** A GitHub label's name; a comma, slash or space in it is part of the name. */
export const GithubIssueLabelName = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(100),
  Schema.makeFilter(isOneLine),
);
export type GithubIssueLabelName = typeof GithubIssueLabelName.Type;

export const GithubIssueAssigneeLogin = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,98}[A-Za-z0-9])?$/),
);
export type GithubIssueAssigneeLogin = typeof GithubIssueAssigneeLogin.Type;

const changes = <Item extends Schema.Top>(item: Item) =>
  Schema.Array(item).check(Schema.isMaxLength(MAX_ISSUE_ACTION_CHANGES));

/** A change names something, and never adds and removes the same thing. */
const changesSomething = Schema.makeFilter(
  (command: { readonly add: ReadonlyArray<string>; readonly remove: ReadonlyArray<string> }) =>
    command.add.length + command.remove.length > 0 &&
    !command.add.some((item) => command.remove.includes(item)),
);

const githubRepository = {
  forge: Schema.Literal("github"),
  owner: GithubRepositoryOwner,
  name: GithubRepositoryName,
};
const githubIssue = { ...githubRepository, number: PositiveInt };
const linearAccount = {
  forge: Schema.Literal("linear"),
  /** The connected Linear account the issue was read with; absent is the host's own. */
  accountRef: Schema.optional(IntegrationAccountRef),
};
const linearIssue = { ...linearAccount, issueId: LinearNodeId };

/**
 * Names one attempt. A retry whose first answer was lost sends the same id and
 * is told what the first attempt did, so a comment is posted once.
 */
const request = { requestId: GuidString };

export const IssueActionContextQuery = Schema.Union([
  Schema.Struct(githubIssue),
  Schema.Struct(linearIssue),
]);
export type IssueActionContextQuery = typeof IssueActionContextQuery.Type;

export const IssueActionCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("comment"),
    ...request,
    ...githubIssue,
    body: writtenText(MAX_ISSUE_ACTION_COMMENT_BYTES.github),
  }),
  Schema.Struct({
    kind: Schema.Literal("close"),
    ...request,
    ...githubIssue,
    reason: GithubIssueClosedReasonFilter,
  }),
  Schema.Struct({ kind: Schema.Literal("reopen"), ...request, ...githubIssue }),
  Schema.Struct({
    kind: Schema.Literal("labels"),
    ...request,
    ...githubIssue,
    add: changes(GithubIssueLabelName),
    remove: changes(GithubIssueLabelName),
  }).check(changesSomething),
  Schema.Struct({
    kind: Schema.Literal("assignees"),
    ...request,
    ...githubIssue,
    add: changes(GithubIssueAssigneeLogin),
    remove: changes(GithubIssueAssigneeLogin),
  }).check(changesSomething),
  Schema.Struct({
    kind: Schema.Literal("create"),
    ...request,
    ...githubRepository,
    title: titleText,
    body: Schema.optional(writtenText(MAX_ISSUE_ACTION_DESCRIPTION_BYTES)),
  }),
  Schema.Struct({
    kind: Schema.Literal("comment"),
    ...request,
    ...linearIssue,
    body: writtenText(MAX_ISSUE_ACTION_COMMENT_BYTES.linear),
  }),
  Schema.Struct({
    kind: Schema.Literal("set-state"),
    ...request,
    ...linearIssue,
    stateId: LinearNodeId,
  }),
  Schema.Struct({
    kind: Schema.Literal("labels"),
    ...request,
    ...linearIssue,
    add: changes(LinearNodeId),
    remove: changes(LinearNodeId),
  }).check(changesSomething),
  Schema.Struct({
    kind: Schema.Literal("assign"),
    ...request,
    ...linearIssue,
    /** Absent leaves the issue with nobody. */
    assigneeId: Schema.optional(LinearNodeId),
  }),
  Schema.Struct({
    kind: Schema.Literal("create"),
    ...request,
    ...linearAccount,
    teamId: LinearNodeId,
    title: titleText,
    body: Schema.optional(writtenText(MAX_ISSUE_ACTION_DESCRIPTION_BYTES)),
  }),
]);
export type IssueActionCommand = typeof IssueActionCommand.Type;
export type GithubIssueActionCommand = Extract<IssueActionCommand, { readonly forge: "github" }>;
export type LinearIssueActionCommand = Extract<IssueActionCommand, { readonly forge: "linear" }>;
export type IssueActionKind = IssueActionCommand["kind"];

/**
 * Why nothing was changed. `not-connected` is the integration switched off or
 * signed out, `missing-scope` a Linear sign-in that may only read,
 * `missing-permission` an account the tracker does not let do this,
 * `request-reused` a request id already used for something else.
 */
export const IssueActionRefusal = Schema.Literals([
  "not-authorized",
  "not-connected",
  "missing-scope",
  "missing-permission",
  "not-found",
  "archived",
  "locked",
  "issues-disabled",
  "pull-request",
  "not-open",
  "not-closed",
  "label-not-found",
  "assignee-not-found",
  "state-not-found",
  "request-reused",
]);
export type IssueActionRefusal = typeof IssueActionRefusal.Type;

export const IssueActionUnavailable = Schema.Literals(["rate-limited", "unavailable"]);
export type IssueActionUnavailable = typeof IssueActionUnavailable.Type;

/** The issue a `create` made. */
export const CreatedIssue = Schema.Union([
  Schema.Struct({ forge: Schema.Literal("github"), number: PositiveInt }),
  Schema.Struct({
    forge: Schema.Literal("linear"),
    issueId: LinearNodeId,
    identifier: LinearIssueIdentifier,
    url: LinearIssueUrl,
  }),
]);
export type CreatedIssue = typeof CreatedIssue.Type;
export const decodeCreatedIssue = Schema.decodeUnknownSync(CreatedIssue, STRICT_DECODE_OPTIONS);

/**
 * What one attempt did. `refused` and `unavailable` changed nothing.
 * `unconfirmed` was sent and its answer never came, so it may have applied:
 * the issue has to be read again before anyone tries once more.
 */
export const IssueActionOutcome = Schema.Union([
  Schema.Struct({ status: Schema.Literal("done"), created: Schema.optional(CreatedIssue) }),
  Schema.Struct({ status: Schema.Literal("refused"), reason: IssueActionRefusal }),
  Schema.Struct({ status: Schema.Literal("unavailable"), reason: IssueActionUnavailable }),
  Schema.Struct({ status: Schema.Literal("unconfirmed") }),
]);
export type IssueActionOutcome = typeof IssueActionOutcome.Type;

/** A Linear label or person, named for the person and chosen by id. */
export const LinearIssueChoice = Schema.Struct({
  id: LinearNodeId,
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
});
export type LinearIssueChoice = typeof LinearIssueChoice.Type;

const choices = <Item extends Schema.Top>(item: Item) =>
  Schema.Array(item).check(Schema.isMaxLength(MAX_ISSUE_ACTION_CHOICES));

/** What a Linear issue carries now and what its team offers for it. */
export const LinearIssueActionFacts = Schema.Struct({
  id: LinearNodeId,
  identifier: LinearIssueIdentifier,
  /** False when the connected account may only read. */
  canWrite: Schema.Boolean,
  state: LinearWorkflowState,
  states: choices(LinearWorkflowState),
  labels: choices(LinearIssueChoice),
  teamLabels: choices(LinearIssueChoice),
  assignee: Schema.optional(LinearIssueChoice),
  members: choices(LinearIssueChoice),
});
export type LinearIssueActionFacts = typeof LinearIssueActionFacts.Type;
export const decodeLinearIssueActionFacts = Schema.decodeUnknownSync(
  LinearIssueActionFacts,
  STRICT_DECODE_OPTIONS,
);

/**
 * What the person's controls can name on one issue, and which of them the
 * signed-in account may use. Read-only and never journaled.
 */
export const IssueActionContext = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("read"),
    forge: Schema.Literal("github"),
    /** The account an answer is posted as. */
    login: GithubIssueAssigneeLogin,
    open: Schema.Boolean,
    archived: Schema.Boolean,
    locked: Schema.Boolean,
    canComment: Schema.Boolean,
    canChangeState: Schema.Boolean,
    /** Labels and assignees take triage access or more. */
    canTriage: Schema.Boolean,
    labels: choices(GithubIssueLabelName),
    repositoryLabels: choices(GithubIssueLabelName),
    assignees: choices(GithubIssueAssigneeLogin),
    assignable: choices(GithubIssueAssigneeLogin),
  }),
  Schema.Struct({
    status: Schema.Literal("read"),
    forge: Schema.Literal("linear"),
    ...LinearIssueActionFacts.fields,
  }),
  Schema.Struct({ status: Schema.Literal("refused"), reason: IssueActionRefusal }),
  Schema.Struct({ status: Schema.Literal("unavailable"), reason: IssueActionUnavailable }),
]);
export type IssueActionContext = typeof IssueActionContext.Type;

/**
 * One attempt keeps an aggregate of its own, keyed by its request id: started
 * before anything is sent, settled with what came of it. An attempt that
 * started and never settled is unconfirmed, also after a restart.
 */
export const ISSUE_ACTIONS_AGGREGATE = "issue-action";
export const ISSUE_ACTION_EVENT_NAMES = {
  started: "issue.action-started@1",
  settled: "issue.action-settled@1",
} as const;

const recordedChanges = Schema.Struct({
  add: changes(Schema.String),
  remove: changes(Schema.String),
});

/**
 * What an attempt set out to do. The words of a comment, title or description
 * are never kept, only their length and one digest over the whole command,
 * which is how a reused request id is told from a retry.
 */
export const IssueActionStarted = Schema.Struct({
  issue: Schema.Union([
    Schema.Struct({ ...githubRepository, number: Schema.optional(PositiveInt) }),
    Schema.Struct({
      ...linearAccount,
      issueId: Schema.optional(LinearNodeId),
      teamId: Schema.optional(LinearNodeId),
    }),
  ]),
  action: Schema.Literals([
    "comment",
    "close",
    "reopen",
    "set-state",
    "labels",
    "assignees",
    "assign",
    "create",
  ]),
  commandDigest: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  closeReason: Schema.optional(GithubIssueClosedReasonFilter),
  stateId: Schema.optional(LinearNodeId),
  labels: Schema.optional(recordedChanges),
  assignees: Schema.optional(recordedChanges),
  titleBytes: Schema.optional(NonNegativeInt),
  bodyBytes: Schema.optional(NonNegativeInt),
});
export type IssueActionStarted = typeof IssueActionStarted.Type;

export const IssueActionSettled = Schema.Struct({ outcome: IssueActionOutcome });
export type IssueActionSettled = typeof IssueActionSettled.Type;

export const decodeIssueActionContextQuery = Schema.decodeUnknownSync(
  IssueActionContextQuery,
  STRICT_DECODE_OPTIONS,
);
export const decodeIssueActionCommand = Schema.decodeUnknownSync(
  IssueActionCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeIssueActionStarted = Schema.decodeUnknownSync(
  IssueActionStarted,
  STRICT_DECODE_OPTIONS,
);
export const decodeIssueActionSettled = Schema.decodeUnknownSync(
  IssueActionSettled,
  STRICT_DECODE_OPTIONS,
);
