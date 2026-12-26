import { describe, expect, it, vi } from "vitest";
import {
  decodeCodeProjectPullRequestActionCommand,
  decodeCodeProjectPullRequestMergeCommand,
  decodeCodeProjectPullRequestMergeWhenReadyCommand,
  decodeCodeProjectPullRequestStackMergeCommand,
  decodeEventActor,
  decodeProjectId,
  decodeWindowId,
  type CodeMergeStandingSource,
  type CodeProjectPullRequestActionCommand,
  type CodeProjectPullRequestActionRecordedV2,
  type CodeProjectPullRequestMergeRecordedV2,
  type CodeThreadId,
  type EventActor,
} from "@octant/contracts";
import { decodeForgeHost, decodeForgeRepositoryPath } from "@octant/contracts/forge-identity";
import type { RequiredChecksState } from "@octant/domain/code-pull-request-action-policy";
import type { ForgeObservation } from "@octant/plugin-host/ports/forge";
import type { ForgeRequestCredential } from "../forges/forgeHostPort";
import {
  createForgeRouter,
  type ForgeAutoMergeAnswer,
  type ForgeLocateAnswer,
  type ForgeMergeAnswer,
  type ForgeMergeOptionsAnswer,
  type ForgeObserveAnswer,
  type ForgeRouterWrites,
  type ForgeViewerPermissionsAnswer,
} from "../forges/forgeRouter";
import { GITLAB_GRAPHQL_READS, GITLAB_WRITES } from "../forges/gitlabSignIn";
import { gitlabForgeAdapter } from "../plugins/gitlab/gitlabForgeAdapter";
import {
  GitlabMergeRequestActions,
  journalGitlabMergeWhenReady,
  replayGitlabMergeWhenReady,
  type GitlabAgentMerge,
  type GitlabAgentStanding,
  type GitlabMergeWhenReadyEntry,
} from "./gitlabMergeRequestActions";
import type { GitlabProjectRepository } from "./gitlabProjectMergeRequests";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
const projectId = decodeProjectId("10000000-0000-4000-8000-000000000001");
const threadId = "thread-1" as CodeThreadId;
const headSha = "a".repeat(40);
const movedSha = "b".repeat(40);
const signal = new AbortController().signal;
const device = decodeEventActor({
  kind: "remote-device",
  actorId: "00000000-0000-4000-8000-0000000000d1",
  deviceId: "00000000-0000-4000-8000-0000000000d1",
});
const resolved: GitlabProjectRepository = {
  host: decodeForgeHost("gitlab.example"),
  path: decodeForgeRepositoryPath("Group/Sub/App"),
};

const command = (fields: Record<string, unknown>): CodeProjectPullRequestActionCommand =>
  decodeCodeProjectPullRequestActionCommand({
    projectId,
    forge: "gitlab",
    repositoryOwner: "Group/Sub",
    repositoryName: "App",
    number: 12,
    ...fields,
  });

type Summary = Awaited<ReturnType<ForgeRouterWrites["summary"]>>;

function openSummary(sha = headSha, extra: Partial<Summary> = {}): Summary {
  return {
    status: "read",
    state: "open",
    headBranch: "search",
    baseBranch: "main",
    headSha: sha,
    ...extra,
  } as Summary;
}

/** Router writes that record every call and answer done; reads answer `summaries` in turn. */
function recordingWrites(summaries: ReadonlyArray<Summary> = [openSummary()]) {
  const calls: Array<{ readonly method: string; readonly request: unknown }> = [];
  let read = 0;
  const done = (method: string) =>
    vi.fn(async (request: unknown) => {
      calls.push({ method, request });
      return { status: "done" } as const;
    });
  const writes: ForgeRouterWrites = {
    summary: vi.fn(async (request) => {
      calls.push({ method: "summary", request });
      const answer = summaries[Math.min(read, summaries.length - 1)] ?? openSummary();
      read += 1;
      return answer;
    }),
    readContext: vi.fn(async (request) => {
      calls.push({ method: "readContext", request });
      return { status: "read", labels: [], repositoryLabels: [], reviewThreads: [] } as const;
    }),
    comment: done("comment"),
    reply: done("reply"),
    resolve: done("resolve"),
    review: done("review"),
    unapprove: done("unapprove"),
    requestReviewers: done("requestReviewers"),
    edit: done("edit"),
    setDraft: done("setDraft"),
    setState: done("setState"),
    create: vi.fn(async (request) => {
      calls.push({ method: "create", request });
      return {
        status: "created",
        number: 14,
        url: "https://gitlab.example/x/-/merge_requests/14",
      } as const;
    }),
    locateByHead: vi.fn(async (request) => {
      calls.push({ method: "locateByHead", request });
      return { status: "none" } as const;
    }),
    mergeOptions: vi.fn(async () => ({ status: "unavailable" }) as const),
    requiredChecks: vi.fn(async () => "unknown" as const),
    observe: vi.fn(async () => ({ status: "unavailable" }) as const),
    viewerPermissions: vi.fn(async () => ({ status: "unavailable" }) as const),
    merge: vi.fn(async () => ({ status: "unavailable", reason: "unavailable" }) as const),
    setAutoMerge: vi.fn(async () => ({ status: "unavailable", reason: "unavailable" }) as const),
    retarget: done("retarget"),
  };
  const sent = () => calls.filter((call) => call.method !== "summary");
  return { writes, calls, sent };
}

function fixture(
  options: {
    readonly summaries?: ReadonlyArray<Summary>;
    readonly standing?: Partial<GitlabAgentStanding>;
    readonly repository?: GitlabProjectRepository;
  } = {},
) {
  const router = recordingWrites(options.summaries);
  const records: Array<{
    readonly record: CodeProjectPullRequestActionRecordedV2;
    readonly actor: unknown;
  }> = [];
  const repository = vi.fn(async () =>
    options.repository === undefined ? resolved : options.repository,
  );
  const standing: GitlabAgentStanding = {
    projectId,
    posture: "approval-gated",
    projectAllowsComments: true,
    readOutsideContent: false,
    ...options.standing,
  };
  const actions = new GitlabMergeRequestActions({
    writes: router.writes,
    repository,
    record: (record, actor) => records.push({ record, actor }),
    agentStanding: async (id) => (String(id) === String(threadId) ? standing : undefined),
  });
  return { actions, router, records, repository };
}

