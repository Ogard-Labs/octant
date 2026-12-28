import type { CodeOperationCommand, ThreadWithCheckout } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { loadMobileBranchChoices, switchMobileCodeBranch } from "./mobileCodeBranchesClient";
import {
  carryMobileCommitChoice,
  commitMobileCodeChanges,
  draftMobileCommitMessage,
  indexMatchesMobileChoice,
  initialMobileCommitChoice,
  isMobileBranchName,
  loadMobileCommitChanges,
  planMobileCommit,
  type MobileCommitChanges,
} from "./mobileCodeCommitClient";
import {
  createMobilePullRequest,
  pushMobileCodeBranch,
  readMobilePushTarget,
} from "./mobileCodeOperationsClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";

const threadId = "84000000-0000-4000-8000-000000000001";
const checkoutId = "85000000-0000-4000-8000-000000000001";
const projectId = "86000000-0000-4000-8000-000000000001";
const oid = "a".repeat(40);

function thread(executionPolicy = "full-access"): ThreadWithCheckout {
  return {
    id: threadId,
    checkoutId,
    projectId,
    executionPolicy,
    deliveryTarget: {
      kind: "github-pull-request",
      remoteName: "origin",
      branchIntent: "feature/first",
      proposedBaseBranch: "main",
      strict: true,
    },
  } as never;
}

interface Entry {
  readonly path: string;
  readonly index: string;
  readonly worktree: string;
  readonly originalPath?: string;
}

const entry = (code: string, path: string, originalPath?: string): Entry => ({
  path,
  index: code[0] ?? " ",
  worktree: code[1] ?? " ",
  ...(originalPath === undefined ? {} : { originalPath }),
});

/** A checkout that answers as the host does: its token moves with every change. */
class Checkout {
  branch = "feature/first";
  readonly sent: CodeOperationCommand[] = [];
  /** Answers instead of the checkout for one command, then runs it no further. */
  readonly answers = new Map<string, Record<string, unknown> | Response>();
  /** Runs once, right after the named command was carried out. */
  readonly after = new Map<string, () => void>();
  #revision = 1;

  constructor(public status: ReadonlyArray<Entry>) {}

