import {
  LINEAR_MISSING_WRITE_SCOPE,
  MAX_CODE_OPERATION_SUMMARY_BYTES,
  MAX_TRACKER_COMMENT_BYTES,
  type ThreadWithCheckout,
  type LinkedIssueRef,
} from "@octant/contracts";
import { type ProjectForgeHost, signedOutRemediation } from "../github/projectForgeHost";
import { clampTurnAccessPosture } from "@octant/domain";
import { decidePullRequestComment } from "@octant/domain/code-pull-request-action-policy";
import { redactSecretsAndPrivateKeys } from "@octant/domain/secret-shaped-text-policy";
import {
  decideAgentIssueUpdate,
  linkedIssueLabel,
  sameLinkedIssue,
} from "@octant/domain/tracker-issue-write-policy";
import { noticeFor, type TrackerIssueWrites } from "./trackerIssueWrites";
import { redactHostSecrets } from "../process/secretRedaction";

export interface AgentIssueLinkPort {
  readonly link: (issue: LinkedIssueRef) => {
    readonly status: "linked" | "unchanged" | "refused";
    readonly reason?: string;
  };
  readonly unlink: (issue: LinkedIssueRef) => {
    readonly status: "unlinked" | "refused";
    readonly reason?: string;
  };
}

/**
 * What a turn gives the Linear and GitHub tools so their agent may change
 * the state of, comment on, create, or link/unlink issues for its thread.
 * Absent, the tools stay read-only.
 */
export interface AgentIssueUpdates {
  readonly linked: () => ReadonlyArray<LinkedIssueRef>;
  /**
   * The GitHub host of the thread's Project. A GitHub issue the agent names
   * is on it, whatever the tool's arguments say; a signed-out host refuses
   * every GitHub issue write. Absent means github.com.
   */
  readonly repositoryHost?: () => Promise<ProjectForgeHost>;
  /** The Project's "Agents may create and update issues"; read again at every write. */
  readonly projectAllowsUpdates: () => boolean;
  /** Whether the thread has read outside content under Strict; absent reads as marked. */
  readonly readOutsideContent: () => boolean;
  /**
   * Whether the thread runs under Strict, read at each write. Under Strict an
   * unlinked or new issue asks below Full access whatever the Project's switch
   * says. Absent reads as Strict.
   */
  readonly readStrict?: () => boolean;
  /** Asks the person in the thread, showing the whole summary. */
  readonly ask: (
    summary: string,
    signal?: AbortSignal,
  ) => Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable">;
  readonly writes: Pick<TrackerIssueWrites, "agentSetState" | "agentComment"> &
    Partial<Pick<TrackerIssueWrites, "agentCreateGithub" | "agentCreateLinear">>;
  readonly links?: AgentIssueLinkPort;
  readonly allowUnlinked?: boolean;
}

export type AgentIssueAction =
  | { readonly kind: "set-state"; readonly state: string }
  | { readonly kind: "comment"; readonly body: string };

export type AgentIssueCreateInput =
  | {
      readonly forge: "github";
      /** Set by the server from the Project's repository, never by the agent. */
      readonly host?: string;
      readonly owner: string;
      readonly repository: string;
      readonly title: string;
      readonly body?: string;
      readonly labels?: ReadonlyArray<string>;
      readonly assignees?: ReadonlyArray<string>;
    }
  | {
      readonly forge: "linear";
      readonly teamId: string;
      readonly title: string;
      readonly description?: string;
      readonly projectId?: string;
    };

type ToolResult = { readonly result: unknown; readonly isError: boolean };

/**
 * What the Linear and GitHub tools receive: the thread's links, and calls
 * that make an agent's write/create/link/unlink with the host's checks.
 */
