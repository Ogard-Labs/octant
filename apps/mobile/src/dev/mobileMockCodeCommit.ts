import { THREAD_COMMAND_PATH } from "@octant/contracts/thread-protocol";
/*
 * The mock computer's Git for committing, pushing and switching branch from
 * the phone: one small checkout per sample thread that remembers what was
 * staged, committed and pushed, so the sheets can be used and seen without a
 * computer. Shapes follow the host's own contracts.
 */

interface MockEntry {
  readonly path: string;
  readonly index: string;
  readonly worktree: string;
}

interface MockGitCommand {
  readonly kind?: string;
  readonly operationId?: string;
  readonly gitOperationId?: string;
  readonly projectId?: string;
  readonly threadId?: string;
  readonly checkoutId?: string;
  readonly paths?: ReadonlyArray<string>;
  readonly branch?: string;
  readonly dirty?: string;
  readonly expectedStateToken?: string;
}

const MUTATIONS: Readonly<Record<string, string>> = {
  "stage-git": "stage",
  "unstage-git": "unstage",
  "commit-git": "commit",
  "create-git-branch": "create-branch",
  "switch-git-branch": "switch-branch",
  "push-git": "push",
  "pull-git": "pull",
};

const REMOTE = {
  name: "origin",
  fetch: { kind: "network", url: "https://github.com/octant/octant.git" },
  push: { kind: "network", url: "https://github.com/octant/octant.git" },
} as const;

/** One sample checkout, as its commands leave it. */
class MockCheckout {
  #branch: string;
  #status: ReadonlyArray<MockEntry>;
  #ahead: number | undefined;
  #revision = 1;

  constructor(branch: string, status: ReadonlyArray<MockEntry>) {
    this.#branch = branch;
    this.#status = status;
  }

  get branch(): string {
    return this.#branch;
  }

  get #token(): string {
    return this.#revision.toString(16).padStart(64, "9");
  }

  observation() {
    return {
      head: { kind: "branch", name: this.#branch, oid: "a".repeat(40) },
      stateToken: this.#token,
      status: this.#status,
      changedPaths: this.#status.map(({ path }) => path),
      remotes: [REMOTE],
    } as const;
  }

  environment() {
    return {
      branch: { kind: "named", name: this.#branch },
      changes: this.#status.length === 0 ? "clean" : "dirty",
      ...(this.#ahead === undefined ? {} : { commitsAhead: this.#ahead }),
    } as const;
  }

  /** Runs one command; a string is why the host refused it. */
  run(command: MockGitCommand, branches: Set<string>): string | undefined {
    if (command.expectedStateToken !== this.#token) return "stale-state";
    const paths = new Set(command.paths ?? []);
    switch (command.kind) {
      case "stage-git":
        this.#status = this.#status.map((entry) =>
          paths.has(entry.path)
            ? { ...entry, index: entry.index === "?" ? "A" : "M", worktree: " " }
            : entry,
        );
        break;
      case "unstage-git":
        this.#status = this.#status.map((entry) =>
          !paths.has(entry.path)
            ? entry
            : entry.index === "A"
              ? { ...entry, index: "?", worktree: "?" }
              : { ...entry, index: " ", worktree: "M" },
        );
        break;
      case "commit-git":
        this.#status = this.#status.filter(({ index }) => index === " " || index === "?");
        this.#ahead = (this.#ahead ?? 0) + 1;
        break;
      case "create-git-branch":
        if (command.branch === undefined || branches.has(command.branch)) return "branch-exists";
        branches.add(command.branch);
        this.#branch = command.branch;
        this.#ahead = undefined;
        break;
      case "switch-git-branch":
        if (command.branch === undefined || !branches.has(command.branch)) return "invalid-branch";
        if (this.#status.length > 0 && command.dirty !== "stash") return "dirty-checkout";
        this.#status = [];
        this.#branch = command.branch;
        this.#ahead = undefined;
        break;
      case "push-git":
        this.#ahead = 0;
        break;
    }
    this.#revision += 1;
    return undefined;
  }
}

export interface MockCodeCommit {
  /** The checkout behind a sample thread, as an observation or the Environment reads it. */
  readonly checkout: (threadId: string) => MockCheckout;
  /** The host's answer to a Git or approval request, or nothing for any other. */
  readonly answer: (path: string, body: string) => object | undefined;
}

export function createMockCodeCommit(input: {
  readonly repositoryId: string;
  readonly branchOf: (threadId: string) => string;
  readonly titleOf: (threadId: string) => string;
  readonly changes: ReadonlyArray<MockEntry>;
}): MockCodeCommit {
  const checkouts = new Map<string, MockCheckout>();
  const branches = new Set(["main", "feature/home-widgets", "fix/settings-spacing"]);
  const checkout = (threadId: string) => {
    const held = checkouts.get(threadId);
    if (held !== undefined) return held;
    const branch = input.branchOf(threadId);
    branches.add(branch);
    const made = new MockCheckout(branch, input.changes);
    checkouts.set(threadId, made);
    return made;
  };
  const answer = (path: string, body: string): object | undefined => {
    if (path === "/api/code/operation-approvals/challenges") {
      const asked = JSON.parse(body) as { readonly effect?: { readonly command?: MockGitCommand } };
      const command = asked.effect?.command;
      if (command?.threadId === undefined) return undefined;
      return {
        challengeId: globalThis.crypto.randomUUID(),
        effectDigest: "6".repeat(64),
        contextDigest: "7".repeat(64),
        projectId: "00000000-0000-4000-8000-000000000001",
        threadId: command.threadId,
        threadTitle: input.titleOf(command.threadId),
        checkoutId: command.checkoutId,
        repositoryId: input.repositoryId,
        checkoutHead: checkout(command.threadId).observation().head,
        message: "Allow this Git step in the checkout?",
        detail: [command.kind, ...(command.paths ?? []), command.branch]
          .filter((part) => part !== undefined)
          .join("\n"),
      };
    }
    if (path === "/api/code/operation-approvals/confirmations")
      return { approvalId: globalThis.crypto.randomUUID() };
    if (path !== THREAD_COMMAND_PATH.checkout) return undefined;
    const command = JSON.parse(body) as MockGitCommand;
    if (command.kind === "list-code-worktree-refs") {
      const held = new Set([...checkouts.values()].map(({ branch }) => branch));
      return {
        kind: "worktree-refs-listed",
        projectId: command.projectId,
        refs: [...branches].map((name) => ({
          name,
          kind: "local",
          ...(name === "main" ? { isCurrent: true } : {}),
          ...(name === "main" || held.has(name) ? { hasWorktree: true } : {}),
        })),
      };
    }
    if (command.kind === "draft-git-text")
      return {
        kind: "git-draft-state",
        operationId: command.operationId,
        purpose: "commit-message",
        state: "completed",
        title: "Open the thread panes on Environment",
        body: "The sheet now starts on the first pane the thread has instead of always on Context.",
      };
    const mutation = MUTATIONS[command.kind ?? ""];
    if (mutation === undefined || command.threadId === undefined) return undefined;
    const target = checkout(command.threadId);
    const reason = target.run(command, branches);
    return {
      kind: "git-mutation-state",
      operationId: command.operationId,
      gitOperationId: command.gitOperationId,
      mutation,
      state: reason === undefined ? "completed" : "rejected",
      ...(reason === undefined ? { headBranch: target.branch } : { reason }),
    };
  };
  return { checkout, answer };
}
