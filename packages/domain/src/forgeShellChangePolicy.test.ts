import { describe, expect, it } from "vitest";
import {
  forgeConnectorToolChanges,
  forgeShellChanges,
  forgeShellHardLine,
} from "./forgeShellChangePolicy";

const threads = { ownBranch: "feature/mine", otherThreadBranches: ["feature/theirs"] };
const lineOf = (command: string) => forgeShellHardLine(forgeShellChanges(command), threads);

describe("forge changes a shell command makes", () => {
  it("reads pushes, merges, and pull-request changes, and nothing else", () => {
    expect(forgeShellChanges("git status && git log --oneline")).toEqual([]);
    expect(forgeShellChanges("gh pr view 12 && gh pr list")).toEqual([]);
    expect(forgeShellChanges("echo 'git push --force' > notes.txt")).toEqual([]);
    expect(forgeShellChanges("git push origin feature/x # then main")).toMatchObject([
      { kind: "push", branches: ["feature/x"] },
    ]);
    expect(forgeShellChanges("# git push --force\nbun test")).toEqual([]);
    expect(forgeShellChanges("git push")).toMatchObject([
      { kind: "push", branches: [], force: "none" },
    ]);
    expect(forgeShellChanges("git -C ../app push origin HEAD:refs/heads/feature/x")).toMatchObject([
      { kind: "push", branches: ["feature/x"] },
    ]);
    expect(forgeShellChanges("gh pr create --fill")).toMatchObject([{ kind: "pull-request" }]);
    expect(forgeShellChanges("gh -R o/r pr merge 7 --squash --auto")).toMatchObject([
      { kind: "merge" },
    ]);
    expect(forgeShellChanges("gh api -X PUT repos/o/r/pulls/7/merge")).toMatchObject([
      { kind: "merge" },
    ]);
    expect(forgeShellChanges("gh api repos/o/r/pulls/7")).toEqual([]);
    expect(forgeShellChanges("gh api repos/o/r/pulls -f title=x -f head=y")).toMatchObject([
      { kind: "pull-request" },
    ]);
    expect(
      forgeShellChanges(
        `gh api graphql -f query='mutation { mergePullRequest(input: {}) { clientMutationId } }'`,
      ),
    ).toMatchObject([{ kind: "merge" }]);
  });

  it("gh pr update-branch is a pull-request change", () => {
    expect(forgeShellChanges("gh pr update-branch 12 --rebase")).toMatchObject([
      { kind: "pull-request" },
    ]);
  });

  it("gh pr revert is a pull-request change", () => {
    expect(forgeShellChanges("gh pr revert 12")).toMatchObject([{ kind: "pull-request" }]);
  });

  it("a GraphQL enqueuePullRequest is a merge", () => {
    const command = `gh api graphql -f query='mutation { enqueuePullRequest(input: {pullRequestId: "x"}) { clientMutationId } }'`;
    expect(forgeShellChanges(command)).toMatchObject([{ kind: "merge" }]);
    expect(lineOf(command)).toBe("merge-not-asked");
  });

  it("a GraphQL updatePullRequestBranch is a pull-request change", () => {
    expect(
      forgeShellChanges(
        `gh api graphql -f query='mutation { updatePullRequestBranch(input: {pullRequestId: "x"}) { clientMutationId } }'`,
      ),
    ).toMatchObject([{ kind: "pull-request" }]);
  });

  it("reads every other GraphQL pull-request mutation as a pull-request change", () => {
    for (const mutation of [
      "revertPullRequest",
      "markPullRequestReadyForReview",
      "convertPullRequestToDraft",
      "requestReviews",
      "requestReviewsByLogin",
      "rerequestReviews",
      "disablePullRequestAutoMerge",
      "dequeuePullRequest",
      "archivePullRequest",
      "unarchivePullRequest",
      "resolveReviewThread",
      "unresolveReviewThread",
      "submitPullRequestReview",
      "deletePullRequestReview",
      "deletePullRequestReviewComment",
      "dismissPullRequestReview",
      "updatePullRequestReview",
      "updatePullRequestReviewComment",
      "addPullRequestReviewThread",
    ]) {
      const command = `gh api graphql -f query='mutation { ${mutation}(input: {}) { clientMutationId } }'`;
      expect(forgeShellChanges(command), mutation).toMatchObject([{ kind: "pull-request" }]);
    }
  });

  it("does not read a GraphQL query that only reads pull requests as a change", () => {
    for (const query of [
      'query { repository(owner: "o", name: "r") { pullRequest(number: 7) { mergeable mergeStateStatus viewerCanUpdateBranch reviewDecision } } }',
      'query { repository(owner: "o", name: "r") { pullRequests(first: 5) { nodes { reviewRequests(first: 5) { totalCount } reviewThreads(first: 5) { nodes { isResolved } } } } } }',
      'query { repository(owner: "o", name: "r") { object(expression: "main") { ... on Commit { associatedPullRequests(first: 1) { nodes { autoMergeRequest { enabledAt } } } } } } }',
    ]) {
      expect(forgeShellChanges(`gh api graphql -f query='${query}'`), query).toEqual([]);
    }
  });

  it("finds a push hidden inside a nested shell or after a separator", () => {
    expect(forgeShellChanges(`bash -c "git push --force origin main"`)).toMatchObject([
      { kind: "push", force: "plain", branches: ["main"] },
    ]);
    expect(forgeShellChanges("bun test; FOO=1 git push -fu origin feature/mine")).toMatchObject([
      { kind: "push", force: "plain" },
    ]);
  });

  it("reads a push or merge behind a shell flag cluster, a compound command, or a wrapper", () => {
    for (const command of [
      "bash -lc 'git push -f origin main'",
      "sh -ec 'git push -f origin main'",
      "if true; then git push -f origin main; fi",
      "for b in a; do git push -f origin main; done",
      "{ git push -f origin main; }",
      "timeout 60 git push -f origin main",
      "xargs -n 1 git push -f",
      "\\git push -f origin main",
    ]) {
      expect(lineOf(command), command).toBe("force-push-not-asked");
    }
    expect(lineOf("! gh pr merge 5")).toBe("merge-not-asked");
  });

  it("does not mistake an option value, a read of the merge state, or a message for a forge change", () => {
    expect(forgeShellChanges("git push -ofoo origin feature/mine")).toMatchObject([
      { kind: "push", force: "none", deletes: false },
    ]);
    expect(forgeShellChanges("gh api repos/o/r/pulls/1/merge")).toEqual([]);
    expect(
      forgeShellChanges(
        "git commit -F - <<'EOF'\nDo not run gh pr merge 5\ngit push -f\nEOF\nbun test",
      ),
    ).toEqual([]);
    expect(
      forgeShellChanges("cat <<EOF > notes\ngh pr merge 1\nEOF\ngit push origin feature/mine"),
    ).toMatchObject([{ kind: "push", branches: ["feature/mine"] }]);
  });

  it("gh's own read commands and built-in aliases change nothing", () => {
    for (const command of [
      "gh auth status",
      "gh repo view o/r --json name",
      "gh issue list",
      "gh run watch 9",
      "gh cs list",
      "gh rs list",
      "gh at verify x",
      "gh agents list",
      "gh skills list",
      "gh ext list",
      "gh search prs --author @me",
      "gh status",
      "gh help pr",
      "gh environment",
      "gh completion -s zsh",
      "gh --version",
      "gh",
      "gh pr co 12",
      "gh co 12",
      "gh pr ls",
      "gh pr checks 12 --required",
      "gh pr -R o/r view 12",
      "gh pr help merge",
      'gh alias set m "pr merge"',
      "gh alias import aliases.yml",
    ]) {
      expect(forgeShellChanges(command), command).toEqual([]);
    }
    expect(forgeShellChanges("gh pr new --fill")).toMatchObject([{ kind: "pull-request" }]);
  });

  it("reads a gh word that is not one of gh's own commands as an unreadable merge", () => {
    for (const command of [
      "gh m 12",
      'gh alias set m "pr merge" && gh m 12',
      "gh pr m 12",
      "gh stack merge",
      "gh extension exec stack merge",
      "gh ext exec stack merge",
      "gh -R o/r shipit",
    ]) {
      expect(forgeShellChanges(command), command).toEqual([{ kind: "merge", unreadable: true }]);
    }
    // gh ships `co` as its one default alias, so `gh co` reads as `pr checkout`
    // only while nothing redefines it; redefining it is read as the merge it
    // could become.
    for (const command of [
      'gh alias set --clobber co "pr merge"',
      'gh alias set co "pr merge"',
      "gh alias import --clobber aliases.yml",
      'gh alias set --clobber co "pr merge" && gh co 12',
    ]) {
      expect(forgeShellChanges(command), command).toEqual([{ kind: "merge", unreadable: true }]);
    }
    // A repository flag after `pr` does not hide the merge behind it.
    expect(forgeShellChanges("gh pr -R o/r merge 12")).toEqual([
      { kind: "merge", unreadable: false },
    ]);
  });

  it("marks a push whose target hides behind an expansion as unreadable", () => {
    expect(forgeShellChanges('git push origin "$BRANCH"')).toMatchObject([
      { kind: "push", unreadable: true },
    ]);
  });
});