export interface LinkedIssueUpdatePort {
  readonly linked: () => ReadonlyArray<LinkedIssueRef>;
  readonly update: (input: {
    readonly turnThread: ThreadWithCheckout;
    readonly current: ThreadWithCheckout | undefined;
    readonly issue: LinkedIssueRef;
    readonly action: AgentIssueAction;
    readonly signal?: AbortSignal;
  }) => Promise<ToolResult>;
  readonly create?: (input: {
    readonly turnThread: ThreadWithCheckout;
    readonly current: ThreadWithCheckout | undefined;
    readonly issue: AgentIssueCreateInput;
    readonly signal?: AbortSignal;
  }) => Promise<ToolResult>;
  readonly link?: (input: {
    readonly turnThread: ThreadWithCheckout;
    readonly current: ThreadWithCheckout | undefined;
    readonly issue: LinkedIssueRef;
    readonly signal?: AbortSignal;
  }) => Promise<ToolResult>;
  readonly unlink?: (input: {
    readonly turnThread: ThreadWithCheckout;
    readonly current: ThreadWithCheckout | undefined;
    readonly issue: LinkedIssueRef;
    readonly signal?: AbortSignal;
  }) => Promise<ToolResult>;
}

export function linkedIssueUpdatePort(updates: AgentIssueUpdates): LinkedIssueUpdatePort {
  const links = updates.links;
  // The server places a GitHub issue on the Project's host; a tool argument
  // never names one. A signed-out host refuses, never falling to github.com.
  const projectHost = async (): Promise<ProjectForgeHost> =>
    (await updates.repositoryHost?.()) ?? { status: "host", host: "github.com" };
  const placed = async <T extends LinkedIssueRef | AgentIssueCreateInput>(
    issue: T,
    place: (issue: T, host: string) => T,
    run: (issue: T) => Promise<ToolResult>,
  ): Promise<ToolResult> => {
    if (issue.forge !== "github") return run(issue);
    const host = await projectHost();
    if (host.status === "signed-out") {
      return failure("unauthorized", signedOutRemediation(host.host));
    }
    return run(place(issue, host.host));
  };
  return {
    linked: updates.linked,
    update: async (input) =>
      placed(input.issue, onHost, (issue) => runAgentIssueUpdate({ ...input, issue, updates })),
    ...(updates.writes.agentCreateGithub !== undefined ||
    updates.writes.agentCreateLinear !== undefined
      ? {
          create: async (input) =>
            placed(input.issue, createOnHost, (issue) =>
              runAgentIssueCreate({ ...input, issue, updates }),
            ),
        }
      : {}),
    ...(links === undefined
      ? {}
      : {
          link: async (input) =>
            placed(input.issue, onHost, (issue) =>
              runAgentIssueLink({ ...input, issue, links, updates }),
            ),
          unlink: async (input) =>
            placed(input.issue, onHost, (issue) =>
              runAgentIssueUnlink({ ...input, issue, links, updates }),
            ),
        }),
  };
}

async function runAgentIssueLink(input: {
  readonly turnThread: ThreadWithCheckout;
  readonly current: ThreadWithCheckout | undefined;
  readonly issue: LinkedIssueRef;
  readonly links: AgentIssueLinkPort;
  readonly updates: AgentIssueUpdates;
  readonly signal?: AbortSignal;
}): Promise<ToolResult> {
  const posture = clampTurnAccessPosture({
    requested: input.turnThread.executionPolicy,
    thread: input.current?.executionPolicy ?? input.turnThread.executionPolicy,
  });
  const decision = decideAgentIssueUpdate({
    posture,
    issue: input.issue,
    linked: input.updates.linked(),
    projectAllowsUpdates: input.updates.projectAllowsUpdates(),
    readOutsideContent: input.updates.readOutsideContent(),
    allowUnlinked: true,
    strict: input.updates.readStrict?.() !== false,
  });
  if (decision.decision === "refuse") {
    return failure("plan-mode-read-only", "Plan access does not change linked issues.");
  }
  if (decision.decision === "ask") {
    const label = linkedIssueLabel(input.issue);
    const answer = await input.updates.ask(`Link issue ${label} to this thread?`, input.signal);
    if (answer !== "approved") {
      return failure(
        `issue-link-${answer}`,
        answer === "denied"
          ? `The person declined linking ${label}.`
          : "Linking this issue was not approved.",
      );
    }
  }
  const res = input.links.link(input.issue);
  if (res.status === "refused") {
    return failure(res.reason ?? "link-refused", "Could not link issue to this thread.");
  }
  return {
    result: {
      operation: "link",
      issue: linkedIssueLabel(input.issue),
      status: res.status,
    },
    isError: false,
  };
}

