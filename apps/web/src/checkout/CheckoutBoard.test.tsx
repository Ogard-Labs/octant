import { decodeAggregateVersion } from "@octant/contracts";
import { decodeCodeRepositoryId } from "@octant/contracts/checkout-threads";
import type {
  CodeBoardCard,
  CodeBoardQuery,
  CodeBoardStatus,
  CodeBoardView,
  WorkBoardQuery,
  WorkBoardView,
} from "@octant/contracts";
import type {
  CodeBranchConflictQuery,
  CodeBranchConflicts,
  CodeBranchPreview,
  CodeBranchPreviewQuery,
} from "@octant/contracts/code-branch-preview";
import type { ProjectId } from "@octant/contracts/projects";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  answerClients,
  boardPendingSource,
  codeRequest,
  pendingReader,
  workRequest,
  codeDecisionRequest,
} from "../threadBoard/boardPendingRequests.test-fixtures";
import {
  boardFixtureId,
  boardSource,
  codeBoardCard,
  workBoardCard,
} from "../threadBoard/boardCards.test-fixtures";
import { ListedThreadActivityContext } from "../projects/threadRowShortAge";
import type { ConflictScope } from "./BoardBranchConflicts";
import { CheckoutBoard } from "./CheckoutBoard";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const srcDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const boardCss = readFileSync(resolve(srcDir, "styles/board.css"), "utf-8");
const octantCss = readFileSync(resolve(srcDir, "styles/octant.css"), "utf-8");

const projectA = "00000000-0000-4000-8000-0000000050a1" as ProjectId;
const projectB = "00000000-0000-4000-8000-0000000050a2" as ProjectId;
const COORDINATOR_ID = "00000000-0000-4000-8000-000000005101";

function card(overrides: {
  readonly id: string;
  readonly status: CodeBoardStatus;
  readonly title?: string;
  readonly projectId?: ProjectId;
  readonly recovering?: boolean;
  readonly followUp?: boolean;
  readonly checks?: CodeBoardCard["checks"];
  readonly activeAgents?: number;
  readonly activitySummary?: string;
  readonly planProgress?: CodeBoardCard["planProgress"];
  readonly blockingReason?: string;
  readonly worktree?: CodeBoardCard["worktree"];
  readonly changedFiles?: CodeBoardCard["changedFiles"];
  readonly linkedPullRequest?: CodeBoardCard["linkedPullRequest"];
  readonly reviewState?: CodeBoardCard["reviewState"];
  readonly lastMeaningfulActivityAt?: CodeBoardCard["lastMeaningfulActivityAt"];
  readonly outsideContent?: CodeBoardCard["outsideContent"];
  readonly coordinatorThreadId?: string;
  readonly directorThreadId?: string;
}): CodeBoardCard {
  return {
    threadId: `00000000-0000-4000-8000-0000000051${overrides.id}`,
    projectId: overrides.projectId ?? projectA,
    checkoutId: "00000000-0000-4000-8000-0000000050ff",
    checkoutKind: "existing-worktree",
    title: overrides.title ?? `Thread ${overrides.id}`,
    status: overrides.status,
    statusReason:
      overrides.status === "done"
        ? "delivery-satisfied"
        : overrides.status === "in-progress"
          ? "executing"
          : overrides.status === "waiting"
            ? overrides.recovering
              ? "recovering"
              : "awaiting-input"
            : "idle-unmet-delivery",
    outcomeKind: "opened-pr",
    deliverySatisfaction: overrides.status === "done" ? "done" : "pending",
    providerInstanceId: "00000000-0000-4000-8000-0000000050fe",
    modelId: "model-a",
    executing: overrides.status === "in-progress",
    worktree: overrides.worktree ?? {
      kind: "unavailable",
      checkoutId: "00000000-0000-4000-8000-0000000050ff",
    },
    changedFiles: overrides.changedFiles ?? { kind: "unavailable" },
    linkedPullRequest: overrides.linkedPullRequest ?? { kind: "none", freshness: "fresh" },
    pullRequestSummaries: { items: [], hiddenCount: 0 },
    checks: overrides.checks ?? { freshness: "fresh", state: "unknown" },
    reviewState: overrides.reviewState ?? { freshness: "fresh", state: "unknown" },
    childAgents: {
      active: overrides.activeAgents ?? 0,
      completed: 0,
      failed: 0,
      unacknowledgedResults: 0,
      ...(overrides.activitySummary === undefined
        ? {}
        : { latestSummary: overrides.activitySummary }),
    },
    planProgress: overrides.planProgress ?? { kind: "none" },
    recovery: overrides.recovering
      ? { kind: "recovering", reasons: ["project-projection-missing"] }
      : { kind: "ok" },
    githubFreshness: "fresh",
    ...(overrides.blockingReason === undefined ? {} : { blockingReason: overrides.blockingReason }),
    followUp: overrides.followUp ?? false,
    lastMeaningfulActivityAt: overrides.lastMeaningfulActivityAt ?? null,
    ...(overrides.outsideContent === undefined ? {} : { outsideContent: overrides.outsideContent }),
    ...(overrides.coordinatorThreadId === undefined
      ? {}
      : { coordinatorThreadId: overrides.coordinatorThreadId }),
    ...(overrides.directorThreadId === undefined
      ? {}
      : { directorThreadId: overrides.directorThreadId }),
  } as unknown as CodeBoardCard;
}

function view(
  cards: readonly CodeBoardCard[],
  statuses?: readonly CodeBoardStatus[],
): CodeBoardView {
  return {
    version: 1,
    query: statuses === undefined ? { version: 1 } : { version: 1, statuses: [...statuses] },
    cards: [...cards],
    generatedAt: "2026-07-22T10:00:00.000Z",
  } as unknown as CodeBoardView;
}

const projects = [
  { id: projectA, name: "Project A" },
  { id: projectB, name: "Project B" },
];