describe("hard lines on a shell command nothing else reviews", () => {
  it("lets ordinary pushes and pull-request changes through", () => {
    expect(lineOf("git push")).toBeUndefined();
    expect(lineOf("git push -u origin feature/mine")).toBeUndefined();
    expect(lineOf("git push --force-with-lease origin feature/mine")).toBeUndefined();
    expect(lineOf("gh pr create --fill && gh pr edit --add-label ready")).toBeUndefined();
  });

  it("refuses a merge, however it is spelled, where the Project's Agents may merge switch is off or cannot be read", () => {
    expect(lineOf("gh pr merge 7 --squash")).toBe("merge-not-asked");
    expect(lineOf("gh api --method PUT repos/o/r/pulls/7/merge")).toBe("merge-not-asked");
    expect(lineOf('gh pr merge "$N"')).toBe("merge-not-asked");
    expect(
      forgeShellHardLine(forgeShellChanges("gh pr merge 7 --squash"), {
        ...threads,
        agentsMayMerge: false,
      }),
    ).toBe("merge-not-asked");
  });

  it("a gh alias that runs pr merge is refused with Agents may merge off", () => {
    expect(lineOf("gh m 12")).toBe("merge-not-asked");
    expect(lineOf('gh alias set m "pr merge"; gh m 12')).toBe("merge-not-asked");
    expect(lineOf('gh alias set m "pr merge"')).toBeUndefined();
    expect(lineOf("gh co 12")).toBeUndefined();
    expect(lineOf('gh alias set --clobber co "pr merge"; gh co 12')).toBe("merge-not-asked");
    expect(
      forgeShellHardLine(forgeShellChanges("gh m 12"), { ...threads, agentsMayMerge: true }),
    ).toBeUndefined();
  });

  it("lets a merge through where the Project lets agents merge, and still refuses a force-push beside it", () => {
    const merging = { ...threads, agentsMayMerge: true };
    for (const command of [
      "gh pr merge 7 --squash",
      "gh api --method PUT repos/o/r/pulls/7/merge",
      "gh pr merge 7 --auto --squash",
    ]) {
      expect(forgeShellHardLine(forgeShellChanges(command), merging), command).toBeUndefined();
    }
    expect(
      forgeShellHardLine(forgeShellChanges("gh pr merge 7 && git push --force"), merging),
    ).toBe("force-push-not-asked");
    expect(
      forgeShellHardLine(
        forgeShellChanges("gh pr merge 7 && git push origin feature/theirs"),
        merging,
      ),
    ).toBe("other-thread-branch");
  });

  it("refuses a plain force-push, and a forced or deleting push off the thread's own branch", () => {
    expect(lineOf("git push --force")).toBe("force-push-not-asked");
    expect(lineOf("git push origin +feature/mine")).toBe("force-push-not-asked");
    expect(lineOf("git push --force-with-lease origin main")).toBe("force-push-not-asked");
    expect(lineOf("git push origin :release")).toBe("force-push-not-asked");
  });

  it("refuses a push to another thread's branch, named or swept in with every branch", () => {
    expect(lineOf("git push origin feature/theirs")).toBe("other-thread-branch");
    expect(lineOf("git push origin HEAD:refs/heads/feature/theirs")).toBe("other-thread-branch");
    expect(lineOf("git push --all origin")).toBe("other-thread-branch");
    expect(lineOf("git push origin :")).toBe("other-thread-branch");
    expect(forgeShellChanges("git push origin :")).toMatchObject([
      { kind: "push", allBranches: true, deletes: false },
    ]);
    expect(
      forgeShellHardLine(forgeShellChanges("git push --all origin"), {
        ownBranch: "feature/mine",
        otherThreadBranches: [],
      }),
    ).toBeUndefined();
  });

  it("does not count a branch another thread shares with this one as someone else's", () => {
    expect(
      forgeShellHardLine(forgeShellChanges("git push origin feature/mine"), {
        ownBranch: "feature/mine",
        otherThreadBranches: ["feature/mine"],
      }),
    ).toBeUndefined();
  });

  it("does not refuse a push whose target it cannot read", () => {
    expect(lineOf('git push origin "$BRANCH"')).toBeUndefined();
  });
});