describe("GitLab merge request actions", () => {
  it("an agent write in Plan is refused on the host even without the tool", async () => {
    const { actions, router, repository } = fixture({ standing: { posture: "plan" } });
    const writes = [
      { kind: "comment", number: 12, body: "Hi", claim: "full-access" },
      { kind: "reply", number: 12, threadId: "d1", body: "Hi", claim: "full-access" },
      { kind: "resolve", number: 12, threadId: "d1", resolved: true, claim: "full-access" },
      { kind: "review", number: 12, event: "approve", expectedHeadSha: headSha },
      { kind: "edit", number: 12, title: "New" },
      { kind: "draft", number: 12, draft: false },
      { kind: "state", number: 12, state: "closed" },
      { kind: "reviewers", number: 12, add: ["grace"], remove: [] },
      { kind: "unapprove", number: 12 },
      {
        kind: "create",
        baseBranch: "main",
        headBranch: "search",
        title: "Add",
        body: "",
        draft: false,
      },
    ] as const;
    for (const write of writes) {
      await expect(actions.agentWrite(windowId, threadId, write, signal)).resolves.toEqual({
        status: "refused",
        reason: "plan",
      });
    }
    expect(router.calls).toEqual([]);
    expect(repository).not.toHaveBeenCalled();
  });

  it("a write that names no number finds the open merge request of the thread's own branch, and Plan refuses even that", async () => {
    const located = fixture({ standing: { headBranch: "search" } });
    await expect(located.actions.agentLocate(windowId, threadId, signal)).resolves.toEqual({
      status: "refused",
      reason: "number-required",
    });
    expect(located.router.calls).toEqual([
      {
        method: "locateByHead",
        request: { host: "gitlab.example", path: "Group/Sub/App", headBranch: "search" },
      },
    ]);
    const planned = fixture({ standing: { headBranch: "search", posture: "plan" } });
    await expect(planned.actions.agentLocate(windowId, threadId, signal)).resolves.toEqual({
      status: "refused",
      reason: "plan",
    });
    expect(planned.router.calls).toEqual([]);
  });

  it("an agent write in a Project on a server is refused before any request", async () => {
    const { actions, router, repository } = fixture({ standing: { onServer: true } });
    await expect(
      actions.agentWrite(
        windowId,
        threadId,
        { kind: "comment", number: 12, body: "Hi", claim: "asked" },
        signal,
      ),
    ).resolves.toEqual({ status: "refused", reason: "server-project" });
    expect(router.calls).toEqual([]);
    expect(repository).not.toHaveBeenCalled();
  });

  it("a standing comment claim is refused by the host when the Project's choice is off", async () => {
    const { actions, router } = fixture({ standing: { projectAllowsComments: false } });
    for (const write of [
      { kind: "comment", number: 12, body: "Hi", claim: "project-choice" },
      { kind: "reply", number: 12, threadId: "d1", body: "Hi", claim: "project-choice" },
      { kind: "resolve", number: 12, threadId: "d1", resolved: true, claim: "project-choice" },
      { kind: "comment", number: 12, body: "Hi", claim: "full-access" },
    ] as const) {
      await expect(actions.agentWrite(windowId, threadId, write, signal)).resolves.toEqual({
        status: "refused",
        reason: "comments-not-allowed",
      });
    }
    expect(router.calls).toEqual([]);
  });

  it("a comment on the Project's choice is refused on a thread that read outside content", async () => {
    const { actions, router } = fixture({ standing: { readOutsideContent: true } });
    await expect(
      actions.agentWrite(
        windowId,
        threadId,
        { kind: "comment", number: 12, body: "Hi", claim: "project-choice" },
        signal,
      ),
    ).resolves.toEqual({ status: "refused", reason: "comments-not-allowed" });
    expect(router.calls).toEqual([]);
  });

  it("an agent comment on the Project's choice posts when the Project allows it and the thread read no outside content", async () => {
    const { actions, router } = fixture();
    await expect(
      actions.agentWrite(
        windowId,
        threadId,
        { kind: "comment", number: 12, body: "Hi", claim: "project-choice" },
        signal,
      ),
    ).resolves.toEqual({ status: "done" });
    expect(router.sent()).toEqual([
      {
        method: "comment",
        request: { host: "gitlab.example", path: "Group/Sub/App", number: 12, body: "Hi" },
      },
    ]);
  });

  it("an agent comment the person was asked about posts when the Project's choice is off", async () => {
    const { actions, router } = fixture({ standing: { projectAllowsComments: false } });
    await expect(
      actions.agentWrite(
        windowId,
        threadId,
        { kind: "reply", number: 12, threadId: "d1", body: "Hi", claim: "asked" },
        signal,
      ),
    ).resolves.toEqual({ status: "done" });
    expect(router.sent().map((call) => call.method)).toEqual(["reply"]);
  });

  it("an agent comment review on a GitLab merge request is not held to Agents may comment, as on GitHub", async () => {
    const { actions, router } = fixture({
      standing: { projectAllowsComments: false, readOutsideContent: true },
    });
    await expect(
      actions.agentWrite(
        windowId,
        threadId,
        { kind: "review", number: 12, event: "comment", body: "Looks fine" },
        signal,
      ),
    ).resolves.toEqual({ status: "done" });
    expect(router.sent()).toEqual([
      {
        method: "review",
        request: {
          host: "gitlab.example",
          path: "Group/Sub/App",
          number: 12,
          event: "comment",
          headSha,
          body: "Looks fine",
        },
      },
    ]);
  });

  it("an agent approval needs the head it read, and a moved head answers stale", async () => {
    const { actions, router } = fixture();
    await expect(
      actions.agentWrite(
        windowId,
        threadId,
        { kind: "review", number: 12, event: "approve" },
        signal,
      ),
    ).resolves.toEqual({ status: "refused", reason: "head-required" });
    await expect(
      actions.agentWrite(
        windowId,
        threadId,
        { kind: "review", number: 12, event: "approve", expectedHeadSha: movedSha },
        signal,
      ),
    ).resolves.toEqual({ status: "refused", reason: "stale" });
    expect(router.sent()).toEqual([]);
  });

  it("a reply to a discussion id with a path separator is refused before any request", async () => {
    const { actions, router, repository } = fixture();
    for (const id of ["d1/../../approve", "d1.json", ""]) {
      await expect(
        actions.agentWrite(
          windowId,
          threadId,
          { kind: "reply", number: 12, threadId: id, body: "Hi", claim: "asked" },
          signal,
        ),
      ).resolves.toEqual({ status: "refused", reason: "invalid" });
    }
    expect(router.calls).toEqual([]);
    expect(repository).not.toHaveBeenCalled();
  });

  it("an agent comment with a line that would run a GitLab quick action is refused before any request", async () => {
    const { actions, router } = fixture({ standing: { posture: "full-access" } });
    await expect(
      actions.agentWrite(
        windowId,
        threadId,
        { kind: "comment", number: 12, body: "Done.\r\n/merge", claim: "full-access" },
        signal,
      ),
    ).resolves.toEqual({ status: "refused", reason: "quick-action" });
    expect(router.calls).toEqual([]);
  });

  it("a GitLab write names the Project's resolved address and path, not the caller's", async () => {
    const { actions, router } = fixture();
    await expect(
      actions.act(
        windowId,
        command({
          kind: "comment",
          repositoryOwner: "group/sub",
          repositoryName: "app",
          body: "Hi",
        }),
        signal,
        "local-window",
      ),
    ).resolves.toEqual({ status: "done" });
    expect(router.sent()).toEqual([
      {
        method: "comment",
        request: { host: "gitlab.example", path: "Group/Sub/App", number: 12, body: "Hi" },
      },
    ]);
    await expect(
      actions.act(
        windowId,
        command({ kind: "comment", repositoryOwner: "group/other", body: "Hi" }),
        signal,
        "local-window",
      ),
    ).resolves.toEqual({ status: "refused", reason: "not-authorized" });
    expect(router.sent()).toHaveLength(1);
  });

  it("a person's GitLab action is journaled once with the Project's host and no text, refusals included", async () => {
    const { actions, records } = fixture();
    await actions.act(
      windowId,
      command({ kind: "comment", body: "Secret plan" }),
      signal,
      "local-window",
    );
    await actions.act(
      windowId,
      command({ kind: "comment", body: "Ship it\n/merge" }),
      signal,
      "local-window",
    );
    expect(records.map(({ record }) => record)).toEqual([
      {
        projectId,
        repository: { forge: "gitlab", host: "gitlab.example", path: "Group/Sub/App" },
        number: 12,
        action: "comment",
        bodyBytes: 11,
        result: { status: "done" },
      },
      {
        projectId,
        repository: { forge: "gitlab", host: "gitlab.example", path: "Group/Sub/App" },
        number: 12,
        action: "comment",
        bodyBytes: 14,
        result: { status: "refused", reason: "invalid" },
      },
    ]);
    expect(JSON.stringify(records)).not.toContain("Secret");
  });

  it("a person's review on a GitLab merge request whose head moved after posting answers stale", async () => {
    const { actions, router, records } = fixture({
      summaries: [openSummary(headSha), openSummary(movedSha)],
    });
    const comments = [{ path: "src/a.ts", side: "RIGHT", line: 3, body: "Why?" }];
    await expect(
      actions.act(
        windowId,
        command({ kind: "review-comment", headSha, comments }),
        signal,
        "local-window",
      ),
    ).resolves.toEqual({ status: "refused", reason: "stale" });
    expect(router.sent()).toEqual([
      {
        method: "review",
        request: {
          host: "gitlab.example",
          path: "Group/Sub/App",
          number: 12,
          event: "comment",
          headSha,
          comments,
        },
      },
    ]);
    expect(records.map(({ record }) => record.result)).toEqual([
      { status: "refused", reason: "stale" },
    ]);
    expect(records[0]?.record.lineCommentCount).toBe(1);
  });

  it("a person's review on a GitLab merge request whose head already moved posts nothing", async () => {
    const { actions, router } = fixture({ summaries: [openSummary(movedSha)] });
    await expect(
      actions.act(windowId, command({ kind: "approve", headSha }), signal, "local-window"),
    ).resolves.toEqual({ status: "refused", reason: "stale" });
    expect(router.sent()).toEqual([]);
  });

  it("an edit on a GitLab merge request whose description changed since it was read is refused", async () => {
    const { actions, router } = fixture({
      summaries: [openSummary(headSha, { bodySha256: "1".repeat(64) })],
    });
    await expect(
      actions.act(
        windowId,
        command({ kind: "edit", body: "New text", expectedBodySha256: "2".repeat(64) }),
        signal,
        "local-window",
      ),
    ).resolves.toEqual({ status: "refused", reason: "stale" });
    expect(router.sent()).toEqual([]);
  });

  it("only a device acting as the host person can review, close and reopen a GitLab merge request", async () => {
    const { actions, router, records } = fixture();
    for (const fields of [
      { kind: "comment", body: "Thanks" },
      { kind: "reply", reviewThreadId: "a".repeat(40), body: "Done" },
      { kind: "approve", headSha },
      { kind: "request-changes", body: "Add a test", headSha },
      { kind: "close" },
      { kind: "reopen" },
    ]) {
      const action = command(fields);
      await expect(actions.act(windowId, action, signal, "remote-device", device)).resolves.toEqual(
        {
          status: "refused",
          reason: "not-authorized",
        },
      );
      await expect(actions.act(windowId, action, signal, "local-window", device)).resolves.toEqual({
        status: "done",
      });
    }
    expect(router.sent().map(({ method }) => method)).toEqual([
      "comment",
      "reply",
      "review",
      "review",
      "setState",
      "setState",
    ]);
    expect(records).toHaveLength(12);
    expect(records.every((entry) => entry.actor === device)).toBe(true);
    expect(JSON.stringify(records)).not.toContain("Add a test");
  });

  it("submits a paired phone’s inline drafts only with a verdict for the reviewed commit", async () => {
    const { actions, router } = fixture();
    const comments = [{ path: "src/a.ts", side: "RIGHT", line: 3, body: "Why?" }];
    for (const kind of ["approve", "request-changes"]) {
      await expect(
        actions.act(windowId, command({ kind, headSha, comments }), signal, "local-window", device),
      ).resolves.toEqual({ status: "done" });
    }
    expect(router.sent()).toMatchObject(
      ["approve", "request-changes"].map((event) => ({
        method: "review",
        request: { event, headSha, comments },
      })),
    );
  });

  it("keeps standalone line reviews, edits, reviewer changes and quick actions out of a paired phone's GitLab writes", async () => {
    const { actions, router } = fixture();
    const comments = [{ path: "src/a.ts", side: "RIGHT", line: 3, body: "Why?" }];
    for (const fields of [
      { kind: "review-comment", headSha, comments },
      { kind: "edit", body: "Change", expectedBodySha256: "2".repeat(64) },
      { kind: "request-reviewers", add: ["alice"], remove: [] },
      { kind: "comment", body: "Thanks\n/merge" },
    ]) {
      await expect(
        actions.act(windowId, command(fields), signal, "local-window", device),
      ).resolves.toMatchObject({ status: "refused" });
    }
    expect(router.calls).toEqual([]);
  });

  it("labels and reactions on a GitLab merge request answer unavailable without a forge call", async () => {
    const { actions, router } = fixture();
    await expect(
      actions.act(
        windowId,
        command({ kind: "labels", add: ["bug"], remove: [] }),
        signal,
        "local-window",
      ),
    ).resolves.toEqual({ status: "unavailable", reason: "unavailable" });
    expect(router.calls).toEqual([]);
  });

  it("the person's controls read a GitLab merge request's discussions at the Project's path", async () => {
    const { actions, router } = fixture();
    await expect(
      actions.readContext(
        windowId,
        {
          projectId,
          forge: "gitlab",
          repositoryOwner: "group/sub",
          repositoryName: "app",
          number: 12,
        },
        signal,
        "local-window",
      ),
    ).resolves.toEqual({ status: "read", labels: [], repositoryLabels: [], reviewThreads: [] });
    expect(router.calls).toEqual([
      {
        method: "readContext",
        request: { host: "gitlab.example", path: "Group/Sub/App", number: 12 },
      },
    ]);
  });
});