/** The card article that owns the thread title, whatever column it is in. */
function cardFor(title: string): HTMLElement {
  const card = screen.getByRole("button", { name: title }).closest("article");
  if (card === null) throw new Error(`Expected a board card for ${title}`);
  return card;
}

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe("CheckoutBoard", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  function branchCard(branch: string, index: number) {
    const item = card({
      id: String(index).padStart(2, "0"),
      title: `Work on ${branch}`,
      status: "ready",
    });
    const checkoutId =
      `00000000-0000-4000-8000-0000000052${String(index).padStart(2, "0")}` as CodeBoardCard["checkoutId"];
    return {
      ...item,
      checkoutId,
      worktree: {
        kind: "available",
        checkoutId,
        path: `/work/${branch}`,
        head: { kind: "branch", name: branch, oid: "0".repeat(40) },
      },
    } as CodeBoardCard;
  }

  it.each([false, true])(
    "groups idle conflicts and opens the pair by keyboard (narrow %s)",
    async (isNarrow) => {
      const user = userEvent.setup();
      const first = branchCard("one", 1);
      const second = branchCard("two", 2);
      const third = branchCard("three", 3);
      const rows = [
        first,
        second,
        third,
        { ...branchCard("outside", 4), projectId: projectB },
        { ...branchCard("busy", 5), executing: true },
        { ...branchCard("done", 6), status: "done" as const },
      ];
      const previewBranches = vi.fn();
      const read = vi.fn(async (_query: CodeBranchConflictQuery): Promise<CodeBranchConflicts> => [
        {
          baseBranch: "release",
          threads: [second.threadId, third.threadId],
          paths: ["src/shared.ts" as never],
        },
        {
          baseBranch: "release",
          threads: [third.threadId, second.threadId],
          paths: ["src/shared.ts" as never],
        },
        {
          baseBranch: "release",
          threads: [first.threadId, branchCard("outside", 4).threadId],
          paths: ["private" as never],
        },
      ]);
      render(
        <CheckoutBoard
          projects={projects}
          isNarrow={isNarrow}
          loadBoard={async () => view(rows)}
          previewBranches={previewBranches}
          conflicts={{ projectId: projectA, revision: "idle", read }}
        />,
      );
      const group = within(await screen.findByRole("status", { name: "Branch conflicts" }));
      expect(read.mock.calls[0]?.[0].sources.map((row) => row.branch)).toEqual([
        "one",
        "two",
        "three",
      ]);
      expect(group.getByText("src/shared.ts")).toBeVisible();
      expect(group.queryByText(/private/)).toBeNull();
      const open = group.getByRole("button", {
        name: /Preview branches.*Work on two.*Work on three/,
      });
      open.focus();
      await user.keyboard("{Enter}");
      const dialog = within(await screen.findByRole("dialog", { name: "Preview branches" }));
      expect(dialog.getByLabelText("Base branch")).toHaveValue("release");
      expect(dialog.getByLabelText(/Select two/)).toBeChecked();
      expect(dialog.getByLabelText(/Select three/)).toBeChecked();
      expect(dialog.getByLabelText(/Select one/)).not.toBeChecked();
      expect(dialog.getByRole("button", { name: "Check branches" })).toBeDisabled();
      expect(previewBranches).not.toHaveBeenCalled();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(open).toHaveFocus());
      expect(read).toHaveBeenCalledTimes(1);
    },
  );

  function activity(
    rows: readonly CodeBoardCard[],
    change: {
      readonly busy?: boolean;
      readonly oid?: string;
      readonly navigationOid?: string;
      readonly branch?: string;
      readonly checkoutId?: CodeBoardCard["checkoutId"];
    } = {},
  ) {
    return {
      navigation: rows.map((row, index) => ({
        threadId: row.threadId,
        projectId: row.projectId,
        executing: index === 1 && change.busy === true,
        checkoutChip: {
          checkoutKind: "existing-worktree" as const,
          label: index === 0 ? "one" : (change.branch ?? "two"),
          headOid: index === 1 && change.navigationOid ? change.navigationOid : "0".repeat(40),
        },
      })),
      threads: rows.map((row, index) => ({
        id: row.threadId,
        projectId: row.projectId,
        checkoutId: index === 1 && change.checkoutId ? change.checkoutId : row.checkoutId,
        version: decodeAggregateVersion(1),
        lifecycle: "active" as const,
      })),
      checkouts: rows.map((row, index) => {
        if (row.worktree.kind !== "available" || row.worktree.head.kind !== "branch")
          throw new Error("Missing test branch");
        return {
          id: row.checkoutId,
          kind: row.checkoutKind,
          availability: "available" as const,
          head: {
            ...row.worktree.head,
            oid: index === 1 && change.oid ? change.oid : row.worktree.head.oid,
          },
        };
      }),
    };
  }

  it("starts on idle without reloading the Board and drops late replies after losing the Project", async () => {
    const first = branchCard("one", 1);
    const second = branchCard("two", 2);
    const rows = [first, second];
    const warning: CodeBranchConflicts = [
      { baseBranch: "main", threads: [first.threadId, second.threadId], paths: [] },
    ];
    const loadBoard = vi.fn(async () => view(rows));
    loadBoard.mockResolvedValueOnce(view([first, { ...second, executing: true }]));
    const previewBranches = vi.fn();
    const read = vi.fn(async (_query: CodeBranchConflictQuery, _signal: AbortSignal) => warning);
    const board = (current?: ReturnType<typeof activity>) => (
      <CheckoutBoard
        projects={projects}
        loadBoard={loadBoard}
        previewBranches={previewBranches}
        {...(current ? { conflicts: { projectId: projectA, revision: "one", read, current } } : {})}
      />
    );
    const { rerender } = render(board(activity(rows, { busy: true })));
    await screen.findByText(first.title);
    expect(read).not.toHaveBeenCalled();
    rerender(board(activity(rows)));
    await screen.findByRole("status", { name: "Branch conflicts" });
    expect(loadBoard).toHaveBeenCalledTimes(1);
    rerender(board(activity(rows, { busy: true })));
    expect(screen.queryByRole("status", { name: "Branch conflicts" })).toBeNull();
    expect(read.mock.calls[0]?.[1].aborted).toBe(true);
    rerender(board(activity(rows)));
    await screen.findByRole("status", { name: "Branch conflicts" });
    expect(loadBoard).toHaveBeenCalledTimes(1);
    let finish: ((answer: CodeBranchConflicts) => void) | undefined;
    read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh board" }));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole("status", { name: "Branch conflicts" })).toBeNull();
    rerender(board());
    expect(read.mock.calls[2]?.[1].aborted).toBe(true);
    finish?.(warning);
    expect(loadBoard).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("status", { name: "Branch conflicts" })).toBeNull();
  });

  it.each(["shared", "linked"])(
    "retires a warning when a thread outside the Board starts using a %s checkout",
    async (kind) => {
      const first = branchCard("one", 1);
      const second = branchCard("two", 2);
      const rows = [first, second];
      const sibling = branchCard("coordinator", 3);
      const loadBoard = vi.fn(async () => view(rows));
      const previewBranches = vi.fn();
      const read = vi.fn(
        async (
          _query: CodeBranchConflictQuery,
          _signal: AbortSignal,
        ): Promise<CodeBranchConflicts> => [
          { baseBranch: "main", threads: [first.threadId, second.threadId], paths: [] },
        ],
      );
      const current = activity(rows);
      const board = (busy: boolean) => {
        const snapshot: ConflictScope["current"] = {
          ...current,
          // The coordinator isn't a card and has no checkout chip of its own.
          navigation: [
            ...current.navigation,
            { projectId: projectA, threadId: sibling.threadId, runningTerminalCount: busy ? 1 : 0 },
          ],
          threads: [
            ...current.threads,
            {
              id: sibling.threadId,
              projectId: projectA,
              checkoutId: kind === "shared" ? second.checkoutId : sibling.checkoutId,
              lifecycle: "active",
              version: decodeAggregateVersion(1),
              ...(kind === "linked"
                ? {
                    linkedCheckouts: [
                      {
                        checkoutId: second.checkoutId,
                        repositoryId: decodeCodeRepositoryId(`repo_${"d".repeat(64)}`),
                        label: "secondary",
                      },
                    ],
                  }
                : {}),
            },
          ],
        };
        return (
          <CheckoutBoard
            projects={projects}
            loadBoard={loadBoard}
            previewBranches={previewBranches}
            conflicts={{ projectId: projectA, revision: "one", read, current: snapshot }}
          />
        );
      };
      const { rerender } = render(board(false));
      const warning = { name: "Branch conflicts" };
      await screen.findByRole("status", warning);
      rerender(board(true));
      expect(screen.queryByRole("status", warning)).toBeNull();
      expect(read.mock.calls[0]?.[1].aborted).toBe(true);
      rerender(board(false));
      await screen.findByRole("status", warning);
      expect(read).toHaveBeenCalledTimes(2);
      expect(loadBoard).toHaveBeenCalledTimes(1);
    },
  );

  it("forgets warning evidence when only the head, branch or checkout changes", async () => {
    const first = branchCard("one", 1);
    const second = branchCard("two", 2);
    const rows = [first, second];
    const loadBoard = vi.fn(async () => view(rows));
    const previewBranches = vi.fn();
    const read = vi.fn(
      async (
        _query: CodeBranchConflictQuery,
        _signal: AbortSignal,
      ): Promise<CodeBranchConflicts> => [
        { baseBranch: "main", threads: [first.threadId, second.threadId], paths: [] },
      ],
    );
    const board = (current: ReturnType<typeof activity>) => (
      <CheckoutBoard
        projects={projects}
        loadBoard={loadBoard}
        previewBranches={previewBranches}
        conflicts={{ projectId: projectA, revision: "one", read, current }}
      />
    );
    const { rerender } = render(board(activity(rows)));
    const warning = { name: "Branch conflicts" };
    await screen.findByRole("status", warning);
    // Another window persisted a new commit. Navigation sees it before bootstrap.
    const navigationOid = "b".repeat(40);
    rerender(board(activity(rows, { navigationOid })));
    expect(screen.queryByRole("status", warning)).toBeNull();
    expect(read.mock.calls[0]?.[1].aborted).toBe(true);
    await screen.findByRole("status", warning);
    rerender(board(activity(rows, { navigationOid, oid: "c".repeat(40) })));
    expect(screen.queryByRole("status", warning)).toBeNull();
    expect(read.mock.calls[1]?.[1].aborted).toBe(true);
    await screen.findByRole("status", warning);
    rerender(board(activity(rows, { branch: "elsewhere" })));
    expect(screen.queryByRole("status", warning)).toBeNull();
    expect(screen.queryByRole("button", { name: "Preview branches" })).toBeNull();
    rerender(board(activity(rows)));
    await screen.findByRole("status", warning);
    rerender(board(activity(rows, { checkoutId: branchCard("other", 3).checkoutId })));
    expect(screen.queryByRole("status", warning)).toBeNull();
    expect(screen.queryByRole("button", { name: "Preview branches" })).toBeNull();
    expect(loadBoard).toHaveBeenCalledTimes(1);
  });

  const cleanPreview = async (query: CodeBranchPreviewQuery): Promise<CodeBranchPreview> => ({
    kind: "preview",
    revision: "d".repeat(64),
    projectId: projectA,
    bindingRevisionId: "binding" as never,
    repositoryId: "repo" as never,
    base: { branch: "main", commit: "a".repeat(40) },
    acceptanceCriteria: query.acceptanceCriteria,
    sources: query.sources.map((source, index) => ({
      ...source,
      commit: (index + 1).toString().repeat(40),
      state: "clean",
      dependsOn: index === 2 ? [1] : [],
    })),
  });

  it("retires an earlier warning when a current manual preview succeeds", async () => {
    const first = branchCard("one", 1);
    const second = branchCard("two", 2);
    const loadBoard = vi.fn(async () => view([first, second]));
    const read = vi.fn(async (): Promise<CodeBranchConflicts> => [
      { baseBranch: "main", threads: [first.threadId, second.threadId], paths: [] },
    ]);
    const user = userEvent.setup();
    render(
      <CheckoutBoard
        projects={projects}
        loadBoard={loadBoard}
        previewBranches={cleanPreview}
        conflicts={{ projectId: projectA, revision: "one", read }}
      />,
    );
    const warning = await screen.findByRole("status", { name: "Branch conflicts" });
    await user.click(within(warning).getByRole("button"));
    const dialog = within(await screen.findByRole("dialog", { name: "Preview branches" }));
    await user.type(dialog.getByLabelText("Acceptance criteria"), "Checks pass");
    await user.click(dialog.getByRole("button", { name: "Check branches" }));
    await dialog.findByText(/No conflicts in this order/);
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Preview branches" })).toHaveFocus(),
    );
    expect(screen.queryByRole("status", { name: "Branch conflicts" })).toBeNull();
    expect(loadBoard).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("orders visible sources by keyboard, shows fresh pins, rechecks the same review and opens its source", async () => {
    const user = userEvent.setup();
    const rows = ["parser", "formatter", "examples"].map(branchCard);
    const onOpenThread = vi.fn();
    const previewBranches = vi.fn(cleanPreview);
    render(
      <CheckoutBoard
        projects={projects}
        loadBoard={async () => view(rows)}
        previewBranches={previewBranches}
        onOpenThread={onOpenThread}
      />,
    );
    const trigger = await screen.findByRole("button", { name: "Preview branches" });
    trigger.focus();
    await user.keyboard("{Enter}");
    const dialog = within(await screen.findByRole("dialog", { name: "Preview branches" }));
    const check = dialog.getByRole("button", { name: "Check branches" });
    expect(check).toBeDisabled();
    await user.type(dialog.getByLabelText("Base branch"), "main");
    await user.type(dialog.getByLabelText("Acceptance criteria"), "Tests pass");
    for (const row of rows) {
      dialog.getByLabelText(new RegExp(`from ${row.title}$`)).focus();
      await user.keyboard(" ");
    }
    dialog.getByRole("button", { name: "Move formatter up" }).focus();
    await user.keyboard("{Enter}");
    await user.click(check);
    expect(previewBranches.mock.calls[0]?.[0].sources.map((row) => row.branch)).toEqual([
      "formatter",
      "parser",
      "examples",
    ]);
    expect(await dialog.findByText("a".repeat(40))).toBeVisible();
    expect(dialog.getByText("3".repeat(40))).toBeVisible();
    expect(dialog.getByText(/Depends on 1/)).toBeVisible();
    expect(dialog.queryByRole("button", { name: "Integrate" })).toBeNull();
    previewBranches.mockResolvedValueOnce({ kind: "refused", step: 3, message: "Source 3 moved." });
    await user.click(dialog.getByRole("button", { name: "Recheck" }));
    expect(previewBranches.mock.calls[1]?.[0].expectedRevision).toBe("d".repeat(64));
    // The refused place in the order is said by its thread's name.
    expect(await dialog.findByRole("alert")).toHaveTextContent("Work on examples: Source 3 moved.");
    expect(dialog.queryByText("a".repeat(40))).toBeNull();
    await user.click(dialog.getByRole("button", { name: "Open Work on parser" }));
    expect(onOpenThread).toHaveBeenCalledWith({ projectId: projectA, threadId: rows[0]?.threadId });
  });

  it("keeps the draft through refresh and drops the reviewed pins when a selected checkout moves", async () => {
    const rows = ["parser", "formatter", "examples"].map(branchCard);
    const loadBoard = vi.fn(async () => view(rows));
    let resolveBoard: ((value: CodeBoardView) => void) | undefined;
    const previewBranches = vi.fn(
      async (query: CodeBranchPreviewQuery): Promise<CodeBranchPreview> => ({
        kind: "preview",
        revision: "c".repeat(64),
        projectId: projectA,
        bindingRevisionId: "binding" as never,
        repositoryId: "repo" as never,
        base: { branch: "main", commit: "a".repeat(40) },
        acceptanceCriteria: query.acceptanceCriteria,
        sources: query.sources.map((source) => ({
          ...source,
          commit: "b".repeat(40),
          state: "clean",
          dependsOn: [],
        })),
      }),
    );
    render(
      <CheckoutBoard projects={projects} loadBoard={loadBoard} previewBranches={previewBranches} />,
    );
    const trigger = await screen.findByRole("button", { name: "Preview branches" });
    const refresh = screen.getByRole("button", { name: "Refresh board" });
    fireEvent.click(trigger);
    const dialog = within(await screen.findByRole("dialog", { name: "Preview branches" }));
    fireEvent.change(dialog.getByLabelText("Base branch"), { target: { value: "main" } });
    fireEvent.change(dialog.getByLabelText("Acceptance criteria"), { target: { value: "Test" } });
    for (const branch of ["formatter", "parser"])
      fireEvent.click(dialog.getByLabelText(new RegExp("Select " + branch)));
    fireEvent.click(dialog.getByRole("button", { name: "Check branches" }));
    const pin = await dialog.findByText("a".repeat(40));
    loadBoard.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveBoard = resolve;
        }),
    );
    fireEvent.click(refresh);
    await waitFor(() => expect(dialog.getByRole("button", { name: "Recheck" })).toBeDisabled());
    expect(pin).toBeVisible();
    expect(dialog.getByLabelText("Acceptance criteria")).toHaveValue("Test");
    resolveBoard?.(view(["parser", "formatter", "another"].map(branchCard)));
    await waitFor(() => expect(dialog.getByRole("button", { name: "Recheck" })).toBeEnabled());
    expect(pin).toBeVisible();
    expect(dialog.getByText(/1\. Work on formatter/)).toBeVisible();
    loadBoard.mockResolvedValueOnce(
      view(
        rows.map((row) =>
          row.title === "Work on parser" && row.worktree.kind === "available"
            ? ({
                ...row,
                worktree: {
                  ...row.worktree,
                  head: { kind: "branch", name: "parser", oid: "f".repeat(40) },
                },
              } as CodeBoardCard)
            : row,
        ),
      ),
    );
    fireEvent.click(refresh);
    expect(await dialog.findByRole("alert")).toHaveTextContent("Selected branches changed");
    expect(pin).not.toBeInTheDocument();
    expect(dialog.getByLabelText(/Select formatter/)).toBeChecked();
    expect(dialog.getByLabelText(/Select parser/)).not.toBeChecked();
    expect(dialog.getByLabelText("Base branch")).toHaveValue("main");
    expect(dialog.getByLabelText("Acceptance criteria")).toHaveValue("Test");
    loadBoard.mockResolvedValueOnce(view([]));
    fireEvent.click(refresh);
    await waitFor(() => expect(dialog.queryByLabelText(/Select formatter/)).toBeNull());
    expect(dialog.getByLabelText("Acceptance criteria")).toHaveValue("Test");
    expect(dialog.getByRole("button", { name: "Check branches" })).toBeDisabled();
  });

  it("limits the selection to six and discards an answer arriving after an edit", async () => {
    const user = userEvent.setup();
    const rows = ["one", "two", "three", "four", "five", "six", "seven"].map(branchCard);
    let finish: ((value: CodeBranchPreview) => void) | undefined;
    const previewBranches = vi.fn(
      (_query: CodeBranchPreviewQuery, _signal: AbortSignal) =>
        new Promise<CodeBranchPreview>((resolve) => {
          finish = resolve;
        }),
    );
    render(
      <CheckoutBoard
        projects={projects}
        isNarrow
        loadBoard={async () => view(rows)}
        previewBranches={previewBranches}
      />,
    );
    const trigger = await screen.findByRole("button", { name: "Preview branches" });
    await user.click(trigger);
    const dialog = within(await screen.findByRole("dialog", { name: "Preview branches" }));
    fireEvent.change(dialog.getByLabelText("Base branch"), { target: { value: "main" } });
    fireEvent.change(dialog.getByLabelText("Acceptance criteria"), { target: { value: "Test" } });
    for (const row of rows.slice(0, 6))
      fireEvent.click(dialog.getByLabelText(new RegExp(`from ${row.title}$`)));
    expect(dialog.getByLabelText(/Select seven/)).toBeDisabled();
    fireEvent.click(dialog.getByRole("button", { name: "Check branches" }));
    fireEvent.click(dialog.getByRole("button", { name: "Move one down" }));
    expect(previewBranches.mock.calls[0]?.[1].aborted).toBe(true);
    finish?.({ kind: "refused", message: "Late result" });
    await user.tab();
    expect(screen.queryByText("Late result")).toBeNull();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("combines both host reads in one lane with separate unread, pending and open targets", async () => {
    const code = card({ id: "01", title: "Build", status: "waiting" });
    const work = {
      threadId: code.threadId,
      projectId: projectB,
      title: "Brief",
      status: "waiting",
      statusReason: "awaiting-input",
      deliveryTarget: "Write a brief",
      deliverySatisfaction: "pending",
      providerInstanceId: code.providerInstanceId,
      modelId: code.modelId,
      executing: false,
      binding: { kind: "unbound" },
      activeRequest: { kind: "none" },
      artifacts: { count: 0 },
      citations: { count: 0, staleCount: 0 },
      goal: { kind: "none" },
      childRuns: { active: 0, completed: 0, failed: 0, unacknowledgedResults: 0 },
      pullRequestSummaries: { items: [], hiddenCount: 0 },
      recovery: { kind: "ok" },
      staleEvidence: false,
      followUp: false,
      lastMeaningfulActivityAt: null,
    };
    const loadCheckout = vi.fn(async () => view([code]));
    const loadFolder = vi.fn(
      async (query: WorkBoardQuery) =>
        ({ version: 1, query, cards: [work] }) as unknown as WorkBoardView,
    );
    const openWork = vi.fn();
    const openCode = vi.fn();
    const clients = answerClients();
    const request = workRequest({
      threadId: String(code.threadId),
      threadTitle: "Brief",
      kind: "approval",
      text: "Use template?",
      minutesAgo: 5,
    });
    render(
      <CheckoutBoard
        loadBoard={loadCheckout}
        onOpenThread={openCode}
        pendingRequests={boardPendingSource(pendingReader([request]), clients)}
        projects={projects}
        storage={memoryStorage()}
        folder={{
          loadBoard: loadFolder,
          onOpenThread: openWork,
          unreadThreadIds: new Set([String(code.threadId)]),
        }}
      />,
    );
    const lane = await screen.findByRole("region", { name: "Needs you (2)" });
    expect(await within(cardFor("Brief")).findByText(/Use template/)).toBeVisible();
    expect(within(cardFor("Build")).queryByText(/Use template/)).toBeNull();
    expect(within(cardFor("Brief")).getByText("Unread")).toBeInTheDocument();
    expect(within(cardFor("Build")).queryByText("Unread")).toBeNull();
    fireEvent.click(within(lane).getByRole("button", { name: "Brief" }));
    fireEvent.click(within(lane).getByRole("button", { name: "Build" }));
    expect(openCode).toHaveBeenCalledExactlyOnceWith({
      threadId: code.threadId,
      projectId: projectA,
    });
    expect(openWork).toHaveBeenCalledExactlyOnceWith({
      threadId: code.threadId,
      projectId: projectB,
    });
    fireEvent.click(within(cardFor("Brief")).getByRole("button", { name: "Allow once" }));
    await waitFor(() =>
      expect(clients.workRequestClient.execute).toHaveBeenCalledWith({
        kind: "resolve-work-request",
        requestId: `request-${String(code.threadId)}`,
        expectedVersion: 7,
        resolution: { kind: "approval", approved: true },
      }),
    );
    expect(clients.checkoutThreadClient.executeOperation).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "brief" } });
    await waitFor(() => expect(loadFolder).toHaveBeenCalledWith({ version: 1, text: "brief" }));
    expect(loadCheckout).toHaveBeenCalledWith({ version: 1, text: "brief" });
  });

  it("keeps the available projection visible when a host refuses the other read", async () => {
    render(
      <CheckoutBoard
        loadBoard={async () => view([card({ id: "02", status: "ready", title: "Import" })])}
        projects={projects}
        storage={memoryStorage()}
        folder={{
          loadBoard: async () => {
            throw new Error("Unavailable");
          },
        }}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Some threads could not be loaded");
    expect(screen.getByRole("button", { name: "Import" })).toBeVisible();
  });

  it("overlays client unread without reading unread from the server card", async () => {
    const loadBoard = vi.fn(async () =>
      view([
        card({ id: "01", status: "ready", title: "Unread thread" }),
        card({ id: "02", status: "ready", title: "Read thread" }),
      ]),
    );
    render(
      <CheckoutBoard
        loadBoard={loadBoard}
        onOpenThread={() => undefined}
        projects={projects}
        storage={memoryStorage()}
        unreadThreadIds={new Set(["00000000-0000-4000-8000-000000005101"])}
      />,
    );

    await screen.findByRole("button", { name: "Unread thread" });
    expect(within(cardFor("Unread thread")).getByText("Unread")).toHaveClass("sr-only");
    expect(cardFor("Unread thread").querySelector(".unread")).toBeNull();
    expect(within(cardFor("Read thread")).queryByText("Unread")).toBeNull();
  });

  it("says No Project on the card of a thread that belongs to no listed Project", async () => {
    const loadBoard = vi.fn(async () =>
      view([
        card({
          id: "01",
          status: "waiting",
          title: "Loose thread",
          projectId: "00000000-0000-4000-8000-0000000050c9" as ProjectId,
          lastMeaningfulActivityAt: "2026-07-22T08:00:00.000Z" as never,
        }),
      ]),
    );
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);

    await screen.findByRole("button", { name: "Loose thread" });
    expect(cardFor("Loose thread").querySelector(".board-card-eyebrow")).toHaveTextContent(
      /^No Project/,
    );
  });

  it("ages a card by its thread's own last move, as the sidebar row does, not by the host's last look at it", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-07-22T10:00:00.000Z"), toFake: ["Date"] });
    try {
      const loadBoard = vi.fn(async () =>
        view([
          card({
            id: "01",
            status: "waiting",
            title: "Listed thread",
            lastMeaningfulActivityAt: "2026-07-22T09:59:40.000Z" as never,
          }),
          card({
            id: "02",
            status: "waiting",
            title: "Unlisted thread",
            lastMeaningfulActivityAt: "2026-07-22T08:00:00.000Z" as never,
          }),
        ]),
      );
      render(
        <ListedThreadActivityContext
          value={new Map([["00000000-0000-4000-8000-000000005101", "2026-07-19T09:00:00.000Z"]])}
        >
          <CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />
        </ListedThreadActivityContext>,
      );

      await screen.findByRole("button", { name: "Listed thread" });
      expect(cardFor("Listed thread").querySelector(".board-card-eyebrow time")).toHaveTextContent(
        /^3d$/,
      );
      expect(
        cardFor("Unlisted thread").querySelector(".board-card-eyebrow time"),
      ).toHaveTextContent(/^2h$/);
      // The lane orders by the same time, so the newer age stands first.
      expect(
        cardFor("Unlisted thread").compareDocumentPosition(cardFor("Listed thread")) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("draws only the lanes that hold a thread, all of them on All columns, and opens a thread", async () => {
    const loadBoard = vi.fn(async () =>
      view([
        card({ id: "01", status: "ready", title: "Paused thread" }),
        card({ id: "02", status: "done", title: "Done thread" }),
      ]),
    );
    const onOpenThread = vi.fn();
    render(
      <CheckoutBoard
        loadBoard={loadBoard}
        onOpenThread={onOpenThread}
        projects={projects}
        storage={memoryStorage()}
      />,
    );
    const lanes = () =>
      screen
        .getAllByRole("region", { name: /\(\d+\)$/ })
        .map((lane) => lane.getAttribute("aria-label"));

    await screen.findByRole("button", { name: "Paused thread" });
    expect(lanes()).toEqual(["Paused (1)", "Settled (1)"]);
    expect(document.querySelector(".board-empty-summary")).toHaveTextContent(
      "Empty Needs you · Working · Finished · Waiting",
    );

    const user = userEvent.setup();
    // The page head holds the title and its Refresh; how the lanes are drawn is View's.
    expect(document.querySelectorAll(".surface-header button")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "View" }));
    const columns = await screen.findByRole("group", { name: "Columns" });
    expect(within(columns).getByRole("button", { name: "Focus" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(columns).getByRole("button", { name: "All columns" }));
    expect(lanes()).toEqual([
      "Needs you (0)",
      "Working (0)",
      "Finished (0)",
      "Waiting (0)",
      "Paused (1)",
      "Settled (1)",
    ]);
    expect(document.querySelector(".board-empty-summary")).toBeNull();
    // A mark an older release left keeps its thread in the last lane.
    expect(
      within(screen.getByRole("region", { name: "Settled (1)" })).getByText("Done thread"),
    ).toBeVisible();
    // The choice is a view of the same read, never a new question to the host.
    expect(loadBoard).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Paused thread" }));
    expect(onOpenThread).toHaveBeenCalledWith({
      threadId: "00000000-0000-4000-8000-000000005101",
      projectId: projectA,
    });
  });

  it("parts what asks the person from what finished, and what waits on something else", async () => {
    const waiting = (id: string, title: string, statusReason: string) =>
      ({ ...card({ id, status: "waiting", title }), statusReason }) as CodeBoardCard;
    render(
      <CheckoutBoard
        loadBoard={async () =>
          view([
            waiting("01", "Asks a question", "awaiting-input"),
            waiting("02", "Asks to decide", "decision-pending"),
            waiting("03", "Came to an end", "delivery-waiting"),
            waiting("04", "Catches up", "recovering"),
          ])
        }
        projects={projects}
        storage={memoryStorage()}
      />,
    );

    const needsYou = await screen.findByRole("region", { name: "Needs you (2)" });
    expect(within(needsYou).getByText("Asks a question")).toBeVisible();
    expect(within(needsYou).getByText("Asks to decide")).toBeVisible();
    const finished = screen.getByRole("region", { name: "Finished (1)" });
    expect(within(finished).getByText("Came to an end")).toBeVisible();
    // The heading says once what every card under it waits for.
    expect(within(finished).getByText("Not settled yet")).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "Waiting (1)" })).getByText("Catches up"),
    ).toBeVisible();
  });

  it.each(["card", "list"])(
    "settles a finished checkout or folder thread from its %s, and offers it on no other",
    async (layout) => {
      const user = userEvent.setup();
      const settled = new Set<string>();
      const all = boardSource(
        [
          codeBoardCard("01", "Fix the parser"),
          codeBoardCard("02", "A worker's thread"),
          codeBoardCard("03", "Asks a question", { statusReason: "awaiting-input" }),
        ],
        [workBoardCard("04", "Quarterly brief")],
      );
      const settleListed = vi.fn(({ threadId }: { readonly threadId: string }) =>
        threadId === boardFixtureId("02")
          ? undefined
          : async () => {
              settled.add(threadId);
              return true;
            },
      );
      const listed = <T extends { readonly cards: ReadonlyArray<{ readonly threadId: unknown }> }>(
        read: T,
      ): T => ({ ...read, cards: read.cards.filter((c) => !settled.has(String(c.threadId))) });
      const storage = memoryStorage();
      storage.setItem("octant.code.board.layout", layout === "list" ? "list" : "board");
      render(
        <CheckoutBoard
          loadBoard={async (query) => listed(await all.loadCheckout(query))}
          projects={projects}
          settleListed={settleListed}
          storage={storage}
          folder={{ loadBoard: async (query) => listed(await all.loadFolder(query)) }}
        />,
      );

      await screen.findByRole("region", { name: "Finished (3)" });
      expect(
        screen
          .getAllByRole("button", { name: /^Settle/ })
          .map((button) => button.getAttribute("aria-label"))
          .toSorted(),
      ).toEqual(["Settle: Fix the parser", "Settle: Quarterly brief"]);
      expect(settleListed).toHaveBeenCalledWith({ mode: "work", threadId: boardFixtureId("04") });

      // Settled under the pointer, the card leaves at once: it has been dealt with.
      const board = document.querySelector(".code-board__body");
      if (board === null) throw new Error("Expected the board");
      fireEvent.pointerEnter(board, { pointerType: "mouse" });
      await user.click(screen.getByRole("button", { name: "Settle: Quarterly brief" }));
      const lane = await screen.findByRole("region", { name: "Finished (2)" });
      expect(within(lane).queryByText("Quarterly brief")).toBeNull();
      await waitFor(() => expect(lane).toContainElement(document.activeElement as HTMLElement));

      await user.click(screen.getByRole("button", { name: "Settle: Fix the parser" }));
      await screen.findByRole("region", { name: "Finished (1)" });
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "A worker's thread" })).toHaveFocus(),
      );
    },
  );

  it("keeps a card whose Settle the host refused, with its count and the focus", async () => {
    const { loadCheckout } = boardSource([codeBoardCard("01", "Fix the parser")]);
    render(
      <CheckoutBoard
        loadBoard={loadCheckout}
        projects={projects}
        settleListed={() => async () => false}
        storage={memoryStorage()}
      />,
    );
    const settle = await screen.findByRole("button", { name: "Settle: Fix the parser" });
    await userEvent.click(settle);
    await waitFor(() => expect(settle).toHaveAttribute("aria-busy", "false"));
    expect(settle).toHaveFocus();
    expect(screen.getByRole("region", { name: "Finished (1)" })).toContainElement(settle);
    expect(loadCheckout).toHaveBeenCalledOnce();
  });

  it("keeps the loaded board when its host re-renders with a fresh callback", async () => {
    const loadBoard = vi.fn(async (_query: CodeBoardQuery) =>
      view([card({ id: "01", status: "ready" })]),
    );
    const storage = memoryStorage();
    const { rerender } = render(
      <CheckoutBoard
        loadBoard={(query) => loadBoard(query)}
        projects={projects}
        storage={storage}
      />,
    );

    await screen.findByText("Thread 01");
    expect(loadBoard).toHaveBeenCalledTimes(1);

    // The shell re-renders constantly while threads stream. A new inline
    // callback each time is not a new question about the board, and treating
    // it as one dropped the board back to "Loading" over and over.
    rerender(
      <CheckoutBoard
        loadBoard={(query) => loadBoard(query)}
        projects={projects}
        storage={storage}
      />,
    );

    expect(screen.getByText("Thread 01")).toBeVisible();
    expect(screen.queryByText("Loading board")).toBeNull();
    expect(loadBoard).toHaveBeenCalledTimes(1);
  });

  it("switches to Project grouping without issuing another board query", async () => {
    const loadBoard = vi.fn(async () =>
      view([
        card({ id: "01", status: "ready", projectId: projectA, title: "A thread" }),
        card({ id: "02", status: "waiting", projectId: projectB, title: "B thread" }),
      ]),
    );
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);

    await screen.findByRole("region", { name: "Paused (1)" });
    expect(loadBoard).toHaveBeenCalledTimes(1);

    // Status grouping: the column header states the status visibly, so the card
    // carries it for assistive technology instead of relying on the dot color.
    const statusStatus = within(cardFor("A thread")).getByText("Paused");
    expect(statusStatus).toHaveClass("sr-only");

    fireEvent.click(screen.getByRole("button", { name: "View" }));
    fireEvent.click(await screen.findByRole("button", { name: "Project" }));

    expect(await screen.findByRole("region", { name: "Project A (1)" })).toBeVisible();
    // Only status lanes can be empty, so only they have the Columns choice.
    expect(screen.queryByRole("group", { name: "Columns" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Project B (1)" })).toBeVisible();
    // Project grouping: no column states the status, so every card shows it as
    // a visible chip rather than a colored dot alone.
    const projectStatus = within(cardFor("A thread")).getByText("Paused");
    expect(projectStatus).toBeVisible();
    expect(projectStatus).not.toHaveClass("sr-only");
    expect(within(cardFor("B thread")).getByText("Needs you")).toBeVisible();
    // Grouping is a pure client projection: no additional server query.
    expect(loadBoard).toHaveBeenCalledTimes(1);
  });

  it("re-queries with an explicit status filter and can restore the all-status default", async () => {
    const loadBoard = vi.fn(async (query: CodeBoardQuery) => {
      const statuses = query.statuses ?? (["ready", "in-progress", "waiting", "done"] as const);
      const all = [
        card({ id: "01", status: "ready", title: "Ready thread" }),
        card({ id: "02", status: "waiting", title: "Asking thread" }),
      ];
      return view(
        all.filter((c) => statuses.includes(c.status)),
        query.statuses,
      );
    });
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);

    await screen.findByText("Ready thread");
    expect(loadBoard).toHaveBeenLastCalledWith({ version: 1 });
    expect(screen.queryByRole("checkbox", { name: "Paused" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Filter" }));

    expect(screen.queryByRole("checkbox", { name: "Settled" })).toBeNull();
    // Unchecking Paused leaves an explicit, summarized status filter.
    fireEvent.click(await screen.findByRole("checkbox", { name: "Paused" }));
    await waitFor(() =>
      expect(loadBoard).toHaveBeenLastCalledWith({
        version: 1,
        statuses: ["waiting", "in-progress"],
      }),
    );
    expect(screen.getByText("4 statuses")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    await waitFor(() => expect(loadBoard).toHaveBeenLastCalledWith({ version: 1 }));
  });

  it("leaves a status the filters hide out of the lanes and out of the line naming the empty ones", async () => {
    const loadBoard = vi.fn(async (query: CodeBoardQuery) =>
      view([card({ id: "02", status: "waiting", title: "Waiting thread" })], query.statuses),
    );
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);
    await screen.findByText("Waiting thread");
    const summary = () => document.querySelector(".board-empty-summary")?.textContent;
    expect(summary()).toBe("Empty Working · Finished · Waiting · Paused");

    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Paused" }));
    await waitFor(() => expect(summary()).toBe("Empty Working · Finished · Waiting"));
  });

  it("keeps advanced filters in a bar above the lanes and summarizes active choices", async () => {
    const loadBoard = vi.fn(async () => view([card({ id: "01", status: "ready" })]));
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);

    await screen.findByText("Thread 01");
    expect(screen.queryByRole("group", { name: "Filter" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Project" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Pull request" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    const panel = await screen.findByRole("group", { name: "Filter" });
    expect(within(panel).getByRole("checkbox", { name: "Needs you" })).toBeChecked();
    const user = userEvent.setup();
    await user.click(within(panel).getByRole("combobox", { name: "Project" }));
    await user.click(await screen.findByRole("option", { name: "Project B" }));
    await user.click(screen.getByRole("combobox", { name: "Pull request" }));
    await user.click(await screen.findByRole("option", { name: "Open" }));

    await waitFor(() =>
      expect(loadBoard).toHaveBeenLastCalledWith({
        version: 1,
        projectIds: [projectB],
        pullRequest: "open",
      }),
    );
    expect(screen.getByRole("button", { name: "Filter, 2 active" })).toBeVisible();
    const activeFilters = screen.getByRole("status", { name: "Active filters" });
    expect(within(activeFilters).getByText("Project B")).toBeVisible();
    expect(within(activeFilters).getByText("Open PR")).toBeVisible();

    const reset = within(panel).getByRole("button", { name: "Reset filters" });
    reset.focus();
    await user.keyboard("{Enter}");
    expect(reset).toBeDisabled();
    expect(within(panel).getByRole("checkbox", { name: "Needs you" })).toHaveFocus();
    await waitFor(() => expect(loadBoard).toHaveBeenLastCalledWith({ version: 1 }));
    expect(screen.getByRole("button", { name: "Filter" })).toBeVisible();

    fireEvent.keyDown(within(panel).getByRole("checkbox", { name: "Needs you" }), {
      key: "Escape",
    });
    expect(screen.queryByRole("group", { name: "Filter" })).not.toBeInTheDocument();
    // Escape closes the bar the person was in, so focus goes back to the
    // control that opened it rather than falling to the document body.
    expect(screen.getByRole("button", { name: "Filter" })).toHaveFocus();
  });

  it("shows a typed search term as typed in the active filters, not as an uppercase label", async () => {
    const loadBoard = vi.fn(async () => view([card({ id: "01", status: "ready" })]));
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);

    await screen.findByText("Thread 01");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search threads" }), {
      target: { value: "MixedCase term" },
    });
    await waitFor(() =>
      expect(loadBoard).toHaveBeenLastCalledWith({ version: 1, text: "MixedCase term" }),
    );

    const activeFilters = screen.getByRole("status", { name: "Active filters" });
    // The tag recipe uppercases labels; a tag carrying what the person typed
    // opts out via the value modifier so the term renders verbatim.
    const searchTag = within(activeFilters).getByText("Search: MixedCase term");
    expect(searchTag).toHaveClass("tag", "tag-value");

    // Fixed-vocabulary filter labels stay plain tags and keep the label look.
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("combobox", { name: "Pull request" }));
    await user.click(await screen.findByRole("option", { name: "Open" }));
    expect(await within(activeFilters).findByText("Open PR")).not.toHaveClass("tag-value");
    // A Project name is user-entered text too, so its tag renders verbatim.
    await user.click(screen.getByRole("combobox", { name: "Project" }));
    await user.click(await screen.findByRole("option", { name: "Project B" }));
    expect(await within(activeFilters).findByText("Project B")).toHaveClass("tag", "tag-value");
  });

  it("keeps checkout and delivery detail off the board card", async () => {
    const loadBoard = vi.fn(async () =>
      view([card({ id: "01", status: "waiting", title: "Waiting thread" })]),
    );
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);

    await screen.findByText("Waiting thread");
    // The card is title, eyebrow, and one line; the detail rows belong to
    // the list view and the thread itself.
    expect(screen.queryByText("Delivery target")).toBeNull();
    expect(screen.queryByText("Details")).toBeNull();
    expect(cardFor("Waiting thread").querySelector(".board-card-eyebrow")).toHaveTextContent(
      "Project A",
    );
  });

  it("puts a small mark on the card of a thread that read outside content", async () => {
    const loadBoard = vi.fn(async () =>
      view([
        card({ id: "01", status: "ready", title: "Flagged thread", outsideContent: "flagged" }),
        card({ id: "02", status: "ready", title: "Reading thread", outsideContent: "read" }),
        card({ id: "03", status: "ready", title: "Local thread" }),
      ]),
    );
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);

    await screen.findByText("Flagged thread");
    const flagged = within(cardFor("Flagged thread")).getByRole("img", {
      name: "Octant Shield flagged outside content this thread read",
    });
    expect(flagged).toHaveAttribute("data-found", "true");
    expect(
      within(cardFor("Reading thread")).getByRole("img", {
        name: "This thread read outside content",
      }),
    ).toHaveAttribute("data-found", "false");
    expect(cardFor("Local thread").querySelector(".board-card-outside")).toBeNull();
    // A mark, never a prompt: the card offers nothing to answer.
    expect(within(cardFor("Flagged thread")).queryAllByRole("button")).toHaveLength(1);
  });

  it("lets the person mark an unconfirmed merge resolved and re-reads the board", async () => {
    const workId = "00000000-0000-4000-8000-0000000052a1";
    const waiting = {
      ...card({ id: "11", status: "waiting", title: "Merged maybe" }),
      unconfirmedPullRequestSteps: [{ workId, action: "merge" }],
    } as unknown as CodeBoardCard;
    const loadBoard = vi
      .fn<(query: CodeBoardQuery) => Promise<CodeBoardView>>()
      .mockResolvedValueOnce(view([waiting]))
      .mockResolvedValue(view([card({ id: "11", status: "ready", title: "Merged maybe" })]));
    const resolveUnconfirmedStep = vi
      .fn()
      .mockResolvedValueOnce({ status: "refused", message: "Code thread is unauthorized." })
      .mockResolvedValue({ status: "resolved" });
    render(
      <CheckoutBoard
        loadBoard={loadBoard}
        projects={projects}
        resolveUnconfirmedStep={resolveUnconfirmedStep}
        storage={memoryStorage()}
      />,
    );

    await screen.findByText("Merged maybe");
    await userEvent.click(
      within(cardFor("Merged maybe")).getByRole("button", {
        name: "Mark the unconfirmed merge resolved",
      }),
    );
    await userEvent.click(await screen.findByRole("button", { name: "It went through" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Code thread is unauthorized.");
    expect(loadBoard).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "It went through" }));
    await waitFor(() => expect(loadBoard).toHaveBeenCalledTimes(2));
    expect(resolveUnconfirmedStep).toHaveBeenLastCalledWith(waiting, workId, "happened");
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Mark the unconfirmed merge resolved" }),
      ).toBeNull(),
    );
  });

  it("leaves a coordinator off the board and names a worker's coordinator on its card", async () => {
    const loadBoard = vi.fn(async () =>
      view([
        card({ id: "01", status: "ready", title: "Backlog coordinator" }),
        card({
          id: "02",
          status: "in-progress",
          title: "Fix the flaky test",
          coordinatorThreadId: COORDINATOR_ID,
        }),
        card({ id: "03", status: "ready", title: "Ordinary thread" }),
      ]),
    );
    render(
      <CheckoutBoard
        coordinators={{ titleByCoordinator: new Map([[COORDINATOR_ID, "Backlog coordinator"]]) }}
        loadBoard={loadBoard}
        projects={projects}
        storage={memoryStorage()}
      />,
    );

    await screen.findByText("Fix the flaky test");
    expect(screen.queryByRole("button", { name: "Backlog coordinator" })).toBeNull();
    expect(within(cardFor("Fix the flaky test")).getByText("Backlog coordinator")).toBeVisible();
    expect(cardFor("Ordinary thread").querySelector(".board-card-coordinator")).toBeNull();
  });

  it("lists no worker cards and no Coordinator filter when Show workers is off for the Project", async () => {
    const loadBoard = vi.fn(async () =>
      view([
        card({
          id: "02",
          status: "in-progress",
          title: "Fix the flaky test",
          coordinatorThreadId: COORDINATOR_ID,
        }),
        card({ id: "03", status: "ready", title: "Ordinary thread" }),
      ]),
    );
    render(
      <CheckoutBoard
        coordinators={{
          titleByCoordinator: new Map([[COORDINATOR_ID, "Backlog coordinator"]]),
          projectByCoordinator: new Map([[COORDINATOR_ID, String(projects[0]?.id)]]),
          workersOnBoard: () => false,
        }}
        loadBoard={loadBoard}
        projects={projects}
        storage={memoryStorage()}
      />,
    );
    await screen.findByText("Ordinary thread");
    expect(screen.queryByText("Fix the flaky test")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    const panel = await screen.findByRole("group", { name: "Filter" });
    expect(within(panel).queryByRole("combobox", { name: "Coordinator" })).toBeNull();
  });

  it("marks a worker's card with the worker mark when Show workers is on", async () => {
    render(
      <CheckoutBoard
        coordinators={{
          titleByCoordinator: new Map([[COORDINATOR_ID, "Backlog coordinator"]]),
          projectByCoordinator: new Map([[COORDINATOR_ID, String(projects[0]?.id)]]),
          workersOnBoard: () => true,
        }}
        loadBoard={vi.fn(async () =>
          view([
            card({
              id: "02",
              status: "in-progress",
              title: "Fix the flaky test",
              coordinatorThreadId: COORDINATOR_ID,
            }),
          ]),
        )}
        projects={projects}
        storage={memoryStorage()}
      />,
    );
    await screen.findByText("Fix the flaky test");
    expect(
      within(cardFor("Fix the flaky test")).getByRole("img", {
        name: "Worker of Backlog coordinator",
      }),
    ).toBeVisible();
  });

  it("names the coordinator a person put a thread under, without a worker's mark or hiding it", async () => {
    render(
      <CheckoutBoard
        coordinators={{
          titleByCoordinator: new Map([[COORDINATOR_ID, "Backlog coordinator"]]),
          projectByCoordinator: new Map([[COORDINATOR_ID, String(projects[0]?.id)]]),
          workersOnBoard: () => false,
        }}
        loadBoard={vi.fn(async () =>
          view([
            card({
              id: "02",
              status: "in-progress",
              title: "Fix the login",
              directorThreadId: COORDINATOR_ID,
            }),
          ]),
        )}
        projects={projects}
        storage={memoryStorage()}
      />,
    );
    await screen.findByText("Fix the login");
    expect(cardFor("Fix the login")).toHaveTextContent("Backlog coordinator");
    expect(within(cardFor("Fix the login")).queryByRole("img", { name: /Worker of/ })).toBeNull();
  });

  it("filters the board to one coordinator's workers from the filter bar", async () => {
    const loadBoard = vi.fn(async (_query: CodeBoardQuery) =>
      view([card({ id: "02", status: "ready", coordinatorThreadId: COORDINATOR_ID })]),
    );
    render(
      <CheckoutBoard
        coordinators={{ titleByCoordinator: new Map([[COORDINATOR_ID, "Backlog coordinator"]]) }}
        loadBoard={loadBoard}
        projects={projects}
        storage={memoryStorage()}
      />,
    );
    await screen.findByText("Thread 02");
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    const panel = await screen.findByRole("group", { name: "Filter" });
    const user = userEvent.setup();
    await user.click(within(panel).getByRole("combobox", { name: "Coordinator" }));
    await user.click(await screen.findByRole("option", { name: "Backlog coordinator" }));
    await waitFor(() =>
      expect(loadBoard).toHaveBeenLastCalledWith({
        version: 1,
        coordinatorThreadId: COORDINATOR_ID,
      }),
    );
    const activeFilters = screen.getByRole("status", { name: "Active filters" });
    expect(within(activeFilters).getByText("Workers of Backlog coordinator")).toBeVisible();
  });

  it("offers no Coordinator filter when the window has no coordinators", async () => {
    render(
      <CheckoutBoard
        loadBoard={vi.fn(async () => view([card({ id: "01", status: "ready" })]))}
        projects={projects}
        storage={memoryStorage()}
      />,
    );
    await screen.findByText("Thread 01");
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    const panel = await screen.findByRole("group", { name: "Filter" });
    expect(within(panel).queryByRole("combobox", { name: "Coordinator" })).toBeNull();
  });

  it("keeps failing checks and active agents visible in the board scan path", async () => {
    const loadBoard = vi.fn(async () =>
      view([
        card({
          id: "01",
          status: "waiting",
          checks: { freshness: "fresh", state: "failing" },
          activeAgents: 2,
        }),
      ]),
    );
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);

    expect(await screen.findByText("Checks failing")).toBeVisible();
    expect(screen.getByText("2 active runs")).toBeVisible();
  });

  it("shows what an executing thread is doing under its title and says nothing live for one that is not", async () => {
    const loadBoard = vi.fn(async () =>
      view([
        card({
          id: "01",
          status: "in-progress",
          title: "Reporting thread",
          activitySummary: "Running the migration tests",
        }),
        card({ id: "02", status: "in-progress", title: "Silent thread" }),
        card({
          id: "03",
          status: "waiting",
          title: "Waiting thread",
          activitySummary: "Paused on a review",
        }),
      ]),
    );
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);

    await screen.findByRole("button", { name: "Reporting thread" });
    expect(cardFor("Reporting thread").querySelector(".board-card-live")).toHaveTextContent(
      "Running the migration tests",
    );
    // The latest line is shown once: as the live line, not again in the facts.
    expect(cardFor("Reporting thread").querySelector(".board-card-facts")).not.toHaveTextContent(
      "Running the migration tests",
    );
    // The column says it works; a line that only repeated it is not drawn.
    expect(cardFor("Silent thread").querySelector(".board-card-live")).toBeNull();
    expect(cardFor("Waiting thread").querySelector(".board-card-live")).toBeNull();
    expect(cardFor("Waiting thread")).toHaveTextContent("Paused on a review");
  });

  it("marks each lane with its state's own glyph and tone, turning only while a thread runs", async () => {
    render(
      <CheckoutBoard
        loadBoard={async () => view([card({ id: "01", status: "in-progress", title: "Running" })])}
        projects={projects}
        storage={memoryStorage()}
      />,
    );
    const mark = (lane: HTMLElement) => lane.querySelector(".status-mark");

    const working = await screen.findByRole("region", { name: "Working (1)" });
    expect(mark(working)).toHaveAttribute("data-tone", "progress");
    expect(working.querySelector(".status-mark svg.octant-spinner")).not.toBeNull();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "View" }));
    await user.click(await screen.findByRole("button", { name: "All columns" }));
    const needsYou = screen.getByRole("region", { name: "Needs you (0)" });
    expect(mark(needsYou)).toHaveAttribute("data-tone", "held");
    expect(needsYou.querySelector("svg.octant-icon-circle-help")).not.toBeNull();
    const finished = screen.getByRole("region", { name: "Finished (0)" });
    expect(mark(finished)).toHaveAttribute("data-tone", "positive");
    expect(finished.querySelector("svg.octant-icon-circle-check")).not.toBeNull();
    const paused = screen.getByRole("region", { name: "Paused (0)" });
    expect(mark(paused)).toHaveAttribute("data-tone", "neutral");
    expect(paused.querySelector("svg.octant-icon-circle-pause")).not.toBeNull();
  });

  it("opens a draft only from a ready, unfiltered empty board", async () => {
    const user = userEvent.setup();
    const onStartThread = vi.fn();
    const loadBoard = vi.fn(async (query: CodeBoardQuery) => ({ ...view([]), query }));
    render(
      <CheckoutBoard
        loadBoard={loadBoard}
        onStartThread={onStartThread}
        projects={projects}
        storage={memoryStorage()}
      />,
    );
    const start = await screen.findByRole("button", { name: "New thread" });
    // The words that say what the board lists stand with the button, not instead of it.
    expect(start.closest("[role='status']")).toHaveTextContent(
      "Each one shows here until you settle it",
    );
    expect(start.closest(".surface-page-empty")).not.toBeNull();
    start.focus();
    await user.keyboard("{Enter}");
    expect(onStartThread).toHaveBeenCalledOnce();
    const search = screen.getByRole("searchbox", { name: "Search threads" });
    await user.type(search, "parser");
    await waitFor(() => expect(loadBoard).toHaveBeenCalledWith({ version: 1, text: "parser" }));
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "New thread" })).toBeNull();
    await user.clear(search);
    expect(screen.queryByRole("button", { name: "New thread" })).toBeNull();
    expect(await screen.findByRole("button", { name: "New thread" })).toBeVisible();
  });

  it("returns focus to search when Clear filters leaves the board", async () => {
    const user = userEvent.setup();
    const loadBoard = vi.fn(async () => view([]));
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);
    const search = screen.getByRole("searchbox", { name: "Search threads" });
    await user.type(search, "parser");
    (await screen.findByRole("button", { name: "Clear filters" })).focus();
    await user.keyboard("{Enter}");
    expect(search).toHaveFocus();
    expect(search).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
  });

  it("says an empty board is empty once, with a quiet line and no lanes under it", async () => {
    const loadBoard = vi.fn(async () => view([]));
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);

    const message = await screen.findByText("No open threads");
    const empty = message.closest("[role='status']");
    expect(empty).not.toBeNull();
    expect(empty).not.toHaveAttribute("data-slot");
    expect(empty).toHaveTextContent(
      "Each one shows here until you settle it, and text conversations stay in the sidebar.",
    );
    expect(empty).not.toHaveTextContent("adjust the filters");
    expect(screen.queryByRole("region", { name: /\(\d+\)$/ })).toBeNull();
    expect(document.querySelector(".board-empty-summary")).toBeNull();
    expect(screen.queryByText("No threads")).toBeNull();
  });

  it("keeps a recovering thread in Waiting with its specific reason visible", async () => {
    const loadBoard = vi.fn(async () =>
      view([card({ id: "01", status: "waiting", title: "Recovering thread", recovering: true })]),
    );
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);

    const waiting = await screen.findByRole("region", { name: "Waiting (1)" });
    expect(within(waiting).getByText("Recovering thread")).toBeVisible();
    expect(within(waiting).getByText(/Project data missing/)).toBeVisible();
    expect(screen.queryByRole("region", { name: /Recovery/ })).not.toBeInTheDocument();
    // The reason truncates in a box of its own. As bare text in the flex fact
    // it could not take an ellipsis and was cut mid-letter; the full sentence
    // stays on the fact's title.
    const reason = within(waiting).getByText(/Project data missing/);
    expect(reason).toHaveClass("fact__text");
    expect(reason.parentElement).toHaveAttribute(
      "title",
      expect.stringMatching(/Project data missing/),
    );
  });

  it("keeps what a thread asks visible in the narrow grouped list", async () => {
    const loadBoard = vi.fn(async () =>
      view([
        card({
          id: "01",
          status: "waiting",
          title: "Blocked thread",
          blockingReason: "Waiting for a decision or answer.",
        }),
      ]),
    );
    render(
      <CheckoutBoard
        isNarrow
        loadBoard={loadBoard}
        projects={projects}
        storage={memoryStorage()}
      />,
    );

    expect(await screen.findByText("Blocked thread")).toBeVisible();
    expect(screen.getByText("Waiting for a decision or answer.")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Paused (0)" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Needs you (1)" })).toHaveClass(
      "code-board__list-group",
    );
  });

  it("omits delivery confirmation requests on cards from older hosts", async () => {
    const loadBoard = vi.fn(async () =>
      view([
        {
          ...card({
            id: "01",
            status: "waiting",
            title: "Finished thread",
            blockingReason: "Not confirmed finished yet.",
          }),
          statusReason: "delivery-waiting",
        } as CodeBoardCard,
      ]),
    );
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);

    const lane = await screen.findByRole("region", { name: "Finished (1)" });
    expect(within(lane).getByText("Finished thread")).toBeVisible();
    expect(within(lane).getByText("Not settled yet")).toBeVisible();
    expect(screen.queryByText(/waiting for you to confirm/i)).toBeNull();
    expect(screen.queryByText("Not confirmed finished yet.")).toBeNull();
  });

  it("says a thread on a remote folder is not in the current checkout", async () => {
    const loadBoard = vi.fn(async () =>
      view([
        {
          ...card({ id: "01", status: "ready", title: "Remote thread" }),
          checkoutKind: "remote-root",
        } as CodeBoardCard,
      ]),
    );
    const storage = memoryStorage();
    storage.setItem("octant.code.board.layout", "list");
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={storage} />);

    const row = (await screen.findByText("Remote thread")).closest(".issuerow");
    if (row === null) throw new Error("Expected the list row");
    expect(row).toHaveTextContent("Remote folder");
    expect(row).not.toHaveTextContent("Current checkout");
  });

  it("preserves the last useful view while refreshing and after a later failure", async () => {
    let resolveBoard: ((value: CodeBoardView) => void) | undefined;
    const loadBoard = vi
      .fn()
      .mockImplementationOnce(async () =>
        view([card({ id: "01", status: "ready", title: "Kept" })]),
      )
      .mockImplementationOnce(
        () =>
          new Promise<CodeBoardView>((resolve) => {
            resolveBoard = resolve;
          }),
      )
      .mockImplementationOnce(async () => {
        throw new Error("The host could not refresh the board.");
      });
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);

    expect(await screen.findByText("Kept")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Refresh board" }));
    expect(await screen.findByText("Refreshing local board state.")).toBeVisible();
    expect(screen.getByText("Kept")).toBeVisible();
    resolveBoard?.(view([card({ id: "01", status: "ready", title: "Kept" })]));
    await waitFor(() => expect(screen.queryByText("Refreshing local board state.")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Refresh board" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The host could not refresh the board. Showing the last useful view.",
    );
    expect(screen.getByText("Kept")).toBeVisible();
  });

  it("shows Project, checkout, branch, files, provider, child runs, PR, checks, review, follow-up, recovery, and activity", async () => {
    const loadBoard = vi.fn(async () =>
      view([
        card({
          id: "01",
          status: "waiting",
          title: "Full card",
          recovering: true,
          followUp: true,
          checks: { freshness: "fresh", state: "failing" },
          reviewState: { freshness: "stale", state: "changes-requested" },
          activeAgents: 1,
          activitySummary: "Fixing the failing lint rule",
          planProgress: { kind: "present", done: 3, total: 7 },
          worktree: {
            kind: "available",
            checkoutId: "00000000-0000-4000-8000-0000000050ff",
            path: "/tmp/wt",
            head: { kind: "branch", name: "feature/board", oid: "a".repeat(40) },
          } as CodeBoardCard["worktree"],
          changedFiles: {
            kind: "observed",
            freshness: "fresh",
            changedPathCount: 3,
            stagedCount: 1,
            committedAhead: 1,
            workingTreeClean: false,
            insertions: 12,
            deletions: 3,
          },
          linkedPullRequest: {
            kind: "linked",
            freshness: "stale",
            number: 18,
            url: "https://github.com/acme/repo/pull/18",
            baseRepository: "acme/repo",
            baseBranch: "development",
            headBranch: "feature/board",
            state: "open",
            matchesDeliveryBranch: true,
          },
          lastMeaningfulActivityAt:
            "2026-07-22T10:00:00.000Z" as CodeBoardCard["lastMeaningfulActivityAt"],
        }),
      ]),
    );
    render(
      <CheckoutBoard
        loadBoard={loadBoard}
        projects={projects}
        providerKinds={new Map([["00000000-0000-4000-8000-0000000050fe", "codex"]])}
        providerLabels={new Map([["00000000-0000-4000-8000-0000000050fe", "Studio"]])}
        storage={memoryStorage()}
      />,
    );

    await screen.findByRole("button", { name: "Full card" });
    const article = cardFor("Full card");
    expect(article).toHaveTextContent("Fixing the failing lint rule");
    // Project and age lead the card. Provider, branch and diff close it.
    // The checkout, plan and review facts stay on the list view.
    expect(article.querySelector(".board-card-eyebrow")).toHaveTextContent("Project A");
    const facts = article.querySelector(".board-card-facts");
    if (facts === null) throw new Error("Expected card facts");
    expect(facts).toHaveTextContent(/Project data missing/);
    expect(facts).not.toHaveTextContent("Current checkout");
    expect(facts).not.toHaveTextContent("3 of 7 tasks");
    const meta = article.querySelector(".board-card-meta");
    if (meta === null) throw new Error("Expected the card footer");
    expect(meta).toHaveTextContent("Studio");
    expect(meta.querySelector(".provider-glyph")).toHaveAttribute("data-driver-kind", "codex");
    expect(meta.querySelector(".board-card-meta__branch")).toHaveTextContent("feature/board");
    expect(meta.querySelector(".board-card-meta__diff")).toHaveTextContent("+12\u22123");
    // One age scale for every thread: days up to a week, then weeks, then years.
    expect(article.querySelector(".board-card-eyebrow time")).toHaveTextContent(/^\d+[dwy]$/);
    expect(article.querySelector(".board-card-blocked")).toBeNull();
    expect(article.querySelector("details")).toBeNull();
    expect(meta.querySelector('[data-diff-kind="addition"]')).toHaveTextContent("+12");
    expect(meta.querySelector('[data-diff-kind="deletion"]')).toHaveTextContent("−3");

    fireEvent.click(screen.getByRole("button", { name: "View" }));
    fireEvent.click(await screen.findByRole("button", { name: "List" }));
    const row = cardFor("Full card");
    expect(row).not.toHaveTextContent(/Delivery|Opened PR|not finished/);
    expect(row.querySelector('[data-diff-kind="addition"]')).toHaveTextContent("+12");
    expect(row.querySelector('[data-diff-kind="deletion"]')).toHaveTextContent("−3");
    expect(row.querySelector('.issuerow-meta span[data-forge-state="open"]')).toHaveTextContent(
      "#18",
    );
    expect(row.querySelector('details [data-forge-state="open"]')).toHaveTextContent("#18");
  });

  it("renders a recoverable error state when the first board query fails", async () => {
    const loadBoard = vi.fn(async () => {
      throw new Error("Thread board is unavailable.");
    });
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Thread board is unavailable.");
  });

  it("shares the board's width evenly between the lanes it draws, within a readable measure", () => {
    expect(boardCss).toMatch(
      /\.code-board \.board\[data-grouping="status"\]\s*\{[^}]*display:\s*flex/s,
    );
    expect(boardCss).toMatch(
      /\.code-board \.board\[data-grouping="status"\] \.board-col\s*\{[^}]*flex:\s*1 0 0;[^}]*min-width:\s*240px;[^}]*max-width:\s*440px;/s,
    );
  });

  it("rests the columns in soft wells with the cards inside them", () => {
    expect(octantCss).toMatch(/\.board\s*\{[^}]*gap:\s*var\(--oct-space-3\)/s);
    expect(octantCss).toMatch(
      /\.board-col\s*\{[^}]*padding:\s*var\(--oct-space-2\)[^}]*border:\s*1px solid var\(--oct-border-soft\)[^}]*border-radius:\s*var\(--oct-radius-md\)[^}]*background:\s*var\(--board-well\)/s,
    );
    expect(octantCss).toMatch(
      /--board-well:\s*color-mix\(in oklab, var\(--octant-text-strong\) 3%, var\(--octant-workspace\)\)/,
    );
    // The head wears the well's paint so a sticky head is never a patch.
    expect(octantCss).toMatch(/\.board-col-head\s*\{[^}]*background:\s*var\(--board-well\)/s);
    expect(octantCss).toMatch(
      /\.board-card\s*\{[^}]*padding:\s*var\(--oct-space-3\)[^}]*border-radius:\s*var\(--oct-radius-inset\)/s,
    );
  });

  it("keeps the board body horizontally scrollable instead of overflowing the page", async () => {
    expect(boardCss).toMatch(/\.code-board__body\s*\{[^}]*overflow-x:\s*auto[^}]*\}/s);
    expect(boardCss).not.toMatch(/\.code-board__body\s*\{[^}]*overflow-y:\s*hidden[^}]*\}/s);
    expect(octantCss).toMatch(/\.board\s*\{[^}]*overflow:\s*visible[^}]*\}/s);
    // The lanes keep a readable width and their own row scrolls.
    expect(boardCss).toMatch(
      /\.code-board \.board\[data-grouping="status"\]\s*\{[^}]*overflow-x:\s*auto/s,
    );

    const loadBoard = vi.fn(async () =>
      view([card({ id: "01", status: "ready", title: "Ready thread" })]),
    );
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);

    const column = await screen.findByRole("region", { name: "Paused (1)" });
    const body = column.closest(".code-board__body");
    expect(body).not.toBeNull();
    if (body === null) throw new Error("Expected board body");
    expect(body.className).toContain("code-board__body");
  });

  it("runs lanes side by side to the foot of the page at any window height, each scrolling inside itself", () => {
    const rules = boardCss.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
    // No lane has a height of its own: a cap cut a card in half over a blank page.
    expect(rules).not.toMatch(/\.board-col(-body)? \{[^}]*max-height: (?!none|100%)/);
    expect(rules).toMatch(
      /\.code-board \.surface__body > \.surface__inner \{[^}]*display: flex; flex: 1 0 auto; flex-direction: column;/,
    );
    const abreast = rules.slice(
      rules.indexOf("@container thread-board (width >= max(640px, 42em + 48px))"),
      rules.indexOf("@keyframes board-lane-fade-bottom"),
    );
    expect(abreast).toMatch(
      /\.code-board__body\[data-grouping="status"\]\[data-layout="columns"\] \{ display: flex; flex: 1 1 0px;/,
    );
    expect(abreast).toMatch(
      /\.board\[data-grouping="status"\] \{ flex: 1 1 0px; min-height: 0; \}/,
    );
    // Only lanes that end the page run to its edge: the line that names the empty
    // ones keeps the page's bottom room under it.
    expect(rules).toMatch(
      /\.code-board__body \{[^}]*padding: 0 var\(--oct-space-1\) calc\(var\(--oct-space-12\) \+ var\(--oct-space-4\)\);/,
    );
    expect(abreast.match(/[^{}]*\{[^{}]*padding-bottom: 0;[^{}]*\}/g)).toEqual([
      expect.stringMatching(/:not\( ?:has\(> \.board-empty-summary\) ?\) \{/),
    ]);
    // The lane's foot fades while more cards lie below and is clear at its end.
    expect(abreast).toMatch(
      /\.board-col-body \{[^}]*mask-image: linear-gradient\([^}]*--board-lane-fade-bottom[^}]*animation-timeline: scroll\(self block\);/,
    );
    expect(rules).toMatch(
      /@keyframes board-lane-fade-bottom \{ from \{ --board-lane-fade-bottom: var\(--oct-space-6\); \} to \{ --board-lane-fade-bottom: 0px; \} \}/,
    );
    // Project sections are as tall as their cards, and the page scrolls them.
    expect(rules).toMatch(
      /\.code-board__body\[data-grouping="project"\] \{ overflow-x: clip; overflow-y: visible; \}/,
    );
  });

  it("narrows the search before Refresh drops to a line of its own", () => {
    expect(boardCss).toMatch(
      /\.code-board \.code-board__search \{\s*flex: 1 1 0px;\s*min-width: min\(100%, max\(160px, 10em\)\);\s*max-width: 20rem;\s*\}/,
    );
  });

  it("truncates long card titles and wraps facts instead of letting metadata overlap", async () => {
    expect(octantCss).toMatch(/\.board-card\s*\{[^}]*border:\s*1px solid var\(--oct-border\)/s);
    expect(octantCss).not.toMatch(/\.board-card\s*\{[^}]*box-shadow/s);
    expect(octantCss).toMatch(/\.board-card-title\s*\{[^}]*overflow:\s*hidden[^}]*\}/s);
    expect(octantCss).toMatch(/\.board-card-title\s*\{[^}]*-webkit-line-clamp:\s*2[^}]*\}/s);
    expect(octantCss).toMatch(/\.board-card-facts\s*\{[^}]*flex-wrap:\s*wrap[^}]*\}/s);
    expect(boardCss).toMatch(
      /\.code-board__card-open\s*\{[^}]*justify-content:\s*flex-start[^}]*text-align:\s*left[^}]*\}/s,
    );

    const longTitle = "A very long thread title that would otherwise push metadata out of the card";
    const loadBoard = vi.fn(async () =>
      view([card({ id: "01", status: "waiting", title: longTitle })]),
    );
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);

    await screen.findByRole("button", { name: longTitle });
    const article = cardFor(longTitle);
    expect(article.querySelector(".board-card-title")).not.toBeNull();
    expect(article.querySelector(".board-card-facts")).not.toBeNull();
  });

  it("keeps an empty lane on All columns with a quiet empty line inside it", async () => {
    const loadBoard = vi.fn(async () =>
      view([card({ id: "01", status: "ready", title: "Ready thread" })]),
    );
    render(<CheckoutBoard loadBoard={loadBoard} projects={projects} storage={memoryStorage()} />);

    const paused = await screen.findByRole("region", { name: "Paused (1)" });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "View" }));
    await user.click(await screen.findByRole("button", { name: "All columns" }));
    const waiting = screen.getByRole("region", { name: "Waiting (0)" });
    expect(paused.className).toContain("board-col");
    expect(waiting.className).toContain("board-col");
    expect(waiting.getAttribute("data-empty")).toBe("true");
    expect(within(waiting).getByRole("status")).toHaveClass("surface-empty");
  });

  it("renders the narrow view as a vertically stacked list without kanban columns", async () => {
    const loadBoard = vi.fn(async () =>
      view([card({ id: "01", status: "ready", title: "Narrow thread" })]),
    );
    render(
      <CheckoutBoard
        isNarrow
        loadBoard={loadBoard}
        projects={projects}
        storage={memoryStorage()}
      />,
    );

    await screen.findByText("Narrow thread");
    const listGroup = screen.getByRole("region", { name: "Paused (1)" });
    expect(listGroup.className).toContain("code-board__list-group");
    expect(document.querySelector(".board-col")).toBeNull();
    // Each lane's card keeps its lane form; the full facts are the List view's.
    expect(within(listGroup).getByRole("article")).toHaveClass("board-card");
    expect(document.querySelector(".issuerow")).toBeNull();
    // The stacked cards keep the gap they have in a lane, outside the List layout's one frame.
    const cards = cardFor("Narrow thread").closest("ul");
    expect(cards).toHaveClass("code-board__list-cards");
    expect(cards).not.toHaveClass("issuelist");
    expect(boardCss).toMatch(/\.board-col-body\s*\{\s*gap:\s*var\(--oct-space-3\)/);
    expect(boardCss).toMatch(
      /\.code-board__list-cards\s*\{[^}]*display:\s*flex[^}]*flex-direction:\s*column[^}]*gap:\s*var\(--oct-space-3\)/,
    );
  });
});

