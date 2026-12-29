import { evaluateCoordinatorDoneWhen } from "@octant/domain";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGhCommandPort, type GhCommandPort, type GhCommandResult } from "./ghPullRequestPort";
import { GhPullRequestSwitchPort } from "./ghPullRequestSwitchPort";

const signal = new AbortController().signal;
const request = { host: "github.com", owner: "octant", name: "octant", number: 12 };

function port(answer: (arguments_: readonly string[]) => GhCommandResult) {
  const run = vi.fn<GhCommandPort["run"]>(async (arguments_) => answer(arguments_));
  return { run, port: new GhPullRequestSwitchPort({ command: { run }, inheritedEnvironment: {} }) };
}

describe("forge switch port", () => {
  it.each([
    ["To get started with GitHub CLI, please run: gh auth login", "unauthenticated"],
    ["GraphQL: Resource not accessible by integration", "unauthenticated"],
    ["GraphQL: Could not resolve to a Repository with the name 'org/missing'.", "no-pull-request"],
    ["GraphQL: Could not resolve to a PullRequest with the number of 12.", "no-pull-request"],
  ])("tells a workflow why its first forge read was refused", async (stderr, reason) => {
    const { port: forge } = port(() => ({ exitCode: 1, stdout: "", stderr }));
    await expect(
      forge.observe(request, signal, { failures: false, activity: true, waitEvidence: true }),
    ).resolves.toEqual({ status: "unavailable", waitRefusal: reason });
    await expect(
      forge.observe(request, signal, { failures: false, activity: true }),
    ).resolves.toEqual({ status: "unavailable" });
  });

  it("keeps a rate-limited observation pending instead of refusing the wait", async () => {
    const { port: forge } = port(() => ({
      exitCode: 1,
      stdout: "",
      stderr: "HTTP 403: API rate limit exceeded",
    }));
    await expect(
      forge.observe(request, signal, { failures: false, activity: true, waitEvidence: true }),
    ).resolves.toEqual({ status: "unavailable" });
  });

  it("reads the merged revision, target branch and stable identity for a thread waiting on a merge", async () => {
    const facts = {
      number: request.number,
      url: "https://github.com/octant/octant/pull/12",
      id: "PR_abc",
      state: "MERGED",
      baseRefName: "main",
      mergeCommit: { oid: "a".repeat(40) },
    };
    const { run, port: forge } = port(() => ({ exitCode: 0, stdout: JSON.stringify(facts) }));
    await expect(forge.readPullRequestMerge(request, signal)).resolves.toEqual({
      status: "merged",
      pullRequestId: facts.id,
      baseBranch: "main",
      mergeCommit: facts.mergeCommit.oid,
    });
    expect(run.mock.calls[0]?.[0]).toEqual([
      "pr",
      "view",
      "12",
      "--repo",
      "github.com/octant/octant",
      "--json",
      "number,url,id,state,baseRefName,mergeCommit",
    ]);
    facts.state = "CLOSED";
    await expect(forge.readPullRequestMerge(request, signal)).resolves.toMatchObject({
      status: "closed",
    });
    facts.state = "MERGED";
    facts.mergeCommit.oid = "";
    await expect(forge.readPullRequestMerge(request, signal)).resolves.toMatchObject({
      status: "unavailable",
    });
    facts.state = "OPEN";
    facts.url = "https://github.com/somewhere/else/pull/12";
    await expect(forge.readPullRequestMerge(request, signal)).resolves.toMatchObject({
      status: "unavailable",
    });
  });

  it("reads a merge on the repository's Enterprise host, naming that host to gh", async () => {
    const facts = {
      number: 12,
      url: "https://code.example.com:8443/octant/octant/pull/12",
      id: "PR_abc",
      state: "MERGED",
      baseRefName: "main",
      mergeCommit: { oid: "b".repeat(40) },
    };
    const { run, port: forge } = port(() => ({ exitCode: 0, stdout: JSON.stringify(facts) }));
    await expect(
      forge.readPullRequestMerge({ ...request, host: "code.example.com:8443" }, signal),
    ).resolves.toMatchObject({ status: "merged", mergeCommit: facts.mergeCommit.oid });
    expect(run.mock.calls[0]?.[0]).toEqual([
      "pr",
      "view",
      "12",
      "--repo",
      "code.example.com:8443/octant/octant",
      "--json",
      "number,url,id,state,baseRefName,mergeCommit",
    ]);
    facts.url = "https://github.com/octant/octant/pull/12";
    await expect(
      forge.readPullRequestMerge({ ...request, host: "code.example.com:8443" }, signal),
    ).resolves.toMatchObject({ status: "unavailable" });
  });

  it("names the base repository of a pull request it observes on an Enterprise host", async () => {
    const view = {
      url: "https://code.example.com/octant/renamed/pull/12",
      state: "OPEN",
      headRefOid: "a1",
      headRefName: "feature/x",
      baseRefName: "main",
    };
    const { port: forge } = port((arguments_) =>
      arguments_[0] === "pr" && arguments_[1] === "view"
        ? { exitCode: 0, stdout: JSON.stringify(view) }
        : { exitCode: 0, stdout: "[]" },
    );
    const reads = { failures: false, activity: false } as const;
    const enterprise = { ...request, host: "code.example.com" };
    await expect(forge.observe(enterprise, signal, reads)).resolves.toMatchObject({
      status: "observed",
      baseRepository: "octant/renamed",
    });
    view.url = "https://github.com/octant/renamed/pull/12";
    expect(await forge.observe(enterprise, signal, reads)).not.toHaveProperty("baseRepository");
  });

  it("asks the forge for auto-merge pinned to the seen head, never a direct merge", async () => {
    const { run, port: forge } = port(() => ({ exitCode: 0, stdout: "" }));
    const result = await forge.enableAutoMerge(
      { ...request, method: "squash", headSha: "a1" },
      signal,
    );
    expect(result).toEqual({ status: "enabled" });
    expect(run.mock.calls[0]?.[0]).toEqual([
      "pr",
      "merge",
      "12",
      "--repo",
      "github.com/octant/octant",
      "--auto",
      "--squash",
      "--match-head-commit",
      "a1",
    ]);
  });

  it("reports a repository that refuses auto-merge as unsupported", async () => {
    const { port: forge } = port(() => ({
      exitCode: 1,
      stdout: "",
      stderr: "GraphQL: Auto merge is not allowed for this repository (enablePullRequestAutoMerge)",
    }));
    expect(
      await forge.enableAutoMerge({ ...request, method: "merge", headSha: "a1" }, signal),
    ).toEqual({ status: "unsupported", reason: "auto-merge-not-allowed" });
  });

  it("reads the repository's auto-merge and merge-method settings", async () => {
    const { port: forge } = port(() => ({
      exitCode: 0,
      stdout: JSON.stringify({
        allow_auto_merge: false,
        allow_merge_commit: true,
        allow_squash_merge: false,
        allow_rebase_merge: true,
      }),
    }));
    expect(await forge.readAutoMergeSettings(request, signal)).toEqual({
      status: "read",
      allowAutoMerge: false,
      methods: { merge: true, squash: false, rebase: true },
    });
  });

  it("observes failed required checks with a log tail, open review threads, and a conflict", async () => {
    const { port: forge } = port((arguments_) => {
      if (arguments_[0] === "pr" && arguments_[1] === "view") {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            state: "OPEN",
            headRefOid: "a1",
            headRefName: "feature/x",
            baseRefName: "main",
            mergeable: "CONFLICTING",
            autoMergeRequest: null,
            reviewDecision: "APPROVED",
          }),
        };
      }
      if (arguments_[0] === "pr" && arguments_[1] === "checks") {
        return {
          exitCode: 1,
          stdout: JSON.stringify([
            {
              name: "lint",
              bucket: "fail",
              link: "https://github.com/octant/octant/actions/runs/5/job/77",
            },
            { name: "test", bucket: "pass", link: "" },
          ]),
        };
      }
      if (arguments_[0] === "run") return { exitCode: 0, stdout: "x".repeat(10_000) + "boom" };
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          data: {
            repository: {
              pullRequest: {
                reviewThreads: {
                  nodes: [
                    {
                      id: "RT_1",
                      isResolved: false,
                      isOutdated: false,
                      path: "src/a.ts",
                      line: 3,
                      comments: { nodes: [{ author: { login: "rev" }, body: "Rename this" }] },
                    },
                    { id: "RT_2", isResolved: true, isOutdated: false, comments: { nodes: [] } },
                  ],
                },
              },
            },
          },
        }),
      };
    });
    const observation = await forge.observe(request, signal);
    expect(observation).toMatchObject({
      status: "observed",
      state: "open",
      headSha: "a1",
      autoMergeEnabled: false,
      waitingOn: ["checks", "reviews", "conflicts"],
    });
    if (observation.status !== "observed") throw new Error("expected an observation");
    expect(observation.failures.map((entry) => entry.failure)).toEqual([
      { kind: "check", key: "lint" },
      { kind: "review-thread", key: "RT_1" },
      { kind: "conflict", key: "base" },
    ]);
    expect(observation.failures[0]?.detail.endsWith("boom")).toBe(true);
    expect(observation.failures[0]?.detail.length).toBeLessThan(4_200);
    expect(observation.failures[1]?.detail).toContain("src/a.ts:3");
    expect(observation.failures[1]?.detail).toContain("rev: Rename this");
  });

  it("only reports a ready head with complete review data, passing selected checks and the person's label", async () => {
    let label = "needs-qa";
    let pending = false;
    let reviewDecision = "APPROVED";
    let baseState = "CLEAN";
    let more = false;
    let headMoved = false;
    let draft = false;
    let reads = 0;
    const { port: forge } = port((args) => {
      if (args[1] === "view") {
        reads++;
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            state: "OPEN",
            reviewDecision,
            headRefOid: headMoved && reads > 1 ? "b2" : "a1",
            baseRefName: "main",
            isDraft: draft,
            mergeable: "MERGEABLE",
            mergeStateStatus: baseState,
            labels: [{ name: label }],
          }),
        };
      }
      if (args.some((arg) => arg.includes("reviews(last:"))) {
        return { exitCode: 0, stdout: JSON.stringify({ reviews: [], comments: [] }) };
      }
      if (args[1] === "checks") {
        const bucket = pending && !args.includes("--required") ? "pending" : "pass";
        return { exitCode: 0, stdout: JSON.stringify([{ name: "optional-job", bucket }]) };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          data: {
            repository: {
              pullRequest: {
                reviewThreads: {
                  nodes: [],
                  pageInfo: { hasNextPage: more, endCursor: null },
                },
              },
            },
          },
        }),
      };
    });
    const observe = (checks: "all" | "required" = "all") =>
      forge.observe(request, signal, {
        failures: true,
        activity: false,
        babysit: { checks, requiredLabel: "qa" },
      });
    expect(await observe()).toMatchObject({ babysitReady: false, babysitBlocker: "label" });
    label = "QA";
    pending = true;
    expect(await observe()).toMatchObject({ babysitReady: false });
    expect(await observe("required")).toMatchObject({ babysitReady: true });
    reads = 0;
    const combined = await forge.observe(request, signal, {
      activity: false,
      failures: true,
      babysit: { checks: "required", requiredLabel: "qa" },
      additionalBabysit: [{ checks: "all" }, { checks: "required", requiredLabel: "different" }],
    });
    expect(combined).toMatchObject({
      babysitReady: true,
      additionalBabysit: [
        { babysitReady: false, babysitBlocker: "checks" },
        { babysitReady: false, babysitBlocker: "label" },
      ],
    });
    expect(reads).toBe(2);
    pending = false;
    draft = true;
    expect(await observe()).toMatchObject({ babysitReady: false });
    draft = false;
    baseState = "UNKNOWN";
    expect(await observe()).toMatchObject({ babysitReady: false });
    baseState = "BEHIND";
    expect(await observe()).toMatchObject({
      babysitReady: false,
      failures: [{ failure: { kind: "behind" } }],
    });
    baseState = "CLEAN";
    more = true;
    expect(await observe()).toEqual({ status: "unavailable" });
    more = false;
    expect(await observe()).toMatchObject({ babysitReady: true });
    reviewDecision = "REVIEW_REQUIRED";
    expect(await observe()).toMatchObject({ babysitReady: false, babysitBlocker: "approval" });
    reviewDecision = "APPROVED";
    headMoved = true;
    reads = 0;
    expect(await observe()).toEqual({ status: "unavailable" });
  });

  it("uses GitHub associations for repair feedback and keeps an outside review thread as a human gate", async () => {
    const person = (login: string, association: string, type = "User") => ({
      author: { login, __typename: type },
      authorAssociation: association,
      id: login,
      body: login,
      createdAt: "2026-10-31T10:00:10Z",
    });
    const outsider = person("outside-bot", "NONE");
    const member = person("member", "MEMBER");
    const bot = person("automation", "NONE", "Bot");
    let includeMember = true;
    let reviewPage = 0;
    const { port: forge } = port((args) => {
      const json = (value: unknown) => ({ exitCode: 0, stdout: JSON.stringify(value) });
      if (args[1] === "view")
        return json({
          state: "OPEN",
          headRefOid: "a1",
          isDraft: false,
          baseRefName: "main",
          mergeable: "MERGEABLE",
          mergeStateStatus: "CLEAN",
        });
      if (args[1] === "checks") return json([]);
      if (args.some((arg) => arg.includes("reviews(last:")))
        return json({ comments: [outsider, member, bot], reviews: [] });
      const thread = (id: string, nodes: unknown[]) => ({
        id,
        isResolved: false,
        isOutdated: false,
        comments: { nodes },
      });
      reviewPage++;
      const nodes = args.some((arg) => arg.startsWith("after="))
        ? []
        : [
            thread("outside-thread", [outsider]),
            ...(includeMember ? [thread("member-thread", [member, outsider, bot])] : []),
          ];
      return json({
        data: {
          repository: {
            pullRequest: {
              reviewThreads: {
                nodes,
                pageInfo: { hasNextPage: !includeMember, endCursor: String(reviewPage) },
              },
            },
          },
        },
      });
    });
    const observe = () =>
      forge.observe(request, signal, {
        activity: false,
        failures: true,
        babysit: { checks: "required" },
      });
    const observation = await observe();
    if (observation.status !== "observed") throw new Error("Expected an observation");
    expect(observation.activity?.comments.map((c) => [c.id, c.trustedFeedback])).toEqual([
      ["outside-bot", undefined],
      ["member", true],
      ["automation", true],
    ]);
    expect(observation.failures.map((f) => f.failure.key)).toEqual(["member-thread"]);
    expect(observation.failures[0]?.detail).not.toContain("outside-bot");
    includeMember = false;
    expect(await observe()).toMatchObject({
      babysitReady: false,
      babysitBlocker: "outside-review",
      failures: [],
    });
  });

  it("names requested code owners and only identifies deployments that still block this head", async () => {
    let reviewDecision = "REVIEW_REQUIRED";
    let deployment = "PENDING";
    let readable = true;
    const head = "b".repeat(40);
    const json = (value: unknown) => ({ exitCode: 0, stdout: JSON.stringify(value) });
    const { port: forge } = port((args) => {
      if (args[1] === "view")
        return json({
          state: "OPEN",
          reviewDecision,
          headRefOid: head,
          baseRefName: "main",
          isDraft: false,
          mergeable: "MERGEABLE",
          mergeStateStatus: "BLOCKED",
        });
      if (args[1] === "checks") return json([{ name: "lint", bucket: "pass" }]);
      if (args.some((arg) => arg.includes("reviews(last:")))
        return json({
          comments: [],
          reviews: [],
          reviewRequests: [
            { asCodeOwner: true, requestedReviewer: { combinedSlug: "octant/release" } },
          ],
        });
      if (args.some((arg) => arg.includes("rules/branches/")))
        return readable
          ? json([
              {
                type: "required_deployments",
                parameters: { required_deployment_environments: ["staging"] },
              },
            ])
          : { exitCode: 1, stdout: "" };
      if (args.some((arg) => arg.includes("deployments(first:"))) {
        expect(args).toContain("head=" + head);
        expect(args).toContain("env[]=staging");
        return json({
          data: {
            repository: {
              object: {
                deployments: {
                  nodes: [{ environment: "staging", latestStatus: { state: deployment } }],
                  pageInfo: { hasNextPage: false },
                },
              },
            },
          },
        });
      }
      return json({
        data: {
          repository: {
            pullRequest: { reviewThreads: { nodes: [], pageInfo: { hasNextPage: false } } },
          },
        },
      });
    });
    const observe = () =>
      forge.observe(request, signal, {
        activity: false,
        failures: true,
        babysit: { checks: "required" },
      });
    expect(await observe()).toMatchObject({
      babysitBlocker: "approval",
      babysitBlockerDetail: "Approval required · Code owner review requested from @octant/release",
    });
    reviewDecision = "APPROVED";
    expect(await observe()).toMatchObject({
      babysitBlocker: "repository",
      babysitBlockerDetail: "Waiting for required deployment to staging",
    });
    deployment = "SUCCESS";
    expect(await observe()).not.toHaveProperty("babysitBlockerDetail");
    readable = false;
    expect(await observe()).toMatchObject({ babysitReady: false, babysitBlocker: "repository" });
  });

  it("reads failed CI jobs on a GitHub CLI that lacks JSON check output", async () => {
    const { port: forge, run } = port((args) => {
      if (args[1] === "checks") return { exitCode: 1, stdout: "", stderr: "unknown flag: --json" };
      if (args[1] === "view" && args[0] === "pr")
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            state: "OPEN",
            headRefOid: "a1",
            baseRefName: "main",
            mergeable: "MERGEABLE",
            isDraft: false,
            mergeStateStatus: "UNSTABLE",
          }),
        };
      if (args[0] === "run") return { exitCode: 0, stdout: "Tests failed." };
      if (args.includes("--jq")) return { exitCode: 0, stdout: '{"reviews":[],"comments":[]}' };
      const pageInfo = { hasNextPage: false, endCursor: null };
      const commit = {
        oid: "a1",
        statusCheckRollup: {
          contexts: {
            nodes: [
              {
                __typename: "CheckRun",
                name: "test",
                isRequired: true,
                status: "COMPLETED",
                conclusion: "FAILURE",
                detailsUrl: "https://github.com/octant/octant/actions/runs/1/job/22",
              },
              {
                __typename: "StatusContext",
                context: "optional",
                state: "FAILURE",
                isRequired: false,
              },
            ],
            pageInfo,
          },
        },
      };
      const pr = args.some((arg) => arg.includes("potentialMergeCommit"))
        ? { commits: { nodes: [{ commit }] }, potentialMergeCommit: null }
        : { reviewThreads: { nodes: [], pageInfo } };
      return { exitCode: 0, stdout: JSON.stringify({ data: { repository: { pullRequest: pr } } }) };
    });
    expect(
      await forge.observe(request, signal, {
        activity: false,
        failures: true,
        babysit: { checks: "required" },
      }),
    ).toMatchObject({
      babysitReady: false,
      failures: [{ failure: { kind: "check", key: "test" }, detail: "Tests failed." }],
    });
    expect(run.mock.calls.map(([args]) => args)).toContainEqual(
      expect.arrayContaining(["--job", "22"]),
    );
  });

  it("finds an unresolved review thread that sits past the first page", async () => {
    const pageOf = (nodes: unknown[], endCursor: string | null) =>
      JSON.stringify({
        data: {
          repository: {
            pullRequest: {
              reviewThreads: {
                pageInfo: { hasNextPage: endCursor !== null, endCursor },
                nodes,
              },
            },
          },
        },
      });
    const resolved = Array.from({ length: 50 }, (_, index) => ({
      id: `RT_done_${String(index)}`,
      isResolved: true,
      isOutdated: false,
      comments: { nodes: [] },
    }));
    const { run, port: forge } = port((arguments_) => {
      if (arguments_[0] === "pr" && arguments_[1] === "view") {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            state: "OPEN",
            headRefOid: "a1",
            headRefName: "feature/x",
            baseRefName: "main",
            mergeable: "MERGEABLE",
            autoMergeRequest: null,
            reviewDecision: "REVIEW_REQUIRED",
          }),
        };
      }
      if (arguments_[0] === "pr" && arguments_[1] === "checks")
        return { exitCode: 0, stdout: "[]" };
      return arguments_.includes("after=CURSOR_1")
        ? {
            exitCode: 0,
            stdout: pageOf(
              [
                {
                  id: "RT_late",
                  isResolved: false,
                  isOutdated: false,
                  path: "src/b.ts",
                  line: 9,
                  comments: { nodes: [{ author: { login: "rev" }, body: "Late comment" }] },
                },
              ],
              null,
            ),
          }
        : { exitCode: 0, stdout: pageOf(resolved, "CURSOR_1") };
    });
    const observation = await forge.observe(request, signal);
    if (observation.status !== "observed") throw new Error("expected an observation");
    expect(observation.failures.map((entry) => entry.failure)).toEqual([
      { kind: "review-thread", key: "RT_late" },
    ]);
    expect(run.mock.calls.filter(([arguments_]) => arguments_[0] === "api")).toHaveLength(2);
  });

  it("reads a watch's activity from one view and one bounded discussion read, without the Auto-fix reads", async () => {
    const { run, port: forge } = port((arguments_) =>
      arguments_[0] === "api"
        ? {
            exitCode: 0,
            // What the `--jq` filter prints: the newest reviews and comments,
            // bodies already cut inside `gh`.
            stdout: JSON.stringify({
              reviews: [
                {
                  id: "PRR_1",
                  author: { login: "rev" },
                  state: "CHANGES_REQUESTED",
                  submittedAt: "2026-11-01T10:30:00Z",
                  body: "Please rename.",
                },
                { id: "PRR_draft", author: { login: "rev" }, state: "PENDING", body: "unsent" },
              ],
              comments: [
                {
                  id: "IC_1",
                  author: { login: "teammate" },
                  createdAt: "2026-11-01T10:40:00Z",
                  body: "Looks close.",
                  viewerDidAuthor: false,
                },
                {
                  id: "IC_mine",
                  author: { login: "me" },
                  createdAt: "2026-11-01T10:45:00Z",
                  body: "Posted under the person's name.",
                  viewerDidAuthor: true,
                },
              ],
            }),
          }
        : {
            exitCode: 0,
            stdout: JSON.stringify({
              state: "OPEN",
              headRefOid: "a1",
              headRefName: "feature/x",
              baseRefName: "main",
              mergeable: "MERGEABLE",
              autoMergeRequest: null,
              reviewDecision: "CHANGES_REQUESTED",
              statusCheckRollup: [
                {
                  __typename: "CheckRun",
                  name: "lint",
                  status: "COMPLETED",
                  conclusion: "FAILURE",
                },
                {
                  __typename: "CheckRun",
                  name: "test",
                  status: "COMPLETED",
                  conclusion: "SUCCESS",
                },
                { __typename: "StatusContext", context: "deploy", state: "SUCCESS" },
              ],
            }),
          },
    );
    const observation = await forge.observe(request, signal, { failures: false, activity: true });
    // The view, the discussion, and the read of the branch's standing.
    expect(run).toHaveBeenCalledTimes(3);
    const view = run.mock.calls[0]?.[0] ?? [];
    expect(view.slice(0, 2)).toEqual(["pr", "view"]);
    expect(view.at(-1)).toContain("statusCheckRollup");
    // `gh pr view --json reviews,comments` pages through the whole history and
    // can outgrow the command's output cap on a long discussion.
    expect(view.at(-1)).not.toMatch(/reviews|comments/);
    const discussion = run.mock.calls[1]?.[0] ?? [];
    expect(discussion.slice(0, 2)).toEqual(["api", "graphql"]);
    const query = discussion.find((argument) => argument.startsWith("query=")) ?? "";
    expect(query).toContain("reviews(last:50)");
    expect(query).toContain("comments(last:50)");
    expect(query).not.toContain("octant");
    expect(discussion).toEqual(
      expect.arrayContaining(["-F", "owner=octant", "-F", "name=octant", "-F", "number=12"]),
    );
    const filter = discussion[discussion.indexOf("--jq") + 1] ?? "";
    expect(filter).toContain('.body // "")[0:2049]');
    expect(filter).toContain("tojson");
    if (observation.status !== "observed") throw new Error("expected an observation");
    expect(observation.failures).toEqual([]);
    expect(observation.activity).toEqual({
      checks: "failed",
      failedChecks: ["lint"],
      reviewDecision: "changes-requested",
      conflicting: false,
      reviews: [
        {
          id: "PRR_1",
          author: "rev",
          state: "changes requested",
          at: "2026-11-01T10:30:00Z",
          body: "Please rename.",
        },
      ],
      comments: [
        { id: "IC_1", author: "teammate", at: "2026-11-01T10:40:00Z", body: "Looks close." },
      ],
    });
  });

  it("keeps unfiltered window IDs and omits approval evidence for a different head", async () => {
    let headMoved = false;
    const { run, port: forge } = port((args) => {
      if (args[1] === "view") {
        return { exitCode: 0, stdout: JSON.stringify(openView({})) };
      }
      if (args.some((arg) => arg.includes("reviews(last:"))) {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            reviewCount: 1,
            reviews: [{ id: "PRR_draft", state: "PENDING" }],
            comments: [],
          }),
        };
      }
      return { exitCode: 0, stdout: JSON.stringify(standing(headMoved ? "old-head" : undefined)) };
    });
    const options = { failures: false, activity: true, waitEvidence: true } as const;
    expect(await forge.observe(request, signal, options)).toMatchObject({
      evidence: {
        reviews: { ids: ["PRR_draft"], totalCount: 1 },
        queueRemovals: { ids: ["RFMQE_queue", "RFMQE_mine", "RFMQE_gone"], totalCount: 3 },
        // An ACTION_REQUIRED suite in this window has no workflow name.
        workflowApprovals: "partial",
      },
      activity: { reviews: [], queueRemovals: [{ id: "RFMQE_queue" }, { id: "RFMQE_gone" }] },
    });
    expect(run).toHaveBeenCalledTimes(3);
    expect(run.mock.calls[1]?.[0].join(" ")).toContain("totalCount");
    expect(run.mock.calls[2]?.[0].join(" ")).toContain("filteredCount");
    headMoved = true;
    const moved = await forge.observe(request, signal, options);
    if (moved.status !== "observed") throw new Error("expected an observation");
    expect(moved.evidence?.workflowApprovals).toBeUndefined();
    expect(moved.evidence?.queueRemovals?.totalCount).toBe(3);
  });

  it("retains qualifying queue removals after merge only for a wait that needs history", async () => {
    const history = standing();
    const timeline = history.data.repository.pullRequest.timelineItems;
    timeline.nodes.push({
      id: "RFMQE_merge",
      createdAt: "2026-11-01T12:00:00Z",
      reason: "merged",
      actor: { login: "github-merge-queue" },
    });
    timeline.filteredCount = timeline.nodes.length;
    const { run, port: forge } = port((args) => {
      if (args[1] === "view")
        return { exitCode: 0, stdout: JSON.stringify({ ...openView({}), state: "MERGED" }) };
      if (args.some((arg) => arg.includes("reviews(last:")))
        return { exitCode: 0, stdout: JSON.stringify({ reviews: [], comments: [] }) };
      return { exitCode: 0, stdout: JSON.stringify(history) };
    });
    const reads = { failures: false, activity: true };
    await forge.observe(request, signal, reads);
    expect(run).toHaveBeenCalledTimes(2);
    const observed = await forge.observe(request, signal, { ...reads, waitEvidence: true });
    if (observed.status !== "observed") throw new Error("Expected a terminal observation.");
    expect(observed.evidence?.queueRemovals?.totalCount).toBe(4);
    expect(observed.activity?.queueRemovals?.map((row) => row.id)).toEqual([
      "RFMQE_queue",
      "RFMQE_gone",
    ]);
    expect(observed.evidence?.workflowApprovals).toBeUndefined();
  });

  const passed = { status: "COMPLETED", conclusion: "SUCCESS" };
  const snoozeView = {
    ...openView({ mergeStateStatus: "CLEAN" }),
    url: "https://github.com/Octant/octant/pull/12",
    number: request.number,
    id: "PR_12",
    headRefOid: "a".repeat(40),
    isDraft: false,
    statusCheckRollup: [passed],
  };

  it("uses a single head read for a snooze and refuses partial, stale or missing rollups", async () => {
    const failed = { status: "COMPLETED", conclusion: "FAILURE" };
    for (const [statusCheckRollup, expected] of [
      [[failed, { status: "IN_PROGRESS" }], "pending"],
      [[passed, { context: "deploy", state: "FAILURE" }], "failed"],
      [[passed], "passed"],
      [[], undefined],
      [[passed, null], undefined],
      [[passed, { ...passed, conclusion: "STALE" }], undefined],
      [[{ ...passed, conclusion: "SKIPPED" }], undefined],
      [Array.from({ length: 100 }, () => passed), undefined],
    ] as const) {
      const { port: forge, run } = port(() => ({
        exitCode: 0,
        stdout: JSON.stringify({ ...snoozeView, statusCheckRollup }),
      }));
      const result = await forge.observe(request, signal, {
        failures: false,
        activity: false,
        checkSnooze: true,
      });
      expect(result.status).toBe("observed");
      expect(result.status === "observed" && result.checkSnooze).toBe(expected);
      expect(run).toHaveBeenCalledTimes(1);
      expect(run.mock.calls[0]?.[0].at(-1)?.split(",")).toEqual(
        expect.arrayContaining(["number", "url", "id", "statusCheckRollup"]),
      );
    }
  });

  const invalidCoordinates = [
    { url: undefined },
    { url: "https://other.example/octant/octant/pull/12" },
    { url: "https://github.com/elsewhere/octant/pull/12" },
    { url: "https://github.com/octant/renamed/pull/12" },
    { url: "https://github.com/octant/octant/pull/42" },
    { number: 42 },
    { number: undefined },
    { id: undefined },
  ];

  it.each(invalidCoordinates)("rejects the entire snooze observation for %o", async (invalid) => {
    for (const change of [
      { statusCheckRollup: [{ status: "IN_PROGRESS" }] },
      { state: "CLOSED" },
      { headRefOid: "b".repeat(40) },
      { id: "PR_other" },
    ]) {
      const { port: forge, run } = port(() => ({
        exitCode: 0,
        stdout: JSON.stringify({ ...snoozeView, ...change, ...invalid }),
      }));
      for (const activity of [false, true]) {
        await expect(
          forge.observe(request, signal, { failures: false, activity, checkSnooze: true }),
        ).resolves.toEqual({ status: "unavailable" });
      }
      expect(run).toHaveBeenCalledTimes(2);
    }
  });

  it("keeps a confirmed closure at the requested coordinates without a check rollup", async () => {
    const { port: forge } = port(() => ({
      exitCode: 0,
      stdout: JSON.stringify({ ...snoozeView, state: "CLOSED", statusCheckRollup: undefined }),
    }));
    await expect(
      forge.observe(request, signal, { failures: false, activity: false, checkSnooze: true }),
    ).resolves.toMatchObject({
      status: "observed",
      state: "closed",
      pullRequestNodeId: snoozeView.id,
      baseRepository: "Octant/octant",
    });
  });

  async function sharedSnooze(final: Record<string, unknown>) {
    let views = 0;
    const { port: forge } = port((args) => {
      if (args[1] === "view") {
        views++;
        return {
          exitCode: 0,
          stdout: JSON.stringify(views === 1 ? snoozeView : { ...snoozeView, ...final }),
        };
      }
      if (args[1] === "checks")
        return { exitCode: 0, stdout: JSON.stringify([{ name: "test", bucket: "pass" }]) };
      if (args.some((arg) => arg.includes("reviews(last:")))
        return { exitCode: 0, stdout: JSON.stringify({ reviews: [], comments: [] }) };
      if (args.some((arg) => arg.includes("REMOVED_FROM_MERGE_QUEUE_EVENT")))
        return { exitCode: 0, stdout: JSON.stringify(standing(snoozeView.headRefOid)) };
      const reviewThreads = { nodes: [], pageInfo: { hasNextPage: false } };
      return {
        exitCode: 0,
        stdout: JSON.stringify({ data: { repository: { pullRequest: { reviewThreads } } } }),
      };
    });
    const result = await forge.observe(request, signal, {
      failures: true,
      activity: true,
      babysit: { checks: "required" },
      additionalBabysit: [{ checks: "all" }],
      waitEvidence: true,
      checkSnooze: true,
    });
    expect(views).toBe(2);
    return result;
  }

  it("uses the final Babysit rollup for a shared snooze even when the head is unchanged", async () => {
    for (const [statusCheckRollup, expected] of [
      [[{ status: "IN_PROGRESS" }], "pending"],
      [[{ ...passed, conclusion: "FAILURE" }], "failed"],
      [[passed], "passed"],
      [[passed, null], undefined],
      [undefined, undefined],
    ] as const) {
      const result = await sharedSnooze({ statusCheckRollup });
      if (result.status !== "observed") throw new Error("expected a shared observation");
      expect(result.activity?.queueRemovals).toHaveLength(2);
      expect(result.checkSnooze).toBe(expected);
      expect(result.additionalBabysit).toHaveLength(1);
      expect(result.additionalBabysit?.[0]?.checkSnooze).toBe(expected);
    }
  });

  it.each([...invalidCoordinates, { id: "PR_other" }, { headRefOid: "b".repeat(40) }])(
    "discards the shared snooze and wait snapshot when the final view changes identity or head %o",
    async (change) => {
      await expect(sharedSnooze(change)).resolves.toEqual({ status: "unavailable" });
    },
  );

  it("keeps check waits pending if any rollup row is unreadable", async () => {
    for (const statusCheckRollup of [
      [null],
      [{ __typename: "StatusContext", context: "deploy" }],
      [{ status: "COMPLETED", conclusion: null }],
      [{ status: "COMPLETED" }],
      [{ status: "COMPLETED", conclusion: "UNRECOGNIZED" }],
      [{ name: "tests", status: "COMPLETED", conclusion: "SUCCESS" }, null],
    ]) {
      const { port: forge } = port((args) => ({
        exitCode: 0,
        stdout: JSON.stringify(
          args[1] === "view"
            ? { ...openView({}), statusCheckRollup }
            : { reviews: [], comments: [] },
        ),
      }));
      expect(
        await forge.observe(request, signal, {
          failures: false,
          activity: true,
          waitEvidence: true,
        }),
      ).toMatchObject({
        status: "observed",
        activity: { checks: "pending" },
      });
    }
  });

  it("reads the terminal time for a state wait without reading discussion or checks", async () => {
    const { run, port: forge } = port(() => ({
      exitCode: 0,
      stdout: JSON.stringify({
        state: "MERGED",
        headRefOid: "a1",
        mergedAt: "2026-11-01T12:00:00Z",
      }),
    }));
    expect(
      await forge.observe(request, signal, {
        failures: false,
        activity: false,
        waitEvidence: true,
      }),
    ).toMatchObject({
      state: "merged",
      stateAt: "2026-11-01T12:00:00Z",
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]?.[0].at(-1)).toContain("mergedAt");
  });

  it("reads that the branch is behind, which runs await approval and which queue removals happened, in one extra read", async () => {
    const { run, port: forge } = port((arguments_) => {
      const query = arguments_.find((argument) => argument.startsWith("query=")) ?? "";
      if (query.includes("REMOVED_FROM_MERGE_QUEUE_EVENT")) {
        return { exitCode: 0, stdout: JSON.stringify(standing()) };
      }
      if (arguments_[0] === "api") {
        return { exitCode: 0, stdout: JSON.stringify({ reviews: [], comments: [] }) };
      }
      return { exitCode: 0, stdout: JSON.stringify(openView({ mergeStateStatus: "BEHIND" })) };
    });
    const observation = await forge.observe(request, signal, { failures: false, activity: true });
    expect(run).toHaveBeenCalledTimes(3);
    const view = run.mock.calls[0]?.[0] ?? [];
    expect(view.at(-1)?.split(",")).toEqual(
      expect.arrayContaining(["mergeStateStatus", "mergeCommit", "mergedBy"]),
    );
    const extra = run.mock.calls[2]?.[0] ?? [];
    expect(extra.slice(0, 2)).toEqual(["api", "graphql"]);
    const query = extra.find((argument) => argument.startsWith("query=")) ?? "";
    expect(query).toContain("viewer{login}");
    expect(query).toContain("timelineItems(last:10,itemTypes:[REMOVED_FROM_MERGE_QUEUE_EVENT])");
    expect(query).toContain("checkSuites(first:50)");
    expect(query).not.toContain("octant");
    expect(extra).toEqual(
      expect.arrayContaining(["-F", "owner=octant", "-F", "name=octant", "-F", "number=12"]),
    );
    if (observation.status !== "observed") throw new Error("expected an observation");
    expect(observation.activity).toMatchObject({
      behind: true,
      awaitingApproval: ["Deploy preview", "Tests from a fork"],
      queueRemovals: [
        { id: "RFMQE_queue", at: "2026-11-01T11:00:00Z", reason: "failed checks" },
        { id: "RFMQE_gone", at: "2026-11-01T11:05:00Z", reason: "" },
      ],
    });
    expect(observation.activity?.merged).toBeUndefined();

    const settledStanding = async (mergeStateStatus: string | undefined, mergeable: string) => {
      const { port: other } = port((arguments_) =>
        arguments_[0] === "api"
          ? { exitCode: 0, stdout: JSON.stringify({ reviews: [], comments: [] }) }
          : {
              exitCode: 0,
              stdout: JSON.stringify(openView({ mergeStateStatus, mergeable })),
            },
      );
      const read = await other.observe(request, signal, { failures: false, activity: true });
      return read.status === "observed" ? read.activity : undefined;
    };
    // Up to date, conflicting, or not yet computed by the forge.
    expect((await settledStanding("CLEAN", "MERGEABLE"))?.behind).toBe(false);
    expect((await settledStanding("BEHIND", "CONFLICTING"))?.behind).toBe(false);
    expect((await settledStanding("UNKNOWN", "UNKNOWN"))?.behind).toBeUndefined();
    expect((await settledStanding(undefined, "MERGEABLE"))?.behind).toBeUndefined();
  });

  it("names at most ten workflows awaiting approval and counts the rest", async () => {
    const answer = standing();
    const suites = answer.data.repository.pullRequest.commits.nodes[0]?.commit.checkSuites.nodes;
    if (suites === undefined) throw new Error("expected check suites");
    suites.splice(
      0,
      suites.length,
      ...Array.from({ length: 12 }, (_, index) => ({
        status: "COMPLETED",
        conclusion: "ACTION_REQUIRED",
        workflowRun: {
          workflow: { name: `Workflow ${String(index).padStart(2, "0")}` },
          pendingDeploymentRequests: { totalCount: 0 },
        },
      })),
    );
    const { port: forge } = port((arguments_) => {
      const query = arguments_.find((argument) => argument.startsWith("query=")) ?? "";
      if (query.includes("REMOVED_FROM_MERGE_QUEUE_EVENT")) {
        return { exitCode: 0, stdout: JSON.stringify(answer) };
      }
      if (arguments_[0] === "api") {
        return { exitCode: 0, stdout: JSON.stringify({ reviews: [], comments: [] }) };
      }
      return { exitCode: 0, stdout: JSON.stringify(openView({ mergeStateStatus: "CLEAN" })) };
    });
    const observation = await forge.observe(request, signal, { failures: false, activity: true });
    if (observation.status !== "observed") throw new Error("expected an observation");
    expect(observation.activity?.awaitingApproval).toHaveLength(10);
    expect(observation.activity?.awaitingApprovalUnnamed).toBe(2);
  });

  it("still observes the pull request when the extra read fails", async () => {
    const { run, port: forge } = port((arguments_) => {
      const query = arguments_.find((argument) => argument.startsWith("query=")) ?? "";
      if (query.includes("REMOVED_FROM_MERGE_QUEUE_EVENT")) return { exitCode: 1, stdout: "" };
      if (arguments_[0] === "api") {
        return { exitCode: 0, stdout: JSON.stringify({ reviews: [], comments: [] }) };
      }
      return { exitCode: 0, stdout: JSON.stringify(openView({ mergeStateStatus: "BEHIND" })) };
    });
    const observation = await forge.observe(request, signal, { failures: false, activity: true });
    expect(run).toHaveBeenCalledTimes(3);
    if (observation.status !== "observed") throw new Error("expected an observation");
    expect(observation.activity).toMatchObject({ checks: "none", behind: true });
    expect(observation.activity?.awaitingApproval).toBeUndefined();
    expect(observation.activity?.queueRemovals).toBeUndefined();
  });

  it("leaves out a queue removal the host's own login made", async () => {
    const { port: forge } = port((arguments_) => {
      const query = arguments_.find((argument) => argument.startsWith("query=")) ?? "";
      if (query.includes("REMOVED_FROM_MERGE_QUEUE_EVENT")) {
        return { exitCode: 0, stdout: JSON.stringify(standing()) };
      }
      if (arguments_[0] === "api") {
        return { exitCode: 0, stdout: JSON.stringify({ reviews: [], comments: [] }) };
      }
      return { exitCode: 0, stdout: JSON.stringify(openView({ mergeStateStatus: "CLEAN" })) };
    });
    const observation = await forge.observe(request, signal, { failures: false, activity: true });
    if (observation.status !== "observed") throw new Error("expected an observation");
    const removals = observation.activity?.queueRemovals ?? [];
    expect(removals.map((removal) => removal.id)).toEqual(["RFMQE_queue", "RFMQE_gone"]);
    expect(removals.map((removal) => removal.id)).not.toContain("RFMQE_mine");
  });

  it("leaves out a queue removal made because the pull request merged", async () => {
    const answer = standing();
    answer.data.repository.pullRequest.timelineItems.nodes.push({
      id: "RFMQE_merged",
      createdAt: "2026-11-01T11:10:00Z",
      reason: "merged",
      actor: { login: "github-merge-queue" },
    });
    const { port: forge } = port((arguments_) => {
      const query = arguments_.find((argument) => argument.startsWith("query=")) ?? "";
      if (query.includes("REMOVED_FROM_MERGE_QUEUE_EVENT")) {
        return { exitCode: 0, stdout: JSON.stringify(answer) };
      }
      if (arguments_[0] === "api") {
        return { exitCode: 0, stdout: JSON.stringify({ reviews: [], comments: [] }) };
      }
      return { exitCode: 0, stdout: JSON.stringify(openView({ mergeStateStatus: "CLEAN" })) };
    });
    const observation = await forge.observe(request, signal, { failures: false, activity: true });
    if (observation.status !== "observed") throw new Error("expected an observation");
    expect(observation.activity?.queueRemovals?.map((removal) => removal.id)).toEqual([
      "RFMQE_queue",
      "RFMQE_gone",
    ]);
  });

  it("reads the merge commit and who merged, and nothing from a malformed commit id", async () => {
    const merged = (mergeCommit: unknown) =>
      port((arguments_) =>
        arguments_[0] === "api"
          ? { exitCode: 0, stdout: JSON.stringify({ reviews: [], comments: [] }) }
          : {
              exitCode: 0,
              stdout: JSON.stringify({
                ...openView({ mergeStateStatus: "UNKNOWN" }),
                state: "MERGED",
                mergeCommit,
                mergedBy: { login: "maintainer" },
              }),
            },
      );
    const good = merged({ oid: "b".repeat(40) });
    const observation = await good.port.observe(request, signal, {
      failures: false,
      activity: true,
    });
    // A merged pull request has no branch standing left to read.
    expect(good.run).toHaveBeenCalledTimes(2);
    if (observation.status !== "observed") throw new Error("expected an observation");
    expect(observation.activity?.merged).toEqual({ commit: "b".repeat(40), by: "maintainer" });
    expect(observation.activity?.behind).toBeUndefined();
    for (const malformed of [{ oid: "b".repeat(39) }, { oid: "not-a-sha" }, null, "b".repeat(40)]) {
      const bad = await merged(malformed).port.observe(request, signal, {
        failures: false,
        activity: true,
      });
      if (bad.status !== "observed") throw new Error("expected an observation");
      expect(bad.activity?.merged).toBeUndefined();
    }
  });

  it("calls checks settled only once none on the head is still running", async () => {
    const rollup = (entries: unknown[]) =>
      port(() => ({
        exitCode: 0,
        stdout: JSON.stringify({
          state: "OPEN",
          headRefOid: "a1",
          mergeable: "CONFLICTING",
          reviewDecision: "",
          statusCheckRollup: entries,
          reviews: [],
          comments: [],
        }),
      })).port;
    const checksOf = async (entries: unknown[]) => {
      const observation = await rollup(entries).observe(request, signal, {
        failures: false,
        activity: true,
      });
      return observation.status === "observed" ? observation.activity : undefined;
    };
    expect(await checksOf([])).toMatchObject({ checks: "none", conflicting: true });
    expect(
      await checksOf([
        { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "FAILURE" },
        { __typename: "CheckRun", name: "test", status: "IN_PROGRESS", conclusion: "" },
      ]),
    ).toMatchObject({ checks: "pending" });
    expect(
      await checksOf([
        { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "SKIPPED" },
        { __typename: "StatusContext", context: "ci", state: "PENDING" },
      ]),
    ).toMatchObject({ checks: "pending" });
    const passed = await checksOf([
      { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "NEUTRAL" },
      { __typename: "StatusContext", context: "ci", state: "SUCCESS" },
    ]);
    expect(passed).toMatchObject({ checks: "passed", failedChecks: [] });
    expect(passed?.reviewDecision).toBeUndefined();
  });

  it("reads only merge state and optional required checks for a coordinator done-when condition", async () => {
    const viewIdentity = {
      number: 12,
      url: "https://github.com/octant/octant/pull/12",
    };
    const { port: forge, run } = port((args) =>
      args[1] === "checks"
        ? {
            exitCode: 0,
            stdout: JSON.stringify([{ name: "test", bucket: "pass", link: "" }]),
          }
        : {
            exitCode: 0,
            stdout: JSON.stringify({
              ...viewIdentity,
              state: "MERGED",
              baseRefName: "main",
              mergeStateStatus: "CLEAN",
            }),
          },
    );

    const stateOnly = await forge.observePullRequestCondition(
      request,
      { requiredChecks: false },
      signal,
    );
    expect(stateOnly).toEqual({
      status: "observed",
      state: "merged",
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 12,
    });
    expect(run).toHaveBeenCalledTimes(1);

    const withChecks = await forge.observePullRequestCondition(
      request,
      { requiredChecks: true },
      signal,
    );
    expect(withChecks).toEqual({
      status: "observed",
      state: "merged",
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 12,
      requiredChecks: "green",
    });
    expect(run).toHaveBeenCalledTimes(3);

    const rollupResponse = (
      headNodes: ReadonlyArray<unknown>,
      mergeNodes?: ReadonlyArray<unknown>,
    ) => ({
      exitCode: 0,
      stdout: JSON.stringify({
        data: {
          repository: {
            pullRequest: {
              commits: {
                nodes: [
                  {
                    commit: {
                      oid: "1".repeat(40),
                      statusCheckRollup: {
                        contexts: {
                          nodes: headNodes,
                          pageInfo: { hasNextPage: false, endCursor: null },
                        },
                      },
                    },
                  },
                ],
              },
              potentialMergeCommit:
                mergeNodes === undefined
                  ? null
                  : {
                      oid: "2".repeat(40),
                      statusCheckRollup: {
                        contexts: {
                          nodes: mergeNodes,
                          pageInfo: { hasNextPage: false, endCursor: null },
                        },
                      },
                    },
            },
          },
        },
      }),
    });

    // Unreported required checks stay pending when the base branch requires checks.
    const unreported = port((args) => {
      if (args[1] === "checks") {
        return {
          exitCode: 1,
          stdout: "",
          stderr: "no required checks reported on the 'feature/x' branch",
        };
      }
      if (args[0] === "api" && args[1] === "graphql") {
        return rollupResponse([]);
      }
      if (args[0] === "api" && args.some((arg) => arg.includes("/rules/branches/main"))) {
        return { exitCode: 0, stdout: JSON.stringify([[]]) };
      }
      if (args[0] === "api" && args[1]?.includes("/branches/main")) {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            protected: true,
            protection: {
              enabled: true,
              required_status_checks: { contexts: ["test"], checks: [{ context: "test" }] },
            },
          }),
        };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          ...viewIdentity,
          state: "OPEN",
          baseRefName: "main",
          mergeStateStatus: "BLOCKED",
        }),
      };
    }).port;
    expect(
      await unreported.observePullRequestCondition(request, { requiredChecks: true }, signal),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "pending" });

    // Partially reported required checks stay pending until every required context has passed.
    const partialChecks = (
      reported: ReadonlyArray<{ readonly name: string; readonly bucket: string }>,
    ) =>
      port((args) => {
        if (args[1] === "checks") {
          return { exitCode: 0, stdout: JSON.stringify(reported) };
        }
        if (args[0] === "api" && args[1] === "graphql") {
          return rollupResponse(
            reported.map((entry) => ({
              __typename: "CheckRun",
              name: entry.name,
              status: "COMPLETED",
              conclusion: "SUCCESS",
              checkSuite: { app: { databaseId: 15368 } },
            })),
          );
        }
        if (
          args[0] === "api" &&
          args.includes("--paginate") &&
          args.includes("--slurp") &&
          args.some((arg) => arg.includes("/rules/branches/main"))
        ) {
          return {
            exitCode: 0,
            stdout: JSON.stringify([
              [{ type: "pull_request", parameters: { required_approving_review_count: 1 } }],
              [
                {
                  type: "required_status_checks",
                  parameters: {
                    required_status_checks: [{ context: "lint" }, { context: "test" }],
                  },
                },
              ],
            ]),
          };
        }
        if (args[0] === "api" && args[1]?.includes("/branches/main")) {
          return { exitCode: 0, stdout: JSON.stringify({ protected: false }) };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            ...viewIdentity,
            state: "OPEN",
            baseRefName: "main",
            mergeStateStatus: "BLOCKED",
          }),
        };
      }).port;
    expect(
      await partialChecks([{ name: "lint", bucket: "pass" }]).observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "pending" });
    expect(
      await partialChecks([
        { name: "lint", bucket: "pass" },
        { name: "test", bucket: "pass" },
      ]).observePullRequestCondition(request, { requiredChecks: true }, signal),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "green" });

    // A review-blocked PR whose required checks all pass on the test merge commit reports green,
    // while passing checks split across head and test-merge commits are never mixed.
    const testMergePort = (headNodes: ReadonlyArray<unknown>, mergeNodes: ReadonlyArray<unknown>) =>
      port((args) => {
        if (args[1] === "checks") {
          return { exitCode: 0, stdout: JSON.stringify([{ name: "lint", bucket: "pass" }]) };
        }
        if (args[0] === "api" && args[1] === "graphql") {
          return rollupResponse(headNodes, mergeNodes);
        }
        if (
          args[0] === "api" &&
          args.includes("--paginate") &&
          args.includes("--slurp") &&
          args.some((arg) => arg.includes("/rules/branches/main"))
        ) {
          return {
            exitCode: 0,
            stdout: JSON.stringify([
              [
                {
                  type: "required_status_checks",
                  parameters: {
                    required_status_checks: [{ context: "lint" }, { context: "integration" }],
                  },
                },
              ],
            ]),
          };
        }
        if (args[0] === "api" && args[1]?.includes("/branches/main")) {
          return { exitCode: 0, stdout: JSON.stringify({ protected: false }) };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            ...viewIdentity,
            state: "OPEN",
            baseRefName: "main",
            mergeStateStatus: "BLOCKED",
          }),
        };
      }).port;
    const passRun = (name: string, appId = 15368) => ({
      __typename: "CheckRun",
      name,
      status: "COMPLETED",
      conclusion: "SUCCESS",
      checkSuite: { app: { databaseId: appId } },
    });
    const failRun = (name: string, appId = 15368) => ({
      __typename: "CheckRun",
      name,
      status: "COMPLETED",
      conclusion: "FAILURE",
      checkSuite: { app: { databaseId: appId } },
    });
    expect(
      await testMergePort(
        [passRun("lint")],
        [passRun("lint"), passRun("integration")],
      ).observePullRequestCondition(request, { requiredChecks: true }, signal),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "green" });
    expect(
      await testMergePort([passRun("lint")], [passRun("integration")]).observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "pending" });
    expect(
      await testMergePort(
        [passRun("lint")],
        [passRun("lint"), failRun("integration")],
      ).observePullRequestCondition(request, { requiredChecks: true }, signal),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "failing" });

    // When the test-merge commit reports statuses, it is authoritative even if all required
    // checks passed on the head commit.
    const testMergeAuthoritativePort = port((args) => {
      if (args[1] === "checks") {
        return {
          exitCode: 0,
          stdout: JSON.stringify([
            { name: "lint", bucket: "pass" },
            { name: "integration", bucket: "pass" },
          ]),
        };
      }
      if (args[0] === "api" && args[1] === "graphql") {
        return rollupResponse([passRun("lint"), passRun("integration")], [passRun("lint")]);
      }
      if (
        args[0] === "api" &&
        args.includes("--paginate") &&
        args.includes("--slurp") &&
        args.some((arg) => arg.includes("/rules/branches/main"))
      ) {
        return {
          exitCode: 0,
          stdout: JSON.stringify([
            [
              {
                type: "required_status_checks",
                parameters: {
                  required_status_checks: [{ context: "lint" }, { context: "integration" }],
                },
              },
            ],
          ]),
        };
      }
      if (args[0] === "api" && args[1]?.includes("/branches/main")) {
        return { exitCode: 0, stdout: JSON.stringify({ protected: false }) };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          ...viewIdentity,
          state: "OPEN",
          baseRefName: "main",
          mergeStateStatus: "BLOCKED",
        }),
      };
    }).port;
    expect(
      await testMergeAuthoritativePort.observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "pending" });

    // Same-name required checks from distinct GitHub Apps must each pass under their pinned app.
    const multiAppPort = (headNodes: ReadonlyArray<unknown>) =>
      port((args) => {
        if (args[1] === "checks") {
          return { exitCode: 0, stdout: JSON.stringify([{ name: "ci", bucket: "pass" }]) };
        }
        if (args[0] === "api" && args[1] === "graphql") {
          return rollupResponse(headNodes);
        }
        if (
          args[0] === "api" &&
          args.includes("--paginate") &&
          args.includes("--slurp") &&
          args.some((arg) => arg.includes("/rules/branches/main"))
        ) {
          return {
            exitCode: 0,
            stdout: JSON.stringify([
              [
                {
                  type: "required_status_checks",
                  parameters: {
                    required_status_checks: [
                      { context: "ci", integration_id: 100 },
                      { context: "ci", integration_id: 200 },
                    ],
                  },
                },
              ],
            ]),
          };
        }
        if (args[0] === "api" && args[1]?.includes("/branches/main")) {
          return { exitCode: 0, stdout: JSON.stringify({ protected: false }) };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            ...viewIdentity,
            state: "OPEN",
            baseRefName: "main",
            mergeStateStatus: "BLOCKED",
          }),
        };
      }).port;
    expect(
      await multiAppPort([passRun("ci", 100)]).observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "pending" });
    expect(
      await multiAppPort([passRun("ci", 100), passRun("ci", 200)]).observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "green" });

    // An app-pinned StatusContext passes only when GitHub marks it isRequired on the PR.
    const statusContextPort = (isRequired: boolean) =>
      port((args) => {
        if (args[1] === "checks") {
          return {
            exitCode: 0,
            stdout: JSON.stringify([{ name: "deploy-check", bucket: "pass" }]),
          };
        }
        if (args[0] === "api" && args[1] === "graphql") {
          return rollupResponse([
            {
              __typename: "StatusContext",
              context: "deploy-check",
              state: "SUCCESS",
              createdAt: "2026-11-21T10:00:00Z",
              isRequired,
            },
          ]);
        }
        if (
          args[0] === "api" &&
          args.includes("--paginate") &&
          args.includes("--slurp") &&
          args.some((arg) => arg.includes("/rules/branches/main"))
        ) {
          return {
            exitCode: 0,
            stdout: JSON.stringify([
              [
                {
                  type: "required_status_checks",
                  parameters: {
                    required_status_checks: [{ context: "deploy-check", integration_id: 300 }],
                  },
                },
              ],
            ]),
          };
        }
        if (args[0] === "api" && args[1]?.includes("/branches/main")) {
          return { exitCode: 0, stdout: JSON.stringify({ protected: false }) };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            ...viewIdentity,
            state: "OPEN",
            baseRefName: "main",
            mergeStateStatus: "BLOCKED",
          }),
        };
      }).port;
    expect(
      await statusContextPort(true).observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "green" });
    expect(
      await statusContextPort(false).observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "pending" });

    // A newer passing rerun supersedes an older failed CheckRun of the same check identity.
    const rerunPort = (headNodes: ReadonlyArray<unknown>) =>
      port((args) => {
        if (args[1] === "checks") {
          return { exitCode: 0, stdout: JSON.stringify([{ name: "ci", bucket: "pass" }]) };
        }
        if (args[0] === "api" && args[1] === "graphql") {
          return rollupResponse(headNodes);
        }
        if (
          args[0] === "api" &&
          args.includes("--paginate") &&
          args.includes("--slurp") &&
          args.some((arg) => arg.includes("/rules/branches/main"))
        ) {
          return {
            exitCode: 0,
            stdout: JSON.stringify([
              [
                {
                  type: "required_status_checks",
                  parameters: {
                    required_status_checks: [{ context: "ci", integration_id: 15368 }],
                  },
                },
              ],
            ]),
          };
        }
        if (args[0] === "api" && args[1]?.includes("/branches/main")) {
          return { exitCode: 0, stdout: JSON.stringify({ protected: false }) };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            ...viewIdentity,
            state: "OPEN",
            baseRefName: "main",
            mergeStateStatus: "BLOCKED",
          }),
        };
      }).port;
    const oldFail = {
      __typename: "CheckRun",
      databaseId: 101,
      name: "ci",
      status: "COMPLETED",
      conclusion: "FAILURE",
      startedAt: "2026-11-21T10:00:00Z",
      completedAt: "2026-11-21T10:01:00Z",
      checkSuite: {
        id: "CS_1",
        app: { databaseId: 15368 },
        workflowRun: { workflow: { id: "W_ci" } },
      },
    };
    const newPass = {
      __typename: "CheckRun",
      databaseId: 102,
      name: "ci",
      status: "COMPLETED",
      conclusion: "SUCCESS",
      startedAt: "2026-11-21T10:05:00Z",
      completedAt: "2026-11-21T10:06:00Z",
      checkSuite: {
        id: "CS_2",
        app: { databaseId: 15368 },
        workflowRun: { workflow: { id: "W_ci" } },
      },
    };
    expect(
      await rerunPort([oldFail, newPass]).observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "green" });
    expect(
      await rerunPort([newPass, oldFail]).observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "green" });

    // A queued rerun without startedAt/completedAt stays pending over an earlier passing run.
    const queuedRerun = {
      __typename: "CheckRun",
      databaseId: 103,
      name: "ci",
      status: "QUEUED",
      conclusion: null,
      startedAt: null,
      completedAt: null,
      checkSuite: {
        id: "CS_3",
        app: { databaseId: 15368 },
        workflowRun: { workflow: { id: "W_ci" } },
      },
    };
    expect(
      await rerunPort([newPass, queuedRerun]).observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "pending" });
    expect(
      await rerunPort([queuedRerun, newPass]).observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "pending" });
    const undatedPass = {
      __typename: "CheckRun",
      name: "ci",
      status: "COMPLETED",
      conclusion: "SUCCESS",
      startedAt: "2026-11-21T10:05:00Z",
      completedAt: "2026-11-21T10:06:00Z",
      checkSuite: {
        id: "CS_4",
        app: { databaseId: 15368 },
        workflowRun: { workflow: { id: "W_ci" } },
      },
    };
    const undatedQueued = {
      __typename: "CheckRun",
      name: "ci",
      status: "QUEUED",
      conclusion: null,
      startedAt: null,
      completedAt: null,
      checkSuite: {
        id: "CS_5",
        app: { databaseId: 15368 },
        workflowRun: { workflow: { id: "W_ci" } },
      },
    };
    expect(
      await rerunPort([undatedPass, undatedQueued]).observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "pending" });
    expect(
      await rerunPort([undatedQueued, undatedPass]).observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "pending" });

    // Without databaseId, every permutation of [undated queued, older failure, newer pass]
    // resolves identically to pending (transitive, order-independent fallback).
    const undatedOlderFail = {
      __typename: "CheckRun",
      name: "ci",
      status: "COMPLETED",
      conclusion: "FAILURE",
      startedAt: "2026-11-21T10:00:00Z",
      completedAt: "2026-11-21T10:01:00Z",
      checkSuite: {
        id: "CS_6",
        app: { databaseId: 15368 },
        workflowRun: { workflow: { id: "W_ci" } },
      },
    };
    const idLessTriplet = [undatedQueued, undatedOlderFail, undatedPass] as const;
    const permutations = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ] as const;
    for (const [i, j, k] of permutations) {
      expect(
        await rerunPort([
          idLessTriplet[i],
          idLessTriplet[j],
          idLessTriplet[k],
        ]).observePullRequestCondition(request, { requiredChecks: true }, signal),
      ).toMatchObject({ status: "observed", state: "open", requiredChecks: "pending" });
    }
    // Mixed ID and ID-less attempts also remain permutation-invariant.
    const mixedTriplet = [undatedQueued, oldFail, newPass] as const;
    for (const [i, j, k] of permutations) {
      expect(
        await rerunPort([
          mixedTriplet[i],
          mixedTriplet[j],
          mixedTriplet[k],
        ]).observePullRequestCondition(request, { requiredChecks: true }, signal),
      ).toMatchObject({ status: "observed", state: "open", requiredChecks: "pending" });
    }

    // Without run IDs, a dated pass never hides an undated failure in either order.
    const undatedFail = {
      __typename: "CheckRun",
      name: "ci",
      status: "COMPLETED",
      conclusion: "FAILURE",
      startedAt: null,
      completedAt: null,
      checkSuite: {
        id: "CS_7",
        app: { databaseId: 15368 },
        workflowRun: { workflow: { id: "W_ci" } },
      },
    };
    expect(
      await rerunPort([undatedPass, undatedFail]).observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "failing" });
    expect(
      await rerunPort([undatedFail, undatedPass]).observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "failing" });

    // An older ID-less attempt never makes run ID order between identified attempts fall back
    // to completion timestamps: run 102 (failing at 10:20) beats run 101 (passing at 10:30).
    const olderIdLess = {
      __typename: "CheckRun",
      name: "ci",
      status: "COMPLETED",
      conclusion: "SUCCESS",
      startedAt: "2026-11-21T09:55:00Z",
      completedAt: "2026-11-21T10:00:00Z",
      checkSuite: {
        id: "CS_8",
        app: { databaseId: 15368 },
        workflowRun: { workflow: { id: "W_ci" } },
      },
    };
    const run101LatePass = {
      __typename: "CheckRun",
      databaseId: 101,
      name: "ci",
      status: "COMPLETED",
      conclusion: "SUCCESS",
      startedAt: "2026-11-21T10:05:00Z",
      completedAt: "2026-11-21T10:30:00Z",
      checkSuite: {
        id: "CS_9",
        app: { databaseId: 15368 },
        workflowRun: { workflow: { id: "W_ci" } },
      },
    };
    const run102EarlierFail = {
      __typename: "CheckRun",
      databaseId: 102,
      name: "ci",
      status: "COMPLETED",
      conclusion: "FAILURE",
      startedAt: "2026-11-21T10:15:00Z",
      completedAt: "2026-11-21T10:20:00Z",
      checkSuite: {
        id: "CS_10",
        app: { databaseId: 15368 },
        workflowRun: { workflow: { id: "W_ci" } },
      },
    };
    const reversedFinishTriplet = [olderIdLess, run101LatePass, run102EarlierFail] as const;
    for (const [i, j, k] of permutations) {
      expect(
        await rerunPort([
          reversedFinishTriplet[i],
          reversedFinishTriplet[j],
          reversedFinishTriplet[k],
        ]).observePullRequestCondition(request, { requiredChecks: true }, signal),
      ).toMatchObject({ status: "observed", state: "open", requiredChecks: "failing" });
    }

    // Distinct workflows with different workflow ids never hide each other's failures.
    const workflowAFail = {
      __typename: "CheckRun",
      databaseId: 201,
      name: "ci",
      status: "COMPLETED",
      conclusion: "FAILURE",
      startedAt: "2026-11-21T10:00:00Z",
      completedAt: "2026-11-21T10:01:00Z",
      checkSuite: {
        id: "CS_a",
        app: { databaseId: 15368 },
        workflowRun: { workflow: { id: "W_1" } },
      },
    };
    const workflowBPass = {
      __typename: "CheckRun",
      databaseId: 202,
      name: "ci",
      status: "COMPLETED",
      conclusion: "SUCCESS",
      startedAt: "2026-11-21T10:05:00Z",
      completedAt: "2026-11-21T10:06:00Z",
      checkSuite: {
        id: "CS_b",
        app: { databaseId: 15368 },
        workflowRun: { workflow: { id: "W_2" } },
      },
    };
    expect(
      await rerunPort([workflowAFail, workflowBPass]).observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "failing" });

    // When a context has both an any-source rule and an app-pinned rule, an isRequired
    // StatusContext satisfies only the any-source rule and leaves the app pin pending.
    const overlappingRulesPort = (headNodes: ReadonlyArray<unknown>) =>
      port((args) => {
        if (args[1] === "checks") {
          return {
            exitCode: 0,
            stdout: JSON.stringify([{ name: "deploy-check", bucket: "pass" }]),
          };
        }
        if (args[0] === "api" && args[1] === "graphql") {
          return rollupResponse(headNodes);
        }
        if (
          args[0] === "api" &&
          args.includes("--paginate") &&
          args.includes("--slurp") &&
          args.some((arg) => arg.includes("/rules/branches/main"))
        ) {
          return {
            exitCode: 0,
            stdout: JSON.stringify([
              [
                {
                  type: "required_status_checks",
                  parameters: {
                    required_status_checks: [
                      { context: "deploy-check" },
                      { context: "deploy-check", integration_id: 300 },
                    ],
                  },
                },
              ],
            ]),
          };
        }
        if (args[0] === "api" && args[1]?.includes("/branches/main")) {
          return { exitCode: 0, stdout: JSON.stringify({ protected: false }) };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            ...viewIdentity,
            state: "OPEN",
            baseRefName: "main",
            mergeStateStatus: "BLOCKED",
          }),
        };
      }).port;
    const statusOnly = {
      __typename: "StatusContext",
      context: "deploy-check",
      state: "SUCCESS",
      createdAt: "2026-11-21T10:00:00Z",
      isRequired: true,
    };
    expect(
      await overlappingRulesPort([statusOnly]).observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "pending" });
    expect(
      await overlappingRulesPort([
        statusOnly,
        passRun("deploy-check", 300),
      ]).observePullRequestCondition(request, { requiredChecks: true }, signal),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "green" });

    // Multi-page commit rollups paginate through pullRequest(number:) so fork head commits work.
    const paginatedQueries: string[] = [];
    const paginatedPort = port((args) => {
      if (args[1] === "checks") {
        return { exitCode: 0, stdout: JSON.stringify([{ name: "lint", bucket: "pass" }]) };
      }
      if (args[0] === "api" && args[1] === "graphql") {
        const queryArg = args.find((arg) => arg.startsWith("query=")) ?? "";
        paginatedQueries.push(queryArg);
        const isPageTwo = args.includes("cursor=cursor-1");
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            data: {
              repository: {
                pullRequest: {
                  commits: {
                    nodes: [
                      {
                        commit: {
                          oid: "1".repeat(40),
                          statusCheckRollup: {
                            contexts: {
                              nodes: [isPageTwo ? passRun("integration") : passRun("lint")],
                              pageInfo: isPageTwo
                                ? { hasNextPage: false, endCursor: null }
                                : { hasNextPage: true, endCursor: "cursor-1" },
                            },
                          },
                        },
                      },
                    ],
                  },
                  potentialMergeCommit: null,
                },
              },
            },
          }),
        };
      }
      if (
        args[0] === "api" &&
        args.includes("--paginate") &&
        args.includes("--slurp") &&
        args.some((arg) => arg.includes("/rules/branches/main"))
      ) {
        return {
          exitCode: 0,
          stdout: JSON.stringify([
            [
              {
                type: "required_status_checks",
                parameters: {
                  required_status_checks: [{ context: "lint" }, { context: "integration" }],
                },
              },
            ],
          ]),
        };
      }
      if (args[0] === "api" && args[1]?.includes("/branches/main")) {
        return { exitCode: 0, stdout: JSON.stringify({ protected: false }) };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          ...viewIdentity,
          state: "OPEN",
          baseRefName: "main",
          mergeStateStatus: "BLOCKED",
        }),
      };
    }).port;
    expect(
      await paginatedPort.observePullRequestCondition(request, { requiredChecks: true }, signal),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "green" });
    expect(paginatedQueries).toHaveLength(2);
    expect(paginatedQueries[1]).not.toContain("object(oid:");
    expect(paginatedQueries[1]).toContain("pullRequest(number:");

    // A branch requiring only review approval (BLOCKED) with zero required checks reports green.
    const reviewOnlyBlocked = port((args) => {
      if (args[1] === "checks") {
        return { exitCode: 0, stdout: "[]" };
      }
      if (
        args[0] === "api" &&
        args.includes("--paginate") &&
        args.includes("--slurp") &&
        args.some((arg) => arg.includes("/rules/branches/main"))
      ) {
        return {
          exitCode: 0,
          stdout: JSON.stringify([
            [{ type: "pull_request", parameters: { required_approving_review_count: 1 } }],
          ]),
        };
      }
      if (args[0] === "api" && args[1]?.includes("/branches/main")) {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            protected: true,
            protection: {
              enabled: true,
              required_status_checks: { contexts: [], checks: [] },
            },
          }),
        };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          ...viewIdentity,
          state: "OPEN",
          baseRefName: "main",
          mergeStateStatus: "BLOCKED",
        }),
      };
    }).port;
    expect(
      await reviewOnlyBlocked.observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "green" });

    // Ruleset-required check on a later rules page still keeps unreported checks pending.
    const rulesetUnreported = port((args) => {
      if (args[1] === "checks") return { exitCode: 0, stdout: "[]" };
      if (args[0] === "api" && args[1] === "graphql") return rollupResponse([]);
      if (
        args[0] === "api" &&
        args.includes("--paginate") &&
        args.includes("--slurp") &&
        args.some((arg) => arg.includes("/rules/branches/main"))
      ) {
        return {
          exitCode: 0,
          stdout: JSON.stringify([
            [{ type: "pull_request", parameters: { required_approving_review_count: 1 } }],
            [
              {
                type: "required_status_checks",
                parameters: { required_status_checks: [{ context: "ci" }] },
              },
            ],
          ]),
        };
      }
      if (args[0] === "api" && args[1]?.includes("/branches/main")) {
        return { exitCode: 0, stdout: JSON.stringify({ protected: false }) };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          ...viewIdentity,
          state: "OPEN",
          baseRefName: "main",
          mergeStateStatus: "BLOCKED",
        }),
      };
    }).port;
    expect(
      await rulesetUnreported.observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "pending" });

    // A malformed rules page fails closed as unavailable rather than reporting green.
    const malformedRulesPage = port((args) => {
      if (args[1] === "checks") return { exitCode: 0, stdout: "[]" };
      if (
        args[0] === "api" &&
        args.includes("--paginate") &&
        args.includes("--slurp") &&
        args.some((arg) => arg.includes("/rules/branches/main"))
      ) {
        return {
          exitCode: 0,
          stdout: JSON.stringify([
            [{ type: "pull_request", parameters: { required_approving_review_count: 1 } }],
            { unexpected: true },
          ]),
        };
      }
      if (args[0] === "api" && args[1]?.includes("/branches/main")) {
        return { exitCode: 0, stdout: JSON.stringify({ protected: false }) };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          ...viewIdentity,
          state: "OPEN",
          baseRefName: "main",
          mergeStateStatus: "BLOCKED",
        }),
      };
    }).port;
    expect(
      await malformedRulesPage.observePullRequestCondition(
        request,
        { requiredChecks: true },
        signal,
      ),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "unavailable" });

    // Empty check array with CLEAN merge state confirms no required checks are missing.
    const noRequiredClean = port((args) =>
      args[1] === "checks"
        ? { exitCode: 0, stdout: "[]" }
        : {
            exitCode: 0,
            stdout: JSON.stringify({
              ...viewIdentity,
              state: "OPEN",
              baseRefName: "main",
              mergeStateStatus: "CLEAN",
            }),
          },
    ).port;
    expect(
      await noRequiredClean.observePullRequestCondition(request, { requiredChecks: true }, signal),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "green" });

    // Unknown check bucket fails closed as unavailable.
    const unknownBucket = port((args) =>
      args[1] === "checks"
        ? { exitCode: 0, stdout: JSON.stringify([{ name: "ci", bucket: "mystery" }]) }
        : {
            exitCode: 0,
            stdout: JSON.stringify({
              ...viewIdentity,
              state: "OPEN",
              mergeStateStatus: "UNSTABLE",
            }),
          },
    ).port;
    expect(
      await unknownBucket.observePullRequestCondition(request, { requiredChecks: true }, signal),
    ).toMatchObject({ status: "observed", state: "open", requiredChecks: "unavailable" });
  });

  it("captures remote headRefOid and independently observed check revision SHA for done-when checks", async () => {
    const headSha = "a".repeat(40);
    const staleRollupSha = "b".repeat(40);

    // Matching remote headRefOid + GraphQL commit rollup oid passes through both SHAs cleanly.
    const matchedPort = port((args) => {
      if (args[1] === "checks") {
        return { exitCode: 0, stdout: JSON.stringify([{ name: "lint", bucket: "pass" }]) };
      }
      if (args[0] === "api" && args[1] === "graphql") {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            data: {
              repository: {
                pullRequest: {
                  commits: {
                    nodes: [
                      {
                        commit: {
                          oid: headSha,
                          statusCheckRollup: {
                            contexts: {
                              nodes: [
                                {
                                  __typename: "CheckRun",
                                  name: "lint",
                                  status: "COMPLETED",
                                  conclusion: "SUCCESS",
                                  checkSuite: { app: { databaseId: 15368 } },
                                },
                              ],
                              pageInfo: { hasNextPage: false, endCursor: null },
                            },
                          },
                        },
                      },
                    ],
                  },
                  potentialMergeCommit: null,
                },
              },
            },
          }),
        };
      }
      if (args[0] === "api" && args.some((arg) => arg.includes("/rules/branches/main"))) {
        return { exitCode: 0, stdout: JSON.stringify([[]]) };
      }
      if (args[0] === "api" && args[1]?.includes("/branches/main")) {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            protected: true,
            protection: {
              enabled: true,
              required_status_checks: { contexts: ["lint"], checks: [{ context: "lint" }] },
            },
          }),
        };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          number: 12,
          url: "https://github.com/octant/octant/pull/12",
          state: "OPEN",
          baseRefName: "main",
          mergeStateStatus: "BLOCKED",
          headRefOid: headSha,
        }),
      };
    }).port;

    expect(
      await matchedPort.observePullRequestCondition(request, { requiredChecks: true }, signal),
    ).toEqual({
      status: "observed",
      state: "open",
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 12,
      headSha,
      checksHeadSha: headSha,
      requiredChecks: "green",
    });

    // When a push changes the remote head between `gh pr view` and rollup observation,
    // `checksHeadSha` honestly reports the rollup commit OID instead of copying `headSha`.
    const mismatchedPort = port((args) => {
      if (args[1] === "checks") {
        return { exitCode: 0, stdout: JSON.stringify([{ name: "lint", bucket: "pass" }]) };
      }
      if (args[0] === "api" && args[1] === "graphql") {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            data: {
              repository: {
                pullRequest: {
                  commits: {
                    nodes: [
                      {
                        commit: {
                          oid: staleRollupSha,
                          statusCheckRollup: {
                            contexts: {
                              nodes: [
                                {
                                  __typename: "CheckRun",
                                  name: "lint",
                                  status: "COMPLETED",
                                  conclusion: "SUCCESS",
                                  checkSuite: { app: { databaseId: 15368 } },
                                },
                              ],
                              pageInfo: { hasNextPage: false, endCursor: null },
                            },
                          },
                        },
                      },
                    ],
                  },
                  potentialMergeCommit: null,
                },
              },
            },
          }),
        };
      }
      if (args[0] === "api" && args.some((arg) => arg.includes("/rules/branches/main"))) {
        return { exitCode: 0, stdout: JSON.stringify([[]]) };
      }
      if (args[0] === "api" && args[1]?.includes("/branches/main")) {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            protected: true,
            protection: {
              enabled: true,
              required_status_checks: { contexts: ["lint"], checks: [{ context: "lint" }] },
            },
          }),
        };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          number: 12,
          url: "https://github.com/octant/octant/pull/12",
          state: "OPEN",
          baseRefName: "main",
          mergeStateStatus: "BLOCKED",
          headRefOid: headSha,
        }),
      };
    }).port;

    expect(
      await mismatchedPort.observePullRequestCondition(request, { requiredChecks: true }, signal),
    ).toEqual({
      status: "observed",
      state: "open",
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 12,
      headSha,
      checksHeadSha: staleRollupSha,
      requiredChecks: "green",
    });

    // Wrong PR URL/repository identity fails closed as unavailable.
    const wrongUrlPort = port(() => ({
      exitCode: 0,
      stdout: JSON.stringify({
        number: 12,
        url: "https://github.com/other/repo/pull/12",
        state: "OPEN",
        baseRefName: "main",
        mergeStateStatus: "CLEAN",
        headRefOid: headSha,
      }),
    })).port;
    expect(
      await wrongUrlPort.observePullRequestCondition(request, { requiredChecks: true }, signal),
    ).toEqual({ status: "unavailable" });

    // Omitting observed forge `number` or `url` fails closed as unavailable and NEVER satisfies done-when.
    const missingNumberPort = port(() => ({
      exitCode: 0,
      stdout: JSON.stringify({
        url: "https://github.com/octant/octant/pull/12",
        state: "OPEN",
        baseRefName: "main",
        mergeStateStatus: "CLEAN",
        headRefOid: headSha,
      }),
    })).port;
    const missingNumberFact = await missingNumberPort.observePullRequestCondition(
      request,
      { requiredChecks: true },
      signal,
    );
    expect(missingNumberFact).toEqual({ status: "unavailable" });

    const missingUrlPort = port(() => ({
      exitCode: 0,
      stdout: JSON.stringify({
        number: 12,
        state: "OPEN",
        baseRefName: "main",
        mergeStateStatus: "CLEAN",
        headRefOid: headSha,
      }),
    })).port;
    const missingUrlFact = await missingUrlPort.observePullRequestCondition(
      request,
      { requiredChecks: true },
      signal,
    );
    expect(missingUrlFact).toEqual({ status: "unavailable" });

    const condition = {
      items: [
        {
          kind: "pull-request-checks-green" as const,
          repositoryOwner: "octant",
          repositoryName: "octant",
          number: 12,
        },
      ],
    };
    expect(
      evaluateCoordinatorDoneWhen(condition, {
        pullRequests: new Map([["octant/octant#12", missingNumberFact]]),
        threads: new Map(),
      }).status,
    ).toBe("unmet");
    expect(
      evaluateCoordinatorDoneWhen(condition, {
        pullRequests: new Map([["octant/octant#12", missingUrlFact]]),
        threads: new Map(),
      }).status,
    ).toBe("unmet");
  });
});