async function runAgentIssueUnlink(input: {
  readonly turnThread: ThreadWithCheckout;
  readonly current: ThreadWithCheckout | undefined;
  readonly issue: LinkedIssueRef;
  readonly links: AgentIssueLinkPort;
  readonly updates: AgentIssueUpdates;
  readonly signal?: AbortSignal;
}): Promise<ToolResult> {
  const posture = clampTurnAccessPosture({
    requested: input.turnThread.executionPolicy,
    thread: input.current?.executionPolicy ?? input.turnThread.executionPolicy,
  });
  const decision = decideAgentIssueUpdate({
    posture,
    issue: input.issue,
    linked: input.updates.linked(),
    projectAllowsUpdates: input.updates.projectAllowsUpdates(),
    readOutsideContent: input.updates.readOutsideContent(),
    allowUnlinked: true,
    strict: input.updates.readStrict?.() !== false,
  });
  if (decision.decision === "refuse") {
    return failure("plan-mode-read-only", "Plan access does not change linked issues.");
  }
  if (decision.decision === "ask") {
    const label = linkedIssueLabel(input.issue);
    const answer = await input.updates.ask(`Unlink issue ${label} from this thread?`, input.signal);
    if (answer !== "approved") {
      return failure(
        `issue-unlink-${answer}`,
        answer === "denied"
          ? `The person declined unlinking ${label}.`
          : "Unlinking this issue was not approved.",
      );
    }
  }
  const res = input.links.unlink(input.issue);
  if (res.status === "refused") {
    return failure(
      res.reason ?? "issue-not-linked",
      `${linkedIssueLabel(input.issue)} is not linked to this thread.`,
    );
  }
  return {
    result: {
      operation: "unlink",
      issue: linkedIssueLabel(input.issue),
      status: "unlinked",
    },
    isError: false,
  };
}

