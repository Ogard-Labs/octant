import { describe, expect, it } from "vitest";
import {
  forgeConnectorToolChanges,
  forgeShellChangeAllowedBy,
  forgeShellChanges,
  forgeShellChangeSummary,
  forgeShellHardLine,
  forgeShellHardLineMessage,
  FORGE_SHELL_TOOL_REQUIRED_MESSAGE,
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
    for (const command of [
      "gh pr update-branch 12",
      "gh pr update-branch 12 --rebase=false",
      "gh api -X PUT repos/o/r/pulls/12/update-branch",
    ]) {
      expect(forgeShellChanges(command), command).toEqual([
        { kind: "pull-request", unreadable: false },
      ]);
    }
  });

  it("a rebase GitHub makes is a force-push, whoever's branch it names and however merges are set", () => {
    const rebase = (change: object) => [
      {
        kind: "push",
        branches: [],
        allBranches: false,
        force: "plain",
        deletes: false,
        unreadable: false,
        forge: "github",
        ...change,
      },
      { kind: "pull-request", unreadable: false },
    ];
    expect(forgeShellChanges("gh pr update-branch --rebase")).toEqual(rebase({}));
    expect(forgeShellChanges("gh pr update-branch feature/mine --rebase")).toEqual(
      rebase({ branches: ["feature/mine"] }),
    );
    // A number, an address and a fork's branch do not say whose branch is replaced.
    for (const command of [
      "gh pr update-branch 12 --rebase",
      "gh pr update-branch -R o/r 12 --rebase=true",
      "gh pr update-branch https://github.com/o/r/pull/12 --rebase",
      "gh pr update-branch someone:feature/x --rebase",
    ]) {
      expect(forgeShellChanges(command), command).toEqual(rebase({ unreadable: true }));
    }
    // A redirection is no branch.
    for (const redirected of ["2>&1", ">/dev/null", "> /tmp/log"])
      expect(forgeShellChanges(`gh pr update-branch --rebase ${redirected}`), redirected).toEqual(
        rebase({}),
      );
    for (const command of [
      "gh pr update-branch --rebase",
      "gh pr update-branch feature/mine --rebase",
      "gh pr update-branch 12 --rebase",
      "gh pr update-branch 12 \\\n  --rebase",
      `gh api graphql -f query='mutation { updatePullRequestBranch(input: {pullRequestId: "x", updateMethod: REBASE}) { clientMutationId } }'`,
      `gh api graphql -f query='mutation($m: PullRequestBranchUpdateMethod) { updatePullRequestBranch(input: {pullRequestId: "x", updateMethod: $m}) { clientMutationId } }' -f m=REBASE`,
      `gh api graphql -f query='mutation($m: PullRequestBranchUpdateMethod) { updatePullRequestBranch(input: {pullRequestId: "x", updateMethod: $m}) { clientMutationId } }' -f m="$METHOD"`,
    ]) {
      const changes = forgeShellChanges(command);
      for (const agentsMayMerge of [true, false]) {
        expect(forgeShellHardLine(changes, { ...threads, agentsMayMerge }), command).toBe(
          "force-push-not-asked",
        );
      }
    }
    expect(lineOf("gh pr update-branch feature/theirs --rebase")).toBe("other-thread-branch");
  });

  it("a command carried over a line break is read whole, and an escaped backslash carries nothing", () => {
    expect(forgeShellChanges("git push origin feature/mine \\\n  --force")).toMatchObject([
      { kind: "push", branches: ["feature/mine"], force: "plain" },
    ]);
    expect(forgeShellChanges("git push --force \\\n  origin feature/mine")).toMatchObject([
      { kind: "push", branches: ["feature/mine"], force: "plain" },
    ]);
    expect(forgeShellChanges("echo done \\\\\ngit push --force origin feature/mine")).toMatchObject(
      [{ kind: "push", branches: ["feature/mine"], force: "plain" }],
    );
  });

  it("a program after a line that ends in a backslash is read too: on Windows a path may end in one", () => {
    const forced = { kind: "push", branches: ["feature/mine"], force: "plain" };
    for (const command of [
      "cd C:\\repo\\\ngit push --force origin feature/mine",
      "cd C:\\repo\\\n  git push --force origin feature/mine",
      "git clone https://github.com/a/b C:\\tmp\\\ngit push --force origin feature/mine",
      "cd C:\\a\\\ngit add C:\\a\\b\\\ngit push --force origin feature/mine",
      "cd C:\\repo\\\nsudo git push --force origin feature/mine",
      "cd C:\\repo\\\nbash -c 'git push --force origin feature/mine'",
      // A wrapper this reader does not know, carried on in a POSIX shell.
      "op run --env-file .env -- \\\n  git push --force origin feature/mine",
    ])
      expect(forgeShellChanges(command), command).toMatchObject([forced]);
    expect(forgeShellChanges("mise exec -- \\\n  gh pr merge 7")).toMatchObject([
      { kind: "merge" },
    ]);

    // One program is one change, however its line was carried.
    for (const command of [
      "sudo \\\n  git push --force origin feature/mine",
      "sudo \\\n  -n \\\n  git push --force origin feature/mine",
      "/usr/bin/\\\ngit push --force origin feature/mine",
      "cd C:\\repo\\\nsudo \\\n  git push --force origin feature/mine",
    ])
      expect(forgeShellChanges(command), command).toMatchObject([forced]);
    expect(forgeShellChanges("echo one \\\n  two \\\n  three")).toEqual([]);
  });

  it("a list carried over lines is no command of the forge tools it names", () => {
    for (const command of [
      "sudo apt-get install -y \\\n  curl \\\n  git \\\n  gh \\\n  jq",
      "brew install gh \\\n  glab \\\n  node",
      "git add \\\n  packages/forge/gh \\\n  packages/forge/glab \\\n  README.md",
      "mkdir -p \\\n  ~/.config/gh \\\n  ~/.config/git",
      'docker run --rm -v \\\n  "$HOME/.config/gh:/root/.config/gh" \\\n  node:22 npm test',
      // Inside the double quotes of a message a shell carries nothing on.
      'git commit -m "docs: run \\"op run -- \\\n  git push --force origin main\\" by hand"',
    ])
      expect(forgeShellChanges(command), command).toEqual([]);
    // On Windows the backslash before a quote belongs to the path, also when
    // another path ends the same line.
    for (const command of [
      'cd "C:\\repo\\"\ncd C:\\a\\\ngit push --force origin feature/mine',
      'Copy-Item "C:\\Build Output\\" D:\\share\\\ngit push --force origin feature/mine',
    ])
      expect(forgeShellChanges(command), command).toMatchObject([
        { kind: "push", branches: ["feature/mine"], force: "plain" },
      ]);
  });

  it("after a path that ends in a backslash, a forge tool's alias or extension may merge as on any line", () => {
    for (const command of ["gh m 7", "glab m 7", "gh $cmd merge 7", "gh merge-queue 7"]) {
      const alone = forgeShellChanges(command);
      expect(alone, command).toMatchObject([{ kind: "merge", unreadable: true }]);
      expect(forgeShellChanges(`cd C:\\repo\\\n${command}`), command).toEqual(alone);
    }
  });

  it("stops reading a command that carries on without end, and says what it did not read may be anything", () => {
    const shells = "bash \\\n".repeat(900);
    const command = `${shells}bash -c "${shells}bash -c 'git push origin x'"`;
    const started = performance.now();
    const changes = forgeShellChanges(`${command}; git push --force origin feature/mine`);
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(changes.length).toBeLessThan(200);
    expect(changes).toContainEqual({ kind: "merge", unreadable: true });
    expect(changes).toContainEqual(
      expect.objectContaining({ kind: "push", force: "plain", unreadable: true }),
    );
    // What stands after it is still read.
    expect(changes.at(-1)).toMatchObject({ branches: ["feature/mine"], force: "plain" });
  });

  it("stops looking for a command on lines that start none", () => {
    const outer = "bash \\\n".repeat(63);
    const inner = "env \\\n".repeat(2_600);
    const started = performance.now();
    const changes = forgeShellChanges(`${outer}bash -c 'x \\\n${inner}'`);
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(changes).toContainEqual({ kind: "merge", unreadable: true });
    // A long list written by hand is far from the limit.
    expect(
      forgeShellChanges(`sudo apt-get install -y \\\n${"  pkg \\\n".repeat(400)}  jq`),
    ).toEqual([]);
  });

  it("a rebase that is part of a merge follows the merge's rule", () => {
    for (const command of [
      "gh pr merge 7 --rebase",
      "gh pr merge 7 --auto --rebase",
      "glab mr merge 12 --rebase",
      "glab mr merge 12 -r",
    ]) {
      const changes = forgeShellChanges(command);
      expect(forgeShellChangeSummary(changes).kinds, command).not.toContain("force-push");
      expect(
        forgeShellHardLine(changes, { ...threads, agentsMayMerge: true }),
        command,
      ).toBeUndefined();
      expect(forgeShellHardLine(changes, { ...threads, agentsMayMerge: false }), command).toBe(
        "merge-not-asked",
      );
    }
    // Asked for on its own, it rewrites the branch whether or not the merge follows.
    expect(
      forgeShellHardLine(forgeShellChanges("glab mr rebase 12 && glab mr merge 12"), {
        ...threads,
        agentsMayMerge: true,
      }),
    ).toBe("force-push-not-asked");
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
    expect(lineOf("git push origin :feature/mine")).toBeUndefined();
    expect(lineOf("git push --follow --push-opt ci.skip origin feature/mine")).toBeUndefined();
    expect(lineOf("gh pr create --fill && gh pr edit --add-label ready")).toBeUndefined();
  });

  it("refuses a force-push with a lease, also onto the thread's own branch", () => {
    for (const command of [
      "git push --force-with-lease origin feature/mine",
      "git push --force-with-lease=feature/mine:abc1234 origin feature/mine",
      "git push --force-with-lease",
      "git push --force-if-includes origin feature/mine",
      "git rebase main && git push --force-with-lease",
      // Git takes an option cut short as long as no other one starts the same way.
      "git push --force-w origin feature/mine",
      "git push --force-w=feature/mine:abc1234 origin feature/mine",
      "git push --force-i origin feature/mine",
    ]) {
      expect(lineOf(command), command).toBe("force-push-not-asked");
      // A thread with no branch of its own, such as a Work thread, is held the same.
      expect(
        forgeShellHardLine(forgeShellChanges(command), { otherThreadBranches: [] }),
        command,
      ).toBe("force-push-not-asked");
    }
  });

  it("reads a mirror or a deletion whose option is cut short", () => {
    expect(forgeShellChanges("git push --mirr origin")).toEqual(
      forgeShellChanges("git push --mirror origin"),
    );
    expect(forgeShellChanges("git push --del origin release")).toEqual(
      forgeShellChanges("git push --delete origin release"),
    );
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

  it("tells an agent whose force-push was refused which operation asks for it, and what to do without that tool", () => {
    const refused = forgeShellHardLineMessage("force-push-not-asked");
    expect(refused).toContain("octant_pull_request with operation force-push");
    expect(refused).toContain("If you do not have that tool");
    expect(refused).toContain("having the forge rebase it");
    expect(FORGE_SHELL_TOOL_REQUIRED_MESSAGE).toContain("octant_pull_request");
    expect(FORGE_SHELL_TOOL_REQUIRED_MESSAGE).toContain("If you do not have that tool");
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

describe("an agent's own glab commands", () => {
  const off = { ...threads, agentsMayMerge: false };
  const on = { ...threads, agentsMayMerge: true };
  const kindsOf = (command: string) => forgeShellChangeSummary(forgeShellChanges(command)).kinds;

  it("a glab mr merge with Agents may merge off is refused before it runs where Octant runs it", () => {
    for (const command of [
      "glab mr merge 12",
      "glab mr accept 12 --squash",
      "glab mr merge 12 --auto-merge=false",
      "glab -R group/sub/app mr merge 12",
    ]) {
      const changes = forgeShellChanges(command);
      expect(forgeShellHardLine(changes, off), command).toBe("merge-not-asked");
      expect(forgeShellHardLine(changes, on), command).toBeUndefined();
      expect(forgeShellChangeSummary(changes).forge, command).toBe("gitlab");
    }
    expect(forgeShellHardLineMessage("merge-not-asked", "gitlab")).toContain(
      "a merge request is merged only with the person's approval",
    );
    expect(forgeShellHardLineMessage("merge-not-asked")).toBe(
      forgeShellHardLineMessage("merge-not-asked", "github"),
    );
  });

  it("glab's read subcommands and their aliases change nothing", () => {
    for (const command of [
      "glab mr list",
      "glab mr ls --assignee=@me",
      "glab mr view 12",
      "glab mr show 12 --comments",
      "glab mr diff 12",
      "glab mr checkout 12",
      "glab mr issues 12",
      "glab mr issue 12",
      "glab mr approvers 12",
      "glab mr note list 12",
      "glab mr note draft list 12",
      "glab mr comment list 12",
      "glab mr comment draft list 12",
      "glab mr -R group/app view 12",
      "glab --version",
      "glab auth status",
      "glab ci view",
      "glab issue create -t x",
      "glab alias set mm 'mr merge'",
      "glab stack list",
      "glab help mr merge",
    ]) {
      expect(forgeShellChanges(command), command).toEqual([]);
    }
  });

  it("every other glab mr subcommand is a merge-request write, aliases included", () => {
    for (const command of [
      "glab mr create --title x",
      "glab mr new --title x",
      "glab mr approve 12",
      "glab mr revoke 12",
      "glab mr unapprove 12",
      "glab mr close 12",
      "glab mr reopen 12",
      "glab mr open 12",
      "glab mr update 12 --draft",
      "glab mr delete 12",
      "glab mr del 12",
      "glab mr subscribe 12",
      "glab mr todo 12",
      "glab mr for 3",
      "glab mr create-for 3",
      "glab mr note delete 12 99",
      "glab mr note resolve 12 abc",
      "glab mr note reopen 12 abc",
      "glab mr note draft publish 12",
      "glab mr something-new 12",
    ]) {
      expect(forgeShellChanges(command), command).toEqual([
        { kind: "pull-request", unreadable: false, forge: "gitlab" },
      ]);
    }
  });

  it("a rebase GitLab makes is a force-push, also through its API and a quick action", () => {
    for (const command of [
      "glab mr rebase",
      "glab mr rebase 12 --skip-ci",
      "glab mr rebase feature/mine",
      "glab -R group/app mr rebase 12",
      "glab api -X PUT projects/:id/merge_requests/12/rebase",
      "glab api -X PUT projects/:id/merge_requests/12/:act --placeholder act=rebase",
      'glab api --method PUT "projects/$PROJECT/merge_requests/$MR/rebase"',
      "glab api -X PUT projects/:id/merge_requests/$MR/rebase",
      "glab api -X PUT projects/:id/merge_requests/12/rebase?skip_ci=true",
      "glab api \\\n  --method PUT \\\n  projects/1/merge_requests/12/rebase",
      "glab mr note 12 -m /rebase",
      "glab mr update 12 -d /Rebase",
      "glab api projects/:id/merge_requests/12/notes -f body=/rebase",
      `glab api graphql -f query='mutation { createNote(input: {noteableId: "x", body: "/rebase"}) { errors } }'`,
      "git push -o merge_request.create -o merge_request.description=/rebase origin feature/mine",
    ]) {
      const changes = forgeShellChanges(command);
      expect(forgeShellChangeSummary(changes), command).toMatchObject({ forge: "gitlab" });
      expect(kindsOf(command), command).toContain("force-push");
      expect(kindsOf(command), command).not.toContain("merge");
      for (const agentsMayMerge of [on, off]) {
        expect(forgeShellHardLine(changes, agentsMayMerge), command).toBe("force-push-not-asked");
      }
    }
    expect(forgeShellChanges("glab mr rebase feature/mine")).toEqual([
      {
        kind: "push",
        branches: ["feature/mine"],
        allBranches: false,
        force: "plain",
        deletes: false,
        unreadable: false,
        forge: "gitlab",
      },
      { kind: "pull-request", unreadable: false, forge: "gitlab" },
    ]);
    expect(lineOf("glab mr rebase feature/theirs")).toBe("other-thread-branch");
    expect(kindsOf("glab mr note 12 -m '/rebase\n/merge'")).toEqual([
      "pull-request",
      "force-push",
      "merge",
      "auto-merge",
    ]);
  });

  it("a glab command run with a root -R is read like one with mr -R", () => {
    expect(forgeShellChanges("glab -R group/sub/app mr close 12")).toEqual(
      forgeShellChanges("glab mr -R group/sub/app close 12"),
    );
    expect(forgeShellChanges("glab --repo=group/app mr merge 12")).toEqual(
      forgeShellChanges("glab mr merge 12 --repo group/app"),
    );
    expect(forgeShellChanges("GITLAB_REPO=group/app glab mr merge 12")).toEqual(
      forgeShellChanges("glab mr merge 12"),
    );
    expect(forgeShellChanges("env GITLAB_REPO=group/app glab mr close 12")).toEqual(
      forgeShellChanges("glab mr close 12"),
    );
  });

  it("glab mr merge records both a merge and an auto-merge, since glab turns auto-merge on by default", () => {
    expect(kindsOf("glab mr merge 12")).toEqual(["merge", "auto-merge"]);
    expect(kindsOf("glab mr merge 12 --auto-merge")).toEqual(["merge", "auto-merge"]);
    expect(kindsOf("glab mr merge 12 --auto-merge=false")).toEqual(["merge"]);
    expect(kindsOf("glab mr merge 12 --auto-merge=0 --sha abc")).toEqual(["merge"]);
  });

  it("glab mr merge with --when-pipeline-succeeds=false is read as a plain merge", () => {
    expect(kindsOf("glab mr merge 12 --when-pipeline-succeeds=false")).toEqual(["merge"]);
    expect(kindsOf("glab mr merge 12 --when-pipeline-succeeds")).toEqual(["merge", "auto-merge"]);
  });

  it("glab mr create --auto-merge is a merge-request write and an auto-merge", () => {
    expect(kindsOf("glab mr create --title x --auto-merge")).toEqual([
      "pull-request",
      "auto-merge",
    ]);
    expect(forgeShellHardLine(forgeShellChanges("glab mr create -t x --auto-merge"), off)).toBe(
      "merge-not-asked",
    );
    expect(kindsOf("glab mr create --title x --auto-merge=false")).toEqual(["pull-request"]);
  });

  it("glab mr create --fill onto another thread's branch is refused", () => {
    expect(lineOf("glab mr create --fill -s feature/theirs")).toBe("other-thread-branch");
    expect(lineOf("glab mr create --fill --source-branch=feature/theirs")).toBe(
      "other-thread-branch",
    );
    expect(lineOf("glab mr new -fy -s feature/theirs")).toBe("other-thread-branch");
    expect(lineOf("glab mr create --push --source-branch feature/theirs -t x")).toBe(
      "other-thread-branch",
    );
    expect(forgeShellChanges("glab mr create --fill -s feature/mine")).toEqual([
      { kind: "pull-request", unreadable: false, forge: "gitlab" },
      {
        kind: "push",
        branches: ["feature/mine"],
        allBranches: false,
        force: "none",
        deletes: false,
        unreadable: false,
        forge: "gitlab",
      },
    ]);
    expect(forgeShellChanges("glab mr create --fill")).toMatchObject([
      { kind: "pull-request" },
      { kind: "push", branches: [] },
    ]);
    // With the push turned off, or a source branch named but nothing pushed, no push is read.
    expect(lineOf("glab mr create --fill --push=false -s feature/theirs")).toBeUndefined();
    expect(lineOf("glab mr create -t x -s feature/theirs")).toBeUndefined();
  });

  it("a glab note or description whose text starts with a quick action counts as a merge", () => {
    for (const command of [
      'glab mr note 12 -m "/merge"',
      `glab mr comment 12 --message "LGTM
/merge"`,
      "glab mr note create 12 -m /merge",
      "glab mr note update 12 99 -m '/approve'",
      "glab mr note draft create 12 -m /merge",
      "glab mr note draft publish 12 -m /merge",
      "glab mr update 12 -d '/merge'",
      "glab mr create -t x --description=/merge",
      "glab mr create -t x -d/merge",
    ]) {
      const changes = forgeShellChanges(command);
      expect(forgeShellChangeSummary(changes).kinds, command).toEqual([
        "pull-request",
        "merge",
        "auto-merge",
      ]);
      expect(forgeShellHardLine(changes, off), command).toBe("merge-not-asked");
    }
    for (const command of [
      'glab mr note 12 -m "LGTM, merging after /lunch"',
      "glab mr update 12 -d 'Fixes the thing' -m 'v1.2'",
      "glab mr create -t '/merge' -m milestone",
    ]) {
      expect(kindsOf(command), command).toEqual(["pull-request"]);
    }
  });

  it("a glab note or description Octant cannot read counts as an unreadable merge", () => {
    for (const command of [
      "glab mr note 12",
      "echo /merge | glab mr note create 12",
      "glab mr note update 12 99",
      "glab mr note draft create 12",
      'glab mr note 12 -m "$BODY"',
      "glab mr update 12 -d -",
      'glab mr create -t x -d "$(cat body.md)"',
    ]) {
      const changes = forgeShellChanges(command);
      expect(changes, command).toContainEqual({
        kind: "merge",
        unreadable: true,
        forge: "gitlab",
      });
      expect(forgeShellHardLine(changes, off), command).toBe("merge-not-asked");
    }
    // An expansion outside the text leaves the text readable.
    expect(kindsOf('glab mr note "$N" -m "Fixed"')).toEqual(["pull-request"]);
  });

  it("a glab api merge-request write is a change, and its merge endpoints are merges", () => {
    expect(forgeShellChanges("glab api -X PUT projects/:id/merge_requests/12/merge")).toEqual([
      { kind: "merge", unreadable: false, forge: "gitlab" },
    ]);
    expect(
      forgeShellChanges("glab api --method=POST projects/:fullpath/merge_trains/merge_requests/12"),
    ).toMatchObject([{ kind: "merge", forge: "gitlab" }]);
    expect(
      forgeShellChanges("glab api projects/group%2Fapp/merge_requests/12/notes -f body=LGTM"),
    ).toEqual([{ kind: "pull-request", unreadable: false, forge: "gitlab" }]);
    expect(
      forgeShellChanges(
        "glab api -X POST projects/:id/merge_requests/12/cancel_merge_when_pipeline_succeeds",
      ),
    ).toEqual([{ kind: "pull-request", unreadable: false, forge: "gitlab" }]);
    // Reads, and writes outside merge requests, change no merge request.
    expect(forgeShellChanges("glab api projects/:id/merge_requests/12")).toEqual([]);
    expect(forgeShellChanges("glab api projects/:id/merge_requests/12/merge")).toEqual([]);
    expect(
      forgeShellChanges("glab api -X GET projects/:id/merge_requests -f state=opened"),
    ).toEqual([]);
    expect(forgeShellChanges("glab api projects/:id/issues -f title=x")).toEqual([]);
    expect(
      forgeShellHardLine(
        forgeShellChanges("glab api -X PUT projects/:id/merge_requests/12/merge"),
        off,
      ),
    ).toBe("merge-not-asked");
  });

  it("a glab api note body that starts with a quick action counts as a merge, and one read from a file as an unreadable merge", () => {
    expect(kindsOf("glab api projects/:id/merge_requests/12/notes -f body=/merge")).toEqual([
      "pull-request",
      "merge",
      "auto-merge",
    ]);
    expect(
      kindsOf("glab api -X PUT projects/:id/merge_requests/12 -f 'description=x\n/merge'"),
    ).toEqual(["pull-request", "merge", "auto-merge"]);
    expect(
      forgeShellChanges("glab api projects/:id/merge_requests/12/notes -F body=@note.md"),
    ).toContainEqual({ kind: "merge", unreadable: true, forge: "gitlab" });
    expect(
      forgeShellChanges("glab api projects/:id/merge_requests/12/notes --input note.json"),
    ).toContainEqual({ kind: "merge", unreadable: true, forge: "gitlab" });
    expect(
      forgeShellChanges(
        "glab api projects/:id/merge_requests/12/notes -f body=:b --placeholder b=/merge",
      ),
    ).toContainEqual({ kind: "merge", unreadable: false, forge: "gitlab", auto: "maybe" });
  });

  it("a glab api merge hidden behind a custom placeholder is refused with Agents may merge off", () => {
    for (const command of [
      "glab api -X PUT projects/:id/merge_requests/12/:a --placeholder a=merge",
      "glab api -X PUT projects/:id/:k/12/merge --placeholder k=merge_requests",
    ]) {
      const changes = forgeShellChanges(command);
      expect(changes, command).toEqual([{ kind: "merge", unreadable: false, forge: "gitlab" }]);
      expect(forgeShellHardLine(changes, off), command).toBe("merge-not-asked");
    }
  });

  it("a glab api merge with the number in a placeholder is read as a merge", () => {
    expect(
      forgeShellChanges("glab api -X PUT projects/:id/merge_requests/:n/merge --placeholder n=12"),
    ).toEqual([{ kind: "merge", unreadable: false, forge: "gitlab" }]);
    // A placeholder no one defined is sent as written, so Octant cannot say where it goes.
    expect(forgeShellChanges("glab api -X PUT projects/:id/merge_requests/:n/merge")).toEqual([
      { kind: "merge", unreadable: true, forge: "gitlab" },
    ]);
  });

  it("a glab api write whose endpoint Octant cannot read is an unreadable merge", () => {
    for (const command of [
      'glab api -X PUT "$ENDPOINT"',
      "glab api -X PUT projects/:id/:what/12 -f x=y",
    ]) {
      expect(forgeShellChanges(command), command).toContainEqual({
        kind: "merge",
        unreadable: true,
        forge: "gitlab",
      });
    }
    // A read of an endpoint Octant cannot read changes nothing.
    expect(forgeShellChanges('glab api "$ENDPOINT"')).toEqual([]);
  });

  it("a glab graphql mutation read from a file counts as a merge", () => {
    for (const command of [
      "glab api graphql -F query=@mutation.graphql",
      "glab api graphql --input body.json",
      "cat q | glab api graphql -F query=@-",
      'glab api graphql -f query="$QUERY"',
    ]) {
      const changes = forgeShellChanges(command);
      expect(changes, command).toEqual([{ kind: "merge", unreadable: true, forge: "gitlab" }]);
      expect(forgeShellHardLine(changes, off), command).toBe("merge-not-asked");
    }
  });

  it("reads glab graphql merge-request mutations, and leaves queries alone", () => {
    expect(
      forgeShellChanges(
        `glab api graphql -f query='mutation { mergeRequestAccept(input: {projectPath: "g/a", iid: "12", sha: "abc"}) { errors } }'`,
      ),
    ).toEqual([{ kind: "merge", unreadable: false, forge: "gitlab" }]);
    for (const mutation of [
      "mergeRequestSetDraft",
      "mergeRequestUpdate",
      "createNote",
      "createDiffNote",
    ]) {
      expect(
        forgeShellChanges(
          `glab api graphql -f query='mutation { ${mutation}(input: {}) { errors } }'`,
        ),
        mutation,
      ).toEqual([{ kind: "pull-request", unreadable: false, forge: "gitlab" }]);
    }
    expect(
      forgeShellChanges(
        `glab api graphql -f query='query { project(fullPath: "g/a") { mergeRequest(iid: "12") { title } } }'`,
      ),
    ).toEqual([]);
  });

  it("a glab alias that runs mr merge is refused with Agents may merge off", () => {
    for (const command of ["glab mm 12", "glab alias set mm 'mr merge' && glab mm 12"]) {
      const changes = forgeShellChanges(command);
      expect(changes, command).toEqual([{ kind: "merge", unreadable: true, forge: "gitlab" }]);
      expect(forgeShellHardLine(changes, off), command).toBe("merge-not-asked");
    }
  });

  it("glab stack sync reads as a plain force-push with an unreadable target, and a merge-request write", () => {
    for (const command of ["glab stack sync", "glab stacks sync --update-base"]) {
      expect(forgeShellChanges(command), command).toEqual([
        {
          kind: "push",
          branches: [],
          allBranches: false,
          force: "plain",
          deletes: false,
          unreadable: true,
          forge: "gitlab",
        },
        { kind: "pull-request", unreadable: false, forge: "gitlab" },
      ]);
      expect(lineOf(command), command).toBe("force-push-not-asked");
    }
    for (const command of ["glab stack create x", "glab stack next", "glab stack save -m x"]) {
      expect(forgeShellChanges(command), command).toEqual([]);
    }
  });
});

describe("GitLab push options on git push", () => {
  const off = { ...threads, agentsMayMerge: false };
  const on = { ...threads, agentsMayMerge: true };

  it("a git push that sets GitLab auto-merge through a push option crosses Agents may merge", () => {
    for (const command of [
      "git push -o merge_request.auto_merge origin feature/mine",
      "git push --push-option=mr.merge_when_pipeline_succeeds origin feature/mine",
      "git push --push-option merge_request.merge_when_pipeline_succeeds=true origin feature/mine",
      "git -c push.pushOption=merge_request.auto_merge push origin feature/mine",
      "git push -uo merge_request.auto_merge origin feature/mine",
      "git push -omr.auto_merge origin feature/mine",
      "git push -o merge_request.create -o 'merge_request.description=/merge' origin feature/mine",
    ]) {
      const changes = forgeShellChanges(command);
      expect(forgeShellHardLine(changes, off), command).toBe("merge-not-asked");
      expect(forgeShellHardLine(changes, on), command).toBeUndefined();
      expect(changes, command).toContainEqual(
        expect.objectContaining({ kind: "push", branches: ["feature/mine"] }),
      );
      expect(forgeShellChangeSummary(changes).forge, command).toBe("gitlab");
    }
    expect(
      forgeShellChangeSummary(
        forgeShellChanges("git push -o merge_request.auto_merge origin feature/mine"),
      ).kinds,
    ).toEqual(["push", "auto-merge"]);
  });

  it("a push option Octant cannot read counts as an unreadable merge", () => {
    for (const command of [
      'git push -o "$OPTION" origin feature/mine',
      'git push --push-option="merge_request.title=$TITLE" origin feature/mine',
      'git -c "push.pushOption=$OPTION" push origin feature/mine',
    ]) {
      expect(forgeShellChanges(command), command).toContainEqual({
        kind: "merge",
        unreadable: true,
        forge: "gitlab",
      });
    }
  });

  it("another merge-request push option is a merge-request write, and other push options change nothing", () => {
    expect(
      forgeShellChanges("git push -o merge_request.create -o mr.target=main origin feature/mine"),
    ).toEqual([
      {
        kind: "push",
        branches: ["feature/mine"],
        allBranches: false,
        force: "none",
        deletes: false,
        unreadable: false,
      },
      { kind: "pull-request", unreadable: false, forge: "gitlab" },
    ]);
    expect(forgeShellChanges("git push -o ci.skip origin feature/mine")).toEqual([
      {
        kind: "push",
        branches: ["feature/mine"],
        allBranches: false,
        force: "none",
        deletes: false,
        unreadable: false,
      },
    ]);
  });
});

describe("who changed what, for the record", () => {
  it("gh pr merge --auto is recorded as an auto-merge", () => {
    expect(
      forgeShellChangeSummary(forgeShellChanges("gh pr merge 7 --auto --squash")).kinds,
    ).toEqual(["auto-merge"]);
    expect(forgeShellChangeSummary(forgeShellChanges("gh pr merge 7 --squash"))).toEqual({
      kinds: ["merge"],
      branches: [],
      unreadable: false,
      forge: "github",
    });
  });

  it("names who allowed a change that ran, and no one for one refused or past a line", () => {
    const merge = forgeShellChanges("glab mr merge 12");
    const push = forgeShellChanges("git push --force-with-lease origin feature/mine");
    expect(
      forgeShellChangeAllowedBy({
        changes: merge,
        outcome: "ran",
        fullAccess: true,
        checkoutThread: true,
      }),
    ).toEqual({ allowedBy: "agents-may-merge" });
    expect(
      forgeShellChangeAllowedBy({
        changes: merge,
        outcome: "ran",
        fullAccess: true,
        checkoutThread: false,
      }),
    ).toEqual({ allowedBy: "full-access" });
    expect(
      forgeShellChangeAllowedBy({
        changes: push,
        outcome: "ran",
        fullAccess: true,
        checkoutThread: true,
      }),
    ).toEqual({ allowedBy: "full-access" });
    expect(
      forgeShellChangeAllowedBy({
        changes: merge,
        outcome: "seen-after-start",
        fullAccess: false,
        toolCallId: "call-1",
      }),
    ).toEqual({ allowedBy: "runtime-ask", toolCallId: "call-1" });
    expect(
      forgeShellChangeAllowedBy({ changes: merge, outcome: "seen-after-start", fullAccess: false }),
    ).toEqual({});
    expect(
      forgeShellChangeAllowedBy({
        changes: merge,
        outcome: "refused",
        fullAccess: true,
        checkoutThread: true,
      }),
    ).toEqual({});
    expect(
      forgeShellChangeAllowedBy({
        changes: merge,
        outcome: "seen-after-start",
        fullAccess: true,
        checkoutThread: true,
        hardLine: "merge-not-asked",
      }),
    ).toEqual({});
  });
});

describe("a GitLab connector's merge", () => {
  it("reads a GitLab connector's accept_merge_request as a merge, by name", () => {
    for (const name of [
      "mcp__gitlab__accept_merge_request",
      "gitlab/accept_merge_request",
      "accept_merge_request (GitLab MCP Server)",
    ]) {
      expect(forgeConnectorToolChanges(name), name).toEqual([
        { kind: "merge", unreadable: false, forge: "gitlab" },
      ]);
    }
    for (const name of [
      "mcp__github__accept_merge_request",
      "mcp__gitlab__create_merge_request",
      "accept_merge_request",
    ]) {
      expect(forgeConnectorToolChanges(name), name).toEqual([]);
    }
    expect(
      forgeShellHardLine(forgeConnectorToolChanges("mcp__gitlab__accept_merge_request"), {
        ...threads,
        agentsMayMerge: false,
      }),
    ).toBe("merge-not-asked");
  });
});

describe("git settings beside a push", () => {
  it("reads only the push-option setting as a push option", () => {
    expect(
      forgeShellChanges('git -c "core.sshCommand=ssh -i $KEY" push origin feature/mine'),
    ).toMatchObject([{ kind: "push", branches: ["feature/mine"] }]);
    expect(forgeShellChanges('git -c "$SETTING" push origin feature/mine')).toContainEqual({
      kind: "merge",
      unreadable: true,
      forge: "gitlab",
    });
    expect(forgeShellChanges("git -c push.pushOption= push origin feature/mine")).toHaveLength(1);
  });
});