type MergeOptions = Extract<ForgeMergeOptionsAnswer, { readonly status: "read" }>;

const mergeOptions = (overrides: Partial<MergeOptions> = {}): MergeOptions => ({
  status: "read",
  state: "open",
  headSha,
  baseBranch: "main",
  methods: ["merge", "squash"],
  rebaseNeeded: false,
  train: false,
  queued: false,
  ...overrides,
});

/**
 * A GitLab whose merge requests the host reads and merges through fake router
 * writes. Merge request 12 sits on `main`; with a stack, 13 sits on 12's head
 * branch until it is retargeted. A merge answers `merge` and lands what it
 * merged; every call is recorded in order.
 */
function mergeFixture(
  options: {
    readonly standing?: Partial<GitlabAgentStanding>;
    /** The stored choices the host reads; undefined leaves the option out. */
    readonly allowance?: () => ReadonlyArray<CodeMergeStandingSource>;
    readonly options?: (number: number) => ForgeMergeOptionsAnswer;
    readonly branches?: (number: number) => {
      readonly baseBranch?: string;
      readonly headBranch?: string;
      readonly crossRepository?: boolean;
    };
    readonly merge?: (number: number) => ForgeMergeAnswer;
    readonly checks?: RequiredChecksState;
    readonly autoMerge?: ForgeAutoMergeAnswer;
    readonly observe?: ForgeObserveAnswer | Promise<ForgeObserveAnswer>;
    readonly observeActivity?: ForgeRouterWrites["observeActivity"];
    readonly viewer?: ForgeViewerPermissionsAnswer;
    readonly history?: ReadonlyArray<GitlabMergeWhenReadyEntry>;
    /** The open merge request of a branch; absent, no branch has one. */
    readonly locate?: (headBranch: string) => ForgeLocateAnswer;
  } = {},
) {
  const calls: Array<{ readonly method: string; readonly request: unknown }> = [];
  const merged = new Set<number>();
  const retargeted = new Set<number>();
  const base = recordingWrites().writes;
  const call =
    <R>(method: string, answer: (request: { readonly number: number }) => R) =>
    (request: { readonly number: number }) => {
      calls.push({ method, request });
      return Promise.resolve(answer(request));
    };
  const writes: ForgeRouterWrites = {
    ...base,
    ...(options.observeActivity && { observeActivity: options.observeActivity }),
    summary: call("summary", ({ number }) => ({
      status: "read" as const,
      state: merged.has(number) ? ("merged" as const) : ("open" as const),
      headBranch: number === 12 ? "search" : `layer-${number}`,
      baseBranch: number === 12 ? "main" : "search",
      ...options.branches?.(number),
      ...(retargeted.has(number) ? { baseBranch: "main" } : {}),
      headSha: number === 12 ? headSha : movedSha,
      mergeability: "mergeable" as const,
    })),
    mergeOptions: call("mergeOptions", ({ number }) => options.options?.(number) ?? mergeOptions()),
    requiredChecks: call("requiredChecks", () => options.checks ?? "passing"),
    merge: call("merge", ({ number }) => {
      const answer = options.merge?.(number) ?? { status: "merged" as const };
      if (answer.status === "merged") merged.add(number);
      return answer;
    }),
    setAutoMerge: call(
      "setAutoMerge",
      () => options.autoMerge ?? ({ status: "enabled" } as ForgeAutoMergeAnswer),
    ),
    observe: call("observe", () => options.observe ?? ({ status: "unavailable" } as const)),
    viewerPermissions: call(
      "viewerPermissions",
      () => options.viewer ?? ({ status: "unavailable" } as const),
    ),
    locateByHead: async (request) => {
      calls.push({ method: "locateByHead", request });
      return options.locate?.(request.headBranch) ?? ({ status: "none" } as const);
    },
    retarget: call("retarget", ({ number }) => {
      retargeted.add(number);
      return { status: "done" as const };
    }),
  };
  const merges: Array<{
    readonly record: CodeProjectPullRequestMergeRecordedV2;
    readonly actor: EventActor | undefined;
  }> = [];
  const switches: Array<{
    readonly entry: GitlabMergeWhenReadyEntry;
    readonly actor: EventActor | undefined;
  }> = [];
  const repository = vi.fn(async () => resolved);
  const standing: GitlabAgentStanding = {
    projectId,
    posture: "approval-gated",
    projectAllowsComments: true,
    readOutsideContent: false,
    headBranch: "search",
    ...options.standing,
  };
  const actions = new GitlabMergeRequestActions({
    writes,
    repository,
    record: () => undefined,
    agentStanding: async (id) => (String(id) === String(threadId) ? standing : undefined),
    recordMerge: (record, actor) => merges.push({ record, actor }),
    recordMergeWhenReady: (entry, actor) => switches.push({ entry, actor }),
    ...(options.allowance === undefined
      ? {}
      : { standingMergeAllowance: () => options.allowance?.() ?? [] }),
    ...(options.history === undefined ? {} : { mergeWhenReady: options.history }),
    clock: () => "2026-12-17T12:00:00.000Z",
    wait: async () => undefined,
  });
  const sent = () =>
    calls.filter((entry) => entry.method !== "summary" && entry.method !== "mergeOptions");
  return { actions, calls, sent, merges, switches, repository };
}

const mergeCommand = (fields: Record<string, unknown> = {}) =>
  decodeCodeProjectPullRequestMergeCommand({
    projectId,
    forge: "gitlab",
    repositoryOwner: "Group/Sub",
    repositoryName: "App",
    number: 12,
    method: "merge",
    headSha,
    ...fields,
  });

const stackCommand = (fields: Record<string, unknown> = {}) =>
  decodeCodeProjectPullRequestStackMergeCommand({
    projectId,
    forge: "gitlab",
    repositoryOwner: "Group/Sub",
    repositoryName: "App",
    method: "merge",
    confirmed: true,
    items: [
      { number: 12, headSha },
      { number: 13, headSha: movedSha },
    ],
    ...fields,
  });

const agentMerge = (fields: Partial<GitlabAgentMerge> = {}): GitlabAgentMerge =>
  ({
    kind: "merge",
    number: 12,
    method: "merge",
    headSha,
    claim: { standing: "project" },
    ...fields,
  }) as GitlabAgentMerge;

/** A merge that names no number, for the thread's own branch. */
const unnumbered: GitlabAgentMerge = {
  kind: "merge",
  method: "merge",
  headSha,
  claim: { standing: "project" },
};

const gitlabRepository = {
  forge: "gitlab",
  host: "gitlab.example",
  path: "Group/Sub/App",
};

const gitlabMr = {
  id: 9012,
  iid: 12,
  web_url: "https://gitlab.example/Group/Sub/App/-/merge_requests/12",
  title: "Add search",
  state: "opened",
  draft: false,
  author: { username: "ada" },
  target_branch: "main",
  source_branch: "search",
  source_project_id: 5,
  target_project_id: 5,
  updated_at: "2026-12-16T10:00:00.000Z",
  sha: headSha,
  detailed_merge_status: "mergeable",
  merge_when_pipeline_succeeds: false,
  reviewers: [],
  has_conflicts: false,
};

function gitlabActionsOver(fetch: (request: Request) => Promise<Response>) {
  const credential: ForgeRequestCredential = {
    origin: "https://gitlab.example",
    prefix: "",
    apiPaths: ["/api/v4/", "/api/graphql"],
    graphqlReads: GITLAB_GRAPHQL_READS,
    writes: GITLAB_WRITES,
    authorization: () => "Bearer test",
    renew: async () => false,
    release: () => undefined,
  };
  const entry = {
    pluginId: "octant.gitlab",
    adapter: {
      ...gitlabForgeAdapter(),
      hosts: { claims: () => true, segments: { min: 2, max: 22 } },
    },
    facts: { installed: true, trusted: true, enabled: true },
  };
  const router = createForgeRouter({
    github: { claims: (host) => host === "github.com" },
    adapters: () => [entry],
    fetch,
    signIn: async () => ({ status: "signed-in", credential }),
  });
  return new GitlabMergeRequestActions({
    writes: router.forgeWrites,
    repository: async () => resolved,
    record: () => undefined,
    agentStanding: async () => ({
      projectId,
      posture: "approval-gated",
      projectAllowsComments: true,
      readOutsideContent: false,
    }),
    standingMergeAllowance: () => ["project"],
  });
}