async function runAgentIssueCreate(input: {
  readonly turnThread: ThreadWithCheckout;
  readonly current: ThreadWithCheckout | undefined;
  readonly issue: AgentIssueCreateInput;
  readonly updates: AgentIssueUpdates;
  readonly signal?: AbortSignal;
}): Promise<ToolResult> {
  const posture = clampTurnAccessPosture({
    requested: input.turnThread.executionPolicy,
    thread: input.current?.executionPolicy ?? input.turnThread.executionPolicy,
  });
  if (posture === "plan") {
    return failure("plan-mode-read-only", "Plan access does not create issues.");
  }
  const title = redactSecretsAndPrivateKeys(redactHostSecrets(input.issue.title)).trim();
  if (title.length === 0 || Buffer.byteLength(title) > 512) {
    return failure("invalid-issue", "An issue title must be 1 to 512 bytes.");
  }
  const rawBody = input.issue.forge === "github" ? input.issue.body : input.issue.description;
  const body =
    rawBody === undefined
      ? undefined
      : redactSecretsAndPrivateKeys(redactHostSecrets(rawBody)).trim();
  if (body !== undefined && Buffer.byteLength(body) > 16 * 1024) {
    return failure("invalid-issue", "An issue description must be at most 16 KB.");
  }
  // Full access creates. Outside Strict it is gated as a write to an issue
  // is: the Project's "Agents may create and update issues" stands in for the ask.
  // Under Strict a new issue asks below Full access, as it always has.
  const asks =
    posture !== "full-access" &&
    (input.updates.readStrict?.() !== false ||
      decidePullRequestComment({
        fullAccess: false,
        projectAllowsComments: input.updates.projectAllowsUpdates(),
        readOutsideContent: input.updates.readOutsideContent(),
      }) === "ask");
  if (asks) {
    const scope =
      input.issue.forge === "github"
        ? `${input.issue.owner}/${input.issue.repository}`
        : `Linear team ${input.issue.teamId}${
            input.issue.projectId === undefined ? "" : ` (project ${input.issue.projectId})`
          }`;
    const lines: string[] = [`Create issue in ${scope} under your name?`, `Title: ${title}`];
    if (input.issue.forge === "github") {
      if ((input.issue.labels?.length ?? 0) > 0) {
        lines.push(`Labels: ${input.issue.labels?.join(", ")}`);
      }
      if ((input.issue.assignees?.length ?? 0) > 0) {
        lines.push(`Assignees: ${input.issue.assignees?.join(", ")}`);
      }
    }
    if (body !== undefined && body.length > 0) {
      lines.push("Description:", body);
    }
    const summary = lines.join("\n");
    if (Buffer.byteLength(summary.trim()) > MAX_CODE_OPERATION_SUMMARY_BYTES) {
      return failure(
        "issue-too-long-to-approve",
        "This issue needs the person's approval, and an approval shows the whole text: shorten it to about 1.8 KB and ask again. Nothing reached the tracker.",
      );
    }
    const answer = await input.updates.ask(summary, input.signal);
    if (answer !== "approved") {
      return failure(
        `issue-create-${answer}`,
        answer === "denied"
          ? "The person declined creating this issue. Nothing reached the tracker."
          : "Issue creation was not approved. Nothing reached the tracker.",
      );
    }
  }
  const threadId = String(input.turnThread.id);
  const created =
    input.issue.forge === "github"
      ? await input.updates.writes.agentCreateGithub?.(
          {
            ...(input.issue.host === undefined ? {} : { host: input.issue.host }),
            owner: input.issue.owner,
            repository: input.issue.repository,
            title,
            ...(body === undefined ? {} : { body }),
            ...(input.issue.labels === undefined ? {} : { labels: input.issue.labels }),
            ...(input.issue.assignees === undefined ? {} : { assignees: input.issue.assignees }),
          },
          input.signal,
          threadId,
        )
      : await input.updates.writes.agentCreateLinear?.(
          threadId,
          {
            teamId: input.issue.teamId,
            title,
            ...(body === undefined ? {} : { description: body }),
            ...(input.issue.projectId === undefined ? {} : { projectId: input.issue.projectId }),
          },
          input.signal,
        );
  if (created === undefined) {
    return failure("unavailable", "Issue creation is unavailable on this host.");
  }
  if (created.status !== "created") {
    return failure(
      created.reason,
      created.reason === "missing-scope"
        ? LINEAR_MISSING_WRITE_SCOPE
        : (created.message ?? "Octant could not create this issue."),
    );
  }
  // Automatically link every issue the agent files to this thread so it shows beside the thread.
  input.updates.links?.link(created.issue);
  return {
    result: {
      operation: "create",
      issue: linkedIssueLabel(created.issue),
      ...(created.issue.forge === "github"
        ? { number: created.issue.number }
        : { id: created.issue.issueId, identifier: created.issue.identifier }),
      title: created.title,
      url: created.url,
      linked: input.updates.links !== undefined,
    },
    isError: false,
  };
}

/**
 * One agent write to an issue: reach, Plan and the ask are decided before any
 * tracker call, the comment is redacted and capped, and the approval shows the
 * whole text that will be posted.
 */
