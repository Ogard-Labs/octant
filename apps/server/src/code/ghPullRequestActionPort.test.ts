import { describe, expect, it, vi } from "vitest";
import { GhPullRequestActionPort } from "./ghPullRequestActionPort";
import type { GhCommandOptions, GhCommandPort, GhCommandResult } from "./ghPullRequestPort";

const identity = { host: "github.com", owner: "octant", name: "octant", number: 7 } as const;
const signal = new AbortController().signal;

function fixture(results: ReadonlyArray<GhCommandResult | Error>) {
  const queue = [...results];
  const run = vi.fn(
    async (_arguments: readonly string[], _options: GhCommandOptions, _signal: AbortSignal) => {
      const next = queue.shift() ?? { exitCode: 1, stdout: "" };
      if (next instanceof Error) throw next;
      return next;
    },
  );
  const command: GhCommandPort = { run };
  return {
    run,
    port: new GhPullRequestActionPort({
      command,
      inheritedEnvironment: { PATH: "/usr/bin", GH_TOKEN: "secret", GITHUB_TOKEN: "secret-too" },
    }),
  };
}

const threadOwner = (number: number, name = "octant") => ({
  exitCode: 0,
  stdout: JSON.stringify({
    data: { node: { pullRequest: { number, repository: { name, owner: { login: "octant" } } } } },
  }),
});

const view = (state: string) => ({
  exitCode: 0,
  stdout: JSON.stringify({
    state,
    headRefName: "feature/a",
    baseRefName: "main",
    headRefOid: "a".repeat(40),
  }),
});