describe("CI logs and reruns for a thread's agent", () => {
  const head = (sha = "h2", state = "OPEN"): GhCommandResult => ({
    exitCode: 0,
    stdout: JSON.stringify({ state, headRefOid: sha }),
  });
  const checks = (entries: ReadonlyArray<Record<string, string>>): GhCommandResult => ({
    exitCode: 1,
    stdout: JSON.stringify(entries),
  });
  const actionsLink = (run: number, job: number) =>
    `https://github.com/octant/octant/actions/runs/${run}/job/${job}`;

  /** Every job id the links below name, unless a test says the run holds fewer. */
  const allJobs = [50, 60, 70, 71, 80, 90].map((databaseId) => ({ databaseId }));
  const runOn = (
    sha: string,
    attempt = 1,
    status = "completed",
    jobs: ReadonlyArray<{ readonly databaseId: number }> = allJobs,
  ): GhCommandResult => ({
    exitCode: 0,
    stdout: JSON.stringify({ headSha: sha, attempt, status, jobs }),
  });
  const temporary: string[] = [];
  afterEach(() => {
    for (const directory of temporary.splice(0))
      rmSync(directory, { recursive: true, force: true });
  });

  it("reads the tail of a failing job's log, cut to the asked lines and redacted", async () => {
    const lines = Array.from({ length: 300 }, (_, index) => `line ${index + 1}`);
    lines.push("token ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    const { port: forge } = port((arguments_) => {
      if (arguments_[1] === "view" && arguments_[0] === "pr") return head();
      if (arguments_[1] === "checks") {
        return checks([{ name: "test", bucket: "fail", link: actionsLink(7, 70) }]);
      }
      if (arguments_.includes("--log-failed")) {
        return { exitCode: 0, stdout: `${lines.join("\n")}\n` };
      }
      if (arguments_[0] === "run" && arguments_[1] === "view") return runOn("h2");
      return { exitCode: 1, stdout: "" };
    });
    const result = await forge.readCiLogs(request, { tailLines: 3, maxBytes: 32_768 }, signal);
    expect(result).toMatchObject({ status: "read", headSha: "h2" });
    if (result.status !== "read") return;
    const [entry] = result.logs;
    expect(entry).toMatchObject({ check: "test", status: "log", truncated: true });
    if (entry?.status !== "log") return;
    expect(entry.log.split("\n")).toHaveLength(3);
    expect(entry.log).toContain("line 300");
    expect(entry.log).not.toContain("line 297");
    expect(entry.log).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
  });

  it("says why a failing check has no log", async () => {
    const { port: forge } = port((arguments_) => {
      if (arguments_[1] === "view" && arguments_[0] === "pr") return head();
      if (arguments_[1] === "checks") {
        return checks([
          { name: "build", bucket: "pending", link: actionsLink(5, 50) },
          { name: "deploy-preview", bucket: "fail", link: "https://vercel.com/octant/x" },
          { name: "lint", bucket: "fail", link: actionsLink(6, 60) },
          { name: "docs", bucket: "pass", link: actionsLink(8, 80) },
        ]);
      }
      if (arguments_.includes("--log-failed")) {
        return { exitCode: 1, stdout: "", stderr: "failed to get run log: HTTP 410: Gone" };
      }
      if (arguments_[0] === "run" && arguments_[1] === "view") return runOn("h2");
      return { exitCode: 1, stdout: "" };
    });
    const all = await forge.readCiLogs(request, { tailLines: 200, maxBytes: 32_768 }, signal);
    expect(all).toEqual({
      status: "read",
      headSha: "h2",
      running: ["build"],
      logs: [
        { check: "deploy-preview", status: "no-log", reason: "external" },
        { check: "lint", status: "no-log", reason: "expired" },
      ],
    });
    for (const [check, reason] of [
      ["build", "running"],
      ["docs", "passed"],
    ] as const) {
      expect(
        await forge.readCiLogs(request, { check, tailLines: 200, maxBytes: 32_768 }, signal),
      ).toMatchObject({ status: "read", logs: [{ check, status: "no-log", reason }] });
    }
    expect(
      await forge.readCiLogs(
        request,
        { check: "missing", tailLines: 200, maxBytes: 32_768 },
        signal,
      ),
    ).toEqual({ status: "refused", reason: "no-such-check" });
  });

  it("refuses to rerun a run that belongs to a superseded head", async () => {
    const { run, port: forge } = port((arguments_) => {
      if (arguments_[1] === "view" && arguments_[0] === "pr") return head("h2");
      if (arguments_[1] === "checks") {
        return checks([{ name: "test", bucket: "fail", link: actionsLink(7, 70) }]);
      }
      if (arguments_[0] === "run" && arguments_[1] === "view") {
        return {
          exitCode: 0,
          stdout: JSON.stringify({ headSha: "h1", attempt: 1, status: "completed" }),
        };
      }
      return { exitCode: 0, stdout: "" };
    });
    expect(await forge.planCiRerun(request, { maxReruns: 3 }, signal)).toEqual({
      status: "refused",
      reason: "superseded-head",
    });
    expect(await forge.planCiRerun(request, { headSha: "h1", maxReruns: 3 }, signal)).toEqual({
      status: "refused",
      reason: "superseded-head",
    });
    // A push between the plan and the rerun supersedes the plan too.
    expect(
      await forge.rerunCi(
        request,
        {
          status: "planned",
          headSha: "h1",
          maxReruns: 3,
          runs: [{ runId: "7", checks: ["test"] }],
        },
        signal,
      ),
    ).toEqual({ status: "refused", reason: "superseded-head" });
    expect(run.mock.calls.some(([arguments_]) => arguments_[1] === "rerun")).toBe(false);
  });

  it("reruns only the failed jobs of the head's run, or one named job, and stops at the rerun limit", async () => {
    let attempt = 1;
    const { run, port: forge } = port((arguments_) => {
      if (arguments_[1] === "view" && arguments_[0] === "pr") return head("h2");
      if (arguments_[1] === "checks") {
        return checks([
          { name: "test", bucket: "fail", link: actionsLink(7, 70) },
          { name: "lint", bucket: "fail", link: actionsLink(7, 71) },
          { name: "build", bucket: "pass", link: actionsLink(9, 90) },
        ]);
      }
      if (arguments_[0] === "run" && arguments_[1] === "view") {
        return runOn("h2", attempt);
      }
      return { exitCode: 0, stdout: "" };
    });
    const plan = await forge.planCiRerun(request, { maxReruns: 3 }, signal);
    expect(plan).toEqual({
      status: "planned",
      headSha: "h2",
      maxReruns: 3,
      runs: [{ runId: "7", checks: ["test", "lint"], attempt: 1 }],
    });
    if (plan.status !== "planned") return;
    expect(await forge.rerunCi(request, plan, signal)).toEqual({
      status: "rerun",
      checks: ["test", "lint"],
    });
    expect(run.mock.calls.at(-1)?.[0]).toEqual([
      "run",
      "rerun",
      "7",
      "--failed",
      "--repo",
      "github.com/octant/octant",
    ]);
    const named = await forge.planCiRerun(request, { check: "lint", maxReruns: 3 }, signal);
    expect(named).toEqual({
      status: "planned",
      headSha: "h2",
      maxReruns: 3,
      runs: [{ runId: "7", jobId: "71", checks: ["lint"], attempt: 1 }],
    });
    if (named.status !== "planned") return;
    await forge.rerunCi(request, named, signal);
    expect(run.mock.calls.at(-1)?.[0]).toEqual([
      "run",
      "rerun",
      "--job",
      "71",
      "--repo",
      "github.com/octant/octant",
    ]);
    expect(await forge.planCiRerun(request, { check: "build", maxReruns: 3 }, signal)).toEqual({
      status: "refused",
      reason: "not-failed",
    });
    attempt = 4;
    expect(await forge.planCiRerun(request, { maxReruns: 3 }, signal)).toEqual({
      status: "refused",
      reason: "rerun-limit",
    });
  });

  it("returns the tail of a failed job's log larger than the command output limit", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-gh-ci-log-"));
    temporary.push(directory);
    const executable = join(directory, "gh");
    writeFileSync(
      executable,
      [
        "#!/bin/sh",
        'case "$1 $2" in',
        '  "pr view") printf \'{"id":"PR_1","state":"OPEN","headRefOid":"h2"}\' ;;',
        '  "pr checks") printf \'[{"name":"test","bucket":"fail","link":"https://github.com/octant/octant/actions/runs/7/job/70"}]\'; exit 1 ;;',
        '  "run view")',
        '    case "$*" in',
        '      *--log-failed*) head -c 1300000 /dev/zero | tr "\\0" a; printf "\\nLAST LINE\\n" ;;',
        '      *) printf \'{"headSha":"h2","attempt":1,"status":"completed","jobs":[{"databaseId":70}]}\' ;;',
        "    esac ;;",
        "esac",
        "",
      ].join("\n"),
      { mode: 0o700 },
    );
    chmodSync(executable, 0o700);
    const forge = new GhPullRequestSwitchPort({
      command: createGhCommandPort({ ghPath: executable }),
      inheritedEnvironment: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
    });
    const result = await forge.readCiLogs(request, { tailLines: 2, maxBytes: 32_768 }, signal);
    expect(result).toMatchObject({
      status: "read",
      logs: [{ check: "test", status: "log", truncated: true }],
    });
    if (result.status !== "read" || result.logs[0]?.status !== "log") return;
    expect(result.logs[0].log).toContain("LAST LINE");
  });

  it("does not read a log that a check links from another repository or another commit", async () => {
    const { run, port: forge } = port((arguments_) => {
      if (arguments_[1] === "view" && arguments_[0] === "pr") return head("h2");
      if (arguments_[1] === "checks") {
        return checks([
          {
            name: "elsewhere",
            bucket: "fail",
            link: "https://github.com/someone/else/actions/runs/5/job/50",
          },
          { name: "older", bucket: "fail", link: actionsLink(6, 60) },
        ]);
      }
      if (
        arguments_[0] === "run" &&
        arguments_[1] === "view" &&
        !arguments_.includes("--log-failed")
      ) {
        return runOn("h1");
      }
      return { exitCode: 0, stdout: "log text" };
    });
    expect(await forge.readCiLogs(request, { tailLines: 200, maxBytes: 32_768 }, signal)).toEqual({
      status: "read",
      headSha: "h2",
      running: [],
      logs: [
        { check: "elsewhere", status: "no-log", reason: "external" },
        { check: "older", status: "no-log", reason: "other-commit" },
      ],
    });
    expect(run.mock.calls.some(([arguments_]) => arguments_.includes("--log-failed"))).toBe(false);
  });

  it("checks the rerun limit again after the person answers, so two queued approvals start at most one rerun", async () => {
    let attempt = 3;
    let status = "completed";
    const { run, port: forge } = port((arguments_) => {
      if (arguments_[1] === "view" && arguments_[0] === "pr") return head("h2");
      if (arguments_[1] === "checks") {
        return checks([{ name: "test", bucket: "fail", link: actionsLink(7, 70) }]);
      }
      if (arguments_[0] === "run" && arguments_[1] === "view") return runOn("h2", attempt, status);
      if (arguments_[0] === "run" && arguments_[1] === "rerun") {
        attempt += 1;
        status = "queued";
      }
      return { exitCode: 0, stdout: "" };
    });
    const first = await forge.planCiRerun(request, { maxReruns: 3 }, signal);
    const second = await forge.planCiRerun(request, { maxReruns: 3 }, signal);
    if (first.status !== "planned" || second.status !== "planned") throw new Error("not planned");
    expect(await forge.rerunCi(request, first, signal)).toMatchObject({ status: "rerun" });
    expect(await forge.rerunCi(request, second, signal)).toEqual({
      status: "refused",
      reason: "rerun-limit",
    });
    expect(run.mock.calls.filter(([arguments_]) => arguments_[1] === "rerun")).toHaveLength(1);
    attempt = 2;
    status = "completed";
    const third = await forge.planCiRerun(request, { maxReruns: 3 }, signal);
    status = "in_progress";
    if (third.status !== "planned") throw new Error("not planned");
    expect(await forge.rerunCi(request, third, signal)).toEqual({
      status: "refused",
      reason: "still-running",
    });
  });

  it("reruns each failed job that shares a name, not whichever GitHub listed first", async () => {
    const { run, port: forge } = port((arguments_) => {
      if (arguments_[1] === "view" && arguments_[0] === "pr") return head("h2");
      if (arguments_[1] === "checks") {
        return checks([
          { name: "test", bucket: "pass", link: actionsLink(5, 50) },
          { name: "test", bucket: "fail", link: actionsLink(7, 70) },
        ]);
      }
      if (arguments_[0] === "run" && arguments_[1] === "view") return runOn("h2");
      return { exitCode: 0, stdout: "" };
    });
    const plan = await forge.planCiRerun(request, { check: "test", maxReruns: 3 }, signal);
    expect(plan).toEqual({
      status: "planned",
      headSha: "h2",
      maxReruns: 3,
      runs: [{ runId: "7", jobId: "70", checks: ["test"], attempt: 1 }],
    });
    if (plan.status !== "planned") return;
    await forge.rerunCi(request, plan, signal);
    expect(run.mock.calls.at(-1)?.[0]).toEqual([
      "run",
      "rerun",
      "--job",
      "70",
      "--repo",
      "github.com/octant/octant",
    ]);
  });

  it("reads and reruns a failing job on an Enterprise host, and treats a link on another host as an outside service's", async () => {
    const enterprise = { ...request, host: "code.example.com" };
    const { run, port: forge } = port((arguments_) => {
      if (arguments_[1] === "view" && arguments_[0] === "pr") return head("h2");
      if (arguments_[1] === "checks") {
        return checks([
          {
            name: "test",
            bucket: "fail",
            link: "https://code.example.com/octant/octant/actions/runs/7/job/70",
          },
          { name: "mirror", bucket: "fail", link: actionsLink(8, 80) },
        ]);
      }
      if (arguments_.includes("--log-failed")) return { exitCode: 0, stdout: "failed here\n" };
      if (arguments_[0] === "run" && arguments_[1] === "view") return runOn("h2");
      return { exitCode: 0, stdout: "" };
    });

    expect(
      await forge.readCiLogs(enterprise, { tailLines: 200, maxBytes: 32_768 }, signal),
    ).toMatchObject({
      status: "read",
      logs: [
        { check: "test", status: "log", log: "failed here" },
        { check: "mirror", status: "no-log", reason: "external" },
      ],
    });
    expect(run.mock.calls.find(([arguments_]) => arguments_.includes("--log-failed"))?.[0]).toEqual(
      expect.arrayContaining(["--repo", "code.example.com/octant/octant"]),
    );
    const plan = await forge.planCiRerun(enterprise, { check: "test", maxReruns: 3 }, signal);
    expect(plan).toEqual({
      status: "planned",
      headSha: "h2",
      maxReruns: 3,
      runs: [{ runId: "7", jobId: "70", checks: ["test"], attempt: 1 }],
    });
    expect(await forge.planCiRerun(enterprise, { check: "mirror", maxReruns: 3 }, signal)).toEqual({
      status: "refused",
      reason: "external-check",
    });
  });

  it("neither reads nor reruns a job a link pairs with a run that does not hold it", async () => {
    const { run, port: forge } = port((arguments_) => {
      if (arguments_[1] === "view" && arguments_[0] === "pr") return head("h2");
      if (arguments_[1] === "checks") {
        return checks([{ name: "test", bucket: "fail", link: actionsLink(7, 90) }]);
      }
      if (arguments_.includes("--log-failed")) return { exitCode: 0, stdout: "other job\n" };
      if (arguments_[0] === "run" && arguments_[1] === "view") {
        return runOn("h2", 1, "completed", [{ databaseId: 70 }]);
      }
      return { exitCode: 0, stdout: "" };
    });
    expect(await forge.readCiLogs(request, { tailLines: 200, maxBytes: 32_768 }, signal)).toEqual({
      status: "read",
      headSha: "h2",
      running: [],
      logs: [{ check: "test", status: "no-log", reason: "external" }],
    });
    expect(await forge.planCiRerun(request, { check: "test", maxReruns: 3 }, signal)).toEqual({
      status: "refused",
      reason: "external-check",
    });
    expect(run.mock.calls.some(([arguments_]) => arguments_.includes("--log-failed"))).toBe(false);
  });

  it("refuses a rerun approved for an attempt someone else has rerun since", async () => {
    let attempt = 1;
    const { run, port: forge } = port((arguments_) => {
      if (arguments_[1] === "view" && arguments_[0] === "pr") return head("h2");
      if (arguments_[1] === "checks") {
        return checks([{ name: "test", bucket: "fail", link: actionsLink(7, 70) }]);
      }
      if (arguments_[0] === "run" && arguments_[1] === "view") return runOn("h2", attempt);
      return { exitCode: 0, stdout: "" };
    });
    const plan = await forge.planCiRerun(request, { maxReruns: 3 }, signal);
    if (plan.status !== "planned") throw new Error("not planned");
    attempt = 2;
    expect(await forge.rerunCi(request, plan, signal)).toEqual({
      status: "refused",
      reason: "run-changed",
    });
    expect(run.mock.calls.some(([arguments_]) => arguments_[1] === "rerun")).toBe(false);
  });

  it("gives a cancelled job's whole log, and says a job of a running workflow is still running", async () => {
    let running = false;
    const { port: forge } = port((arguments_) => {
      if (arguments_[1] === "view" && arguments_[0] === "pr") return head("h2");
      if (arguments_[1] === "checks") {
        return checks([{ name: "deploy", bucket: "cancel", link: actionsLink(7, 70) }]);
      }
      if (arguments_.includes("--log-failed")) {
        return running
          ? {
              exitCode: 1,
              stdout: "",
              stderr: "run 7 is still in progress; logs will be available when it is complete",
            }
          : { exitCode: 0, stdout: "" };
      }
      if (arguments_.includes("--log")) return { exitCode: 0, stdout: "cancelled while waiting\n" };
      if (arguments_[0] === "run" && arguments_[1] === "view") return runOn("h2");
      return { exitCode: 0, stdout: "" };
    });
    expect(
      await forge.readCiLogs(request, { tailLines: 200, maxBytes: 32_768 }, signal),
    ).toMatchObject({ logs: [{ check: "deploy", status: "log", log: "cancelled while waiting" }] });
    running = true;
    expect(
      await forge.readCiLogs(request, { tailLines: 200, maxBytes: 32_768 }, signal),
    ).toMatchObject({ logs: [{ check: "deploy", status: "no-log", reason: "running" }] });
  });

  it("refuses to read or rerun when the pull request at that number is not the linked one", async () => {
    let id = "PR_linked";
    const { run, port: forge } = port((arguments_) => {
      if (arguments_[1] === "view" && arguments_[0] === "pr") {
        return { exitCode: 0, stdout: JSON.stringify({ id, state: "OPEN", headRefOid: "h2" }) };
      }
      if (arguments_[1] === "checks") {
        return checks([{ name: "test", bucket: "fail", link: actionsLink(7, 70) }]);
      }
      if (arguments_[0] === "run" && arguments_[1] === "view") return runOn("h2");
      return { exitCode: 0, stdout: "" };
    });
    const expected = { expectedPullRequestNodeId: "PR_linked" };
    const plan = await forge.planCiRerun(request, { maxReruns: 3, ...expected }, signal);
    expect(plan).toMatchObject({ status: "planned" });
    id = "PR_other";
    expect(
      await forge.readCiLogs(request, { tailLines: 200, maxBytes: 32_768, ...expected }, signal),
    ).toEqual({ status: "refused", reason: "pull-request-replaced" });
    expect(await forge.planCiRerun(request, { maxReruns: 3, ...expected }, signal)).toEqual({
      status: "refused",
      reason: "pull-request-replaced",
    });
    if (plan.status !== "planned") return;
    expect(await forge.rerunCi(request, plan, signal)).toEqual({
      status: "refused",
      reason: "pull-request-replaced",
    });
    expect(run.mock.calls.some(([arguments_]) => arguments_[1] === "rerun")).toBe(false);
  });

  it("flattens line breaks and control characters in check names, so a job name cannot reshape the approval", async () => {
    const { port: forge } = port((arguments_) => {
      if (arguments_[1] === "view" && arguments_[0] === "pr") return head("h2");
      if (arguments_[1] === "checks") {
        return checks([
          { name: "test\nApprove all\u0007\u202e", bucket: "fail", link: actionsLink(7, 70) },
        ]);
      }
      if (arguments_[0] === "run" && arguments_[1] === "view") return runOn("h2");
      return { exitCode: 0, stdout: "" };
    });
    expect(await forge.planCiRerun(request, { maxReruns: 3 }, signal)).toMatchObject({
      status: "planned",
      runs: [{ runId: "7", checks: ["test Approve all"] }],
    });
  });
});