  get token(): string {
    return String(this.#revision).padStart(64, "0");
  }

  change(status: ReadonlyArray<Entry>): void {
    this.status = status;
    this.#revision += 1;
  }

  kinds(): ReadonlyArray<string> {
    return this.sent.map((command) => command.kind).filter((kind) => kind !== "observe-git");
  }

  last<K extends CodeOperationCommand["kind"]>(kind: K) {
    return this.sent.findLast(
      (command): command is Extract<CodeOperationCommand, { readonly kind: K }> =>
        command.kind === kind,
    );
  }

  readonly transport: MobileRemoteTransport = {
    hostId: "host-1",
    authenticatedFetch: (async ({ body }: { readonly body?: string }) => {
      const command = JSON.parse(body ?? "{}") as CodeOperationCommand;
      this.sent.push(command);
      const answer = this.answers.get(command.kind);
      if (answer instanceof Response) return answer;
      const result = answer ?? this.#run(command);
      // The branch list is a plain Code command, which carries no operation id.
      const response = Response.json(
        command.operationId === undefined
          ? result
          : { operationId: command.operationId, ...result },
      );
      this.after.get(command.kind)?.();
      this.after.delete(command.kind);
      return response;
    }) as never,
  };

  #run(command: CodeOperationCommand): Record<string, unknown> {
    if (command.kind === "observe-git")
      return {
        kind: "git-observed",
        gitOperationId: command.gitOperationId,
        head: { kind: "branch", name: this.branch, oid },
        stateToken: this.token,
        status: this.status,
        changedPaths: this.status.map((file) => file.path),
        diff: {
          contentId: "89000000-0000-4000-8000-000000000001",
          byteLength: 0,
          digest: "b".repeat(64),
          truncated: false,
        },
        remotes: [
          {
            name: "origin",
            fetch: { kind: "network", url: "https://github.com/example/app.git" },
            push: { kind: "network", url: "https://github.com/example/app.git" },
          },
        ],
        upstream: null,
        worktrees: [],
      };
    if (command.kind === "draft-git-text")
      return {
        kind: "git-draft-state",
        purpose: "commit-message",
        state: "completed",
        title: "Add the thing",
        body: "Why it was added.",
      };
    if (command.kind === "create-pull-request")
      return {
        kind: "pull-request-state",
        state: "created",
        number: 7,
        url: "https://github.com/example/app/pull/7",
        headRepository: "example/app",
        headBranch: this.branch,
        baseRepository: "example/app",
        baseBranch: "main",
      };
    if (!("gitOperationId" in command)) throw new Error(command.kind);
    const mutation = {
      kind: "git-mutation-state",
      gitOperationId: command.gitOperationId,
      state: "completed",
      mutation: {
        "stage-git": "stage",
        "unstage-git": "unstage",
        "commit-git": "commit",
        "push-git": "push",
        "create-git-branch": "create-branch",
        "switch-git-branch": "switch-branch",
      }[command.kind as string],
    };
    if ("expectedStateToken" in command && command.expectedStateToken !== this.token)
      return { ...mutation, state: "rejected", reason: "stale-state" };
    if (command.kind === "stage-git") {
      const paths = new Set<string>(command.paths);
      this.change(
        this.status.map((file) =>
          !paths.has(file.path)
            ? file
            : {
                ...file,
                index: file.index === "?" ? "A" : file.index === " " ? file.worktree : file.index,
                worktree: " ",
              },
        ),
      );
    }
    if (command.kind === "unstage-git") {
      const paths = new Set<string>(command.paths);
      this.change(
        this.status.map((file) =>
          paths.has(file.path) ? { path: file.path, ...unstaged(file) } : file,
        ),
      );
    }
    if (command.kind === "commit-git") {
      expect(command.stagedSummary).toEqual(
        this.status.filter((file) => file.index !== " " && file.index !== "?"),
      );
      this.change(this.status.filter((file) => file.worktree !== " "));
    }
    if (command.kind === "create-git-branch" || command.kind === "switch-git-branch") {
      this.branch = command.branch;
      this.change(this.status);
      return { ...mutation, headBranch: command.branch, headOid: oid };
    }
    return mutation;
  }
}

function unstaged(file: Entry): Pick<Entry, "index" | "worktree"> {
  return file.index === "A" ? { index: "?", worktree: "?" } : { index: " ", worktree: file.index };
}

async function shown(checkout: Checkout): Promise<MobileCommitChanges> {
  const read = await loadMobileCommitChanges(checkout.transport, thread());
  if (read.status !== "ready") throw new Error(read.message);
  return read.value;
}

const changesOf = (...entries: Entry[]) =>
  ({ entries, files: entries.map((file) => ({ ...file })) }) as never as MobileCommitChanges;