describe("pull-request action context", () => {
  const ok = (value: unknown) => ({ exitCode: 0, stdout: JSON.stringify(value) });

  it("reads the pull request's labels, the repository's labels, and its review threads", async () => {
    const { port, run } = fixture([
      ok({ labels: [{ name: "bug" }] }),
      ok([{ name: "bug" }, { name: "p1" }]),
      ok({
        data: {
          repository: {
            pullRequest: {
              reviewThreads: {
                nodes: [
                  {
                    id: "PRRT_1",
                    isResolved: false,
                    isOutdated: true,
                    path: "src/a.ts",
                    comments: {
                      nodes: [{ author: { login: "reviewer" }, body: "Please rename." }],
                    },
                  },
                  { id: "bad id!", isResolved: false, comments: { nodes: [] } },
                ],
              },
            },
          },
        },
      }),
    ]);
    await expect(port.readContext(identity, signal)).resolves.toEqual({
      status: "read",
      labels: ["bug"],
      repositoryLabels: ["bug", "p1"],
      reviewThreads: [
        {
          id: "PRRT_1",
          resolved: false,
          outdated: true,
          path: "src/a.ts",
          author: "reviewer",
          excerpt: "Please rename.",
        },
      ],
    });
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("sends the owner and repository name as strings so a name like 2048 still reads", async () => {
    const { port, run } = fixture([ok({ labels: [] }), ok([]), ok({})]);
    await port.readContext({ host: "github.com", owner: "2048", name: "true", number: 7 }, signal);
    const graphql = run.mock.calls.map((call) => call[0]).find((args) => args[0] === "api");
    expect(graphql).toEqual(expect.arrayContaining(["-f", "owner=2048", "-f", "name=true"]));
    expect(graphql).not.toContain("owner=2048-F");
    expect(graphql?.filter((arg) => arg === "-F")).toHaveLength(1);
  });

  it("reports a signed-out GitHub as unavailable and writes nothing", async () => {
    const { port, run } = fixture([
      { exitCode: 1, stdout: "", stderr: "HTTP 401: Bad credentials" },
      ok([]),
      ok({}),
    ]);
    await expect(port.readContext(identity, signal)).resolves.toEqual({
      status: "unavailable",
      reason: "unauthenticated",
    });
    for (const call of run.mock.calls) {
      expect(call[0]).not.toContain("--add-label");
      expect(call[0]).not.toContain("mutation");
    }
  });
});

describe("pull-request action port", () => {
  it("adds and removes existing labels without a token in the environment", async () => {
    const { port, run } = fixture([{ exitCode: 0, stdout: "" }]);
    await expect(
      port.editLabels({ ...identity, add: ["bug", "p1"], remove: ["wip"] }, signal),
    ).resolves.toEqual({ status: "done" });
    expect(run.mock.calls[0]?.[0]).toEqual([
      "pr",
      "edit",
      "7",
      "--repo",
      "github.com/octant/octant",
      "--add-label",
      "bug,p1",
      "--remove-label",
      "wip",
    ]);
    const environment = run.mock.calls[0]?.[1].environment ?? {};
    expect(environment.GH_TOKEN).toBeUndefined();
    expect(environment.GITHUB_TOKEN).toBeUndefined();
  });

  it("names the repository's Enterprise host on every gh command and drops the ambient host, repository and tokens", async () => {
    const run = vi.fn(
      async (_arguments: readonly string[], _options: GhCommandOptions, _signal: AbortSignal) => ({
        exitCode: 0,
        stdout: JSON.stringify({ data: { viewer: { login: "henrik" } } }),
      }),
    );
    const port = new GhPullRequestActionPort({
      command: { run },
      inheritedEnvironment: {
        PATH: "/usr/bin",
        GH_HOST: "github.com",
        GH_REPO: "octant/elsewhere",
        GH_TOKEN: "secret",
        GITHUB_TOKEN: "secret",
        GH_ENTERPRISE_TOKEN: "secret",
        GITHUB_ENTERPRISE_TOKEN: "secret",
      },
    });
    const enterprise = { ...identity, host: "code.example.com:8443" };

    await port.editLabels({ ...enterprise, add: ["bug"], remove: [] }, signal);
    await port.viewerLogin("code.example.com:8443", signal);

    const [edit, viewer] = run.mock.calls;
    expect(edit?.[0].slice(0, 5)).toEqual([
      "pr",
      "edit",
      "7",
      "--repo",
      "code.example.com:8443/octant/octant",
    ]);
    expect(viewer?.[0].slice(-2)).toEqual(["--hostname", "code.example.com:8443"]);
    for (const [, options] of run.mock.calls) {
      for (const name of [
        "GH_HOST",
        "GH_REPO",
        "GH_TOKEN",
        "GITHUB_TOKEN",
        "GH_ENTERPRISE_TOKEN",
        "GITHUB_ENTERPRISE_TOKEN",
      ]) {
        expect(options.environment[name]).toBeUndefined();
      }
    }
  });

  it("refuses to create a repository-wide label", async () => {
    const { port } = fixture([
      { exitCode: 1, stdout: "", stderr: "could not add label: 'new' not found" },
    ]);
    await expect(
      port.editLabels({ ...identity, add: ["new"], remove: [] }, signal),
    ).resolves.toEqual({ status: "refused", reason: "label-not-found" });
  });

  it("refuses malformed labels and too many labels before gh runs", async () => {
    const { port, run } = fixture([]);
    for (const labels of [
      ["a,b"],
      ["line\nbreak"],
      [""],
      Array.from({ length: 21 }, (_, i) => `l${i}`),
    ]) {
      await expect(
        port.editLabels({ ...identity, add: labels, remove: [] }, signal),
      ).resolves.toEqual({ status: "refused", reason: "invalid" });
    }
    await expect(port.editLabels({ ...identity, add: [], remove: [] }, signal)).resolves.toEqual({
      status: "refused",
      reason: "invalid",
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("posts a comment and a review reply with the text on stdin, not in arguments", async () => {
    const { port, run } = fixture([
      { exitCode: 0, stdout: "" },
      threadOwner(7),
      { exitCode: 0, stdout: "{}" },
    ]);
    await expect(port.comment({ ...identity, body: "Looks good." }, signal)).resolves.toEqual({
      status: "done",
    });
    await expect(
      port.replyToReviewThread(
        { ...identity, threadNodeId: "PRRT_abc123", body: "Fixed." },
        signal,
      ),
    ).resolves.toEqual({ status: "done" });
    expect(run.mock.calls[0]?.[1].stdin).toBe("Looks good.");
    expect(run.mock.calls[0]?.[0]).not.toContain("Looks good.");
    expect(run.mock.calls[2]?.[1].stdin).toBe("Fixed.");
    expect(run.mock.calls[2]?.[0]).toContain("thread=PRRT_abc123");
  });

  it("refuses to reply in a review thread that belongs to another pull request", async () => {
    const { port, run } = fixture([threadOwner(8), threadOwner(7, "elsewhere")]);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await expect(
        port.replyToReviewThread(
          { ...identity, threadNodeId: "PRRT_other", body: "Fixed." },
          signal,
        ),
      ).resolves.toEqual({ status: "refused", reason: "invalid" });
    }
    expect(run).toHaveBeenCalledTimes(2);
    expect(
      run.mock.calls.every(([arguments_]) => !arguments_.join(" ").includes("addPullRequest")),
    ).toBe(true);
  });

  it("reads only the signed-in person's own comments, and only in a thread of this pull request", async () => {
    const comments = (nodes: ReadonlyArray<unknown>) => ({
      viewer: { login: "me" },
      repository: { pullRequest: { comments: { nodes } } },
    });
    const { port, run } = fixture([
      {
        exitCode: 0,
        stdout: JSON.stringify({
          data: comments([
            { author: { login: "me" }, body: "Looks right." },
            { author: { login: "someone" }, body: "Looks right." },
            { author: { login: "me" }, body: "Fixed." },
          ]),
        }),
      },
      {
        exitCode: 0,
        stdout: JSON.stringify({
          data: {
            viewer: { login: "me" },
            node: {
              pullRequest: {
                number: 8,
                repository: { name: "octant", owner: { login: "octant" } },
              },
              comments: { nodes: [{ author: { login: "me" }, body: "Fixed." }] },
            },
          },
        }),
      },
      { exitCode: 1, stdout: "" },
    ]);
    await expect(port.ownComments(identity, signal)).resolves.toEqual({
      status: "read",
      bodies: ["Looks right.", "Fixed."],
    });
    // A thread on another pull request says nothing about this one.
    await expect(
      port.ownComments({ ...identity, threadNodeId: "PRRT_other" }, signal),
    ).resolves.toEqual({ status: "unavailable" });
    await expect(port.ownComments(identity, signal)).resolves.toEqual({ status: "unavailable" });
    expect(run.mock.calls[1]?.[0]).toContain("thread=PRRT_other");
  });

  it("points a stacked pull request at another base without touching its branch", async () => {
    const { port, run } = fixture([{ exitCode: 0, stdout: "" }]);
    await expect(port.retarget({ ...identity, baseBranch: "main" }, signal)).resolves.toEqual({
      status: "done",
    });
    expect(run.mock.calls[0]?.[0]).toEqual([
      "pr",
      "edit",
      "7",
      "--repo",
      "github.com/octant/octant",
      "--base",
      "main",
    ]);
    await expect(port.retarget({ ...identity, baseBranch: "--delete" }, signal)).resolves.toEqual({
      status: "refused",
      reason: "invalid",
    });
  });

  it("records a review on the named head through the review API, with the note on stdin", async () => {
    const head = "c".repeat(40);
    const { port, run } = fixture([
      { exitCode: 0, stdout: "{}" },
      { exitCode: 0, stdout: "{}" },
    ]);
    await expect(
      port.review({ ...identity, event: "approve", headSha: head }, signal),
    ).resolves.toEqual({ status: "done" });
    await expect(
      port.review(
        { ...identity, event: "request-changes", headSha: head, body: "Please rename it." },
        signal,
      ),
    ).resolves.toEqual({ status: "done" });
    const [approve, requestChanges] = run.mock.calls;
    expect(approve?.[0]).toEqual([
      "api",
      "--method",
      "POST",
      "repos/octant/octant/pulls/7/reviews",
      "--input",
      "-",
      "--hostname",
      "github.com",
    ]);
    expect(JSON.parse(approve?.[1].stdin ?? "")).toEqual({ event: "APPROVE", commit_id: head });
    expect(JSON.parse(requestChanges?.[1].stdin ?? "")).toEqual({
      event: "REQUEST_CHANGES",
      commit_id: head,
      body: "Please rename it.",
    });
    expect(requestChanges?.[0].join(" ")).not.toContain("Please rename it.");
  });

  it("refuses a review with no note to request changes, or a head that is not a commit id", async () => {
    const { port, run } = fixture([]);
    for (const request of [
      { event: "request-changes", headSha: "c".repeat(40) },
      { event: "approve", headSha: "main" },
      { event: "approve", headSha: "c".repeat(40), body: "  " },
    ] as const) {
      await expect(port.review({ ...identity, ...request }, signal)).resolves.toEqual({
        status: "refused",
        reason: "invalid",
      });
    }
    expect(run).not.toHaveBeenCalled();
  });

  it("serializes start_line and start_side for multi-line review comments and rejects inverted ranges", async () => {
    const head = "d".repeat(40);
    const { port, run } = fixture([{ exitCode: 0, stdout: "{}" }]);
    await expect(
      port.review(
        {
          ...identity,
          event: "comment",
          headSha: head,
          comments: [
            {
              path: "src/app.ts",
              side: "RIGHT",
              startLine: 10,
              line: 14,
              body: "Wrap this block.",
            },
            {
              path: "src/app.ts",
              side: "LEFT",
              startLine: 20,
              line: 20,
              body: "Single-line note.",
            },
          ],
        },
        signal,
      ),
    ).resolves.toEqual({ status: "done" });
    expect(JSON.parse(run.mock.calls[0]?.[1].stdin ?? "")).toEqual({
      event: "COMMENT",
      commit_id: head,
      comments: [
        {
          path: "src/app.ts",
          side: "RIGHT",
          line: 14,
          start_line: 10,
          start_side: "RIGHT",
          body: "Wrap this block.",
        },
        {
          path: "src/app.ts",
          side: "LEFT",
          line: 20,
          body: "Single-line note.",
        },
      ],
    });
    await expect(
      port.review(
        {
          ...identity,
          event: "comment",
          headSha: head,
          comments: [
            { path: "src/app.ts", side: "RIGHT", startLine: 15, line: 10, body: "Bad range." },
          ],
        },
        signal,
      ),
    ).resolves.toEqual({ status: "refused", reason: "invalid" });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("names the forge's refusal of your own pull request and of a moved head", async () => {
    const { port } = fixture([
      { exitCode: 1, stdout: "", stderr: "Can not approve your own pull request (HTTP 422)" },
      {
        exitCode: 1,
        stdout: "",
        stderr: "Unprocessable Entity: commit_id is not part of the pull request",
      },
    ]);
    const request = { ...identity, event: "approve", headSha: "c".repeat(40) } as const;
    await expect(port.review(request, signal)).resolves.toEqual({
      status: "refused",
      reason: "own-pull-request",
    });
    await expect(port.review(request, signal)).resolves.toEqual({
      status: "refused",
      reason: "stale",
    });
  });

  it("refuses an empty comment, an oversized comment, and a malformed thread id", async () => {
    const { port, run } = fixture([]);
    await expect(port.comment({ ...identity, body: "  " }, signal)).resolves.toEqual({
      status: "refused",
      reason: "invalid",
    });
    await expect(port.comment({ ...identity, body: "x".repeat(70_000) }, signal)).resolves.toEqual({
      status: "refused",
      reason: "invalid",
    });
    await expect(
      port.replyToReviewThread({ ...identity, threadNodeId: "bad id; rm", body: "x" }, signal),
    ).resolves.toEqual({ status: "refused", reason: "invalid" });
    expect(run).not.toHaveBeenCalled();
  });

  it("closes an open pull request and reopens a closed one, never deleting the branch", async () => {
    const { port, run } = fixture([
      view("OPEN"),
      { exitCode: 0, stdout: "" },
      view("CLOSED"),
      { exitCode: 0, stdout: "" },
    ]);
    await expect(port.setState({ ...identity, state: "closed" }, signal)).resolves.toEqual({
      status: "done",
    });
    await expect(port.setState({ ...identity, state: "open" }, signal)).resolves.toEqual({
      status: "done",
    });
    expect(run.mock.calls[1]?.[0]).toEqual([
      "pr",
      "close",
      "7",
      "--repo",
      "github.com/octant/octant",
    ]);
    expect(run.mock.calls[3]?.[0]).toEqual([
      "pr",
      "reopen",
      "7",
      "--repo",
      "github.com/octant/octant",
    ]);
  });

  it("refuses to close what is not open and to reopen what merged", async () => {
    const { port, run } = fixture([view("CLOSED"), view("MERGED"), view("OPEN")]);
    await expect(port.setState({ ...identity, state: "closed" }, signal)).resolves.toEqual({
      status: "refused",
      reason: "not-open",
    });
    await expect(port.setState({ ...identity, state: "open" }, signal)).resolves.toEqual({
      status: "refused",
      reason: "merged",
    });
    await expect(port.setState({ ...identity, state: "open" }, signal)).resolves.toEqual({
      status: "refused",
      reason: "not-closed",
    });
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("reports a signed-out or unreachable gh as unavailable, not as a refusal", async () => {
    const { port } = fixture([
      { exitCode: 1, stdout: "", stderr: "HTTP 401: Bad credentials" },
      new Error("spawn failed"),
      { exitCode: 1, stdout: "", stderr: "dial tcp: Could not resolve host: api.github.com" },
    ]);
    await expect(port.comment({ ...identity, body: "x" }, signal)).resolves.toEqual({
      status: "unavailable",
      reason: "unauthenticated",
    });
    await expect(port.comment({ ...identity, body: "x" }, signal)).resolves.toEqual({
      status: "unavailable",
      reason: "disconnected",
    });
    await expect(port.comment({ ...identity, body: "x" }, signal)).resolves.toEqual({
      status: "unavailable",
      reason: "disconnected",
    });
  });

  it("reads required checks as passing, failing, pending, none, or unknown", async () => {
    const checks = (entries: unknown) => ({ exitCode: 0, stdout: JSON.stringify(entries) });
    const { port } = fixture([
      checks([{ name: "ci", bucket: "pass" }]),
      checks([
        { name: "ci", bucket: "pass" },
        { name: "e2e", bucket: "fail" },
      ]),
      checks([{ name: "ci", bucket: "pending" }]),
      checks([]),
      { exitCode: 1, stdout: "", stderr: "no required checks reported" },
      { exitCode: 1, stdout: "", stderr: "HTTP 502" },
      checks([{ name: "ci", bucket: "mystery" }]),
    ]);
    const states = [];
    for (let index = 0; index < 7; index += 1)
      states.push(await port.requiredChecks(identity, signal));
    expect(states).toEqual(["passing", "failing", "pending", "none", "none", "unknown", "unknown"]);
  });

  it("reads the head, base, and state of a pull request", async () => {
    const { port } = fixture([view("OPEN"), { exitCode: 0, stdout: "not json" }]);
    await expect(port.summary(identity, signal)).resolves.toEqual({
      status: "read",
      state: "open",
      headBranch: "feature/a",
      baseBranch: "main",
      headSha: "a".repeat(40),
      // What GitHub has not worked out, and what it did not say, are unknown.
      mergeability: "unknown",
    });
    await expect(port.summary(identity, signal)).resolves.toEqual({ status: "unavailable" });
  });

  it("reads requested and candidate reviewers in action context while excluding the pull request author", async () => {
    const ok = (value: unknown) => ({ exitCode: 0, stdout: JSON.stringify(value) });
    const { port } = fixture([
      ok({ labels: [] }),
      ok([]),
      ok({
        data: {
          repository: {
            assignableUsers: {
              nodes: [{ login: "author-user" }, { login: "alice" }, { login: "bob" }],
            },
            pullRequest: {
              author: { login: "author-user" },
              reviewRequests: {
                nodes: [{ requestedReviewer: { login: "alice" } }],
              },
              reviewThreads: { nodes: [] },
            },
          },
        },
      }),
    ]);
    await expect(port.readContext(identity, signal)).resolves.toEqual({
      status: "read",
      labels: [],
      repositoryLabels: [],
      reviewThreads: [],
      requestedReviewers: ["alice"],
      candidateReviewers: ["alice", "bob"],
    });
  });

  it("submits inline line comments on a review and rejects invalid paths or sides", async () => {
    const head = "a".repeat(40);
    const { port, run } = fixture([{ exitCode: 0, stdout: "{}" }]);
    await expect(
      port.review(
        {
          ...identity,
          event: "comment",
          headSha: head,
          body: "Inline review",
          comments: [{ path: "src/index.ts", side: "RIGHT", line: 42, body: "Nit: rename." }],
        },
        signal,
      ),
    ).resolves.toEqual({ status: "done" });
    expect(JSON.parse(run.mock.calls[0]?.[1].stdin ?? "{}")).toEqual({
      event: "COMMENT",
      commit_id: head,
      body: "Inline review",
      comments: [{ path: "src/index.ts", side: "RIGHT", line: 42, body: "Nit: rename." }],
    });
    await expect(
      port.review(
        {
          ...identity,
          event: "comment",
          headSha: head,
          comments: [{ path: "../outside.ts", side: "RIGHT", line: 1, body: "bad" }],
        },
        signal,
      ),
    ).resolves.toEqual({ status: "refused", reason: "invalid" });
  });

  it("requests and removes reviewers and edits title and body through stdin", async () => {
    const { port, run } = fixture([
      { exitCode: 0, stdout: "" },
      { exitCode: 0, stdout: "" },
    ]);
    await expect(
      port.requestReviewers({ ...identity, add: ["alice"], remove: ["bob"] }, signal),
    ).resolves.toEqual({ status: "done" });
    expect(run.mock.calls[0]?.[0]).toEqual([
      "pr",
      "edit",
      "7",
      "--repo",
      "github.com/octant/octant",
      "--add-reviewer",
      "alice",
      "--remove-reviewer",
      "bob",
    ]);
    await expect(
      port.edit({ ...identity, title: "New title", body: "- [x] Done" }, signal),
    ).resolves.toEqual({ status: "done" });
    expect(run.mock.calls[1]?.[0]).toEqual([
      "pr",
      "edit",
      "7",
      "--repo",
      "github.com/octant/octant",
      "--title",
      "New title",
      "--body-file",
      "-",
    ]);
    expect(run.mock.calls[1]?.[1].stdin).toBe("- [x] Done");
  });

  it("verifies GraphQL subject ownership before adding or removing a reaction", async () => {
    const owns = {
      exitCode: 0,
      stdout: JSON.stringify({
        data: {
          node: {
            issue: { number: 7, repository: { name: "octant", owner: { login: "octant" } } },
          },
        },
      }),
    };
    const otherPr = {
      exitCode: 0,
      stdout: JSON.stringify({
        data: {
          node: {
            issue: { number: 99, repository: { name: "octant", owner: { login: "octant" } } },
          },
        },
      }),
    };
    const { port, run } = fixture([owns, { exitCode: 0, stdout: "{}" }, otherPr]);
    await expect(
      port.react({ ...identity, subjectId: "IC_7", content: "THUMBS_UP" }, signal),
    ).resolves.toEqual({ status: "done" });
    await expect(
      port.react({ ...identity, subjectId: "IC_99", content: "THUMBS_UP" }, signal),
    ).resolves.toEqual({ status: "refused", reason: "invalid" });
    expect(run).toHaveBeenCalledTimes(3);
  });
});

describe("pull-request head push target", () => {
  const ok = (value: unknown) => ({ exitCode: 0, stdout: JSON.stringify(value) });

  it("reads a same-repository head as pushable where the person delivers", async () => {
    const { port, run } = fixture([ok({ isCrossRepository: false })]);
    await expect(port.headPushTarget(identity, signal)).resolves.toEqual({
      status: "read",
      owner: "octant",
      name: "octant",
      crossRepository: false,
      pushable: true,
    });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("reads a fork head as pushable when maintainers may edit it, and otherwise asks the fork", async () => {
    const fork = {
      isCrossRepository: true,
      headRepository: { name: "octant" },
      headRepositoryOwner: { login: "someone" },
    };
    const editable = fixture([ok({ ...fork, maintainerCanModify: true })]);
    await expect(editable.port.headPushTarget(identity, signal)).resolves.toMatchObject({
      owner: "someone",
      crossRepository: true,
      pushable: true,
    });

    const closed = fixture([
      ok({ ...fork, maintainerCanModify: false }),
      { exitCode: 0, stdout: "false\n" },
    ]);
    await expect(closed.port.headPushTarget(identity, signal)).resolves.toMatchObject({
      owner: "someone",
      pushable: false,
    });
    expect(closed.run.mock.calls[1]?.[0]).toEqual([
      "api",
      "repos/someone/octant",
      "--jq",
      ".permissions.push",
      "--hostname",
      "github.com",
    ]);
  });

  it("answers unavailable when GitHub cannot be read", async () => {
    const { port } = fixture([{ exitCode: 1, stdout: "" }]);
    await expect(port.headPushTarget(identity, signal)).resolves.toEqual({ status: "unavailable" });
  });

  it("says a fork's permissions could not be read rather than that the push is denied", async () => {
    const { port } = fixture([
      ok({
        isCrossRepository: true,
        headRepository: { name: "octant" },
        headRepositoryOwner: { login: "someone" },
        maintainerCanModify: false,
      }),
      { exitCode: 1, stdout: "" },
    ]);
    await expect(port.headPushTarget(identity, signal)).resolves.toEqual({
      status: "permissions-unreadable",
    });
  });

  it("answers a fork GitHub will not show the person as not pushable", async () => {
    const { port } = fixture([
      ok({
        isCrossRepository: true,
        headRepository: { name: "octant" },
        headRepositoryOwner: { login: "someone" },
        maintainerCanModify: false,
      }),
      { exitCode: 1, stdout: "", stderr: "gh: Not Found (HTTP 404)\n" },
    ]);
    await expect(port.headPushTarget(identity, signal)).resolves.toEqual({
      status: "read",
      owner: "someone",
      name: "octant",
      crossRepository: true,
      pushable: false,
    });
  });

  it("reads the repository's default branch from GitHub", async () => {
    const { port, run } = fixture([{ exitCode: 0, stdout: "main\n" }]);
    await expect(
      port.defaultBranch({ host: "github.com", owner: "octant", name: "octant" }, signal),
    ).resolves.toBe("main");
    expect(run.mock.calls[0]?.[0]).toEqual([
      "repo",
      "view",
      "--repo",
      "github.com/octant/octant",
      "--json",
      "defaultBranchRef",
      "--jq",
      ".defaultBranchRef.name",
    ]);
  });
});