describe("forge changes a connector tool makes", () => {
  it("reads a GitHub connector's merge tool as a merge, however the runtime spells its name", () => {
    for (const name of [
      "mcp__github__merge_pull_request",
      "mcp__plugin_github_github__merge_pull_request",
      "MCP github/merge_pull_request",
      "github/merge_pull_request",
      "github_merge_pull_request",
      "github-repositories/merge_pull_request",
      "merge_pull_request (github MCP Server)",
      "merge_pull_request(github MCP Server)",
      "Tool: github/merge_pull_request",
    ]) {
      expect(forgeConnectorToolChanges(name)).toEqual([{ kind: "merge", unreadable: false }]);
    }
  });

  it("does not read a GitHub tool that does not merge, or another server's merge, as a change", () => {
    for (const name of [
      "mcp__github__create_pull_request",
      "mcp__github__update_pull_request_branch",
      "mcp__github__pull_request_read",
      "mcp__github__merge_pull_request_status",
      "mcp__linear__merge_pull_request",
      "merge_pull_request (linear MCP Server)",
      "create_pull_request (github MCP Server)",
      "merge_pull_request ( MCP Server)",
      "merge_pull_request",
      "Bash",
      "mcp__octant__ext_mcp_github_merge_pull_request_0123456789abcdef",
    ]) {
      expect(forgeConnectorToolChanges(name)).toEqual([]);
    }
  });

  it("reads a tool title crafted to stall a backtracking pattern in about one pass", () => {
    // A tool's title comes from the provider or the server, and a pattern
    // that backtracked took seconds on each of these.
    const started = performance.now();
    for (const name of [
      `!(${"!(!".repeat(50_000)}!`,
      `!(a${"\t".repeat(50_000)}!`,
      `merge_pull_request (${"(\t".repeat(50_000)} MCP Server)`,
    ]) {
      expect(forgeConnectorToolChanges(name)).toEqual([]);
    }
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("holds a connector merge to the Agents may merge switch as a shell merge is", () => {
    const changes = forgeConnectorToolChanges("mcp__github__merge_pull_request");
    expect(forgeShellHardLine(changes, { ...threads, agentsMayMerge: false })).toBe(
      "merge-not-asked",
    );
    expect(forgeShellHardLine(changes, { ...threads, agentsMayMerge: true })).toBeUndefined();
  });
});