describe("choosing what a commit from the phone holds", () => {
  it("names each change and starts with every file ticked but an unsettled conflict", async () => {
    const changes = await shown(
      new Checkout([
        entry(" M", "a.ts"),
        entry("??", "new.ts"),
        entry("??", "docs"),
        entry(" D", "gone.ts"),
        entry("R ", "to.ts", "from.ts"),
        entry("UU", "both.ts"),
      ]),
    );
    expect(changes.files.map((file) => [file.path, file.kind, file.untracked])).toEqual([
      ["a.ts", "changed", false],
      ["new.ts", "new", true],
      ["docs", "new", true],
      ["gone.ts", "deleted", false],
      ["to.ts", "renamed", false],
      ["both.ts", "conflict", false],
    ]);
    expect([...initialMobileCommitChoice(changes)]).not.toContain("both.ts");
    expect(initialMobileCommitChoice(changes).size).toBe(5);
  });

  it("stages the ticked files, takes out the rest with both names of a rename, and leaves settled ones alone", () => {
    const entries = [
      entry("M ", "staged.ts"),
      entry("MM", "partly.ts"),
      entry("??", "new.ts"),
      entry("A ", "left.ts"),
      entry("R ", "to.ts", "from.ts"),
      entry(" M", "untouched.ts"),
    ] as never as MobileCommitChanges["entries"];
    expect(planMobileCommit(entries, new Set(["staged.ts", "partly.ts", "new.ts"]))).toEqual({
      status: "ready",
      stage: ["partly.ts", "new.ts"],
      unstage: ["left.ts", "to.ts", "from.ts"],
    });
    expect(planMobileCommit(entries, new Set())).toEqual({ status: "nothing-chosen" });
  });

  it("will not commit around a conflict left out", () => {
    const entries = [
      entry("UU", "both.ts"),
      entry(" M", "a.ts"),
    ] as never as MobileCommitChanges["entries"];
    expect(planMobileCommit(entries, new Set(["a.ts"]))).toEqual({
      status: "conflict",
      paths: ["both.ts"],
    });
  });

  it("accepts an index that holds the ticked files, a ticked folder's files or a joined rename, and nothing else", () => {
    const matches = (chosen: string[], ...entries: Entry[]) =>
      indexMatchesMobileChoice(entries as never, new Set(chosen));
    expect(matches(["docs"], entry("A ", "docs/a.md"), entry("A ", "docs/b/c.md"))).toBe(true);
    expect(matches(["from.ts", "to.ts"], entry("R ", "to.ts", "from.ts"))).toBe(true);
    expect(matches(["a.ts"], entry("M ", "a.ts"), entry("A ", "b.ts"))).toBe(false);
    expect(matches(["a.ts", "b.ts"], entry("M ", "a.ts"), entry(" M", "b.ts"))).toBe(false);
    expect(matches(["a.ts"], entry(" M", "a.ts"))).toBe(false);
  });

  it("keeps the ticks over a newer list and leaves out what appeared since", () => {
    const before = changesOf(entry(" M", "a.ts"), entry(" M", "b.ts"), entry("??", "docs"));
    const after = changesOf(
      entry(" M", "a.ts"),
      entry(" M", "b.ts"),
      entry("A ", "docs/x.md"),
      entry("??", "late.ts"),
    );
    const carried = carryMobileCommitChoice({ before, after, chosen: new Set(["a.ts", "docs"]) });
    expect([...carried.chosen]).toEqual(["a.ts", "docs/x.md"]);
    expect(carried.appeared).toBe(1);
  });

  it("does not tick a folder that folds back over files the person left out", () => {
    const before = changesOf(entry("A ", "docs/x.md"), entry("A ", "docs/y.md"));
    const after = changesOf(entry("??", "docs"));
    const carry = (...chosen: string[]) =>
      carryMobileCommitChoice({ before, after, chosen: new Set(chosen) });
    expect(carry("docs/x.md")).toEqual({ chosen: new Set(), appeared: 0 });
    expect([...carry("docs/x.md", "docs/y.md").chosen]).toEqual(["docs"]);
  });
});