describe("CheckoutBoard waiting cards", () => {
  const threadOne = "00000000-0000-4000-8000-000000005101";
  const threadTwo = "00000000-0000-4000-8000-000000005102";
  const threadThree = "00000000-0000-4000-8000-000000005103";

  const approval = codeRequest({
    threadId: threadOne,
    threadTitle: "Fix the flaky build",
    kind: "approval",
    text: "Run: bun run test",
    minutesAgo: 4,
  });
  const question = codeRequest({
    threadId: threadTwo,
    threadTitle: "Pick a database",
    kind: "question",
    text: "Which database should the service use?",
    minutesAgo: 9,
    options: [{ label: "SQLite" }, { label: "Postgres" }],
  });

  function renderBoard(
    cards: readonly CodeBoardCard[],
    pendingRequests: ReturnType<typeof boardPendingSource> | undefined,
    options: { readonly isNarrow?: boolean } = {},
  ) {
    const loadBoard = vi.fn(async () => view(cards));
    const onOpenThread = vi.fn();
    render(
      <CheckoutBoard
        {...(options.isNarrow === true ? { isNarrow: true } : {})}
        loadBoard={loadBoard}
        onOpenThread={onOpenThread}
        {...(pendingRequests === undefined ? {} : { pendingRequests })}
        projects={projects}
        storage={memoryStorage()}
      />,
    );
    return { loadBoard, onOpenThread };
  }

  it("approves and denies a waiting thread's tool from its card with the listed handle", async () => {
    const clients = answerClients();
    renderBoard(
      [card({ id: "01", status: "waiting", title: "Fix the flaky build" })],
      boardPendingSource(pendingReader([approval]), clients),
    );

    const waiting = await screen.findByRole("region", { name: "Needs you (1)" });
    expect(await within(waiting).findByText("Run: bun run test")).toBeVisible();
    fireEvent.click(within(waiting).getByRole("button", { name: "Allow once" }));

    await waitFor(() =>
      expect(clients.checkoutThreadClient.executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "answer-provider-approval",
          threadId: threadOne,
          checkoutId: "checkout-1",
          approvalId: `approval-${threadOne}`,
          decision: "approved",
        }),
      ),
    );
  });

  it("keeps a numbered choice as evidence before answering the question that asked", async () => {
    const clients = answerClients();
    renderBoard(
      [card({ id: "02", status: "waiting", title: "Pick a database" })],
      boardPendingSource(pendingReader([question]), clients),
    );

    const asking = await screen.findByRole("group", { name: "Pick a database is waiting for you" });
    const expand = within(asking).getByRole("button", { name: "Answer" });
    expect(within(asking).queryByRole("button", { name: /Postgres/ })).toBeNull();
    fireEvent.keyDown(expand, { key: "1" });
    fireEvent.click(expand);
    expect(clients.checkoutThreadClient.putEvidence).not.toHaveBeenCalled();
    fireEvent.click(within(asking).getByRole("button", { name: /Postgres/ }));

    await waitFor(() =>
      expect(clients.checkoutThreadClient.executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "answer-provider-input",
          threadId: threadTwo,
          requestId: `input-${threadTwo}`,
          response: { evidenceId: "evidence-1" },
        }),
      ),
    );
    expect(clients.checkoutThreadClient.putEvidence).toHaveBeenCalledWith(threadTwo, "Postgres");
  });

  it("opens the thread from Reply… when a question offers no choices", async () => {
    const free = codeRequest({
      threadId: threadTwo,
      threadTitle: "Pick a database",
      kind: "question",
      text: "Which database should the service use?",
      minutesAgo: 9,
    });
    const { onOpenThread } = renderBoard(
      [card({ id: "02", status: "waiting", title: "Pick a database" })],
      boardPendingSource(pendingReader([free])),
    );

    fireEvent.click(await screen.findByRole("button", { name: "Reply…" }));
    expect(onOpenThread).toHaveBeenCalledWith({ threadId: threadTwo, projectId: projectA });
  });

  it("sends a decision's option from its card as the thread's next turn", async () => {
    const clients = answerClients();
    clients.checkoutThreadClient.executeOperation.mockResolvedValue({
      kind: "provider-turn-state",
      state: "running",
    } as never);
    const decision = codeDecisionRequest({
      threadId: threadThree,
      threadTitle: "Ship the parser",
      text: "Open the pull request now?",
      minutesAgo: 3,
      options: [
        { label: "Wait", recommended: false },
        { label: "Open it", recommended: true },
      ],
    });
    renderBoard(
      [
        card({
          id: "03",
          status: "waiting",
          title: "Ship the parser",
          blockingReason: "Asked you to decide how to continue.",
        }),
      ],
      boardPendingSource(pendingReader([decision]), clients),
    );

    const waiting = await screen.findByRole("region", { name: "Needs you (1)" });
    const asking = await within(waiting).findByRole("group", {
      name: "Ship the parser asks you to decide",
    });
    expect(within(asking).getByText("Open the pull request now?")).toBeVisible();
    fireEvent.click(within(asking).getByRole("button", { name: "Answer" }));
    const recommended = within(asking).getByRole("button", { name: /Open it/ });
    recommended.focus();
    fireEvent.keyDown(recommended, { key: "1" });

    await waitFor(() =>
      expect(clients.checkoutThreadClient.executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "start-provider-turn",
          threadId: threadThree,
          checkoutId: "checkout-1",
          prompt: { evidenceId: "evidence-1" },
        }),
      ),
    );
    expect(clients.checkoutThreadClient.putEvidence).toHaveBeenCalledWith(threadThree, "Open it");
  });

  it("says on the card that a refused answer was not delivered", async () => {
    const clients = answerClients();
    clients.checkoutThreadClient.executeOperation.mockResolvedValue({ kind: "operation-failed" });
    renderBoard(
      [card({ id: "01", status: "waiting", title: "Fix the flaky build" })],
      boardPendingSource(pendingReader([approval]), clients),
    );

    const waiting = await screen.findByRole("region", { name: "Needs you (1)" });
    fireEvent.click(await within(waiting).findByRole("button", { name: "Deny" }));

    expect(await within(waiting).findByRole("status")).toHaveTextContent(
      "The answer was not delivered.",
    );
    expect(screen.getByRole("region", { name: "Needs you (1)" })).toBe(waiting);
  });

  it("says on the card that a turn refused the answer and offers the buttons again", async () => {
    const clients = answerClients();
    // Plan posture or a lost provider connection: the runtime refuses with a
    // failed turn state rather than operation-failed.
    clients.checkoutThreadClient.executeOperation.mockResolvedValue({
      kind: "provider-turn-state",
      operationId: "operation-1",
      state: "failed",
    } as never);
    renderBoard(
      [card({ id: "01", status: "waiting", title: "Fix the flaky build" })],
      boardPendingSource(pendingReader([approval]), clients),
    );

    const waiting = await screen.findByRole("region", { name: "Needs you (1)" });
    fireEvent.click(await within(waiting).findByRole("button", { name: "Allow once" }));

    expect(await within(waiting).findByRole("status")).toHaveTextContent(
      "The answer was not delivered. The turn changed since it asked.",
    );
    await waitFor(() =>
      expect(within(waiting).getByRole("button", { name: "Allow once" })).toBeEnabled(),
    );
  });

  it("shows a thread's newly raised request on its card rather than the refused one the host dropped", async () => {
    const clients = answerClients();
    clients.checkoutThreadClient.executeOperation.mockResolvedValue({ kind: "operation-failed" });
    const next = codeRequest({
      threadId: threadOne,
      threadTitle: "Fix the flaky build",
      kind: "question",
      text: "Which test runner should it use?",
      minutesAgo: 1,
      options: [{ label: "Vitest" }],
    });
    renderBoard(
      [card({ id: "01", status: "waiting", title: "Fix the flaky build" })],
      boardPendingSource(pendingReader([approval], [next]), clients),
    );

    const waiting = await screen.findByRole("region", { name: "Needs you (1)" });
    fireEvent.click(await within(waiting).findByRole("button", { name: "Deny" }));

    expect(await within(waiting).findByText("Which test runner should it use?")).toBeVisible();
    expect(within(waiting).queryByText("Run: bun run test")).not.toBeInTheDocument();
  });

  it("lists the waiting column oldest request first", async () => {
    renderBoard(
      [
        card({
          id: "01",
          status: "waiting",
          title: "Fix the flaky build",
          lastMeaningfulActivityAt: "2026-10-06T09:59:00.000Z" as never,
        }),
        card({
          id: "02",
          status: "waiting",
          title: "Pick a database",
          lastMeaningfulActivityAt: "2026-10-06T09:50:00.000Z" as never,
        }),
      ],
      boardPendingSource(pendingReader([approval, question])),
    );

    const waiting = await screen.findByRole("region", { name: "Needs you (2)" });
    await within(waiting).findByText("Run: bun run test");
    expect(
      within(waiting)
        .getAllByRole("button", { name: /^(Fix the flaky build|Pick a database)$/ })
        .map((button) => button.textContent),
    ).toEqual(["Pick a database", "Fix the flaky build"]);
  });

  it("holds each card's column while the pointer is on the board and applies the host's placement on leaving", async () => {
    const loadBoard = vi
      .fn()
      .mockResolvedValueOnce(
        view([
          card({ id: "01", status: "waiting", title: "Fix the flaky build" }),
          card({ id: "02", status: "waiting", title: "Pick a database" }),
        ]),
      )
      .mockResolvedValue(
        view([
          card({ id: "01", status: "in-progress", title: "Fix the flaky build" }),
          card({ id: "02", status: "waiting", title: "Pick a database" }),
        ]),
      );
    render(
      <CheckoutBoard
        loadBoard={loadBoard}
        onOpenThread={vi.fn()}
        projects={projects}
        storage={memoryStorage()}
      />,
    );
    await screen.findByRole("region", { name: "Needs you (2)" });
    const body = document.querySelector(".code-board__body") as HTMLElement;
    fireEvent.pointerEnter(body, { pointerType: "mouse" });

    fireEvent.click(screen.getByRole("button", { name: "Refresh board" }));
    await waitFor(() => expect(loadBoard).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText("Refreshing local board state.")).toBeNull());
    expect(screen.getByRole("region", { name: "Needs you (2)" })).toBeVisible();

    fireEvent.pointerLeave(body, { pointerType: "mouse" });
    expect(await screen.findByRole("region", { name: "Needs you (1)" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Working (1)" })).toBeVisible();
  });

  it("does not call a board empty while the pointer still holds its last card", async () => {
    const loadBoard = vi
      .fn()
      .mockResolvedValueOnce(
        view([card({ id: "01", status: "waiting", title: "Fix the flaky build" })]),
      )
      .mockResolvedValue(view([]));
    render(
      <CheckoutBoard
        loadBoard={loadBoard}
        onOpenThread={vi.fn()}
        projects={projects}
        storage={memoryStorage()}
      />,
    );
    await screen.findByRole("region", { name: "Needs you (1)" });
    const body = document.querySelector(".code-board__body") as HTMLElement;
    fireEvent.pointerEnter(body, { pointerType: "mouse" });

    fireEvent.click(screen.getByRole("button", { name: "Refresh board" }));
    await waitFor(() => expect(loadBoard).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText("Refreshing local board state.")).toBeNull());
    expect(screen.getByRole("region", { name: "Needs you (1)" })).toBeVisible();
    expect(screen.queryByText("No open threads")).toBeNull();

    fireEvent.pointerLeave(body, { pointerType: "mouse" });
    expect(await screen.findByText("No open threads")).toBeVisible();
  });

  it("gives the list layout the same answer buttons", async () => {
    renderBoard(
      [card({ id: "01", status: "waiting", title: "Fix the flaky build" })],
      boardPendingSource(pendingReader([approval])),
      { isNarrow: true },
    );

    const waiting = await screen.findByRole("region", { name: "Needs you (1)" });
    expect(waiting.className).toContain("code-board__list-group");
    expect(await within(waiting).findByRole("button", { name: "Allow once" })).toBeVisible();
  });

  it("keeps a list card's status word for screen readers under its status heading", async () => {
    renderBoard([card({ id: "01", status: "waiting", title: "Fix the flaky build" })], undefined, {
      isNarrow: true,
    });

    const waiting = await screen.findByRole("region", { name: "Needs you (1)" });
    expect(within(waiting).getByText("Needs you", { selector: ".sr-only" })).toBeInTheDocument();
  });

  it("shows the tool approval on the Working card of a thread parked on it", async () => {
    renderBoard(
      [card({ id: "01", status: "in-progress", title: "Fix the flaky build" })],
      boardPendingSource(pendingReader([approval])),
    );

    const running = await screen.findByRole("region", { name: "Working (1)" });
    expect(await within(running).findByRole("button", { name: "Allow once" })).toBeVisible();
    expect(within(running).queryByText("Working…")).toBeNull();
  });

  it("leaves cards with no listed request, and requests from other modes, alone", async () => {
    const workApproval = workRequest({
      threadId: threadThree,
      threadTitle: "Quarterly notes",
      kind: "approval",
      text: "Delete: old-draft.md",
      minutesAgo: 2,
    });
    const reader = pendingReader([approval, workApproval]);
    renderBoard(
      [
        card({ id: "02", status: "ready", title: "Pick a database" }),
        card({ id: "03", status: "waiting", title: "Quarterly notes" }),
      ],
      boardPendingSource(reader),
    );

    await screen.findByRole("button", { name: "Quarterly notes" });
    await waitFor(() => expect(reader.list).toHaveBeenCalled());
    expect(screen.queryByRole("group", { name: /is waiting for you/ })).toBeNull();
    expect(screen.queryByText("Delete: old-draft.md")).toBeNull();
  });

  it("looks exactly as it did when the window has no pending-request reader", async () => {
    renderBoard(
      [card({ id: "01", status: "waiting", title: "Fix the flaky build" })],
      boardPendingSource(undefined),
    );

    const waiting = await screen.findByRole("region", { name: "Needs you (1)" });
    expect(within(waiting).getByText("Waiting for a decision or answer")).toBeVisible();
    expect(within(waiting).queryByRole("button", { name: "Allow once" })).toBeNull();
    expect(within(waiting).queryByRole("group")).toBeNull();
  });

  it("shows how many checks a finished card proved, under a lane that already says Finished", async () => {
    const finishedCard = {
      ...card({ id: "05", status: "waiting", title: "Refactor parser" }),
      statusReason: "delivery-waiting",
      finishedReceipt: {
        receiptId: "22222222-2222-4222-8222-222222222222",
        provenCount: 3,
        claimedCount: 0,
        recordedAt: "2026-11-19T12:00:00.000Z",
      },
    } as unknown as CodeBoardCard;
    renderBoard([finishedCard], boardPendingSource(undefined));

    const waiting = await screen.findByRole("region", { name: "Finished (1)" });
    expect(within(waiting).getByRole("button", { name: "Refactor parser" })).toBeVisible();
    expect(within(waiting).getByText("3 proven")).toBeVisible();
  });
});