describe("GitLab check snoozes", () => {
  const target = { ...resolved, number: 12 };
  const snooze = { failures: false, activity: false, checkSnooze: true } as const;
  const project = "/api/v4/projects/Group%2FSub%2FApp";
  const mr = `${project}/merge_requests/12`;
  const jobs = `${project}/pipelines/77/jobs`;
  const triggers = `${project}/pipelines/77/trigger_jobs`;
  const pipeline = { id: 77, sha: headSha, status: "success", project_id: 5 };
  const job = { id: 34, name: "test", status: "success", allow_failure: false };

  function observeFixture(
    mergeRequest: () => Record<string, unknown>,
    extra: Readonly<Record<string, () => Response>> = {},
  ) {
    const paths: string[] = [];
    const routes: Readonly<Record<string, () => Response>> = {
      [mr]: () => Response.json(mergeRequest()),
      [jobs]: () => Response.json([job]),
      [triggers]: () => Response.json([]),
      ...extra,
    };
    const actions = gitlabActionsOver(async (request) => {
      const path = new URL(request.url).pathname;
      paths.push(path);
      return routes[path]?.() ?? new Response(null, { status: 401 });
    });
    return { actions, paths };
  }

  it("reads just the merge request and current pipeline, including pending triggers beside a failure", async () => {
    const { actions, paths } = observeFixture(
      () => ({ ...gitlabMr, head_pipeline: { ...pipeline, status: "failed" } }),
      {
        [jobs]: () => Response.json([{ ...job, status: "failed" }]),
        [triggers]: () => Response.json([{ ...job, id: 35, name: "deploy", status: "running" }]),
      },
    );
    const result = await actions.observeSwitch(target, signal, snooze);
    expect(paths).toEqual([mr, jobs, triggers, mr]);
    expect(result).toMatchObject({
      status: "observed",
      state: "open",
      headSha,
      pullRequestNodeId: "9012",
      checkSnooze: "pending",
    });
    expect(result).not.toHaveProperty("activity");
    expect(result).not.toHaveProperty("train");
  });

  it("keeps a concurrent snooze separate while the watch and Auto-fix share one full read", async () => {
    const { actions, paths } = observeFixture(() => ({ ...gitlabMr, head_pipeline: pipeline }), {
      [project]: () => Response.json({ id: 5, path_with_namespace: resolved.path }),
      "/api/graphql": () =>
        Response.json({
          data: {
            project: {
              mergeRequest: {
                iid: "12",
                reviewers: { nodes: [] },
                approvedBy: { nodes: [{ username: "lee" }] },
              },
            },
          },
        }),
      [`${mr}/discussions`]: () => Response.json([]),
      [`${mr}/notes`]: () => Response.json([]),
    });
    const [alone, watch, fix] = await Promise.all([
      actions.observeSwitch(target, signal, snooze),
      actions.observeSwitch(target, signal, { ...snooze, activity: true }),
      actions.observeSwitch(target, signal, { ...snooze, failures: true }),
    ]);
    expect(alone).toMatchObject({ checkSnooze: "passed" });
    expect(alone).not.toHaveProperty("activity");
    for (const shared of [watch, fix]) {
      expect(shared).toMatchObject({
        status: "observed",
        checkSnooze: "passed",
        activity: { checks: "passed", reviewDecision: "approved" },
      });
    }
    expect(paths.filter((path) => path === jobs)).toHaveLength(2);
    expect(paths.filter((path) => path === "/api/graphql")).toHaveLength(1);
    expect(paths).toContain(`${mr}/discussions`);
    expect(paths).toContain(`${mr}/notes`);
  });

  it("retires an expired read immediately and ignores its late rate limit during a retry", async () => {
    const expired = Promise.withResolvers<ForgeObservation>();
    const fresh = Promise.withResolvers<ForgeObservation>();
    const observeActivity = vi
      .fn<NonNullable<ForgeRouterWrites["observeActivity"]>>()
      .mockReturnValueOnce(expired.promise)
      .mockReturnValue(fresh.promise);
    const { actions } = mergeFixture({ observeActivity });
    const deadline = new AbortController();
    const first = actions.observeSwitch(target, deadline.signal, snooze);
    const sharing = actions.observeSwitch(target, signal, snooze);
    expect(observeActivity).toHaveBeenCalledTimes(1);
    deadline.abort();
    const retry = actions.observeSwitch(target, signal, snooze);
    expect(observeActivity).toHaveBeenCalledTimes(2);
    for (const wait of [first, sharing])
      await expect(wait).resolves.toEqual({ status: "unavailable" });
    expired.resolve({ status: "unavailable", reason: "rate-limited" });
    await new Promise<void>((resolve) => setImmediate(resolve));
    const joining = actions.observeSwitch(target, signal, snooze);
    expect(observeActivity).toHaveBeenCalledTimes(2);
    fresh.resolve({ status: "unavailable", reason: "signed-out" });
    for (const wait of [retry, joining])
      await expect(wait).resolves.toEqual({ status: "unavailable", disconnected: true });
  });

  it("lets a joining caller leave without cancelling or evicting a live shared read", async () => {
    const live = Promise.withResolvers<ForgeObservation>();
    const observeActivity = vi
      .fn<NonNullable<ForgeRouterWrites["observeActivity"]>>()
      .mockReturnValue(live.promise);
    const { actions } = mergeFixture({ observeActivity });
    const first = actions.observeSwitch(target, signal, snooze);
    const deadline = new AbortController();
    const leaving = actions.observeSwitch(target, deadline.signal, snooze);
    deadline.abort();
    await expect(leaving).resolves.toEqual({ status: "unavailable" });
    const joining = actions.observeSwitch(target, signal, snooze);
    expect(observeActivity).toHaveBeenCalledTimes(1);
    live.resolve({ status: "unavailable", reason: "signed-out" });
    for (const wait of [first, joining])
      await expect(wait).resolves.toEqual({ status: "unavailable", disconnected: true });
  });

  it("reports a closed request without reading jobs or requiring merge settings", async () => {
    const { actions, paths } = observeFixture(() => ({
      ...gitlabMr,
      state: "closed",
      merge_when_pipeline_succeeds: undefined,
      head_pipeline: pipeline,
    }));
    await expect(actions.observeSwitch(target, signal, snooze)).resolves.toMatchObject({
      status: "observed",
      state: "closed",
      pullRequestNodeId: "9012",
    });
    expect(paths).toEqual([mr]);
  });

  it("rejects the wrong host, repository, request number or identity and a replaced pipeline", async () => {
    for (const change of [
      { web_url: "https://other.example/Group/Sub/App/-/merge_requests/12" },
      { web_url: "https://gitlab.example/Group/Sub/Other/-/merge_requests/12" },
      { web_url: "https://gitlab.example/Group/Sub/App/-/merge_requests/13" },
      { iid: 13 },
      { id: undefined },
      { project_id: 6 },
    ]) {
      const { actions } = observeFixture(() => ({
        ...gitlabMr,
        head_pipeline: pipeline,
        ...change,
      }));
      await expect(actions.observeSwitch(target, signal, snooze)).resolves.toMatchObject({
        status: "unavailable",
      });
    }
    let first = true;
    const { actions } = observeFixture(() => {
      const current = first ? pipeline : { ...pipeline, id: 78 };
      first = false;
      return { ...gitlabMr, head_pipeline: current };
    });
    await expect(actions.observeSwitch(target, signal, snooze)).resolves.toMatchObject({
      status: "unavailable",
    });
  });

  it("withholds the rollup for stale and incomplete pipeline reads", async () => {
    for (const head_pipeline of [pipeline, { ...pipeline, sha: movedSha }]) {
      const { actions } = observeFixture(() => ({ ...gitlabMr, head_pipeline }), {
        [triggers]: () => new Response(null, { status: 503 }),
      });
      const result = await actions.observeSwitch(target, signal, snooze);
      expect(result).toMatchObject({ status: "observed", headSha });
      expect(result).not.toHaveProperty("checkSnooze");
    }
  });
});