describe("committing from the phone", () => {
  const files = [entry(" M", "a.ts"), entry("??", "b.ts"), entry("A ", "c.ts")];
  const commit = async (
    checkout: Checkout,
    more: Partial<Parameters<typeof commitMobileCodeChanges>[0]> = {},
  ) =>
    commitMobileCodeChanges({
      transport: checkout.transport,
      thread: thread(),
      changes: await shown(checkout),
      chosen: new Set(["a.ts", "b.ts"]),
      message: "Change two files",
      ...more,
    });

  it("commits exactly the ticked files and reports what is left", async () => {
    const checkout = new Checkout(files);
    const outcome = await commit(checkout);
    expect(outcome).toMatchObject({ status: "committed", branch: "feature/first" });
    expect(checkout.kinds()).toEqual(["unstage-git", "stage-git", "commit-git"]);
    expect(checkout.last("commit-git")).toMatchObject({
      message: "Change two files",
      stagedSummary: [
        { path: "a.ts", index: "M", worktree: " " },
        { path: "b.ts", index: "A", worktree: " " },
      ],
    });
    expect(outcome.status === "committed" && outcome.changes?.files.map((f) => f.path)).toEqual([
      "c.ts",
    ]);
    expect(outcome.branchMade).toBeUndefined();
  });

  it("commits every file of a ticked new folder, which Git lists as one entry", async () => {
    const checkout = new Checkout([entry("??", "docs"), entry(" M", "a.ts")]);
    checkout.after.set("stage-git", () =>
      checkout.change([entry("A ", "docs/x.md"), entry("A ", "docs/y/z.md"), entry(" M", "a.ts")]),
    );
    expect(await commit(checkout, { chosen: new Set(["docs"]) })).toMatchObject({
      status: "committed",
    });
    expect(checkout.last("commit-git")?.stagedSummary.map((file) => file.path)).toEqual([
      "docs/x.md",
      "docs/y/z.md",
    ]);
  });

  it("makes the new branch first and commits there", async () => {
    const checkout = new Checkout(files);
    const outcome = await commit(checkout, { newBranch: "feature/second" });
    expect(outcome).toMatchObject({
      status: "committed",
      branch: "feature/second",
      branchMade: "feature/second",
    });
    expect(checkout.kinds()[0]).toBe("create-git-branch");
  });

  it("commits nothing when the checkout moved after the list was shown, and hands back the new list", async () => {
    const checkout = new Checkout(files);
    const changes = await shown(checkout);
    checkout.change([...files, entry("??", "late.ts")]);
    const outcome = await commit(checkout, { changes });
    expect(outcome).toMatchObject({ status: "changed" });
    expect(outcome.status === "changed" && outcome.changes.files).toHaveLength(4);
    expect(checkout.kinds()).not.toContain("commit-git");
  });

  it("commits nothing when somebody stages another file in between", async () => {
    const checkout = new Checkout(files);
    checkout.after.set("stage-git", () =>
      checkout.change([...checkout.status, entry("A ", "other.ts")]),
    );
    expect(await commit(checkout)).toMatchObject({ status: "changed" });
    expect(checkout.kinds()).not.toContain("commit-git");
  });

  it("says the branch was made when the commit then fails, with the changes still there", async () => {
    const checkout = new Checkout(files);
    checkout.answers.set("commit-git", {
      kind: "git-mutation-state",
      gitOperationId: "87000000-0000-4000-8000-000000000001",
      mutation: "commit",
      state: "rejected",
      reason: "identity-missing",
    });
    const outcome = await commit(checkout, { newBranch: "feature/second" });
    expect(outcome).toMatchObject({
      status: "refused",
      reason: "identity-missing",
      branchMade: "feature/second",
    });
    expect(outcome.status === "refused" && outcome.changes?.files).toHaveLength(3);
  });

  it("commits nothing when the name is taken", async () => {
    const checkout = new Checkout(files);
    checkout.answers.set("create-git-branch", {
      kind: "git-mutation-state",
      gitOperationId: "87000000-0000-4000-8000-000000000001",
      mutation: "create-branch",
      state: "rejected",
      reason: "branch-exists",
    });
    const outcome = await commit(checkout, { newBranch: "feature/second" });
    expect(outcome).toEqual({ status: "refused", reason: "branch-exists" });
    expect(checkout.kinds()).toEqual(["create-git-branch"]);
  });

  it("asks for an update when the computer does not know how to make a branch, and changes nothing", async () => {
    const checkout = new Checkout(files);
    checkout.answers.set(
      "create-git-branch",
      Response.json({ category: "invalid", message: "Code request is invalid." }, { status: 400 }),
    );
    expect(await commit(checkout, { newBranch: "feature/second" })).toEqual({
      status: "refused",
      reason: "update-needed",
    });
    expect(checkout.kinds()).toEqual(["create-git-branch"]);
  });

  it("does not send a name Git cannot take", async () => {
    const checkout = new Checkout(files);
    for (const name of ["", "-x", "a..b", "a b", "a.lock", "a/"]) {
      expect(isMobileBranchName(name)).toBe(false);
      expect(await commit(checkout, { newBranch: name })).toMatchObject({
        reason: "invalid-branch",
      });
    }
    expect(checkout.kinds()).toEqual([]);
  });

  it("confirms every step on the phone where the thread asks, and stops at the first no", async () => {
    const checkout = new Checkout(files);
    const confirmOperation = vi.fn(async (command: CodeOperationCommand) =>
      command.kind === "commit-git" ? undefined : "88000000-0000-4000-8000-000000000001",
    );
    const outcome = await commit(checkout, {
      thread: thread("approval-gated"),
      confirmOperation,
    });
    expect(outcome).toMatchObject({ status: "refused", reason: "cancelled" });
    expect(confirmOperation.mock.calls.map(([command]) => command.kind)).toEqual([
      "unstage-git",
      "stage-git",
      "commit-git",
    ]);
    // What was confirmed is what was sent, down to its ids.
    expect(confirmOperation.mock.calls[1]?.[0]).toEqual(checkout.last("stage-git"));
    expect(checkout.kinds()).not.toContain("commit-git");
  });

  it("sends nothing on a Plan thread, or where the phone cannot confirm", async () => {
    const checkout = new Checkout(files);
    expect(await commit(checkout, { thread: thread("plan") })).toMatchObject({
      reason: "read-only",
    });
    expect(await commit(checkout, { thread: thread("approval-gated") })).toMatchObject({
      reason: "approval-unavailable",
    });
    expect(checkout.kinds()).toEqual([]);
  });

  it("does not call a commit failed when its answer was lost", async () => {
    const checkout = new Checkout(files);
    checkout.answers.set("commit-git", new Response("", { status: 502 }));
    expect(await commit(checkout)).toMatchObject({ status: "refused", reason: "unconfirmed" });
  });

  it("drafts a message from the ticked files alone and commits nothing", async () => {
    const checkout = new Checkout(files);
    const outcome = await draftMobileCommitMessage({
      transport: checkout.transport,
      thread: thread(),
      changes: await shown(checkout),
      chosen: new Set(["a.ts"]),
    });
    expect(outcome).toMatchObject({
      status: "drafted",
      message: "Add the thing\n\nWhy it was added.",
    });
    expect(checkout.kinds()).toEqual(["unstage-git", "stage-git", "draft-git-text"]);
    expect(checkout.status.filter((file) => file.index === "M").map((f) => f.path)).toEqual([
      "a.ts",
    ]);
  });
});