export async function runAgentIssueUpdate(input: {
  readonly turnThread: ThreadWithCheckout;
  readonly current: ThreadWithCheckout | undefined;
  readonly issue: LinkedIssueRef;
  readonly action: AgentIssueAction;
  readonly updates: AgentIssueUpdates;
  readonly signal?: AbortSignal;
}): Promise<ToolResult> {
  const posture = clampTurnAccessPosture({
    requested: input.turnThread.executionPolicy,
    thread: input.current?.executionPolicy ?? input.turnThread.executionPolicy,
  });
  const decision = decideAgentIssueUpdate({
    posture,
    issue: input.issue,
    linked: input.updates.linked(),
    projectAllowsUpdates: input.updates.projectAllowsUpdates(),
    readOutsideContent: input.updates.readOutsideContent(),
    strict: input.updates.readStrict?.() !== false,
    ...(input.updates.allowUnlinked === undefined
      ? {}
      : { allowUnlinked: input.updates.allowUnlinked }),
  });
  if (decision.decision === "refuse") {
    return failure(
      decision.reason === "plan" ? "plan-mode-read-only" : "issue-not-linked",
      decision.reason === "plan"
        ? "Plan access does not change issues."
        : `${linkedIssueLabel(input.issue)} is not linked to this thread; the agent updates only its thread's linked issues.`,
    );
  }
  let action = input.action;
  if (action.kind === "comment") {
    const body = redactSecretsAndPrivateKeys(redactHostSecrets(action.body)).trim();
    if (body.length === 0 || Buffer.byteLength(body) > MAX_TRACKER_COMMENT_BYTES) {
      return failure("invalid-comment", "A comment is 1 byte to 4 KB of text.");
    }
    action = { kind: "comment", body };
  }
  if (decision.decision === "ask") {
    const label = linkedIssueLabel(input.issue);
    const summary =
      action.kind === "comment"
        ? `Comment on ${label} under your name?\n\n${action.body}`
        : input.issue.forge === "github"
          ? `Close ${label} as completed?`
          : `Move ${label} to ${action.state}?`;
    if (Buffer.byteLength(summary.trim()) > MAX_CODE_OPERATION_SUMMARY_BYTES) {
      return failure(
        "comment-too-long-to-approve",
        "This comment needs the person's approval, and an approval shows the whole text: shorten it to about 1.9 KB and ask again. Nothing reached the tracker.",
      );
    }
    const answer = await input.updates.ask(summary, input.signal);
    if (answer !== "approved") {
      return failure(
        `issue-update-${answer}`,
        answer === "denied"
          ? "The person declined this issue update. Nothing reached the tracker."
          : "The issue update was not approved. Nothing reached the tracker.",
      );
    }
    if (
      input.updates.allowUnlinked !== true &&
      !input.updates.linked().some((linked) => sameLinkedIssue(linked, input.issue))
    ) {
      return failure(
        "issue-not-linked",
        `${linkedIssueLabel(input.issue)} was unlinked from this thread before the update ran. Nothing reached the tracker.`,
      );
    }
  }
  const threadId = String(input.turnThread.id);
  const result =
    action.kind === "comment"
      ? await input.updates.writes.agentComment(threadId, input.issue, action.body, input.signal)
      : await input.updates.writes.agentSetState(threadId, input.issue, action.state, input.signal);
  if (result.status === "applied") {
    return {
      result: {
        operation: action.kind,
        issue: linkedIssueLabel(input.issue),
        ...(action.kind === "set-state" ? { state: action.state } : {}),
        applied: true,
      },
      isError: false,
    };
  }
  if (result.status === "unknown-state") {
    return failure("unknown-state", `Name one of: ${result.states.join(", ")}.`);
  }
  return failure(
    result.reason,
    result.reason === "missing-scope" ? LINEAR_MISSING_WRITE_SCOPE : noticeFor(input.issue, result),
  );
}

/** A GitHub issue reference on `host`, whatever host it named before. */
function onHost(issue: LinkedIssueRef, host: string): LinkedIssueRef {
  if (issue.forge !== "github") return issue;
  const { host: _named, ...rest } = issue;
  return host === "github.com" ? rest : { ...rest, host };
}

function createOnHost(issue: AgentIssueCreateInput, host: string): AgentIssueCreateInput {
  if (issue.forge !== "github") return issue;
  const { host: _named, ...rest } = issue;
  return host === "github.com" ? rest : { ...rest, host };
}

function failure(error: string, message: string): ToolResult {
  return { result: { error, message }, isError: true };
}