describe("GitLab merges through the Project's authority", () => {
  it("an agent merge in Plan is refused on the host even without the tool", async () => {
    const { actions, calls, repository, merges } = mergeFixture({
      standing: { posture: "plan" },
      allowance: () => ["project", "routine"],
    });
    for (const merge of [
      agentMerge(),
      agentMerge({ claim: "asked" }),
      agentMerge({ kind: "auto-merge" }),
      unnumbered,
      {
        kind: "stack",
        method: "merge",
        items: [{ number: 12, headSha }],
        claim: { standing: "routine" },
      } as const,
    ]) {
      await expect(actions.agentMerge(windowId, threadId, merge, signal)).resolves.toEqual({
        status: "refused",
        reason: "plan",
      });
    }
    expect(calls).toEqual([]);
    expect(repository).not.toHaveBeenCalled();
    expect(merges).toEqual([]);
  });

  it("a standing merge claim is refused by the host when the Project's choice is off", async () => {
    const off = mergeFixture({ allowance: () => [] });
    for (const merge of [agentMerge(), agentMerge({ kind: "auto-merge" })]) {
      await expect(off.actions.agentMerge(windowId, threadId, merge, signal)).resolves.toEqual({
        status: "refused",
        reason: "merge-not-allowed",
      });
    }
    expect(off.calls).toEqual([]);

    // A host that wires no reading of the stored choice refuses every claim.
    const unwired = mergeFixture();
    await expect(
      unwired.actions.agentMerge(windowId, threadId, agentMerge(), signal),
    ).resolves.toEqual({ status: "refused", reason: "merge-not-allowed" });
    expect(unwired.calls).toEqual([]);

    // The person's own allow for this one act still merges.
    await expect(
      off.actions.agentMerge(windowId, threadId, agentMerge({ claim: "asked" }), signal),
    ).resolves.toMatchObject({ status: "merged", number: 12 });
  });

  it("a routine's standing merge is refused on GitLab once the routine no longer allows merging", async () => {
    let allowance: ReadonlyArray<CodeMergeStandingSource> = ["routine"];
    const { actions, merges } = mergeFixture({ allowance: () => allowance });
    const routine = agentMerge({ claim: { standing: "routine" } });
    await expect(actions.agentMerge(windowId, threadId, routine, signal)).resolves.toMatchObject({
      status: "merged",
    });
    allowance = [];
    await expect(actions.agentMerge(windowId, threadId, routine, signal)).resolves.toEqual({
      status: "refused",
      reason: "merge-not-allowed",
    });
    expect(merges.map(({ record }) => record.allowedBy)).toEqual(["routine"]);
  });

  it("with Agents may merge on, an agent merges a GitLab merge request with no card", async () => {
    const { actions, calls, merges } = mergeFixture({ allowance: () => ["project"] });
    await expect(actions.agentMerge(windowId, threadId, agentMerge(), signal)).resolves.toEqual({
      status: "merged",
      number: 12,
      method: "merge",
      mergedAt: "2026-12-17T12:00:00.000Z",
    });
    const target = { host: "gitlab.example", path: "Group/Sub/App", number: 12 };
    expect(calls).toEqual([
      { method: "mergeOptions", request: target },
      { method: "requiredChecks", request: { ...target, headSha } },
      { method: "merge", request: { ...target, method: "merge", headSha } },
    ]);
    expect(merges).toEqual([
      {
        record: {
          projectId,
          repository: gitlabRepository,
          number: 12,
          method: "merge",
          headSha,
          caller: "agent",
          allowedBy: "agents-may-merge",
          result: { status: "merged" },
        },
        actor: undefined,
      },
    ]);
  });

  it("an agent merge that names no number is refused when its branch has no open merge request", async () => {
    const { actions, calls } = mergeFixture({ allowance: () => ["project"] });
    // The fake finds no merge request for the branch.
    await expect(actions.agentMerge(windowId, threadId, unnumbered, signal)).resolves.toEqual({
      status: "refused",
      reason: "number-required",
    });
    expect(calls.map(({ method }) => method)).toEqual(["locateByHead"]);
  });

  it("an agent merge on a GitLab merge request with a failing required job is refused", async () => {
    for (const [checks, reason] of [
      ["failing", "checks-not-passing"],
      ["pending", "checks-not-passing"],
      ["unknown", "checks-unknown"],
    ] as const) {
      const { actions, sent, merges } = mergeFixture({ allowance: () => ["project"], checks });
      await expect(actions.agentMerge(windowId, threadId, agentMerge(), signal)).resolves.toEqual({
        status: "refused",
        reason,
      });
      expect(sent().map(({ method }) => method)).toEqual(["requiredChecks"]);
      expect(merges.map(({ record }) => record.result)).toEqual([{ status: "refused", reason }]);
    }
  });

  it("an agent merge is refused when GitLab's head pipeline belongs to an earlier commit", async () => {
    const earlier = "c".repeat(40);
    const writes: string[] = [];
    const fetch = vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      const project = "/api/v4/projects/Group%2FSub%2FApp";
      if (request.method === "GET" && url.pathname === project) {
        return Response.json({
          id: 5,
          path_with_namespace: "Group/Sub/App",
          merge_method: "merge",
          squash_option: "default_off",
          only_allow_merge_if_pipeline_succeeds: true,
        });
      }
      if (request.method === "GET" && url.pathname === `${project}/merge_requests/12`) {
        return Response.json({
          ...gitlabMr,
          // GitLab's green pipeline ran on an earlier commit, not on the head.
          head_pipeline: { id: 77, sha: earlier, status: "success", project_id: 5 },
        });
      }
      if (request.method !== "GET" && !url.pathname.endsWith("/graphql")) {
        writes.push(`${request.method} ${url.pathname}`);
      }
      return new Response(null, { status: 404 });
    });
    const actions = gitlabActionsOver(fetch);
    await expect(actions.agentMerge(windowId, threadId, agentMerge(), signal)).resolves.toEqual({
      status: "refused",
      reason: "checks-not-passing",
    });
    expect(writes).toEqual([]);
  });

  it("an agent turns on auto-merge for a GitLab merge request whose pipeline is still running", async () => {
    const { actions, calls, switches, merges } = mergeFixture({
      allowance: () => ["project"],
      checks: "pending",
    });
    await expect(
      actions.agentMerge(windowId, threadId, agentMerge({ kind: "auto-merge" }), signal),
    ).resolves.toEqual({ status: "auto-merge-enabled", number: 12, queued: false });
    expect(calls.map(({ method }) => method)).toEqual(["mergeOptions", "setAutoMerge"]);
    expect(calls[1]?.request).toEqual({
      host: "gitlab.example",
      path: "Group/Sub/App",
      number: 12,
      enabled: true,
      method: "merge",
      headSha,
    });
    expect(switches.map(({ entry }) => entry.record)).toEqual([
      {
        target: { projectId, repositoryPath: "Group/Sub/App", number: 12 },
        change: { kind: "enabled", method: "merge", headSha, allowedBy: "agents-may-merge" },
      },
    ]);
    expect(merges).toEqual([]);
  });

  it("a person's GitLab merge is journaled once with the Project's host and who allowed it, refusals included", async () => {
    const { actions, merges } = mergeFixture();
    await expect(
      actions.merge(windowId, mergeCommand(), signal, "local-window"),
    ).resolves.toMatchObject({ status: "merged", number: 12 });
    await expect(
      actions.merge(
        windowId,
        mergeCommand({ repositoryOwner: "other", repositoryName: "app" }),
        signal,
        "local-window",
      ),
    ).resolves.toEqual({ status: "refused", reason: "not-authorized" });
    expect(merges.map(({ record }) => record)).toEqual([
      {
        projectId,
        repository: gitlabRepository,
        number: 12,
        method: "merge",
        headSha,
        allowedBy: "person",
        result: { status: "merged" },
      },
      {
        projectId,
        repository: gitlabRepository,
        number: 12,
        method: "merge",
        headSha,
        allowedBy: "person",
        result: { status: "refused", reason: "not-authorized" },
      },
    ]);
  });

  it("a person's window merge is not held to required checks unless it says the person confirmed them", async () => {
    const window = mergeFixture({ checks: "failing" });
    await expect(
      window.actions.merge(windowId, mergeCommand(), signal, "local-window"),
    ).resolves.toMatchObject({ status: "merged" });
    expect(window.calls.map(({ method }) => method)).not.toContain("requiredChecks");
    const confirmed = mergeFixture({ checks: "failing" });
    await expect(
      confirmed.actions.merge(windowId, mergeCommand({ confirmed: true }), signal, "local-window"),
    ).resolves.toEqual({ status: "refused", reason: "checks-not-passing" });
  });

  it("an agent's GitLab merge is journaled as the agent's, with the choice that allowed it", async () => {
    const agent = decodeEventActor({
      kind: "agent",
      actorId: "00000000-0000-4000-8000-0000000000a1",
      providerInstanceId: "00000000-0000-4000-8000-0000000000a3",
      threadId: "00000000-0000-4000-8000-0000000000a2",
    });
    const { actions, merges } = mergeFixture({ allowance: () => ["project", "routine"] });
    for (const claim of ["asked", { standing: "project" }, { standing: "routine" }] as const) {
      await actions.agentMerge(windowId, threadId, agentMerge({ claim }), signal, agent);
    }
    expect(merges.map(({ record, actor }) => [record.caller, record.allowedBy, actor])).toEqual([
      ["agent", "approved", agent],
      ["agent", "agents-may-merge", agent],
      ["agent", "routine", agent],
    ]);
  });

  it("a rebase Octant ran is journaled with the head it produced and who allowed it", async () => {
    const rebased = "e".repeat(40);
    const { actions, merges } = mergeFixture({
      allowance: () => ["project"],
      merge: () => ({ status: "stale", currentHeadSha: rebased, rebased: true }),
    });
    await expect(actions.agentMerge(windowId, threadId, agentMerge(), signal)).resolves.toEqual({
      status: "refused",
      reason: "stale",
      currentHeadSha: rebased,
      rebased: true,
    });
    expect(merges.map(({ record }) => record)).toEqual([
      {
        projectId,
        repository: gitlabRepository,
        number: 12,
        method: "merge",
        headSha,
        caller: "agent",
        allowedBy: "agents-may-merge",
        rebasedHeadSha: rebased,
        result: { status: "refused", reason: "stale" },
      },
    ]);
  });

  it("requires the host person's pairing and its reviewed head for a GitLab merge", async () => {
    const { actions, calls, merges } = mergeFixture();
    const refused = { status: "refused", reason: "not-authorized" };
    await expect(
      actions.merge(windowId, mergeCommand({ confirmed: true }), signal, "remote-device", device),
    ).resolves.toEqual(refused);
    await expect(
      actions.merge(windowId, mergeCommand(), signal, "local-window", device),
    ).resolves.toEqual({ status: "refused", reason: "not-confirmed" });
    await expect(
      actions.mergeStack(windowId, stackCommand(), signal, "remote-device", device),
    ).resolves.toEqual(refused);
    await expect(
      actions.setMergeWhenReady(
        windowId,
        decodeCodeProjectPullRequestMergeWhenReadyCommand({
          kind: "enable",
          target: {
            projectId,
            forge: "gitlab",
            repositoryOwner: "Group/Sub",
            repositoryName: "App",
            number: 12,
          },
          headSha,
          confirmed: true,
        }),
        "remote-device",
        signal,
        device,
      ),
    ).resolves.toEqual(refused);
    expect(calls).toEqual([]);
    expect(merges.map(({ record, actor }) => [record.caller, record.result, actor])).toEqual([
      ["remote-device", refused, device],
      ["remote-device", { status: "refused", reason: "not-confirmed" }, device],
    ]);
  });

  it("holds a paired phone's merge and every stack layer to the checks for that exact head", async () => {
    const confirmed = mergeCommand({ confirmed: true });
    for (const [checks, reason] of [
      ["unknown", "checks-unknown"],
      ["pending", "checks-not-passing"],
    ] as const) {
      const { actions, sent } = mergeFixture({ checks });
      await expect(
        actions.merge(windowId, confirmed, signal, "local-window", device),
      ).resolves.toEqual({ status: "refused", reason });
      await expect(
        actions.mergeStack(windowId, stackCommand(), signal, "local-window", device),
      ).resolves.toMatchObject({
        status: "stopped",
        merged: [],
        stoppedAt: 12,
        outcome: { status: "refused", reason },
      });
      expect(sent().map(({ method }) => method)).toEqual(["requiredChecks", "requiredChecks"]);
    }
    const { actions, merges, sent } = mergeFixture({
      options: (number) => mergeOptions({ headSha: number === 12 ? headSha : movedSha }),
    });
    await expect(
      actions.mergeStack(windowId, stackCommand(), signal, "local-window", device),
    ).resolves.toEqual({ status: "merged", merged: [12, 13] });
    expect(
      sent()
        .filter(({ method }) => method === "requiredChecks")
        .map(({ request }) => request),
    ).toMatchObject([
      { number: 12, headSha },
      { number: 13, headSha: movedSha },
    ]);
    expect(merges).toMatchObject(
      [12, 13].map((number) => ({
        actor: device,
        record: { number, caller: "remote-device", allowedBy: "person" },
      })),
    );
  });

  it("a paired phone must confirm the head to enable GitLab auto-merge but can cancel without it", async () => {
    const enable = { kind: "enable", target: switchTarget, headSha };
    const { actions, switches, calls } = mergeFixture();
    const set = (command: object) =>
      actions.setMergeWhenReady(
        windowId,
        decodeCodeProjectPullRequestMergeWhenReadyCommand(command),
        "local-window",
        signal,
        device,
      );
    await expect(set(enable)).resolves.toEqual({ status: "refused", reason: "not-authorized" });
    expect(calls).toEqual([]);
    await expect(set({ ...enable, confirmed: true })).resolves.toMatchObject({ status: "applied" });
    expect(switches).toMatchObject([
      {
        actor: device,
        entry: { record: { change: { kind: "enabled", caller: "remote-device", headSha } } },
      },
    ]);
    const off = mergeFixture({ autoMerge: { status: "disabled" } });
    await expect(
      off.actions.setMergeWhenReady(
        windowId,
        decodeCodeProjectPullRequestMergeWhenReadyCommand({
          kind: "disable",
          target: switchTarget,
        }),
        "local-window",
        signal,
        device,
      ),
    ).resolves.toMatchObject({ status: "applied", view: { mergeWhenReady: { status: "off" } } });
    expect(off.switches[0]?.actor).toEqual(device);
  });

  it("a merge refuses when the head moved", async () => {
    const { actions, sent, merges } = mergeFixture({
      options: () => mergeOptions({ headSha: movedSha }),
    });
    await expect(actions.merge(windowId, mergeCommand(), signal, "local-window")).resolves.toEqual({
      status: "refused",
      reason: "stale",
      currentHeadSha: movedSha,
    });
    expect(sent()).toEqual([]);
    expect(merges.map(({ record }) => record.result)).toEqual([
      { status: "refused", reason: "stale" },
    ]);
  });

  it("a merge refuses when the confirmed base changed", async () => {
    const { actions, sent } = mergeFixture({
      options: () => mergeOptions({ baseBranch: "release" }),
    });
    await expect(
      actions.merge(windowId, mergeCommand({ baseBranch: "main" }), signal, "local-window"),
    ).resolves.toEqual({ status: "refused", reason: "stale", currentHeadSha: headSha });
    expect(sent()).toEqual([]);
  });

  it("a merge with a method the project does not allow sends nothing", async () => {
    const { actions, sent } = mergeFixture({
      options: () => mergeOptions({ methods: ["squash"] }),
    });
    for (const method of ["merge", "fast-forward"] as const) {
      await expect(
        actions.merge(windowId, mergeCommand({ method }), signal, "local-window"),
      ).resolves.toEqual({ status: "refused", reason: "not-mergeable" });
    }
    expect(sent()).toEqual([]);
  });

  it("a merge on a merge train project joins the train and answers queued", async () => {
    const { actions, merges } = mergeFixture({
      options: () => mergeOptions({ train: true }),
      merge: () => ({ status: "queued", queue: { kind: "merge-train" } }),
    });
    await expect(actions.merge(windowId, mergeCommand(), signal, "local-window")).resolves.toEqual({
      status: "queued",
      number: 12,
    });
    expect(merges.map(({ record }) => record.result)).toEqual([{ status: "queued" }]);
  });

  it("a stack merge stops at a layer held in a merge train", async () => {
    const { actions, sent, merges } = mergeFixture({
      options: () => mergeOptions({ train: true }),
      merge: () => ({ status: "queued", queue: { kind: "merge-train" } }),
    });
    await expect(
      actions.mergeStack(windowId, stackCommand(), signal, "local-window"),
    ).resolves.toEqual({
      status: "stopped",
      merged: [],
      stoppedAt: 12,
      outcome: { status: "not-landed" },
    });
    // Nothing above the held layer is retargeted or merged.
    expect(sent().map(({ method, request }) => [method, request])).toEqual([
      ["requiredChecks", { host: "gitlab.example", path: "Group/Sub/App", number: 12, headSha }],
      [
        "merge",
        { host: "gitlab.example", path: "Group/Sub/App", number: 12, method: "merge", headSha },
      ],
    ]);
    expect(merges.map(({ record }) => [record.number, record.result])).toEqual([
      [12, { status: "queued" }],
    ]);
  });

  it("a stack merge retargets each layer above the bottom to the destination before merging it", async () => {
    const { actions, sent } = mergeFixture({
      options: (number) =>
        mergeOptions({ headSha: number === 12 ? headSha : movedSha, baseBranch: "main" }),
    });
    await expect(
      actions.mergeStack(windowId, stackCommand({ baseBranch: "main" }), signal, "local-window"),
    ).resolves.toEqual({ status: "merged", merged: [12, 13] });
    expect(
      sent().map(
        ({ method, request }) => `${method} ${String(Object.values(request as object)[2])}`,
      ),
    ).toEqual(["requiredChecks 12", "merge 12", "retarget 13", "requiredChecks 13", "merge 13"]);
    expect(sent()[2]?.request).toEqual({
      host: "gitlab.example",
      path: "Group/Sub/App",
      number: 13,
      baseBranch: "main",
    });
  });

  it("an agent's stack merge finds the layers below the merge request it names and merges from the bottom", async () => {
    const { actions, calls, merges } = mergeFixture({
      locate: (headBranch) =>
        headBranch === "search"
          ? { status: "found", number: 12, url: "https://gitlab.example/x/-/merge_requests/12" }
          : { status: "none" },
      options: (number) => mergeOptions({ headSha: number === 12 ? headSha : movedSha }),
    });
    await expect(
      actions.agentMerge(
        windowId,
        threadId,
        { kind: "stack-up-to", number: 13, method: "merge", headSha: movedSha, claim: "asked" },
        signal,
      ),
    ).resolves.toEqual({ status: "merged", merged: [12, 13] });
    expect(
      calls
        .filter((entry) => entry.method === "locateByHead")
        .map(({ request }) => (request as { readonly headBranch: string }).headBranch),
    ).toEqual(["search", "main"]);
    expect(merges.map(({ record }) => [record.number, record.caller, record.allowedBy])).toEqual([
      [12, "agent", "approved"],
      [13, "agent", "approved"],
    ]);
  });

  it("a fork's head may share the destination's name, but another layer cannot target that fork", async () => {
    const top = mergeFixture({
      branches: (number) => (number === 13 ? { crossRepository: true, headBranch: "main" } : {}),
      options: (number) => mergeOptions({ headSha: number === 12 ? headSha : movedSha }),
    });
    await expect(
      top.actions.mergeStack(windowId, stackCommand(), signal, "local-window"),
    ).resolves.toEqual({
      status: "merged",
      merged: [12, 13],
    });
    const bottom = mergeFixture({
      branches: (number) => ({ crossRepository: number === 12 }),
    });
    await expect(
      bottom.actions.mergeStack(windowId, stackCommand(), signal, "local-window"),
    ).resolves.toEqual({
      status: "refused",
      reason: "not-a-chain",
    });
    expect(bottom.sent()).toEqual([]);
  });

  it("an agent cannot merge the top ten layers of a longer stack into the layer below", async () => {
    const { actions, merges } = mergeFixture({
      branches: (number) => ({ baseBranch: number === 13 ? "main" : `layer-${number - 1}` }),
      locate: (branch) => {
        if (branch === "main") return { status: "none" };
        const number = Number(branch.slice("layer-".length));
        return {
          status: "found",
          number,
          url: `https://gitlab.example/x/-/merge_requests/${number}`,
        };
      },
    });
    await expect(
      actions.agentMerge(
        windowId,
        threadId,
        {
          kind: "stack-up-to",
          number: 23,
          method: "merge",
          headSha: movedSha,
          claim: "asked",
        },
        signal,
      ),
    ).resolves.toEqual({ status: "refused", reason: "too-long" });
    expect(merges).toEqual([]);
  });

  it("a stack whose bottom points back at the top has no destination to merge into", async () => {
    const { actions, merges } = mergeFixture({
      branches: (number) => ({ baseBranch: number === 12 ? "layer-13" : "search" }),
      locate: (branch) => {
        const number = branch === "search" ? 12 : 13;
        return {
          status: "found",
          number,
          url: `https://gitlab.example/x/-/merge_requests/${number}`,
        };
      },
    });
    await expect(
      actions.agentMerge(
        windowId,
        threadId,
        {
          kind: "stack-up-to",
          number: 13,
          method: "merge",
          headSha: movedSha,
          claim: "asked",
        },
        signal,
      ),
    ).resolves.toEqual({ status: "refused", reason: "not-a-chain" });
    await expect(
      actions.mergeStack(windowId, stackCommand(), signal, "local-window"),
    ).resolves.toEqual({
      status: "refused",
      reason: "not-a-chain",
    });
    expect(merges).toEqual([]);
  });

  it("an agent's stack merge whose branch below has two open merge requests merges nothing", async () => {
    const { actions, sent } = mergeFixture({
      locate: () => ({ status: "ambiguous" }),
    });
    await expect(
      actions.agentMerge(
        windowId,
        threadId,
        { kind: "stack-up-to", number: 13, method: "merge", headSha: movedSha, claim: "asked" },
        signal,
      ),
    ).resolves.toEqual({ status: "refused", reason: "unreadable" });
    expect(sent().filter((entry) => entry.method !== "locateByHead")).toEqual([]);
  });

  it("a stack layer with a pending pipeline stops the stack", async () => {
    const { actions, sent } = mergeFixture({ checks: "pending" });
    await expect(
      actions.mergeStack(windowId, stackCommand(), signal, "local-window"),
    ).resolves.toEqual({
      status: "stopped",
      merged: [],
      stoppedAt: 12,
      outcome: { status: "refused", reason: "checks-not-passing" },
    });
    expect(sent().map(({ method }) => method)).toEqual(["requiredChecks"]);
  });

  it("a stack whose layer moved since it was read merges nothing", async () => {
    const { actions, sent } = mergeFixture();
    await expect(
      actions.mergeStack(
        windowId,
        stackCommand({
          items: [
            { number: 12, headSha },
            { number: 13, headSha },
          ],
        }),
        signal,
        "local-window",
      ),
    ).resolves.toEqual({ status: "refused", reason: "stale" });
    expect(sent()).toEqual([]);
  });

  const switchTarget = {
    projectId,
    forge: "gitlab",
    repositoryOwner: "Group/Sub",
    repositoryName: "App",
    number: 12,
  } as const;

  it("when GitLab merges immediately, Merge when ready records the head and who allowed the merge", async () => {
    const { actions, merges, switches } = mergeFixture({
      allowance: () => ["project"],
      autoMerge: { status: "merged" },
    });
    await actions.setMergeWhenReady(
      windowId,
      decodeCodeProjectPullRequestMergeWhenReadyCommand({
        kind: "enable",
        target: switchTarget,
        headSha,
      }),
      "local-window",
      signal,
    );
    await actions.agentMerge(windowId, threadId, agentMerge({ kind: "auto-merge" }), signal);
    expect(switches.map(({ entry }) => entry.record.change.kind)).toEqual(["merged", "merged"]);
    const landed = {
      projectId,
      repository: gitlabRepository,
      number: 12,
      headSha,
      result: { status: "merged" },
    };
    expect(merges.map(({ record }) => record)).toEqual([
      { ...landed, method: "squash", allowedBy: "person" },
      { ...landed, method: "merge", caller: "agent", allowedBy: "agents-may-merge" },
    ]);
  });

  it("the person's Merge when ready on GitLab is journaled on its own aggregate with who allowed it", async () => {
    const { actions, calls, switches } = mergeFixture({ autoMerge: { status: "enabled" } });
    const on = await actions.setMergeWhenReady(
      windowId,
      decodeCodeProjectPullRequestMergeWhenReadyCommand({
        kind: "enable",
        target: switchTarget,
        headSha,
      }),
      "local-window",
      signal,
    );
    expect(on).toMatchObject({
      status: "applied",
      view: {
        target: switchTarget,
        mergeWhenReady: { status: "on", method: "squash" },
        autoFix: { status: "off" },
      },
    });
    expect(calls.map(({ method }) => method)).toEqual(["mergeOptions", "setAutoMerge"]);
    expect(switches.map(({ entry }) => entry.record.change)).toEqual([
      { kind: "enabled", method: "squash", headSha, allowedBy: "person" },
    ]);

    const off = mergeFixture({ autoMerge: { status: "disabled" } });
    await expect(
      off.actions.setMergeWhenReady(
        windowId,
        decodeCodeProjectPullRequestMergeWhenReadyCommand({
          kind: "disable",
          target: switchTarget,
        }),
        "local-window",
        signal,
      ),
    ).resolves.toMatchObject({ status: "applied", view: { mergeWhenReady: { status: "off" } } });
    expect(off.calls.map(({ request }) => request)).toEqual([
      { host: "gitlab.example", path: "Group/Sub/App", number: 12, enabled: false },
    ]);
    expect(off.switches.map(({ entry }) => entry.record.change)).toEqual([{ kind: "disabled" }]);
  });

  it("Merge when ready refuses a moved head or a method the project does not allow before turning anything on", async () => {
    const moved = mergeFixture({ options: () => mergeOptions({ headSha: movedSha }) });
    const enable = (method?: "merge" | "rebase") =>
      decodeCodeProjectPullRequestMergeWhenReadyCommand({
        kind: "enable",
        target: switchTarget,
        headSha,
        ...(method === undefined ? {} : { method }),
      });
    await expect(
      moved.actions.setMergeWhenReady(windowId, enable(), "local-window", signal),
    ).resolves.toEqual({ status: "refused", reason: "stale" });
    const methods = mergeFixture();
    await expect(
      methods.actions.setMergeWhenReady(windowId, enable("rebase"), "local-window", signal),
    ).resolves.toEqual({ status: "refused", reason: "method-not-allowed" });
    expect([...moved.sent(), ...methods.sent()]).toEqual([]);
  });

  const enabledEntry: GitlabMergeWhenReadyEntry = {
    record: {
      target: {
        projectId,
        repositoryPath: decodeForgeRepositoryPath("Group/Sub/App"),
        number: 12,
      },
      change: { kind: "enabled", method: "merge", headSha, allowedBy: "person" },
    },
    occurredAt: "2026-12-17T11:00:00.000Z",
  };

  it.each(["merged", "closed"] as const)(
    "a board refresh reconciles a %s request missing from the open list only in the refreshed repository",
    async (state) => {
      const enabled = (
        target: Partial<typeof enabledEntry.record.target>,
      ): GitlabMergeWhenReadyEntry => ({
        ...enabledEntry,
        record: { ...enabledEntry.record, target: { ...enabledEntry.record.target, ...target } },
      });
      const { actions, calls, switches } = mergeFixture({
        history: [
          enabled({ projectId: decodeProjectId("10000000-0000-4000-8000-000000000002") }),
          enabled({ repositoryPath: decodeForgeRepositoryPath("Group/Other") }),
          enabledEntry,
          { ...enabledEntry, record: { ...enabledEntry.record, change: { kind: "disabled" } } },
          enabled({ number: 13, repositoryPath: decodeForgeRepositoryPath("group/sub/app") }),
        ],
        observe: { status: "observed", state, headSha, autoMerge: false, queued: false },
      });
      const projects = [{ repository: resolved, projectId }];
      await actions.reconcileMergeWhenReady(projects, signal);
      await actions.reconcileMergeWhenReady(projects, signal);
      expect(calls).toEqual([
        {
          method: "observe",
          request: { host: "gitlab.example", path: "Group/Sub/App", number: 13 },
        },
      ]);
      expect(switches.map(({ entry, actor }) => [entry.record.change.kind, actor?.kind])).toEqual([
        [state === "merged" ? "merged" : "turned-off-by-forge", "system"],
      ]);
    },
  );

  it("confirms a named merge on its original host and refuses a replacement identity or a Server Project", async () => {
    const observeActivity = vi.fn<NonNullable<ForgeRouterWrites["observeActivity"]>>(async () => ({
      status: "observed",
      changeRequest: {
        state: "merged",
        number: 12,
        forgeId: "344",
        baseBranch: "main",
        headBranch: "search",
        headSha,
        draft: false,
        title: "Search",
        url: "https://gitlab.example/Group/Sub/App/-/merge_requests/12",
        author: "lee",
        updatedAt: enabledEntry.occurredAt,
      },
      autoMerge: false,
      checks: [],
      reviewDecision: "none",
      unresolvedThreads: [],
      activity: {
        complete: true,
        checksComplete: true,
        discussionsComplete: true,
        reviewComplete: true,
        workflowApproval: false,
        comments: [],
        queueRemovals: [],
        behind: false,
        mergeCommit: movedSha,
      },
    }));
    const { actions } = mergeFixture({ observeActivity });
    const request = { threadId, windowId, projectId, number: 12, signal };
    const expected = { host: "gitlab.example", path: "Group/Sub/App", mergeRequestId: "344" };
    expect(await actions.observeMergeWait(request)).toMatchObject({
      ...expected,
      status: "merged",
      baseBranch: "main",
      mergeCommit: movedSha,
    });
    expect(
      await actions.observeMergeWait({
        ...request,
        expected: { ...expected, host: "another.example" },
      }),
    ).toMatchObject({ status: "refused" });
    const server = mergeFixture({ observeActivity, standing: { onServer: true } });
    expect(await server.actions.observeMergeWait(request)).toMatchObject({ status: "refused" });
    expect(observeActivity).toHaveBeenCalledTimes(1);
    expect(
      await actions.observeMergeWait({
        ...request,
        expected: { ...expected, mergeRequestId: "345" },
      }),
    ).toMatchObject({ status: "refused" });
  });

  it("reconciles active auto-merge after restart without a board refresh and shares the watch read", async () => {
    const { actions, calls, switches } = mergeFixture({ history: [enabledEntry] });
    const [pending] = actions.pendingMerges();
    if (!pending) throw new Error("Missing active merge");
    await actions.pollMergeWhenReady(pending, windowId, signal, {
      host: "gitlab.example",
      observation: {
        status: "observed",
        state: "merged",
        autoMergeEnabled: false,
        headSha,
        headBranch: "search",
        baseBranch: "main",
        waitingOn: [],
        failures: [],
      },
    });
    expect(calls).toEqual([]);
    expect(switches.map((change) => change.entry.record.change.kind)).toEqual(["merged"]);
    expect(actions.pendingMerges()).toHaveLength(0);
  });

  it("checks at most ten enabled requests per refresh and reaches the rest on the next refresh", async () => {
    const history = Array.from({ length: 11 }, (_, index) => ({
      ...enabledEntry,
      record: {
        ...enabledEntry.record,
        target: { ...enabledEntry.record.target, number: index + 1 },
      },
    }));
    const { actions, calls } = mergeFixture({
      history,
      observe: { status: "observed", state: "open", headSha, autoMerge: true, queued: false },
    });
    const projects = [{ repository: resolved, projectId }];
    await actions.reconcileMergeWhenReady(projects, signal);
    expect(calls).toHaveLength(10);
    await actions.reconcileMergeWhenReady(projects, signal);
    expect(calls).toContainEqual({
      method: "observe",
      request: { host: "gitlab.example", path: "Group/Sub/App", number: 11 },
    });
  });

  it("a late board refresh cannot turn off a newer choice to merge when ready", async () => {
    const oldRead = Promise.withResolvers<ForgeObserveAnswer>();
    const { actions, switches } = mergeFixture({
      history: [enabledEntry],
      observe: oldRead.promise,
    });
    const refresh = actions.reconcileMergeWhenReady([{ repository: resolved, projectId }], signal);
    await actions.setMergeWhenReady(
      windowId,
      decodeCodeProjectPullRequestMergeWhenReadyCommand({
        kind: "enable",
        target: switchTarget,
        headSha,
        method: "squash",
      }),
      "local-window",
      signal,
    );
    oldRead.resolve({
      status: "observed",
      state: "open",
      headSha,
      autoMerge: false,
      queued: false,
    });
    await refresh;
    expect(switches.map(({ entry }) => entry.record.change)).toEqual([
      { kind: "enabled", method: "squash", headSha, allowedBy: "person" },
    ]);
  });

  it("a merge request whose auto-merge GitLab dropped reads turned off by GitLab on its next read", async () => {
    const dropped = mergeFixture({
      history: [enabledEntry],
      observe: { status: "observed", state: "open", headSha, autoMerge: false, queued: false },
    });
    await expect(
      dropped.actions.mergeWhenReady(windowId, switchTarget, signal),
    ).resolves.toMatchObject({
      status: "applied",
      view: {
        mergeWhenReady: {
          status: "turned-off-by-forge",
          observedAt: "2026-12-17T12:00:00.000Z",
        },
      },
    });
    expect(dropped.switches.map(({ entry, actor }) => [entry.record.change, actor?.kind])).toEqual([
      [{ kind: "turned-off-by-forge" }, "system"],
    ]);

    // Still on, or never on: nothing is recorded, and an off one is not read.
    const held = mergeFixture({
      history: [enabledEntry],
      observe: { status: "observed", state: "open", headSha, autoMerge: true, queued: true },
    });
    await held.actions.mergeWhenReady(windowId, switchTarget, signal);
    expect(held.switches).toEqual([]);
    const never = mergeFixture();
    await never.actions.mergeWhenReady(windowId, switchTarget, signal);
    expect(never.calls).toEqual([]);
  });

  it("only offers a required GitLab rebase on the open head the person reviewed", async () => {
    const detail = (overrides: Partial<MergeOptions>) =>
      mergeFixture({
        options: () => mergeOptions({ rebaseNeeded: true, ...overrides }),
      }).actions.detailMergeOptions(windowId, switchTarget, headSha, signal);
    await expect(detail({})).resolves.toMatchObject({ rebaseNeeded: true, train: false });
    await expect(detail({ headSha: movedSha })).resolves.toBeUndefined();
    await expect(detail({ train: true })).resolves.not.toHaveProperty("rebaseNeeded");
    await expect(detail({ state: "closed" })).resolves.not.toHaveProperty("rebaseNeeded");
  });

  it("the detail says which methods a GitLab project allows, whether the viewer may merge, and whether auto-merge is on", async () => {
    const mayMerge = mergeFixture({
      options: () => mergeOptions({ methods: ["squash"], train: true, queued: true }),
      viewer: { status: "read", merge: true, approve: false },
      observe: { status: "observed", state: "open", headSha, autoMerge: true, queued: true },
    });
    await expect(
      mayMerge.actions.detailMergeOptions(windowId, switchTarget, headSha, signal),
    ).resolves.toEqual({
      methods: ["squash"],
      viewerMayMerge: true,
      viewerMayCancelAutoMerge: true,
      autoMerge: true,
      train: true,
    });
    expect(mayMerge.calls.map(({ request }) => request)).toEqual([
      { host: "gitlab.example", path: "Group/Sub/App", number: 12 },
      { host: "gitlab.example", path: "Group/Sub/App", number: 12 },
      { host: "gitlab.example", path: "Group/Sub/App", number: 12 },
    ]);

    // GitLab will not let this viewer merge. Its author may still turn
    // auto-merge off, which this read cannot tell, so that is left unsaid.
    const mayNot = mergeFixture({
      viewer: { status: "read", merge: false, approve: true },
    });
    await expect(
      mayNot.actions.detailMergeOptions(windowId, switchTarget, headSha, signal),
    ).resolves.toEqual({ methods: ["merge", "squash"], viewerMayMerge: false, train: false });

    // Without the methods nothing is offered; another repository reads nothing.
    const unread = mergeFixture({ options: () => ({ status: "unavailable" }) });
    await expect(
      unread.actions.detailMergeOptions(windowId, switchTarget, headSha, signal),
    ).resolves.toBeUndefined();
    const elsewhere = mergeFixture();
    await expect(
      elsewhere.actions.detailMergeOptions(
        windowId,
        { ...switchTarget, repositoryOwner: "Other" },
        headSha,
        signal,
      ),
    ).resolves.toBeUndefined();
    expect(elsewhere.calls).toEqual([]);
  });

  it("GitLab Merge when ready changes replay from GitLab's own aggregate", () => {
    const appended: Array<{
      readonly aggregateType: string;
      readonly globalSequence: number;
      readonly eventName: string;
      readonly occurredAt: string;
      readonly payload: unknown;
    }> = [];
    const journal = {
      append: (input: {
        readonly aggregate: { readonly aggregateType: string };
        readonly events: ReadonlyArray<{
          readonly eventName: string;
          readonly occurredAt: string;
          readonly payload: unknown;
        }>;
      }) => {
        for (const event of input.events) {
          appended.push({
            aggregateType: input.aggregate.aggregateType,
            globalSequence: appended.length + 1,
            eventName: event.eventName,
            occurredAt: event.occurredAt,
            payload: event.payload,
          });
        }
      },
      replayAggregateType: (cursor: {
        readonly aggregateType: string;
        readonly afterSequence: number;
      }) =>
        appended.filter(
          (envelope) =>
            envelope.aggregateType === cursor.aggregateType &&
            envelope.globalSequence > cursor.afterSequence,
        ),
    };
    let id = 0;
    journalGitlabMergeWhenReady(journal as never, enabledEntry, {
      uuid: () => `00000000-0000-4000-8000-${String((id += 1)).padStart(12, "0")}`,
    });
    expect(appended.map((envelope) => envelope.aggregateType)).toEqual([
      "code-project-gitlab-pull-request-switches",
    ]);
    expect(replayGitlabMergeWhenReady(journal as never)).toEqual([enabledEntry]);
  });
});