describe("pushing from the phone", () => {
  it("pushes the branch the checkout is on to its own name, never forced", async () => {
    const checkout = new Checkout([]);
    checkout.branch = "feature/second";
    const outcome = await pushMobileCodeBranch({ transport: checkout.transport, thread: thread() });
    expect(outcome).toEqual({ status: "pushed", branch: "feature/second", remote: "origin" });
    const push = checkout.last("push-git");
    expect(push).toMatchObject({
      localRef: "refs/heads/feature/second",
      remoteRef: "refs/heads/feature/second",
      confirmation: {
        remote: "origin",
        refspec: "refs/heads/feature/second:refs/heads/feature/second",
      },
    });
    expect(push?.force).toBeUndefined();
  });

  it("refuses to push a branch the person was not shown", async () => {
    const checkout = new Checkout([]);
    expect(
      await pushMobileCodeBranch({
        transport: checkout.transport,
        thread: thread(),
        shownBranch: "feature/second",
      }),
    ).toEqual({ status: "refused", reason: "branch-moved" });
    expect(checkout.kinds()).toEqual([]);
  });

  it("binds a push and a pull request to the revision and destination on screen", async () => {
    const checkout = new Checkout([]);
    const input = { transport: checkout.transport, thread: thread() };
    const shown = await readMobilePushTarget(input.transport, input.thread);
    if (shown.status !== "ready") throw new Error("Missing target");
    expect(shown.value).toMatchObject({
      branch: checkout.branch,
      headOid: oid,
      repository: "github.com/example/app",
    });
    for (const change of [
      { headOid: "b".repeat(40) },
      { remote: "fork" },
      { repository: "github.com/other/app" },
      { branch: "other" },
    ]) {
      const shownTarget = { ...shown.value, ...change };
      expect(await pushMobileCodeBranch({ ...input, shownTarget })).toMatchObject({
        status: "refused",
        reason: "changed",
      });
      for (const pushBeforeOpen of [false, true]) {
        expect(
          await createMobilePullRequest({
            ...input,
            shownTarget,
            pushBeforeOpen,
            title: "Draft",
            body: "",
          }),
        ).toMatchObject({ status: "refused", targetChanged: true, pushed: false });
      }
    }
    expect(checkout.kinds()).toEqual([]);
  });

  it("does not open a pull request on a replacement branch after pushing or waiting for approval", async () => {
    for (const pushBeforeOpen of [false, true]) {
      const checkout = new Checkout([]);
      const input = { transport: checkout.transport, thread: thread("approval-gated") };
      const shown = await readMobilePushTarget(input.transport, input.thread);
      if (shown.status !== "ready") throw new Error("Missing target");
      if (pushBeforeOpen)
        checkout.after.set("push-git", () => {
          checkout.branch = "feature/second";
        });
      const outcome = await createMobilePullRequest({
        ...input,
        shownTarget: shown.value,
        pushBeforeOpen,
        title: "Draft",
        body: "",
        confirmOperation: async (command) => {
          if (!pushBeforeOpen && command.kind === "create-pull-request")
            checkout.branch = "feature/second";
          return "88000000-0000-4000-8000-000000000001";
        },
      });
      expect(outcome).toMatchObject({
        status: "refused",
        targetChanged: true,
        pushed: pushBeforeOpen,
      });
      expect(checkout.kinds()).toEqual(pushBeforeOpen ? ["push-git"] : []);
    }
  });

  it.each(["cancel", "read", "create"])(
    "keeps the confirmed push when the next step fails at %s",
    async (step) => {
      const checkout = new Checkout([]);
      const input = { transport: checkout.transport, thread: thread("approval-gated") };
      const shown = await readMobilePushTarget(input.transport, input.thread);
      if (shown.status !== "ready") throw new Error("Missing target");
      if (step === "read")
        checkout.after.set("push-git", () => {
          checkout.answers.set("observe-git", new Response("", { status: 502 }));
        });
      if (step === "create")
        checkout.answers.set("create-pull-request", new Response("", { status: 502 }));
      const outcome = await createMobilePullRequest({
        ...input,
        shownTarget: shown.value,
        pushBeforeOpen: true,
        title: "Keep the draft",
        body: "",
        confirmOperation: async (command) =>
          command.kind === "create-pull-request" && step === "cancel"
            ? undefined
            : "88000000-0000-4000-8000-000000000001",
      });
      expect(outcome).toEqual({
        status: "refused",
        pushed: true,
        message:
          step === "cancel"
            ? "Pull request creation was cancelled."
            : step === "read"
              ? "Operation failed over the remote session."
              : "The host did not confirm pull request creation.",
      });
      expect(checkout.kinds()).toEqual(
        step === "create" ? ["push-git", "create-pull-request"] : ["push-git"],
      );
    },
  );

  it("allows an explicit remote-only delivery branch without silently choosing the local checkout", async () => {
    const checkout = new Checkout([]);
    checkout.branch = "feature/second";
    expect(
      await createMobilePullRequest({
        transport: checkout.transport,
        thread: thread(),
        shownTarget: "delivery",
        title: "Draft",
        body: "",
        pushBeforeOpen: false,
      }),
    ).toMatchObject({ status: "created" });
    expect(checkout.kinds()).toEqual(["create-pull-request"]);
    expect(checkout.last("create-pull-request")?.headBranch).toBeUndefined();
  });

  it("carries the approval given on the phone, and does not push without it", async () => {
    const checkout = new Checkout([]);
    const push = (answer: string | undefined) =>
      pushMobileCodeBranch({
        transport: checkout.transport,
        thread: thread("approval-gated"),
        confirmOperation: async () => answer,
      });
    expect(await push(undefined)).toEqual({ status: "refused", reason: "cancelled" });
    expect(checkout.kinds()).toEqual([]);
    const approvalId = "88000000-0000-4000-8000-000000000001";
    expect(await push(approvalId)).toMatchObject({ status: "pushed" });
    expect(checkout.last("push-git")?.authorization).toEqual({ kind: "approved", approvalId });
  });

  it("says a push may have arrived when nobody can confirm it", async () => {
    const checkout = new Checkout([]);
    checkout.answers.set("push-git", new Response("", { status: 502 }));
    expect(await pushMobileCodeBranch({ transport: checkout.transport, thread: thread() })).toEqual(
      { status: "refused", reason: "unconfirmed" },
    );
  });

  it("pushes before opening a pull request, and opens it for the branch the work is on", async () => {
    const checkout = new Checkout([]);
    const open = () =>
      createMobilePullRequest({
        transport: checkout.transport,
        thread: thread(),
        title: "Second",
        body: "",
        pushBeforeOpen: true,
      });
    expect(await open()).toMatchObject({ status: "created", number: 7 });
    expect(checkout.kinds()).toEqual(["push-git", "create-pull-request"]);
    expect(checkout.last("create-pull-request")?.headBranch).toBeUndefined();
    checkout.branch = "feature/second";
    expect(await open()).toMatchObject({ status: "created" });
    expect(checkout.last("create-pull-request")?.headBranch).toBe("feature/second");
  });
});

