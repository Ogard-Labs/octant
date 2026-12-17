import { describe, expect, it, vi } from "vitest";
import {
  decodeCodeProjectPullRequestActionCommand,
  decodeEventActor,
  decodeProjectId,
  decodeWindowId,
  type CodeProjectPullRequestActionCommand,
  type CodeProjectPullRequestActionRecordedV2,
  type CodeThreadId,
} from "@octant/contracts";
import { decodeForgeHost, decodeForgeRepositoryPath } from "@octant/contracts/forge-identity";
import type { ForgeRouterWrites } from "../forges/forgeRouter";
import { GitlabMergeRequestActions, type GitlabAgentStanding } from "./gitlabMergeRequestActions";
import type { GitlabProjectRepository } from "./gitlabProjectMergeRequests";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
const projectId = decodeProjectId("10000000-0000-4000-8000-000000000001");
const threadId = "thread-1" as CodeThreadId;
const headSha = "a".repeat(40);
const movedSha = "b".repeat(40);
const signal = new AbortController().signal;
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

  it("a paired device cannot write to a GitLab merge request", async () => {
    const { actions, router, records } = fixture();
    const device = decodeEventActor({
      kind: "remote-device",
      actorId: "00000000-0000-4000-8000-0000000000d1",
      deviceId: "00000000-0000-4000-8000-0000000000d1",
    });
    await expect(
      actions.act(windowId, command({ kind: "close" }), signal, "remote-device"),
    ).resolves.toEqual({ status: "refused", reason: "not-authorized" });
    await expect(
      actions.act(windowId, command({ kind: "close" }), signal, "local-window", device),
    ).resolves.toEqual({ status: "refused", reason: "not-authorized" });
    expect(router.calls).toEqual([]);
    expect(records.map(({ record, actor }) => [record.result, actor])).toEqual([
      [{ status: "refused", reason: "not-authorized" }, undefined],
      [{ status: "refused", reason: "not-authorized" }, device],
    ]);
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