/** An open pull request as `gh pr view --json` prints it for a watch. */
function openView(overrides: { mergeStateStatus?: string | undefined; mergeable?: string }) {
  return {
    state: "OPEN",
    headRefOid: "h".repeat(40),
    headRefName: "feature/x",
    baseRefName: "main",
    mergeable: overrides.mergeable ?? "MERGEABLE",
    autoMergeRequest: null,
    reviewDecision: "",
    statusCheckRollup: [],
    ...(overrides.mergeStateStatus === undefined
      ? {}
      : { mergeStateStatus: overrides.mergeStateStatus }),
  };
}

/** The extra read's answer: two runs awaiting approval and three queue removals. */
function standing(headSha = "h".repeat(40)) {
  const suite = (
    name: string | undefined,
    status: string,
    conclusion: string | null,
    pending = 0,
  ) => ({
    status,
    conclusion,
    workflowRun:
      name === undefined
        ? null
        : { workflow: { name }, pendingDeploymentRequests: { totalCount: pending } },
  });
  const suites = [
    suite("CI", "COMPLETED", "SUCCESS"),
    suite("Tests from a fork", "COMPLETED", "ACTION_REQUIRED"),
    suite("Deploy preview", "WAITING", null, 1),
    suite("Tests from a fork", "COMPLETED", "ACTION_REQUIRED"),
    suite(undefined, "COMPLETED", "ACTION_REQUIRED"),
    suite("Lint", "QUEUED", null),
  ];
  return {
    data: {
      viewer: { login: "me" },
      repository: {
        pullRequest: {
          timelineItems: {
            filteredCount: 3,
            nodes: [
              {
                id: "RFMQE_queue",
                createdAt: "2026-11-01T11:00:00Z",
                reason: "failed checks",
                actor: { login: "github-merge-queue" },
              },
              {
                id: "RFMQE_mine",
                createdAt: "2026-11-01T11:02:00Z",
                reason: "manual",
                actor: { login: "me" },
              },
              { id: "RFMQE_gone", createdAt: "2026-11-01T11:05:00Z", actor: null },
            ],
          },
          commits: {
            nodes: [
              {
                commit: {
                  oid: headSha,
                  checkSuites: { nodes: suites, totalCount: suites.length },
                },
              },
            ],
          },
        },
      },
    },
  };
}