describe("switching branch from the phone", () => {
  it("lists local branches with the checkout's own marked and those another worktree holds apart", async () => {
    const checkout = new Checkout([entry(" M", "a.ts")]);
    checkout.answers.set("list-code-worktree-refs", {
      kind: "worktree-refs-listed",
      projectId,
      refs: [
        { name: "main", kind: "local", isCurrent: true, hasWorktree: true },
        { name: "feature/first", kind: "local", hasWorktree: true },
        { name: "feature/second", kind: "local" },
        { name: "origin/main", kind: "remote", remoteName: "origin" },
      ],
    });
    const read = await loadMobileBranchChoices(checkout.transport, thread());
    expect(read).toMatchObject({
      status: "ready",
      value: {
        current: "feature/first",
        changedPaths: ["a.ts"],
        branches: [
          { name: "main", current: false, heldElsewhere: true },
          { name: "feature/first", current: true, heldElsewhere: false },
          { name: "feature/second", current: false, heldElsewhere: false },
        ],
      },
    });
    expect(checkout.last("observe-git")?.untrackedFiles).toBe("all");
  });

  it("reports changes in the way, and stashes only when told to", async () => {
    const checkout = new Checkout([entry(" M", "a.ts")]);
    const go = (dirty: "refuse" | "stash") =>
      switchMobileCodeBranch({
        transport: checkout.transport,
        thread: thread(),
        branch: "feature/second",
        stateToken: checkout.token,
        dirty,
      });
    checkout.answers.set("switch-git-branch", {
      kind: "git-mutation-state",
      gitOperationId: "87000000-0000-4000-8000-000000000001",
      mutation: "switch-branch",
      state: "rejected",
      reason: "dirty-checkout",
    });
    expect(await go("refuse")).toEqual({ status: "dirty" });
    expect(checkout.last("switch-git-branch")).toMatchObject({ dirty: "refuse" });
    checkout.answers.clear();
    expect(await go("stash")).toEqual({ status: "switched", branch: "feature/second" });
    expect(checkout.last("switch-git-branch")).toMatchObject({ dirty: "stash" });
  });

  it("asks again after the checkout moved instead of switching on the old answer", async () => {
    const checkout = new Checkout([]);
    const stateToken = checkout.token;
    checkout.change([entry("??", "late.ts")]);
    expect(
      await switchMobileCodeBranch({
        transport: checkout.transport,
        thread: thread(),
        branch: "feature/second",
        stateToken,
        dirty: "stash",
      }),
    ).toEqual({ status: "changed" });
    expect(checkout.branch).toBe("feature/first");
  });
});
