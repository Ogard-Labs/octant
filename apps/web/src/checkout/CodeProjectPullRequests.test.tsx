import {
  AUTO_FIX_OFFER,
  MERGE_WHEN_READY_OFFER,
  PULL_REQUEST_HANDOFF_HEADING,
} from "@octant/domain/code-pull-request-switch-policy";
import { decodeForgeHost } from "@octant/contracts/forge-identity";
import {
  decodeCodeProjectPullRequestDetailView,
  decodeCodeProjectPullRequestView,
  decodeUtcTimestamp,
  type CodeProjectPullRequestDetailView,
  type CodeProjectPullRequestQuery,
  type CodeProjectPullRequestRefreshCommand,
  type CodeProjectPullRequestView,
} from "@octant/contracts";
import { decodeProjectId } from "@octant/contracts/projects";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThreadWatchHandoff } from "./PullRequestHandoff";
import { CheckoutThreadClientFailure, type CheckoutThreadClient } from "@octant/client-runtime";
import {
  createCheckoutThreadClient,
  PullRequestControlsUnavailableError,
} from "@octant/client-runtime/checkout-thread-client";
import { CodeProjectPullRequests, createFirstVisitFetch } from "./CodeProjectPullRequests";
import { absoluteTimeFormatter } from "../lib/relativeTime";

const projectA = "10000000-0000-4000-8000-000000000001";
const projectB = "10000000-0000-4000-8000-000000000002";
const projectAId = decodeProjectId(projectA);
const projectBId = decodeProjectId(projectB);
const folderProjectId = decodeProjectId("10000000-0000-4000-8000-000000000003");
const threadId = "20000000-0000-4000-8000-000000000001";
const generatedAt = "2026-08-22T08:00:00.000Z";

const stylesheet = ["code.css", "work-list.css"]
  .map((file) => readFileSync(resolve(import.meta.dirname, "../styles", file), "utf8"))
  .join("\n");

function ruleBody(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, "s"));
  return match?.[1] ?? "";
}

function view(overrides: Record<string, unknown> = {}): CodeProjectPullRequestView {
  return decodeCodeProjectPullRequestView({
    version: 1,
    query: { version: 1 },
    projects: [
      {
        kind: "connected",
        projectId: projectA,
        projectName: "Octant",
        repositoryOwner: "octant",
        repositoryName: "octant",
      },
      { kind: "unconnected", projectId: projectB, projectName: "Local notes" },
    ],
    rows: [
      {
        projectId: projectA,
        projectName: "Octant",
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: 12,
        title: "List active pull requests",
        draft: false,
        state: "open",
        mergeability: "mergeable",
        author: "octocat",
        baseBranch: "development",
        headBranch: "feature/manual-refresh",
        updatedAt: "2026-08-22T07:00:00.000Z",
        checks: "passing",
        review: "approved",
        linkedThreads: [{ threadId, title: "Manual refresh" }],
      },
    ],
    repositoriesTruncated: false,
    pullRequestsTruncated: false,
    freshness: { status: "fresh", lastSuccessfulRefreshAt: generatedAt },
    generatedAt,
    ...overrides,
  });
}

function memoryStorage(initial: Record<string, string> = {}): Pick<Storage, "getItem" | "setItem"> {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
}

type RowOverrides = Record<string, unknown>;

/** Three pull requests across two repositories, each with a distinct age. */
function threeRepositoryView(
  createdAt: Readonly<Record<number, string>> = {},
): CodeProjectPullRequestView {
  const base = {
    projectId: projectA,
    projectName: "Octant",
    repositoryOwner: "octant",
    repositoryName: "octant",
    draft: false,
    state: "open",
    mergeability: "mergeable",
    author: "octocat",
    baseBranch: "development",
    headBranch: "feature/x",
    checks: "passing",
    review: "approved",
    linkedThreads: [],
  };
  const rows: ReadonlyArray<RowOverrides> = [
    { ...base, number: 1, title: "Oldest in octant", updatedAt: "2026-08-20T07:00:00.000Z" },
    { ...base, number: 2, title: "Newest in octant", updatedAt: "2026-08-22T07:00:00.000Z" },
    {
      ...base,
      projectId: projectB,
      projectName: "Aurora",
      repositoryName: "aurora",
      number: 3,
      title: "Middle in aurora",
      updatedAt: "2026-08-21T07:00:00.000Z",
    },
  ];
  return view({
    projects: [
      {
        kind: "connected",
        projectId: projectA,
        projectName: "Octant",
        repositoryOwner: "octant",
        repositoryName: "octant",
      },
      {
        kind: "connected",
        projectId: projectB,
        projectName: "Aurora",
        repositoryOwner: "octant",
        repositoryName: "aurora",
      },
    ],
    rows: rows.map((row) => {
      const created = createdAt[Number(row.number)];
      return created === undefined ? row : { ...row, createdAt: created };
    }),
  });
}

/** Opens a header menu once any menu that was open has finished closing. */
async function openMenu(
  user: ReturnType<typeof userEvent.setup>,
  name: string | RegExp,
): Promise<void> {
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  await user.click(screen.getByRole("button", { name }));
}

/** Narrows the list by one of the Filter menu's states and closes the menu. */
async function filterByState(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
): Promise<void> {
  await openMenu(user, /^Filter pull requests/);
  await user.click(await screen.findByRole("menuitemradio", { name }));
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
}

function titlesInOrder(): ReadonlyArray<string> {
  return Array.from(document.querySelectorAll(".work-list__title")).map(
    (element) => element.textContent ?? "",
  );
}

function renderWorkspace(
  options: {
    readonly storage?: Pick<Storage, "getItem" | "setItem">;
    readonly load?: (query: CodeProjectPullRequestQuery) => Promise<CodeProjectPullRequestView>;
    readonly refresh?: (
      command: CodeProjectPullRequestRefreshCommand,
    ) => Promise<CodeProjectPullRequestView>;
    readonly isNarrow?: boolean;
    readonly onSelectRow?: (row: import("@octant/contracts").CodeProjectPullRequestRow) => void;
    readonly backgroundRefresh?: {
      readonly enabledFor: (projectId: import("@octant/contracts").ProjectId) => boolean;
      readonly setEnabled: (
        projectId: import("@octant/contracts").ProjectId,
        enabled: boolean,
      ) => Promise<boolean>;
    };
    readonly agentMerge?: {
      readonly enabledFor: (projectId: import("@octant/contracts").ProjectId) => boolean;
      readonly setEnabled: (
        projectId: import("@octant/contracts").ProjectId,
        enabled: boolean,
      ) => Promise<boolean>;
    };
    readonly agentForgeChoices?: NonNullable<
      Parameters<typeof CodeProjectPullRequests>[0]["agentForgeChoices"]
    >;
    readonly onAddProject?: () => void;
  } = {},
) {
  const load = options.load ?? vi.fn(async () => view());
  const refresh = options.refresh ?? vi.fn(async () => view());
  const rendered = render(
    <CodeProjectPullRequests
      {...(options.isNarrow === undefined ? {} : { isNarrow: options.isNarrow })}
      load={load}
      refresh={refresh}
      storage={options.storage ?? memoryStorage()}
      {...(options.onSelectRow === undefined ? {} : { onSelectRow: options.onSelectRow })}
      {...(options.backgroundRefresh === undefined
        ? {}
        : { backgroundRefresh: options.backgroundRefresh })}
      {...(options.agentMerge === undefined ? {} : { agentMerge: options.agentMerge })}
      {...(options.agentForgeChoices === undefined
        ? {}
        : { agentForgeChoices: options.agentForgeChoices })}
      {...(options.onAddProject === undefined ? {} : { onAddProject: options.onAddProject })}
    />,
  );
  return { load, refresh, unmount: rendered.unmount };
}

describe("CodeProjectPullRequests", () => {
  it("shows reload instructions when the overview or watch settings cannot load their controls", async () => {
    const user = userEvent.setup();
    const unavailable = vi.fn().mockRejectedValue(new PullRequestControlsUnavailableError());
    const recovery = /reload the page in your browser, or quit and reopen the Octant desktop app/i;
    const { unmount } = render(
      <CodeProjectPullRequests load={unavailable} refresh={unavailable} />,
    );
    expect(await screen.findByText(recovery)).toBeVisible();
    unmount();
    render(
      <CodeProjectPullRequests
        load={async () => view()}
        refresh={async () => view()}
        babysitClient={{
          queryProjectPullRequestSwitches: unavailable,
          setProjectPullRequestAutoFix: vi.fn(),
        }}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Babysit octant/octant#12" }));
    expect(await screen.findByText(recovery)).toBeVisible();
  });

  it("starts babysitting the chosen PR from the list in the selected linked thread", async () => {
    const user = userEvent.setup();
    const otherThread = "20000000-0000-4000-8000-000000000002";
    const base = view().rows[0]!;
    const snapshot = view({
      rows: [
        {
          ...base,
          linkedThreads: [...base.linkedThreads, { threadId: otherThread, title: "Repair thread" }],
        },
        { ...base, number: 13, linkedThreads: [] },
      ],
    });
    const read = vi.fn().mockResolvedValue({ autoFix: { status: "off" } });
    const write = vi.fn().mockResolvedValue({
      status: "applied",
      view: { autoFix: { status: "on", threadId: otherThread, babysit: { checks: "required" } } },
    });
    render(
      <CodeProjectPullRequests
        load={async () => snapshot}
        refresh={async () => snapshot}
        babysitClient={{
          queryProjectPullRequestSwitches: read,
          setProjectPullRequestAutoFix: write,
        }}
      />,
    );
    const action = await screen.findByRole("button", { name: "Babysit octant/octant#12" });
    expect(read).not.toHaveBeenCalled();
    await user.click(action);
    // The form stands whole before a thread is chosen, its start held back
    // under a line that says what it waits for.
    expect(screen.getByRole("button", { name: "Start babysitting" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Start babysitting" })).toHaveAccessibleDescription(
      "Choose a thread first.",
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus());
    expect(screen.getByLabelText("Required label (optional)")).toBeVisible();
    await user.click(screen.getByRole("combobox", { name: "Repairing thread" }));
    await user.click(await screen.findByRole("option", { name: "Repair thread" }));
    const start = screen.getByRole("button", { name: "Start babysitting" });
    await waitFor(() => expect(start).toBeEnabled());
    expect(screen.queryByText("Choose a thread first.")).toBeNull();
    await user.click(start);
    expect(write).toHaveBeenCalledExactlyOnceWith({
      kind: "enable",
      threadId: otherThread,
      target: {
        projectId: projectA,
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: 12,
      },
      babysit: { checks: "required" },
    });
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Babysit octant/octant#13" }));
    expect(await screen.findByText(/No thread is linked to this pull request/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Start babysitting" })).toBeNull();
  });

  it("offers to start a thread for a pull request no thread is linked to", async () => {
    const user = userEvent.setup();
    const base = view().rows[0]!;
    const unlinked = { ...base, number: 13, linkedThreads: [] };
    const snapshot = view({ rows: [unlinked] });
    const onStartThread = vi.fn();
    render(
      <CodeProjectPullRequests
        load={async () => snapshot}
        refresh={async () => snapshot}
        onStartThread={onStartThread}
        babysitClient={{
          queryProjectPullRequestSwitches: vi.fn(),
          setProjectPullRequestAutoFix: vi.fn(),
        }}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Babysit octant/octant#13" }));
    await user.click(await screen.findByRole("button", { name: "Start a thread for #13" }));
    expect(onStartThread).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ number: 13, repositoryName: unlinked.repositoryName }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("restores saved rules in the dialog and resumes directly from Needs me with the displayed budget", async () => {
    const user = userEvent.setup();
    const base = view().rows[0]!;
    const rules = { checks: "all", requiredLabel: "release" };
    const watch = {
      threadId,
      status: "feedback-limit",
      stoppedAt: generatedAt,
      ...rules,
      feedbackTurns: 3,
      feedbackLimit: 3,
    };
    const snapshot = view({ rows: [{ ...base, babysit: watch }] });
    const read = vi.fn().mockResolvedValue({
      autoFix: {
        status: "stopped",
        reason: "feedback-limit",
        stoppedAt: generatedAt,
        threadId,
        babysit: rules,
      },
    });
    const write = vi.fn().mockResolvedValue({
      status: "applied",
      view: { autoFix: { status: "on", threadId, babysit: rules } },
    });
    render(
      <CodeProjectPullRequests
        load={async () => snapshot}
        refresh={async () => snapshot}
        babysitClient={{
          queryProjectPullRequestSwitches: read,
          setProjectPullRequestAutoFix: write,
        }}
      />,
    );
    expect(await screen.findByText(/3 of 3 feedback turns/)).toBeVisible();
    await filterByState(user, "Needs me");
    await user.click(screen.getByRole("button", { name: "Babysit octant/octant#12" }));
    expect(await screen.findByRole("checkbox", { name: /Require all checks/ })).toBeChecked();
    expect(screen.getByLabelText("Required label (optional)")).toHaveValue("release");
    expect(screen.getByRole("button", { name: "Resume babysitting" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Resume babysitting octant/octant#12" }));
    expect(write).toHaveBeenCalledExactlyOnceWith({
      kind: "enable",
      threadId,
      target: {
        projectId: projectA,
        repositoryOwner: "octant",
        repositoryName: "octant",
        number: 12,
      },
      babysit: rules,
      expectedStoppedAt: generatedAt,
    });
  });

  it.each([
    [1, "Stopped after 1 try on the same failure. Look at the thread, then turn it on again."],
    [5, "Stopped after 5 tries on the same failure. Look at the thread, then turn it on again."],
  ])(
    "counts the tries Settings allows (%s) where a watch stopped on one failure",
    async (autoFixAttempts, line) => {
      const user = userEvent.setup();
      const snapshot = view();
      render(
        <CodeProjectPullRequests
          load={async () => snapshot}
          refresh={async () => snapshot}
          babysitClient={{
            queryProjectPullRequestSwitches: vi.fn().mockResolvedValue({
              autoFixAttempts,
              autoFix: {
                status: "stopped",
                reason: "attempt-limit",
                stoppedAt: generatedAt,
                threadId,
              },
            }),
            setProjectPullRequestAutoFix: vi.fn(),
          }}
        />,
      );
      await user.click(await screen.findByRole("button", { name: "Babysit octant/octant#12" }));
      expect(await screen.findByText(line)).toBeVisible();
    },
  );

  it("renders both offers separately and dismisses only the Auto-fix line", async () => {
    const selected = view().rows[0]!.linkedThreads[0]!.threadId;
    const line = `octant/octant#12 ${AUTO_FIX_OFFER}`;
    const merge = `octant/octant#12 ${MERGE_WHEN_READY_OFFER}`;
    const onDismissLine = vi.fn().mockResolvedValue(true);
    render(
      <ThreadWatchHandoff
        client={{
          ...createCheckoutThreadClient({
            baseUrl: "http://127.0.0.1",
            windowCapability: "test",
            fetch: vi.fn(),
          }),
          queryProjectPullRequestSwitches: vi
            .fn()
            .mockResolvedValue({ autoFix: { status: "off" } }),
        }}
        projectId={projectAId}
        threadId={selected}
        mayStartAutoFix
        onDismissLine={onDismissLine}
        followUp={{
          state: "open",
          origin: "automatic",
          threadId: selected,
          createdAt: decodeUtcTimestamp(generatedAt),
          triggerSequence: 1,
          acknowledgedThroughSequence: 0,
          reason: PULL_REQUEST_HANDOFF_HEADING + [line, merge].join("\n"),
        }}
      />,
    );
    expect(
      await screen.findByRole("button", { name: "Merge octant/octant#12 when ready" }),
    ).toBeVisible();
    // The question comes last, so its answers end the card, under the one mark.
    const card = screen.getByRole("region", { name: "Pull request updates" });
    await screen.findByRole("button", { name: "Not now for octant/octant#12" });
    expect(within(card).getAllByRole("listitem")[1]).toHaveTextContent(
      "Watch #12 and fix failing checks?",
    );
    expect(card.querySelectorAll(".reply-card__head > svg")).toHaveLength(1);
    await userEvent.click(
      await screen.findByRole("button", { name: "Not now for octant/octant#12" }),
    );
    expect(onDismissLine).toHaveBeenCalledExactlyOnceWith(line);
    expect(screen.getByText(merge)).toBeVisible();
  });

  it("confirms the exact ready commit for the chosen PR in a multi-PR thread notice", async () => {
    const user = userEvent.setup();
    const heads = ["a".repeat(40), "b".repeat(40), "c".repeat(40)];
    const base = view().rows[0]!;
    const rows = view({
      rows: heads.map((sha, i) => ({
        ...base,
        number: 12 + i,
        state: i === 0 ? "unknown" : "open",
        draft: i > 0,
        updatedAt: i === 2 ? "2026-08-22T09:00:00.000Z" : base.updatedAt,
        babysit: { threadId, status: "ready", stoppedAt: generatedAt, readyHeadSha: sha },
      })),
    }).rows;
    const selected = base.linkedThreads[0]!.threadId;
    const reason = [
      "Pull request updates",
      ...heads.map((sha, i) => `octant/octant#${12 + i} ready to merge at ${sha}`),
      "octant/octant#15 ready to merge at " + heads[0],
    ].join("\n");
    const merge = vi.fn().mockResolvedValue({ status: "refused", reason: "stale" });
    const query = vi.fn().mockResolvedValue({ rows });
    render(
      <ThreadWatchHandoff
        mayStartAutoFix
        onDismissLine={vi.fn()}
        client={
          {
            queryProjectPullRequests: query,
            mergeProjectPullRequest: merge,
          } as unknown as CheckoutThreadClient
        }
        projectId={projectAId}
        threadId={selected}
        followUp={{
          state: "open",
          origin: "automatic",
          reason,
          threadId: selected,
          createdAt: decodeUtcTimestamp(generatedAt),
          triggerSequence: 1,
          acknowledgedThroughSequence: 0,
        }}
      />,
    );
    expect(await screen.findByRole("button", { name: "Merge octant/octant#12" })).toBeVisible();
    expect(screen.getByText("Returned to draft after the ready check.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Merge octant/octant#14" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Merge octant/octant#13" }));
    expect(query).toHaveBeenCalledWith({ version: 1, threadId });
    expect(screen.queryByRole("button", { name: "Merge octant/octant#15" })).toBeNull();
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(heads[1]!.slice(0, 7))).toHaveAttribute("title", heads[1]!);
    expect(merge).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("button", { name: "Merge #13" }));
    expect(merge).toHaveBeenCalledExactlyOnceWith({
      projectId: projectA,
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 13,
      method: "squash",
      headSha: heads[1],
      confirmed: true,
    });
    expect(await screen.findByText(/changed since this review/)).toBeVisible();
    // The overview refreshed while this handoff stayed open. Its formerly draft PR is ready again.
    query.mockResolvedValue({
      rows: rows.map((row) => (row.number === 14 ? { ...row, draft: false } : row)),
    });
    fireEvent(document, new Event("visibilitychange"));
    expect(await screen.findByRole("button", { name: "Merge octant/octant#14" })).toBeVisible();
    expect(screen.queryByText("Returned to draft after the ready check.")).toBeNull();
    expect(merge).toHaveBeenCalledTimes(1);
    merge.mockResolvedValue({ status: "merged", number: 14 });
    await user.click(screen.getByRole("button", { name: "Merge octant/octant#14" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Merge #14" }));
    expect(await screen.findByText(/Merged octant\/octant#14/)).toBeVisible();
    query.mockResolvedValue({ rows: [] });
    fireEvent(document, new Event("visibilitychange"));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Merge octant/octant#12" })).toBeNull(),
    );
    expect(screen.getByText(/Merged octant\/octant#14/)).toBeVisible();
    expect(screen.queryByText(/octant\/octant#14 ready to merge/)).toBeNull();
  });

  it("counts the pull requests the bulk dialog cannot list in its one line under the title", async () => {
    const user = userEvent.setup();
    const base = view().rows[0];
    if (base === undefined) throw new Error("fixture has a row");
    // Babysit pull requests is offered from two pull requests with a thread.
    const snapshot = view({
      rows: [base, { ...base, number: 13 }, { ...base, number: 20, linkedThreads: [] }],
    });
    render(
      <CodeProjectPullRequests
        load={async () => snapshot}
        refresh={async () => snapshot}
        babysitClient={{
          queryProjectPullRequestSwitches: vi.fn(),
          setProjectPullRequestAutoFix: vi.fn(),
        }}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Babysit pull requests" }));
    // Two lines under the title were two detail lines; the count joins the one.
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(
      "Each thread repairs its pull request until it is ready to merge. " +
        "1 pull request has no linked thread and is not listed.",
    );
  });

  it("bulk-starts only chosen PRs with shared rules, preserves active watches and retries just the failure", async () => {
    const user = userEvent.setup();
    const base = view().rows[0]!;
    const other = "20000000-0000-4000-8000-000000000002";
    const snapshot = view({
      rows: [
        base,
        {
          ...base,
          number: 13,
          linkedThreads: [...base.linkedThreads, { threadId: other, title: "Build fixes" }],
        },
        { ...base, number: 14 },
        { ...base, number: 15 },
      ],
    });
    const write = vi
      .fn()
      .mockResolvedValueOnce({ status: "applied", alreadyActive: true })
      .mockRejectedValueOnce(new Error("unreachable"))
      .mockResolvedValue({ status: "applied" });
    render(
      <CodeProjectPullRequests
        load={async () => snapshot}
        refresh={async () => snapshot}
        babysitClient={{
          queryProjectPullRequestSwitches: vi.fn(),
          setProjectPullRequestAutoFix: write,
        }}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Babysit pull requests" }));
    const dialog = within(screen.getByRole("dialog"));
    // Focus starts on the way out.
    await waitFor(() => expect(dialog.getByRole("button", { name: "Cancel" })).toHaveFocus());
    for (const number of [12, 13, 14, 15])
      expect(dialog.getByRole("checkbox", { name: new RegExp("#" + number) })).toBeChecked();
    await user.click(dialog.getByRole("checkbox", { name: /#15/ }));
    expect(dialog.getByRole("button", { name: /Start babysitting 3/ })).toBeDisabled();
    expect(dialog.getByRole("button", { name: /Start babysitting 3/ })).toHaveAccessibleDescription(
      "Choose a repairing thread.",
    );
    // A request with one linked thread names it where the chooser would be.
    expect(dialog.getAllByText(/^Repaired in /)).toHaveLength(3);
    // An unticked row keeps its thread field, held back, and the reason goes
    // with the held start.
    await user.click(dialog.getByRole("checkbox", { name: /#13/ }));
    expect(dialog.getByRole("combobox", { name: /Repairing thread/ })).toBeDisabled();
    expect(
      dialog.getByText("Each thread repairs its pull request until it is ready to merge."),
    ).toBeVisible();
    // With nothing ticked the held-back start still has its reason.
    for (const number of [12, 14])
      await user.click(dialog.getByRole("checkbox", { name: new RegExp("#" + number) }));
    expect(dialog.getByRole("button", { name: "Start babysitting" })).toBeDisabled();
    expect(dialog.getByText("Tick a pull request first.")).toBeVisible();
    for (const number of [12, 13, 14])
      await user.click(dialog.getByRole("checkbox", { name: new RegExp("#" + number) }));
    await user.click(dialog.getByRole("combobox", { name: /Repairing thread/ }));
    await user.click(await screen.findByRole("option", { name: "Build fixes" }));
    expect(dialog.queryByText("Choose a repairing thread.")).toBeNull();
    expect(
      dialog.getByText("Each thread repairs its pull request until it is ready to merge."),
    ).toBeVisible();
    await user.click(dialog.getByRole("checkbox", { name: /all checks/ }));
    await user.type(dialog.getByLabelText("Required label (optional)"), "qa");
    await user.click(dialog.getByRole("button", { name: "Start babysitting 3 pull requests" }));
    expect(await dialog.findByText("Started")).toBeVisible();
    expect(dialog.getByText("Already active")).toBeVisible();
    expect(dialog.getByText(/Could not confirm/)).toBeVisible();
    const calls = write.mock.calls.map(([cmd]) => [cmd.target.number, cmd.threadId, cmd.babysit]);
    expect(calls).toHaveLength(3);
    expect(calls).toEqual(
      expect.arrayContaining([
        [12, threadId, { checks: "all", requiredLabel: "qa" }],
        [13, other, { checks: "all", requiredLabel: "qa" }],
        [14, threadId, { checks: "all", requiredLabel: "qa" }],
      ]),
    );
    await user.click(dialog.getByRole("button", { name: "Start babysitting 1 pull request" }));
    expect(write).toHaveBeenCalledTimes(4);
    expect(write.mock.calls[3]).toEqual(write.mock.calls[1]);
  });

  it("shows the repairing thread and narrows the overview to watches needing a person", async () => {
    const row = view().rows[0]!;
    const snapshot = view({
      rows: [
        { ...row, babysit: { threadId, status: "approval" } },
        { ...row, number: 13, title: "Second PR", babysit: { threadId, status: "checks" } },
        {
          ...row,
          number: 14,
          title: "Stalled repair",
          babysit: { threadId, status: "needs-help" },
        },
        {
          ...row,
          number: 15,
          title: "Feedback limit",
          babysit: { threadId, status: "feedback-limit" },
        },
      ],
    });
    renderWorkspace({ load: async () => snapshot });
    expect(await screen.findByText(/Waiting for approval · Manual refresh/)).toBeVisible();
    const user = userEvent.setup();
    await filterByState(user, "Needs me");
    expect(screen.getByText("List active pull requests")).toBeVisible();
    expect(screen.queryByText("Second PR")).toBeNull();
    expect(screen.getByText("Stalled repair")).toBeVisible();
    expect(screen.getByText("Feedback limit")).toBeVisible();
  });

  it("loads the cached snapshot on open and does not refresh GitHub", async () => {
    const { load, refresh } = renderWorkspace();

    expect(await screen.findByRole("heading", { name: "Pull requests" })).toBeVisible();
    expect(await screen.findByText("List active pull requests")).toBeVisible();
    expect(screen.getByRole("searchbox", { name: "Search pull requests" })).toBeVisible();
    expect(screen.getByText("1 pull request")).toBeVisible();
    expect(load).toHaveBeenCalledWith({ version: 1 });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("names the one thing holding a pull request up, and dates it compactly", async () => {
    // The clock is pinned so "3h" is stable, but time still advances, or
    // every `findBy` in this file waits on a clock that never moves.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-08-22T10:00:00.000Z"));
    try {
      const blocked = view();
      const rows = blocked.rows.map((existing) => ({
        ...existing,
        checks: "failing" as const,
        review: "pending" as const,
        mergeability: "mergeable" as const,
      }));
      renderWorkspace({ load: vi.fn(async () => ({ ...blocked, rows })) });

      // Failing checks are what blocks it, so that fact alone is marked. The
      // review keeps its quiet column, and "Mergeable" beside a red check would
      // say the opposite, so it stays text for a screen reader.
      const failing = await screen.findByText("Checks failing");
      expect(failing.closest("[data-status]")).toHaveAttribute("data-status", "negative");
      expect(screen.queryByText("Mergeable")).toBeNull();
      expect(document.querySelectorAll("li [data-status]")).toHaveLength(1);
      expect(
        screen.getByText(/^Checks failing\. Review pending\. Mergeable\. /, {
          selector: ".sr-only",
        }),
      ).toBeInTheDocument();

      // "22.8.2026, 09:00:00" is a fact nobody reads; the exact time stays on
      // the element for anyone who wants it.
      const when = screen.getByText("3h");
      expect(when.tagName).toBe("TIME");
      expect(when).toHaveAttribute("title");
    } finally {
      vi.useRealTimers();
    }
  });

  it("draws a row as a title, one meta line that starts with its number, and its age last", async () => {
    renderWorkspace();

    const row = await screen.findByRole("button", { name: /List active pull requests/i });
    expect(within(row).getByText("List active pull requests")).toHaveClass("work-list__title");
    const meta = row.querySelector(".work-list__meta");
    expect(meta).not.toBeNull();
    expect(within(row).getByRole("img", { name: "Open" })).toBeInTheDocument();
    expect(within(meta as HTMLElement).getByText("octant")).toBeVisible();
    expect(within(meta as HTMLElement).getByText("octocat")).toBeVisible();
    expect(meta?.firstElementChild).toHaveTextContent("#12");
    expect(row.querySelector("time")).toHaveTextContent(/^(\d+[mhd]|now)$/);
    expect(screen.getByText("Checks passing")).toBeVisible();
    expect(
      within(row).getByText(
        /^Checks passing\. Review approved\. Mergeable\. feature\/manual-refresh → development\.$/,
        {
          selector: ".sr-only",
        },
      ),
    ).toBeInTheDocument();
    expect(
      within(row).getByText("Linked: Manual refresh", { selector: ".sr-only" }),
    ).toBeInTheDocument();
  });

  it("shows conflicts and pending reviews below the title and names drafts by their glyph", async () => {
    const base = view().rows[0];
    if (base === undefined) throw new Error("fixture has a row");
    const rows = [
      { ...base, number: 1, title: "A draft", draft: true },
      { ...base, number: 2, title: "A conflict", mergeability: "conflicting" as const },
      { ...base, number: 3, title: "Awaiting review", review: "pending" as const },
    ];
    renderWorkspace({ load: async () => ({ ...view(), rows }) });

    const draft = await screen.findByRole("button", { name: /A draft/ });
    // A draft is said by its glyph at the row's start, not by a pill.
    expect(draft.closest("li")?.querySelector("[data-status]")).toBeNull();
    expect(within(draft).getByRole("img", { name: "Draft" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /A conflict/ }).closest("li")).toContainElement(
      screen.getByText("Conflicts", { selector: "[data-status]" }),
    );
    expect(screen.getByRole("button", { name: /Awaiting review/ }).closest("li")).toContainElement(
      screen.getByText("Review pending", { selector: "[data-status]" }),
    );
  });

  it("says every open row's checks in the same column, a draft's and a missing one's too", async () => {
    const base = view().rows[0];
    if (base === undefined) throw new Error("fixture has a row");
    const rows = [
      {
        ...base,
        number: 1,
        title: "A draft without checks",
        draft: true,
        checks: "unknown" as const,
      },
      { ...base, number: 2, title: "A draft that passes", draft: true },
      {
        ...base,
        number: 3,
        title: "Nothing to report",
        checks: "unknown" as const,
        mergeability: "unknown" as const,
      },
    ];
    renderWorkspace({ load: async () => ({ ...view(), rows }) });

    const checksOf = async (title: RegExp) =>
      (await screen.findByRole("button", { name: title }))
        .closest("li")
        ?.querySelector("[data-fact='checks']");
    expect(await checksOf(/A draft without checks/)).toHaveTextContent("No checks");
    expect(await checksOf(/A draft that passes/)).toHaveTextContent("Checks passing");
    expect(await checksOf(/Nothing to report/)).toHaveTextContent("No checks");
    expect(document.querySelector("li [data-status]")).toBeNull();
  });

  it("keeps the entire title above a single checks action beside the pin", async () => {
    const row = view().rows[0];
    const snapshot = view({
      rows: [{ ...row, checkRuns: [{ name: "ci/build", state: "success" }] }],
    });
    renderWorkspace({ load: async () => snapshot, isNarrow: true });
    const title = await screen.findByRole("button", { name: /List active pull requests/ });
    const checks = screen.getByRole("button", { name: /Checks for pull request #12/ });
    const pin = screen.getByRole("button", { name: "Pin pull request #12" });
    expect(checks).toHaveTextContent("Checks passing");
    expect(checks.closest(".pr-page__row-controls")).toContainElement(pin);
    expect(title.closest("li")).toContainElement(checks);
    expect(screen.getAllByText("Checks passing")).toHaveLength(1);
  });

  it("opens the checks popover from a pull-request row without selecting the row", async () => {
    const user = userEvent.setup();
    const onSelectRow = vi.fn();
    const base = view().rows[0];
    if (base === undefined) throw new Error("fixture has a row");
    const rows = [
      {
        ...base,
        number: 42,
        title: "Checks popover row",
        checks: "pending" as const,
        checkCounts: { passed: 118, total: 120 },
        checkRuns: [
          {
            name: "ci/build",
            state: "pending" as const,
            detailsUrl: "https://github.com/octant/octant/actions/runs/42/job/1",
          },
          {
            name: "ci/lint",
            state: "success" as const,
            detailsUrl: "https://github.com/octant/octant/actions/runs/42/job/2",
          },
        ],
      },
    ];
    renderWorkspace({
      load: async () => ({ ...view(), rows }),
      onSelectRow,
    });

    await user.click(
      await screen.findByRole("button", { name: "Checks for pull request #42: 1 of 120 running" }),
    );
    expect(onSelectRow).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog", {
      name: "Some checks haven't completed yet",
    });
    expect(within(dialog).getByText("1 of 120 running")).toBeVisible();
    expect(within(dialog).getByText("ci/build")).toBeVisible();
    expect(within(dialog).getByRole("link", { name: "Details for ci/build" })).toHaveAttribute(
      "href",
      "https://github.com/octant/octant/actions/runs/42/job/1",
    );
  });

  it("guides setup instead of offering refresh and search before a checkout Project exists", async () => {
    const onAddProject = vi.fn();
    renderWorkspace({
      load: vi.fn(async () => view({ projects: [], rows: [] })),
      onAddProject,
    });

    const title = await screen.findByText("No Projects with repositories yet");
    await userEvent.setup().click(screen.getByRole("button", { name: "Add Project" }));
    expect(onAddProject).toHaveBeenCalledTimes(1);
    expect(title.closest("[role='status']")).toHaveClass("surface-empty");
    expect(
      screen.getByText("Add a Project with a repository to see pull requests here."),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Refresh pull requests" })).toBeNull();
    expect(screen.queryByRole("searchbox", { name: "Search pull requests" })).toBeNull();
  });

  it("lists rows flat by default and keeps Projects off GitHub to one line at the foot", async () => {
    const user = userEvent.setup();
    renderWorkspace();

    expect(await screen.findByText("List active pull requests")).toBeVisible();
    // No block per Project: the Project that is not on GitHub is one notice,
    // with its name a disclosure away.
    expect(screen.queryByRole("region", { name: "Local notes" })).toBeNull();
    const notice = screen.getByRole("note");
    expect(notice).toHaveTextContent("1 Project is not on GitHub");
    await user.click(within(notice).getByText("1 Project is not on GitHub"));
    expect(within(notice).getByText("Local notes")).toBeVisible();
    expect(screen.getByText("1 pull request")).toBeVisible();
    await user.type(screen.getByRole("searchbox", { name: "Search pull requests" }), "active");
    expect(screen.getByText("1 pull request · 1 match")).toBeVisible();
  });

  it("orders the list by update time, least recent first, or by repository", async () => {
    const user = userEvent.setup();
    renderWorkspace({ load: async () => threeRepositoryView() });
    await screen.findByText("Newest in octant");
    expect(titlesInOrder()).toEqual(["Newest in octant", "Middle in aurora", "Oldest in octant"]);

    await openMenu(user, "Sort pull requests");
    expect((await screen.findAllByRole("menuitemradio")).map((item) => item.textContent)).toEqual([
      "Recently updated",
      "Least recently updated",
      "Newest",
      "Oldest",
      "Repository",
    ]);
    await user.click(await screen.findByRole("menuitemradio", { name: "Least recently updated" }));
    expect(titlesInOrder()).toEqual(["Oldest in octant", "Middle in aurora", "Newest in octant"]);

    await openMenu(user, "Sort pull requests");
    await user.click(await screen.findByRole("menuitemradio", { name: "Repository" }));
    // aurora sorts before octant; inside a repository the newest comes first.
    expect(titlesInOrder()).toEqual(["Middle in aurora", "Newest in octant", "Oldest in octant"]);
  });

  it("keeps a stack together, bottom first, under any sort, and keeps its places when a filter hides a layer", async () => {
    const user = userEvent.setup();
    const base = {
      projectId: projectA,
      projectName: "Octant",
      repositoryOwner: "octant",
      repositoryName: "octant",
      draft: false,
      state: "open",
      mergeability: "mergeable",
      author: "octocat",
      checks: "passing",
      review: "approved",
      linkedThreads: [],
    };
    const row = (
      number: number,
      title: string,
      headBranch: string,
      baseBranch: string,
      day: number,
      overrides: RowOverrides = {},
    ) => ({
      ...base,
      number,
      title,
      headBranch,
      baseBranch,
      updatedAt: `2026-08-${String(day)}T07:00:00.000Z`,
      ...overrides,
    });
    renderWorkspace({
      load: async () =>
        view({
          rows: [
            row(4, "Alone", "x", "main", 22),
            row(3, "Top", "c", "b", 21),
            row(2, "Middle", "b", "a", 18, { draft: true }),
            row(1, "Bottom", "a", "main", 19),
            row(5, "Old", "y", "main", 17),
          ],
        }),
    });
    await screen.findByText("Alone");
    expect(titlesInOrder()).toEqual(["Alone", "Bottom", "Middle", "Top", "Old"]);
    const joins = () =>
      screen.getAllByRole("listitem").map((item) => item.getAttribute("data-stack-join"));
    expect(joins()).toEqual([null, "next", "both", "previous", null]);
    expect(screen.getByRole("button", { name: /Middle/ })).toHaveAccessibleName(
      /b → a\. Layer 2 of 3 of a stack, on #1\./,
    );

    await openMenu(user, "Sort pull requests");
    await user.click(await screen.findByRole("menuitemradio", { name: "Least recently updated" }));
    expect(titlesInOrder()).toEqual(["Old", "Bottom", "Middle", "Top", "Alone"]);

    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await filterByState(user, "Open");
    expect(titlesInOrder()).toEqual(["Old", "Bottom", "Top", "Alone"]);
    // No line is drawn over the hidden layer, and the top is still the third.
    expect(joins()).toEqual([null, null, null, null]);
    expect(screen.getByRole("button", { name: /Top/ })).toHaveTextContent("3 of 3");
  });

  it("orders the list by when each pull request was opened, with an unknown opening time last", async () => {
    const user = userEvent.setup();
    renderWorkspace({
      load: async () =>
        threeRepositoryView({ 1: "2026-08-19T07:00:00.000Z", 2: "2026-08-10T07:00:00.000Z" }),
    });
    await screen.findByText("Newest in octant");

    await openMenu(user, "Sort pull requests");
    await user.click(await screen.findByRole("menuitemradio", { name: "Newest" }));
    expect(titlesInOrder()).toEqual(["Oldest in octant", "Newest in octant", "Middle in aurora"]);

    await openMenu(user, "Sort pull requests");
    await user.click(await screen.findByRole("menuitemradio", { name: "Oldest" }));
    expect(titlesInOrder()).toEqual(["Newest in octant", "Oldest in octant", "Middle in aurora"]);
  });

  it("remembers the sort, grouping and filters the next time the page opens", async () => {
    const user = userEvent.setup();
    const storage = memoryStorage();
    const first = render(
      <CodeProjectPullRequests
        load={async () => threeRepositoryView()}
        refresh={async () => threeRepositoryView()}
        storage={storage}
      />,
    );
    await screen.findByText("Newest in octant");
    await openMenu(user, "Sort pull requests");
    await user.click(await screen.findByRole("menuitemradio", { name: "Repository" }));
    await openMenu(user, "Sort pull requests");
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "Group by repository" }));
    first.unmount();

    render(
      <CodeProjectPullRequests
        load={async () => threeRepositoryView()}
        refresh={async () => threeRepositoryView()}
        storage={storage}
      />,
    );
    expect(await screen.findByRole("region", { name: "octant/aurora" })).toBeVisible();
    expect(titlesInOrder()).toEqual(["Middle in aurora", "Newest in octant", "Oldest in octant"]);
  });

  it("shows every pull request on a first visit and ignores review, checks and involvement left from an earlier visit", async () => {
    renderWorkspace({
      load: async () => threeRepositoryView(),
      storage: memoryStorage({
        "octant.code.pull-requests.filter-review": "changes-requested",
        "octant.code.pull-requests.filter-checks": "failing",
        "octant.code.pull-requests.filter-involvement": "authored",
      }),
    });
    await screen.findByText("Newest in octant");
    expect(titlesInOrder()).toHaveLength(3);
    expect(screen.queryByText("No pull requests match these filters")).toBeNull();
  });

  it("filters by each Project login when the default GitHub viewer is unavailable", async () => {
    const user = userEvent.setup();
    const snapshot = threeRepositoryView();
    render(
      <CodeProjectPullRequests
        load={async () => snapshot}
        refresh={async () => snapshot}
        storage={memoryStorage()}
        projectLogins={
          new Map([
            [projectA, "octocat"],
            [projectB, "other"],
          ])
        }
      />,
    );
    await screen.findByText("Middle in aurora");
    await openMenu(user, "Filter pull requests");
    await user.click(await screen.findByRole("menuitemradio", { name: "Authored by me" }));
    expect(titlesInOrder()).toEqual(["Newest in octant", "Oldest in octant"]);
  });

  describe("saved views", () => {
    function reviewRequestedView() {
      const rows = threeRepositoryView().rows.map((row) => ({
        ...row,
        ...(row.number === 2 ? {} : { reviewRequestedFrom: ["octocat"] }),
      }));
      return view({ ...threeRepositoryView(), rows });
    }

    function renderViews(storage: Pick<Storage, "getItem" | "setItem">) {
      const snapshot = reviewRequestedView();
      return render(
        <CodeProjectPullRequests
          load={async () => snapshot}
          refresh={async () => snapshot}
          storage={storage}
          viewerLogin="octocat"
        />,
      );
    }

    async function saveReviewRequestedInOctant(
      user: ReturnType<typeof userEvent.setup>,
      name: string,
    ) {
      await openMenu(user, "Filter pull requests");
      await user.click(await screen.findByRole("menuitemradio", { name: "Review requested" }));
      await user.keyboard("{Escape}");
      await user.click(screen.getByRole("button", { name: "Repository: All repositories" }));
      await user.click(await screen.findByRole("menuitemcheckbox", { name: /octant\/octant/ }));
      await user.keyboard("{Escape}");
      await user.click(screen.getByRole("button", { name: "Saved views" }));
      await user.click(await screen.findByRole("button", { name: "Save current view…" }));
      await user.type(screen.getByRole("textbox", { name: "View name" }), name);
      await user.click(screen.getByRole("button", { name: "Save view" }));
      await user.keyboard("{Escape}");
    }

    it("reopens a view saved with Review requested and one repository with both filters applied after a reload", async () => {
      const user = userEvent.setup();
      const storage = memoryStorage();
      const first = renderViews(storage);
      await screen.findByText("Newest in octant");
      await saveReviewRequestedInOctant(user, "Mine to review");
      await openMenu(user, /^Filter pull requests/);
      await user.click(await screen.findByRole("menuitem", { name: "Clear filters" }));
      await user.keyboard("{Escape}");
      expect(titlesInOrder()).toHaveLength(3);
      first.unmount();

      renderViews(storage);
      await screen.findByText("Newest in octant");
      expect(titlesInOrder()).toHaveLength(3);
      await user.click(screen.getByRole("button", { name: "Saved views" }));
      await user.click(await screen.findByRole("button", { name: "Open view Mine to review" }));

      expect(titlesInOrder()).toEqual(["Oldest in octant"]);
      expect(screen.getByRole("button", { name: "Filter pull requests, 2 active" })).toBeVisible();
      expect(screen.getByRole("button", { name: "Repository: octant/octant" })).toBeVisible();
    });

    it("keeps the current filters when a saved view is deleted", async () => {
      const user = userEvent.setup();
      renderViews(memoryStorage());
      await screen.findByText("Newest in octant");
      await saveReviewRequestedInOctant(user, "Mine to review");
      expect(titlesInOrder()).toEqual(["Oldest in octant"]);

      await user.click(screen.getByRole("button", { name: "Saved views" }));
      await user.click(await screen.findByRole("button", { name: "Delete view Mine to review" }));

      expect(screen.queryByRole("button", { name: "Open view Mine to review" })).toBeNull();
      expect(titlesInOrder()).toEqual(["Oldest in octant"]);
      expect(screen.getByRole("button", { name: "Filter pull requests, 2 active" })).toBeVisible();
    });

    it("renames a saved view without changing what it restores", async () => {
      const user = userEvent.setup();
      renderViews(memoryStorage());
      await screen.findByText("Newest in octant");
      await saveReviewRequestedInOctant(user, "Mine to review");
      await user.click(screen.getByRole("button", { name: "Saved views" }));
      await user.click(await screen.findByRole("button", { name: "Rename view Mine to review" }));
      const field = screen.getByRole("textbox", { name: "View name" });
      await user.clear(field);
      await user.type(field, "Octant reviews");
      await user.click(screen.getByRole("button", { name: "Rename view" }));

      expect(await screen.findByRole("button", { name: "Open view Octant reviews" })).toBeVisible();
      expect(screen.queryByRole("button", { name: "Open view Mine to review" })).toBeNull();
    });
  });

  it("narrows by state from the Filter menu, together with the other filters", async () => {
    const user = userEvent.setup();
    const base = view().rows[0];
    if (base === undefined) throw new Error("fixture has a row");
    const rows = [
      { ...base, number: 1, title: "Green", checks: "passing" as const },
      { ...base, number: 2, title: "Red", checks: "failing" as const },
      { ...base, number: 3, title: "Red draft", checks: "failing" as const, draft: true },
    ];
    renderWorkspace({ load: async () => ({ ...view(), rows }) });
    await screen.findByText("Green");
    await openMenu(user, "Filter pull requests");
    await user.click(await screen.findByRole("menuitemradio", { name: "Checks failing" }));
    await user.keyboard("{Escape}");
    expect([...titlesInOrder()].sort()).toEqual(["Red", "Red draft"]);
    await filterByState(user, "Draft");
    expect(titlesInOrder()).toEqual(["Red draft"]);
  });

  it("names what is narrowing an empty list", async () => {
    const user = userEvent.setup();
    renderWorkspace({ load: async () => view() });
    await screen.findByText("List active pull requests");
    await openMenu(user, "Filter pull requests");
    await user.click(await screen.findByRole("menuitemradio", { name: "Changes requested" }));
    await user.keyboard("{Escape}");
    expect(await screen.findByText("No pull requests match these filters")).toBeVisible();
    expect(screen.getByText("Changes requested")).toBeVisible();
  });

  it("lists every repository with its count in the Repository control and narrows to the ones chosen", async () => {
    const user = userEvent.setup();
    const storage = memoryStorage();
    const first = renderWorkspace({ load: async () => threeRepositoryView(), storage });
    await screen.findByText("Newest in octant");
    const trigger = screen.getByRole("button", { name: "Repository: All repositories" });
    await user.click(trigger);
    expect(
      (await screen.findAllByRole("menuitemcheckbox")).map((item) => item.textContent),
    ).toEqual(["All repositories", "octant/aurora1", "octant/octant2"]);

    await user.click(screen.getByRole("menuitemcheckbox", { name: /octant\/aurora/ }));
    expect(titlesInOrder()).toEqual(["Middle in aurora"]);
    await user.click(screen.getByRole("menuitemcheckbox", { name: /octant\/octant/ }));
    expect(titlesInOrder()).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Repository: 2 repositories" })).toBeVisible();
    await user.keyboard("{Escape}");
    first.unmount();

    renderWorkspace({ load: async () => threeRepositoryView(), storage });
    await screen.findByText("Newest in octant");
    expect(screen.getByRole("button", { name: "Repository: 2 repositories" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Repository: 2 repositories" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "All repositories" }));
    expect(titlesInOrder()).toHaveLength(3);
  });

  it("keeps the Repository control in place when a filter narrows the list to one repository", async () => {
    const user = userEvent.setup();
    const base = threeRepositoryView();
    const rows = base.rows.map((row) =>
      row.repositoryName === "aurora" ? { ...row, draft: true } : row,
    );
    renderWorkspace({ load: async () => ({ ...base, rows }) });
    await screen.findByText("Newest in octant");
    expect(screen.getByRole("button", { name: "Repository: All repositories" })).toBeVisible();
    await filterByState(user, "Open");
    expect(titlesInOrder()).toEqual(["Newest in octant", "Oldest in octant"]);
    expect(screen.getByRole("button", { name: "Repository: All repositories" })).toBeVisible();
  });

  it("groups by repository under a slim header with its count", async () => {
    const user = userEvent.setup();
    renderWorkspace({ load: async () => threeRepositoryView() });
    await screen.findByText("Newest in octant");

    await openMenu(user, "Sort pull requests");
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "Group by repository" }));

    const octant = screen.getByRole("region", { name: "octant/octant" });
    const aurora = screen.getByRole("region", { name: "octant/aurora" });
    expect(within(octant).getByRole("heading", { name: "octant/octant" })).toBeVisible();
    expect(within(octant).getByText("2")).toBeVisible();
    expect(within(aurora).getByText("1")).toBeVisible();
    expect(within(octant).getByText("Newest in octant")).toBeVisible();
    expect(within(octant).queryByText("Middle in aurora")).toBeNull();
    // The group whose newest row is newest comes first under the default sort.
    expect(octant.compareDocumentPosition(aurora) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("narrows the list by review and checks and says so when nothing is left", async () => {
    const user = userEvent.setup();
    const base = view().rows[0];
    if (base === undefined) throw new Error("fixture has a row");
    const rows = [
      { ...base, number: 1, title: "Green", checks: "passing" as const },
      { ...base, number: 2, title: "Red", checks: "failing" as const },
    ];
    renderWorkspace({ load: async () => ({ ...view(), rows }) });
    await screen.findByText("Green");

    await openMenu(user, "Filter pull requests");
    await user.click(await screen.findByRole("menuitemradio", { name: "Checks failing" }));
    expect(titlesInOrder()).toEqual(["Red"]);
    expect(screen.getByRole("button", { name: "Filter pull requests, 1 active" })).toBeVisible();

    await user.keyboard("{Escape}");
    await openMenu(user, "Filter pull requests, 1 active");
    await user.click(await screen.findByRole("menuitemradio", { name: "Draft" }));
    expect(await screen.findByText("No pull requests match these filters")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(titlesInOrder()).toHaveLength(2);
  });

  it("toggles a connected Project's auto-refresh from its group menu through the authoritative setter", async () => {
    const user = userEvent.setup();
    const setEnabled = vi.fn(async () => true);
    renderWorkspace({
      backgroundRefresh: { enabledFor: () => false, setEnabled },
      storage: memoryStorage({ "octant.code.pull-requests.group-by-repository": "true" }),
    });
    await screen.findByText("List active pull requests");

    await user.click(screen.getByRole("button", { name: "octant/octant settings" }));
    const toggle = await screen.findByRole("menuitemcheckbox", {
      name: "Auto-refresh Octant pull requests",
    });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(toggle).toHaveTextContent("Auto-refresh");
    // A Project that is not on GitHub has nothing to refresh, so it has no group.
    expect(screen.queryByRole("button", { name: /Local notes/ })).toBeNull();

    await user.click(toggle);
    expect(setEnabled).toHaveBeenCalledWith(projectA, true);
  });

  it("reaches both Project switches from the page's menu when the list is not grouped", async () => {
    const user = userEvent.setup();
    const setBackground = vi.fn(async () => true);
    const setMerge = vi.fn(async () => true);
    renderWorkspace({
      backgroundRefresh: { enabledFor: () => false, setEnabled: setBackground },
      agentMerge: { enabledFor: () => true, setEnabled: setMerge },
    });
    await screen.findByText("List active pull requests");

    await openMenu(user, /^Repository settings/);
    await user.click(
      await screen.findByRole("menuitemcheckbox", { name: "Auto-refresh Octant pull requests" }),
    );
    expect(setBackground).toHaveBeenCalledWith(projectA, true);
    // A checked item leaves the menu open, so the next toggle is in the same one.
    await user.keyboard("{Escape}");

    await openMenu(user, /^Repository settings/);
    const merge = await screen.findByRole("menuitemcheckbox", {
      name: "Let agents merge Octant pull requests",
    });
    expect(merge).toHaveAttribute("aria-checked", "true");
    expect(merge).toHaveTextContent("Agents may merge");
    await user.click(merge);
    expect(setMerge).toHaveBeenCalledWith(projectA, false);
  });

  it("lets a local window turn on agents merging for a connected Project only", async () => {
    const user = userEvent.setup();
    const setEnabled = vi.fn(async () => true);
    renderWorkspace({
      agentMerge: { enabledFor: () => false, setEnabled },
      storage: memoryStorage({ "octant.code.pull-requests.group-by-repository": "true" }),
    });
    await screen.findByText("List active pull requests");

    await user.click(screen.getByRole("button", { name: "octant/octant settings" }));
    const toggle = await screen.findByRole("menuitemcheckbox", {
      name: "Let agents merge Octant pull requests",
    });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(
      screen.queryByRole("menuitemcheckbox", {
        name: "Let agents merge Local notes pull requests",
      }),
    ).not.toBeInTheDocument();

    await user.click(toggle);
    expect(setEnabled).toHaveBeenCalledWith(projectA, true);
  });

  it("explains an unavailable background refresh instead of pretending cards will update", async () => {
    renderWorkspace({
      load: vi.fn(async () =>
        view({
          backgroundRefresh: [{ projectId: projectA, state: "unavailable" }],
        }),
      ),
      backgroundRefresh: { enabledFor: () => true, setEnabled: vi.fn(async () => true) },
    });

    expect(
      await screen.findByText(
        "Octant: Auto-refresh is unavailable: the GitHub CLI is missing or not authenticated.",
      ),
    ).toBeVisible();
  });

  it("refreshes all Projects or one Project only when those controls are used", async () => {
    const user = userEvent.setup();
    const { refresh } = renderWorkspace({
      storage: memoryStorage({ "octant.code.pull-requests.group-by-repository": "true" }),
    });
    await screen.findByText("List active pull requests");

    await user.click(screen.getByRole("button", { name: "Refresh pull requests" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledWith({ kind: "refresh-all" }));

    await user.click(await screen.findByRole("button", { name: "octant/octant settings" }));
    await user.click(await screen.findByRole("menuitem", { name: "Refresh Octant" }));
    await waitFor(() =>
      expect(refresh).toHaveBeenCalledWith({ kind: "refresh-project", projectId: projectA }),
    );
    // The surface reads and refreshes pull requests; it never mutates one. A
    // row's own name carries its review state ("Review approved"), so only a
    // control that starts with a mutating verb counts.
    expect(
      within(screen.getByRole("region", { name: "Pull requests" })).queryByRole("button", {
        name: /^(merge|approve|comment|close|force-push)\b/i,
      }),
    ).not.toBeInTheDocument();
  });

  it("labels a stale snapshot, truncation, and draft state at normal and narrow widths", async () => {
    const stale = view({
      repositoriesTruncated: true,
      pullRequestsTruncated: true,
      freshness: {
        status: "stale",
        staleReason: "rate-limited",
        lastSuccessfulRefreshAt: generatedAt,
        retryAfter: "2026-08-22T08:00:30.000Z",
      },
      rows: [
        {
          projectId: projectA,
          projectName: "Octant",
          repositoryOwner: "octant",
          repositoryName: "octant",
          number: 12,
          title: "Draft refresh",
          draft: true,
          state: "open",
          mergeability: "unknown",
          author: "octocat",
          baseBranch: "development",
          headBranch: "feature/manual-refresh",
          updatedAt: "2026-08-22T07:00:00.000Z",
          checks: "passing",
          review: "approved",
          linkedThreads: [{ threadId, title: "Manual refresh" }],
        },
      ],
    });
    const { rerender } = render(
      <CodeProjectPullRequests
        isNarrow={false}
        load={async () => stale}
        refresh={async () => stale}
      />,
    );
    expect(await screen.findByText(/GitHub rate-limited the last refresh/)).toBeVisible();
    expect(screen.getByText(/preview bound of 25/)).toBeVisible();
    expect(screen.getByText(/preview bound of 100/)).toBeVisible();
    expect(screen.getByRole("img", { name: "Draft" })).toBeInTheDocument();
    expect(document.querySelector(".code-project-pull-requests")).toHaveAttribute(
      "data-narrow",
      "false",
    );

    rerender(
      <CodeProjectPullRequests isNarrow load={async () => stale} refresh={async () => stale} />,
    );
    expect(await screen.findByText("Draft refresh")).toBeVisible();
    expect(document.querySelector(".code-project-pull-requests")).toHaveAttribute(
      "data-narrow",
      "true",
    );
  });

  it("offers a connection check without claiming that a disconnected CLI is signed out", async () => {
    const stale = view({
      rows: [],
      freshness: { status: "stale", staleReason: "disconnected" },
    });
    renderWorkspace({ load: async () => stale, refresh: async () => stale });

    expect(await screen.findByText(/Check the GitHub CLI connection to github.com/)).toBeVisible();
    expect(screen.queryByText(/No cached pull requests/)).toBeNull();
    expect(screen.queryByText("0 pull requests")).not.toBeInTheDocument();
  });

  it("offers one sign-in command and a manual retry for the signed-out host", async () => {
    const user = userEvent.setup();
    const signedOut = view({
      projects: [
        {
          kind: "connected",
          projectId: projectA,
          projectName: "Octant",
          repositoryOwner: "octant",
          repositoryName: "octant",
          host: "github.acme.example",
        },
      ],
      rows: [],
      freshness: { status: "stale", staleReason: "disconnected" },
    });
    const refresh = vi.fn(async () => view());
    renderWorkspace({ load: async () => signedOut, refresh });
    const command = "gh auth login --hostname github.acme.example";
    expect(await screen.findByText(command)).toBeVisible();
    expect(screen.getByText(/Sign in to github.acme.example/)).toBeVisible();
    expect(screen.queryByText(/No cached pull requests|could not be refreshed/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Copy command" }));
    expect(await navigator.clipboard.readText()).toBe(command);
    expect(refresh).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(refresh).toHaveBeenCalledExactlyOnceWith({ kind: "refresh-all" });
    expect(await screen.findByText("List active pull requests")).toBeVisible();
    expect(screen.queryByText(command)).toBeNull();
  });

  it("sends a Project whose own login is signed out to the page that chooses it", async () => {
    const signedOut = view({ freshness: { status: "stale", staleReason: "github-signed-out" } });
    renderWorkspace({ load: async () => signedOut });

    expect(
      await screen.findByText(
        "Octant cannot use its saved GitHub login. Sign in again with gh, or choose another login on the Project's page.",
      ),
    ).toBeVisible();
    // The GitHub CLI's own login is not what is signed out here.
    expect(screen.queryByText(/gh auth login/)).toBeNull();
  });

  it("dates stale results and retries only the dock's Project even if copying fails", async () => {
    const user = userEvent.setup();
    const stale = view({
      freshness: {
        status: "stale",
        staleReason: "disconnected",
        lastSuccessfulRefreshAt: generatedAt,
      },
    });
    const refresh = vi.fn(async () => stale);
    render(
      <CodeProjectPullRequests
        presentation="dock"
        projectId={projectAId}
        load={async () => stale}
        refresh={refresh}
      />,
    );
    expect(await screen.findByText("List active pull requests")).toBeVisible();
    expect(screen.getByText(/Last successful refresh/)).toHaveTextContent(
      absoluteTimeFormatter.format(generatedAt),
    );
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error());
    await user.click(screen.getByRole("button", { name: "Copy command" }));
    expect(await screen.findByText(/Could not copy/)).toBeVisible();
    expect(screen.getByText("gh auth login --hostname github.com")).toBeVisible();
    copy.mockRestore();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(refresh).toHaveBeenCalledExactlyOnceWith({
      kind: "refresh-project",
      projectId: projectAId,
    });
  });

  it.each([true, false])(
    "names both hosts only for a shared repository path (grouped %s)",
    async (grouped) => {
      const { projects, rows } = threeRepositoryView();
      const snapshot = view({
        projects: projects.map((project) =>
          project.projectId === projectBId
            ? { ...project, host: "github.acme.example:8443", repositoryName: "octant" }
            : project,
        ),
        rows: rows.map((row) => ({ ...row, repositoryName: "octant" })),
      });
      renderWorkspace({
        load: async () => snapshot,
        storage: memoryStorage({
          "octant.code.pull-requests.group-by-repository": String(grouped),
        }),
      });
      const first = await screen.findByText("Newest in octant");
      const second = screen.getByText("Middle in aurora");
      const parent = grouped ? "section" : "button";
      expect(first.closest(parent)).toHaveTextContent("github.com");
      expect(second.closest(parent)).toHaveTextContent("github.acme.example:8443");
      expect(second.closest(parent)).not.toHaveTextContent("github.com");
    },
  );

  it("names only the signed-out host and keeps the other host's rows and refresh failure", async () => {
    const projects = threeRepositoryView().projects.map((project) =>
      project.projectId === projectBId ? { ...project, host: "github.acme.example:8443" } : project,
    );
    const snapshot = view({
      projects,
      freshness: {
        status: "stale",
        staleReason: "rate-limited",
        lastSuccessfulRefreshAt: generatedAt,
      },
      projectFreshness: [
        { projectId: projectA, freshness: { status: "stale", staleReason: "rate-limited" } },
        { projectId: projectB, freshness: { status: "stale", staleReason: "disconnected" } },
      ],
    });
    renderWorkspace({
      load: async () => snapshot,
      storage: memoryStorage({ "octant.code.pull-requests.group-by-repository": "true" }),
    });
    expect(await screen.findByText("List active pull requests")).toBeVisible();
    expect(screen.getByText("gh auth login --hostname github.acme.example:8443")).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry" }).parentElement).toHaveTextContent(
      "github.acme.example:8443",
    );
    expect(screen.getByText("List active pull requests").closest("button")).not.toHaveTextContent(
      "github.com",
    );
    expect(screen.getAllByRole("button", { name: "Copy command" })).toHaveLength(1);
    expect(screen.getByText(/GitHub rate-limited/)).toHaveTextContent(
      absoluteTimeFormatter.format(generatedAt),
    );
  });

  it("does not show an untouched connected Project as confirmed empty", async () => {
    const perProject = view({
      projects: [
        {
          kind: "connected",
          projectId: projectA,
          projectName: "AuroraDocs",
          repositoryOwner: "octant",
          repositoryName: "aurora",
        },
        {
          kind: "connected",
          projectId: projectB,
          projectName: "Divetools",
          repositoryOwner: "octant",
          repositoryName: "divetools",
        },
      ],
      rows: [],
      freshness: { status: "fresh", lastSuccessfulRefreshAt: generatedAt },
      projectFreshness: [
        {
          projectId: projectA,
          freshness: { status: "empty", lastSuccessfulRefreshAt: generatedAt },
        },
        { projectId: projectB, freshness: { status: "empty" } },
      ],
    });
    const { rerender } = render(
      <CodeProjectPullRequests
        load={async () => perProject}
        refresh={async () => perProject}
        storage={memoryStorage({ "octant.code.pull-requests.group-by-repository": "true" })}
      />,
    );

    const aurora = await screen.findByRole("region", { name: "octant/aurora" });
    const divetools = screen.getByRole("region", { name: "octant/divetools" });
    expect(within(aurora).getByText("No open or draft pull requests.")).toBeVisible();
    expect(
      within(divetools).getByText("Not refreshed yet. Refresh this Project to load pull requests."),
    ).toBeVisible();

    // Flat, the same untouched Project is named in one line, not hidden.
    rerender(
      <CodeProjectPullRequests
        key="flat"
        load={async () => perProject}
        refresh={async () => perProject}
        storage={memoryStorage()}
      />,
    );
    expect(await screen.findByText("Not refreshed yet: Divetools.")).toBeVisible();
  });

  it("says once, with one Refresh button, that nothing has been refreshed yet", async () => {
    const neverRefreshed = view({
      rows: [],
      freshness: { status: "empty" },
      projectFreshness: [{ projectId: projectA, freshness: { status: "empty" } }],
    });
    render(
      <CodeProjectPullRequests
        load={async () => neverRefreshed}
        refresh={async () => neverRefreshed}
      />,
    );

    // The start screen's caveat and this page say "checked" in the same words.
    expect(await screen.findByText("Pull requests have not been checked yet")).toBeVisible();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeVisible();
    expect(screen.queryByText(/No GitHub snapshot yet/)).toBeNull();
    expect(screen.queryByText(/will list here/)).toBeNull();
    expect(screen.queryByText(/Not refreshed yet/)).toBeNull();
    expect(screen.queryByRole("searchbox", { name: "Search pull requests" })).toBeNull();
    expect(document.querySelector(".pr-page")).toHaveAttribute("data-empty", "true");
  });

  it("shows a first refresh that failed, and gives the list's controls back", async () => {
    const user = userEvent.setup();
    const neverRefreshed = view({
      rows: [],
      freshness: { status: "empty" },
      projectFreshness: [{ projectId: projectA, freshness: { status: "empty" } }],
    });
    render(
      <CodeProjectPullRequests
        load={async () => neverRefreshed}
        refresh={async () => {
          throw new Error("GitHub is offline");
        }}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Refresh" }));

    // The failure is said, and the page is the list again: its Refresh and its
    // repository settings are not left behind the one-sentence state.
    expect(await screen.findByRole("button", { name: "Refresh pull requests" })).toBeVisible();
    expect(document.querySelector(".pr-page")).not.toHaveAttribute("data-empty");
    expect(screen.getByRole("searchbox", { name: "Search pull requests" })).toBeVisible();
    expect(document.querySelector(".code-project-pull-requests__status")).not.toBeNull();
  });

  describe("opened on this computer", () => {
    const opened = { kind: "refresh-all", occasion: "opened", forges: ["gitlab"] };
    const aMomentAgo = () =>
      view({
        freshness: { status: "fresh", lastSuccessfulRefreshAt: new Date().toISOString() },
      });
    const babysitClient = {
      queryProjectPullRequestSwitches: vi.fn(async () => ({ autoFix: { status: "off" } })),
    } as unknown as NonNullable<Parameters<typeof CodeProjectPullRequests>[0]["babysitClient"]>;
    const setWindowHidden = (hidden: boolean) => {
      vi.spyOn(document, "visibilityState", "get").mockReturnValue(hidden ? "hidden" : "visible");
      document.dispatchEvent(new Event("visibilitychange"));
    };
    afterEach(() => vi.restoreAllMocks());

    function open(
      options: {
        readonly load?: () => Promise<CodeProjectPullRequestView>;
        readonly refresh?: (command: unknown) => Promise<CodeProjectPullRequestView>;
        readonly renderDetail?: Parameters<typeof CodeProjectPullRequests>[0]["renderDetail"];
      } = {},
    ) {
      const load = vi.fn(options.load ?? (async () => view()));
      const refresh = vi.fn(options.refresh ?? (async () => view({ rows: [] })));
      const element = (viewerLogin?: string) => (
        <CodeProjectPullRequests
          babysitClient={babysitClient}
          firstVisitFetch={createFirstVisitFetch()}
          forges={["gitlab"]}
          load={load}
          readsWhenOpened
          refresh={refresh}
          storage={memoryStorage()}
          {...(options.renderDetail === undefined ? {} : { renderDetail: options.renderDetail })}
          {...(viewerLogin === undefined ? {} : { viewerLogin })}
        />
      );
      return { element, load, refresh };
    }

    it("has an old list read again, and keeps its rows until the answer", async () => {
      const answer = Promise.withResolvers<CodeProjectPullRequestView>();
      const { element, refresh } = open({ refresh: () => answer.promise });
      const { rerender } = render(element("octocat"));

      expect(await screen.findByText("List active pull requests")).toBeVisible();
      await waitFor(() => expect(refresh).toHaveBeenCalledWith(opened));
      expect(screen.getByText("List active pull requests")).toBeVisible();

      answer.resolve(view({ rows: [] }));
      expect(await screen.findByText("No open or draft pull requests.")).toBeVisible();
      expect(screen.queryByText("List active pull requests")).toBeNull();
      rerender(element("octocat"));
      expect(refresh).toHaveBeenCalledTimes(1);
    });

    it("asks nothing about a list read a moment ago, also when it grows old while open", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const held = aMomentAgo();
        const { element, load, refresh } = open({ load: async () => held });
        render(element("octocat"));
        await screen.findByText("List active pull requests");
        await act(() => vi.advanceTimersByTimeAsync(120_000));
        expect(load.mock.calls.length).toBeGreaterThan(3);
        expect(refresh).not.toHaveBeenCalled();

        // Coming back to the window opens the page anew.
        setWindowHidden(true);
        await act(() => vi.advanceTimersByTimeAsync(60_000));
        expect(refresh).not.toHaveBeenCalled();
        setWindowHidden(false);
        await act(() => vi.advanceTimersByTimeAsync(0));
        expect(refresh).toHaveBeenCalledExactlyOnceWith(opened);
      } finally {
        vi.useRealTimers();
      }
    });

    it("goes by the first visit where an older host refuses to be asked on opening", async () => {
      const older = async (command: unknown) => {
        if (JSON.stringify(command).includes("occasion"))
          throw new CheckoutThreadClientFailure({
            category: "invalid",
            message: "Pull request command is invalid.",
          });
        return aMomentAgo();
      };
      const checked = open({ refresh: older });
      const { unmount } = render(checked.element("octocat"));
      await waitFor(() => expect(checked.refresh).toHaveBeenCalledExactlyOnceWith(opened));
      // A list that was checked before stays as it was, and nothing says it failed.
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Refresh pull requests" })).toBeEnabled(),
      );
      expect(screen.getByText("List active pull requests")).toBeVisible();
      expect(screen.queryByText(/could not be refreshed|is invalid/)).toBeNull();
      expect(checked.refresh).toHaveBeenCalledTimes(1);
      unmount();

      const neverRefreshed = view({
        rows: [],
        freshness: { status: "empty" },
        projectFreshness: [{ projectId: projectA, freshness: { status: "empty" } }],
      });
      const unchecked = open({ load: async () => neverRefreshed, refresh: older });
      render(unchecked.element("octocat"));
      expect(await screen.findByText("List active pull requests")).toBeVisible();
      expect(unchecked.refresh.mock.calls).toEqual([
        [opened],
        [{ kind: "refresh-all", forges: ["gitlab"] }],
      ]);
    });

    it("waits until GitHub can be read, and then asks once", async () => {
      const { element, refresh } = open();
      const { rerender } = render(element());
      await screen.findByText("List active pull requests");
      expect(refresh).not.toHaveBeenCalled();

      rerender(element("octocat"));
      await waitFor(() => expect(refresh).toHaveBeenCalledExactlyOnceWith(opened));
    });

    it("waits for a Project to be connected when none could be placed as the page opened", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const unplaced = view({
          projects: [{ kind: "unconnected", projectId: projectA, projectName: "Octant" }],
          rows: [],
          freshness: { status: "empty" },
          projectFreshness: [{ projectId: projectA, freshness: { status: "empty" } }],
        });
        let placed = false;
        const { element, load, refresh } = open({ load: async () => (placed ? view() : unplaced) });
        render(element("octocat"));
        await act(() => vi.advanceTimersByTimeAsync(20_000));
        expect(load.mock.calls.length).toBeGreaterThan(1);
        expect(refresh).not.toHaveBeenCalled();

        placed = true;
        await act(() => vi.advanceTimersByTimeAsync(20_000));
        expect(refresh).toHaveBeenCalledExactlyOnceWith(opened);
      } finally {
        vi.useRealTimers();
      }
    });

    describe("beside the pull request being read", () => {
      const ownReading = (pullRequestState: string, readAt = new Date().toISOString()) =>
        decodeCodeProjectPullRequestDetailView({
          version: 1,
          query: {
            projectId: projectA,
            repositoryOwner: "octant",
            repositoryName: "octant",
            number: 12,
          },
          detail: {
            state: "observed",
            freshness: "fresh",
            ambiguous: false,
            staleSections: [],
            number: 12,
            url: "https://github.com/octant/octant/pull/12",
            title: "List active pull requests",
            pullRequestState,
            baseRepository: "octant/octant",
            baseBranch: "development",
            headRepository: "octant/octant",
            headBranch: "feature/manual-refresh",
            headSha: "9".repeat(40),
            author: "octocat",
            matchesDeliveryBranch: false,
            description: "",
            diff: "",
            diffTruncated: false,
            commits: [],
            files: [],
            checks: [],
            reviews: [],
            comments: [],
          },
          freshness: { status: "fresh", lastSuccessfulRefreshAt: readAt },
          linkedThreads: [],
          generatedAt: readAt,
        });
      const other = { ...view().rows[0], number: 13, title: "Another pull request" };
      const rowOf = (title: RegExp) => {
        const row = screen.getByRole("button", { name: title }).closest("li");
        if (row === null) throw new Error("A pull request renders as a list row.");
        return within(row);
      };
      /** The page's reading pane, which answers when the test says so. */
      const pane = () => {
        let tell: (read: CodeProjectPullRequestDetailView) => void = () => undefined;
        const renderDetail: NonNullable<
          Parameters<typeof CodeProjectPullRequests>[0]["renderDetail"]
        > = (row, onRead) => {
          tell = onRead;
          return (
            <p>
              Reading #{row.number}, {row.state}
            </p>
          );
        };
        return { renderDetail, read: (view: CodeProjectPullRequestDetailView) => tell(view) };
      };

      it("turns its row merged when its own page reads that, and lets it go when another is opened", async () => {
        const user = userEvent.setup();
        const { renderDetail, read } = pane();
        let listed = view({ ...aMomentAgo(), rows: [...view().rows, other] });
        const { element } = open({ load: async () => listed, renderDetail });
        render(element("octocat"));
        await user.click(await screen.findByRole("button", { name: /List active pull requests/ }));
        expect(rowOf(/List active/).getByRole("img", { name: "Open" })).toBeVisible();

        listed = view({ ...aMomentAgo(), rows: [other] });
        act(() => read(ownReading("merged")));

        expect(await screen.findByText("Reading #12, merged")).toBeVisible();
        const row = rowOf(/List active/);
        expect(row.getByRole("img", { name: "Merged" })).toBeVisible();
        expect(row.queryByText("Checks passing")).toBeNull();
        expect(row.queryByRole("button", { name: /Babysit/ })).toBeNull();

        await user.click(screen.getByRole("button", { name: /Another pull request/ }));
        expect(await screen.findByText("Reading #13, open")).toBeVisible();
        expect(screen.queryByText("List active pull requests")).toBeNull();
      });

      it.each([
        ["merged", "Merged"],
        ["closed", "Closed"],
      ] as const)("says only that it was %s, and counts it no more", async (state, said) => {
        const user = userEvent.setup();
        const waiting = {
          ...view().rows[0],
          author: "hubot",
          reviewRequestedFrom: ["octocat"],
          mergeability: "conflicting",
          checks: "failing",
          review: "changes-requested",
          babysit: { threadId, status: "checks" },
        };
        const mine = { ...view().rows[0], repositoryName: "site", number: 13, title: "Mine" };
        const { renderDetail, read } = pane();
        let listed = view({ ...aMomentAgo(), rows: [waiting, mine] });
        const { element } = open({ load: async () => listed, renderDetail });
        render(element("octocat"));
        await user.click(await screen.findByRole("button", { name: /List active pull requests/ }));
        const heading = (name: string) => screen.getByRole("heading", { name }).parentElement;
        const described = () =>
          screen.getByRole("button", { name: /List active/ }).closest("li")?.textContent;
        expect(screen.getByText("2 pull requests")).toBeVisible();
        expect(heading("Needs your review")).toHaveTextContent("Needs your review1");
        expect(described()).toContain("Checks failing. Review changes requested. Conflicts.");
        expect(described()).toContain("Waiting for checks");

        listed = view({ ...aMomentAgo(), rows: [mine] });
        act(() => read(ownReading(state)));
        expect(await screen.findByText(`Reading #12, ${state}`)).toBeVisible();
        expect(described()).toContain(`${said}. feature/manual-refresh → development.`);
        expect(described()).not.toMatch(/Checks|Review|Conflicts|Waiting/);
        expect(screen.getByText("1 pull request")).toBeVisible();
        // It stays where it was, so nothing moves under the person reading it.
        expect(heading("Needs your review")).toHaveTextContent("Needs your review0");
        expect(heading("Your pull requests")).toHaveTextContent("Your pull requests1");
        await user.click(screen.getByRole("button", { name: "Repository: All repositories" }));
        expect(await screen.findByRole("menuitemcheckbox", { name: /octant\/site/ })).toBeVisible();
        expect(screen.queryByRole("menuitemcheckbox", { name: /octant\/octant/ })).toBeNull();
      });

      it("does not go on calling it open once the list let it go, until its page has read it since", async () => {
        const user = userEvent.setup();
        const { renderDetail, read } = pane();
        const { element } = open({
          load: async () => aMomentAgo(),
          renderDetail,
          refresh: async () => view({ ...aMomentAgo(), rows: [] }),
        });
        render(element("octocat"));
        await user.click(await screen.findByRole("button", { name: /List active pull requests/ }));
        act(() => read(ownReading("open", "2026-08-22T08:00:00.000Z")));
        await user.click(screen.getByRole("button", { name: "Refresh pull requests" }));

        expect(await screen.findByText("Reading #12, unknown")).toBeVisible();
        expect(rowOf(/List active/).queryByRole("img", { name: "Open" })).toBeNull();

        act(() => read(ownReading("closed")));
        expect(await screen.findByText("Reading #12, closed")).toBeVisible();
        act(() => read(ownReading("open", new Date(Date.now() + 1_000).toISOString())));
        expect(await screen.findByText("Reading #12, open")).toBeVisible();
      });

      it("keeps nothing of a pull request whose Project lost its sign-in", async () => {
        const user = userEvent.setup();
        const { renderDetail } = pane();
        const { element } = open({
          load: async () => aMomentAgo(),
          renderDetail,
          refresh: async () =>
            view({ rows: [], freshness: { status: "stale", staleReason: "disconnected" } }),
        });
        render(element("octocat"));
        await user.click(await screen.findByRole("button", { name: /List active pull requests/ }));
        await user.click(screen.getByRole("button", { name: "Refresh pull requests" }));

        await waitFor(() => expect(screen.queryByText(/Reading #12/)).toBeNull());
        expect(screen.queryByText("List active pull requests")).toBeNull();
      });
    });
  });

  describe("first visit", () => {
    const unchecked = () =>
      view({
        rows: [],
        freshness: { status: "empty" },
        projectFreshness: [{ projectId: projectA, freshness: { status: "empty" } }],
      });

    function visit(
      options: {
        readonly cached?: CodeProjectPullRequestView;
        readonly viewerLogin?: string | undefined;
        readonly session?: ReturnType<typeof createFirstVisitFetch>;
        readonly refresh?: (
          command: CodeProjectPullRequestRefreshCommand,
        ) => Promise<CodeProjectPullRequestView>;
      } = {},
    ) {
      const cached = options.cached ?? unchecked();
      const load = vi.fn(async () => cached);
      const refresh = vi.fn(options.refresh ?? (async () => view()));
      const viewerLogin = "viewerLogin" in options ? options.viewerLogin : "octocat";
      const element = (
        <CodeProjectPullRequests
          firstVisitFetch={options.session ?? createFirstVisitFetch()}
          load={load}
          refresh={refresh}
          storage={memoryStorage()}
          {...(viewerLogin === undefined ? {} : { viewerLogin })}
        />
      );
      return { ...render(element), element, load, refresh };
    }

    it("fetches from GitHub once when nothing has been checked yet", async () => {
      const { element, refresh, rerender } = visit();

      expect(await screen.findByText("List active pull requests")).toBeVisible();
      rerender(element);
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(refresh).toHaveBeenCalledWith({ kind: "refresh-all" });
    });

    it("shows the refreshing state while that first fetch runs", async () => {
      visit({ refresh: () => new Promise(() => {}) });

      expect(await screen.findByRole("button", { name: "Refreshing…" })).toBeDisabled();
      expect(screen.getByText("Loading pull requests")).toBeVisible();
    });

    it("fetches once GitHub access is known, when it is read after the page opens", async () => {
      const session = createFirstVisitFetch();
      const cached = unchecked();
      const load = async () => cached;
      const refresh = vi.fn(async () => view());
      const { rerender } = render(
        <CodeProjectPullRequests firstVisitFetch={session} load={load} refresh={refresh} />,
      );
      await screen.findByText("Pull requests have not been checked yet");
      expect(refresh).not.toHaveBeenCalled();

      rerender(
        <CodeProjectPullRequests
          firstVisitFetch={session}
          load={load}
          refresh={refresh}
          viewerLogin="octocat"
        />,
      );

      expect(await screen.findByText("List active pull requests")).toBeVisible();
      expect(refresh).toHaveBeenCalledTimes(1);
    });

    it("does not fetch when a check is already cached", async () => {
      const { refresh } = visit({ cached: view() });

      await screen.findByText("List active pull requests");
      expect(refresh).not.toHaveBeenCalled();
    });

    it("does not fetch when only some Projects have never been checked", async () => {
      const { refresh } = visit({
        cached: view({
          projects: [projectAId, projectBId].map((projectId, index) => ({
            kind: "connected",
            projectId,
            projectName: index === 0 ? "Octant" : "Aurora",
            repositoryOwner: "octant",
            repositoryName: index === 0 ? "octant" : "aurora",
          })),
          projectFreshness: [
            {
              projectId: projectA,
              freshness: { status: "fresh", lastSuccessfulRefreshAt: generatedAt },
            },
            { projectId: projectB, freshness: { status: "empty" } },
          ],
        }),
      });

      await screen.findByText("List active pull requests");
      expect(refresh).not.toHaveBeenCalled();
    });

    it("does not fetch again when the page is reopened in the same window session", async () => {
      const session = createFirstVisitFetch();
      const first = visit({ session, refresh: async () => unchecked() });
      await waitFor(() => expect(first.refresh).toHaveBeenCalledTimes(1));
      first.unmount();

      const second = visit({ session });

      expect(await screen.findByText("Pull requests have not been checked yet")).toBeVisible();
      expect(second.refresh).not.toHaveBeenCalled();
    });

    it("does not fetch while GitHub is not connected", async () => {
      const { refresh } = visit({ viewerLogin: undefined });

      await screen.findByText("Pull requests have not been checked yet");
      expect(refresh).not.toHaveBeenCalled();
    });

    it("does not fetch when no Project is on GitHub", async () => {
      const { refresh } = visit({
        cached: view({
          projects: [{ kind: "unconnected", projectId: projectB, projectName: "Local notes" }],
          rows: [],
          freshness: { status: "empty" },
        }),
      });

      await screen.findByText("Local notes has no GitHub remote");
      expect(refresh).not.toHaveBeenCalled();
    });

    it("names the Projects without a remote and leads to them", async () => {
      const onOpenProjects = vi.fn();
      const names = ["Storefront", "Local notes", "Atlas", "Ledger", "Kiosk", "Field guide"];
      const unconnected = (count: number) =>
        view({
          projects: names.slice(0, count).map((projectName, index) => ({
            kind: "unconnected" as const,
            projectId: `40000000-0000-4000-8000-00000000000${String(index)}`,
            projectName,
          })),
          rows: [],
          freshness: { status: "empty" },
        });
      const load = vi.fn(async () => unconnected(2));
      const refresh = vi.fn(async () => unconnected(2));
      const { unmount } = render(
        <CodeProjectPullRequests load={load} onOpenProjects={onOpenProjects} refresh={refresh} />,
      );
      expect(
        await screen.findByText("Storefront and Local notes have no GitHub remote"),
      ).toBeVisible();
      // One action, and it leads to them; the page's head keeps the check.
      expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Open Projects" }));
      expect(onOpenProjects).toHaveBeenCalledOnce();
      expect(refresh).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole("button", { name: "Refresh pull requests" }));
      expect(refresh).toHaveBeenCalledOnce();
      expect(screen.queryByRole("searchbox", { name: "Search pull requests" })).toBeNull();
      unmount();

      render(
        <CodeProjectPullRequests
          load={async () => unconnected(6)}
          onOpenProjects={onOpenProjects}
          refresh={refresh}
        />,
      );
      expect(await screen.findByText("None of your 6 Projects has a GitHub remote")).toBeVisible();
      expect(
        screen.getByText(/^Storefront, Local notes, Atlas, Ledger and 2 more\./),
      ).toBeVisible();
    });

    it("shows a refused first fetch as a refused Refresh is shown", async () => {
      const refused = view({
        rows: [],
        freshness: { status: "stale", staleReason: "rate-limited" },
        projectFreshness: [
          { projectId: projectA, freshness: { status: "stale", staleReason: "rate-limited" } },
        ],
      });
      const { refresh } = visit({ refresh: async () => refused });

      expect(await screen.findByText(/GitHub rate-limited the last refresh/)).toBeVisible();
      expect(screen.getByRole("button", { name: "Refresh pull requests" })).toBeEnabled();
      expect(refresh).toHaveBeenCalledTimes(1);
    });

    it("says why when the first fetch cannot be made, and leaves Refresh in reach", async () => {
      const { refresh } = visit({
        refresh: async () => {
          throw new PullRequestControlsUnavailableError();
        },
      });

      expect(
        await screen.findByText(new PullRequestControlsUnavailableError().message),
      ).toBeVisible();
      expect(screen.getByRole("button", { name: "Refresh pull requests" })).toBeEnabled();
      expect(refresh).toHaveBeenCalledTimes(1);
    });
  });

  it("selects a pull request row without refreshing GitHub", async () => {
    const user = userEvent.setup();
    const onSelectRow = vi.fn();
    renderWorkspace({ onSelectRow });
    await screen.findByText("List active pull requests");
    await user.click(screen.getByRole("button", { name: /List active pull requests/i }));
    expect(onSelectRow).toHaveBeenCalledWith(
      expect.objectContaining({ number: 12, title: "List active pull requests" }),
    );
  });

  it("shows on the group header that agents may merge, without opening a menu", async () => {
    renderWorkspace({
      agentMerge: {
        enabledFor: (projectId) => String(projectId) === projectA,
        setEnabled: vi.fn(async () => true),
      },
      storage: memoryStorage({ "octant.code.pull-requests.group-by-repository": "true" }),
    });

    const group = await screen.findByRole("region", { name: "octant/octant" });
    expect(within(group).getByText("Agents may merge")).toBeVisible();
  });

  it("shows no merge chip on a repository where agents may not merge", async () => {
    renderWorkspace({
      agentMerge: { enabledFor: () => false, setEnabled: vi.fn(async () => true) },
      storage: memoryStorage({ "octant.code.pull-requests.group-by-repository": "true" }),
    });

    const group = await screen.findByRole("region", { name: "octant/octant" });
    expect(within(group).queryByText("Agents may merge")).toBeNull();
  });

  it("names where agents may merge on the Repository settings button when not grouped", async () => {
    const user = userEvent.setup();
    renderWorkspace({
      agentMerge: { enabledFor: () => true, setEnabled: vi.fn(async () => true) },
    });
    await screen.findByText("List active pull requests");

    const button = screen.getByRole("button", {
      name: "Repository settings, agents may merge in octant/octant",
    });
    // Said in the name and the tooltip; a dot on the "…" read as a stray mark.
    expect(button.querySelector(".work-list__active-dot")).toBeNull();
    await user.hover(button);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Repository settings. Agents may merge in octant/octant",
    );
  });

  it("writes Filter and Sort in words, names Saved views, and keeps the repositories' settings behind one menu", async () => {
    renderWorkspace({
      agentMerge: { enabledFor: () => false, setEnabled: vi.fn(async () => true) },
    });
    await screen.findByText("List active pull requests");

    expect(screen.getByRole("button", { name: "Saved views" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Filter pull requests" })).toHaveTextContent(
      "Filter",
    );
    expect(screen.getByRole("button", { name: "Sort pull requests" })).toHaveTextContent("Sort");
    expect(screen.getByRole("button", { name: "Repository settings" })).toHaveTextContent("");
  });

  it("leaves the Repository settings button unmarked when no agent may merge", async () => {
    renderWorkspace({
      agentMerge: { enabledFor: () => false, setEnabled: vi.fn(async () => true) },
    });
    await screen.findByText("List active pull requests");

    const button = screen.getByRole("button", { name: "Repository settings" });
    expect(button.querySelector(".work-list__active-dot")).toBeNull();
  });

  it("draws a checked Auto-refresh and Agents may merge item with a visible mark", async () => {
    const user = userEvent.setup();
    renderWorkspace({
      backgroundRefresh: { enabledFor: () => true, setEnabled: vi.fn(async () => true) },
      agentMerge: { enabledFor: () => false, setEnabled: vi.fn(async () => true) },
      storage: memoryStorage({ "octant.code.pull-requests.group-by-repository": "true" }),
    });
    await screen.findByText("List active pull requests");

    await user.click(screen.getByRole("button", { name: "octant/octant settings" }));
    const on = await screen.findByRole("menuitemcheckbox", {
      name: "Auto-refresh Octant pull requests",
    });
    expect(on).toHaveAttribute("aria-checked", "true");
    expect(on.querySelector("svg")).not.toBeNull();
    const off = screen.getByRole("menuitemcheckbox", {
      name: "Let agents merge Octant pull requests",
    });
    expect(off).toHaveAttribute("aria-checked", "false");
    expect(off.querySelector("svg")).toBeNull();
  });

  it("opens a row's facts and branches as a tooltip when the row has keyboard focus", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    const row = await screen.findByRole("button", { name: /List active pull requests/i });

    for (let step = 0; step < 20 && document.activeElement !== row; step += 1) await user.tab();
    expect(row).toHaveFocus();
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent("Checks passing. Review approved. Mergeable.");
    expect(tooltip.querySelector('[data-checks="passing"]')).toHaveTextContent("Checks passing");
    expect(tooltip.querySelector('[data-review="approved"]')).toHaveTextContent("Review approved");
    expect(tooltip).toHaveTextContent("feature/manual-refresh → development");
  });

  it("gives a row with nothing to flag the same branches as text and as a tooltip", async () => {
    const user = userEvent.setup();
    const base = view().rows[0];
    if (base === undefined) throw new Error("fixture has a row");
    const quiet = { ...base, mergeability: "unknown" as const, linkedThreads: [] };
    renderWorkspace({ load: async () => ({ ...view(), rows: [quiet] }) });
    const row = await screen.findByRole("button", { name: /List active pull requests/i });

    expect(row.closest("li")?.querySelector("[data-status]")).toBeNull();
    expect(row.closest("li")).toContainElement(screen.getByText("Checks passing"));
    expect(screen.queryByText("Mergeable")).toBeNull();
    expect(
      within(row).getByText(/feature\/manual-refresh → development/, { selector: ".sr-only" }),
    ).toBeInTheDocument();
    for (let step = 0; step < 20 && document.activeElement !== row; step += 1) await user.tab();
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "feature/manual-refresh → development",
    );
  });

  it("keeps every connected repository's header, chip and menu when a filter empties its group", async () => {
    const user = userEvent.setup();
    renderWorkspace({
      load: async () => threeRepositoryView(),
      agentMerge: {
        enabledFor: (projectId) => String(projectId) === projectB,
        setEnabled: vi.fn(async () => true),
      },
      storage: memoryStorage({ "octant.code.pull-requests.group-by-repository": "true" }),
    });

    await screen.findByRole("region", { name: "octant/aurora" });
    await openMenu(user, "Filter pull requests");
    await user.click(await screen.findByRole("menuitemradio", { name: "Checks failing" }));
    await user.keyboard("{Escape}");
    const aurora = await screen.findByRole("region", { name: "octant/aurora" });
    const octant = screen.getByRole("region", { name: "octant/octant" });
    expect(within(aurora).getByText("0")).toBeVisible();
    expect(within(aurora).getByText("Nothing matches")).toBeVisible();
    expect(within(octant).getByText("Nothing matches")).toBeVisible();
    expect(within(aurora).getByText("Agents may merge")).toBeVisible();
    expect(within(octant).queryByText("Agents may merge")).toBeNull();
    await user.click(within(aurora).getByRole("button", { name: "octant/aurora settings" }));
    expect(
      await screen.findByRole("menuitemcheckbox", {
        name: "Let agents merge Aurora pull requests",
      }),
    ).toHaveAttribute("aria-checked", "true");
  });

  it("names the owner on an ungrouped list across repositories, and not inside a group", async () => {
    renderWorkspace({ load: async () => threeRepositoryView() });
    await screen.findByText("Newest in octant");
    const meta = () =>
      Array.from(document.querySelectorAll(".work-list__row .work-list__meta-text"))
        .map((element) => element.textContent)
        .filter((text) => text?.includes("octant") === true || text === "aurora");
    expect(meta()).toEqual(["octant/octant", "octant/aurora", "octant/octant"]);
    cleanup();

    renderWorkspace({
      load: async () => threeRepositoryView(),
      storage: memoryStorage({ "octant.code.pull-requests.group-by-repository": "true" }),
    });
    await screen.findByRole("region", { name: "octant/octant" });
    expect(meta()).toEqual(["octant", "octant", "aurora"]);
  });

  it("changes the agent-merge permission once and closes its menu, returning focus to the trigger", async () => {
    const user = userEvent.setup();
    const setEnabled = vi.fn(async () => true);
    renderWorkspace({
      agentMerge: { enabledFor: () => false, setEnabled },
      storage: memoryStorage({ "octant.code.pull-requests.group-by-repository": "true" }),
    });
    await screen.findByText("List active pull requests");

    const trigger = screen.getByRole("button", { name: "octant/octant settings" });
    await user.click(trigger);
    await user.click(
      await screen.findByRole("menuitemcheckbox", {
        name: "Let agents merge Octant pull requests",
      }),
    );
    expect(setEnabled).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(trigger).toHaveFocus();
  });

  it("offers the comment permission beside Agents may merge, off until chosen, and the default-branch push and own-branch switches beside it", async () => {
    const user = userEvent.setup();
    const setComments = vi.fn(async (_projectId: unknown, _enabled: boolean) => true);
    const setDefaultBranchPush = vi.fn(async (_projectId: unknown, _enabled: boolean) => true);
    const setOwnBranchReplace = vi.fn(async (_projectId: unknown, _enabled: boolean) => true);
    renderWorkspace({
      agentMerge: { enabledFor: () => false, setEnabled: vi.fn(async () => true) },
      agentForgeChoices: {
        comments: { enabledFor: () => false, setEnabled: setComments },
        defaultBranchPush: { enabledFor: () => false, setEnabled: setDefaultBranchPush },
        ownBranchReplace: { enabledFor: () => false, setEnabled: setOwnBranchReplace },
      },
      storage: memoryStorage({ "octant.code.pull-requests.group-by-repository": "true" }),
    });
    await screen.findByText("List active pull requests");

    const trigger = screen.getByRole("button", { name: "octant/octant settings" });
    await user.click(trigger);
    const comments = await screen.findByRole("menuitemcheckbox", {
      name: "Let agents comment on Octant pull requests",
    });
    expect(comments).toHaveAttribute("aria-checked", "false");
    expect(comments).toHaveTextContent("Agents may comment on pull requests");
    await user.click(comments);
    expect(setComments).toHaveBeenCalledTimes(1);
    expect(setComments).toHaveBeenCalledWith(expect.anything(), true);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    // `create` from a named head is an agent push path to the default
    // branch, so its switch is offered, off until chosen.
    await user.click(trigger);
    const defaultBranch = await screen.findByRole("menuitemcheckbox", {
      name: "Let agents push to the Octant default branch",
    });
    expect(defaultBranch).toHaveAttribute("aria-checked", "false");
    expect(defaultBranch).toHaveTextContent("Agents may push to the default branch");
    await user.click(defaultBranch);
    expect(setDefaultBranchPush).toHaveBeenCalledTimes(1);
    expect(setDefaultBranchPush).toHaveBeenCalledWith(expect.anything(), true);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    await user.click(trigger);
    const ownBranch = await screen.findByRole("menuitemcheckbox", {
      name: "Let agents replace their own branch in Octant",
    });
    expect(ownBranch).toHaveAttribute("aria-checked", "false");
    expect(ownBranch).toHaveTextContent("Agents may replace their own branch");
    await user.click(ownBranch);
    expect(setOwnBranchReplace).toHaveBeenCalledTimes(1);
    expect(setOwnBranchReplace).toHaveBeenCalledWith(expect.anything(), true);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("names the switch for issues by all it covers, as the Project's page does", async () => {
    const user = userEvent.setup();
    const setUpdates = vi.fn(async (_projectId: unknown, _enabled: boolean) => true);
    const choice = { enabledFor: () => false, setEnabled: vi.fn(async () => true) };
    renderWorkspace({
      agentForgeChoices: {
        comments: choice,
        defaultBranchPush: choice,
        ownBranchReplace: choice,
        keepLinkedIssuesCurrent: choice,
        agentsMayUpdateIssues: { enabledFor: () => true, setEnabled: setUpdates },
      },
      storage: memoryStorage({ "octant.code.pull-requests.group-by-repository": "true" }),
    });
    await screen.findByText("List active pull requests");

    await user.click(screen.getByRole("button", { name: "octant/octant settings" }));
    const updates = await screen.findByRole("menuitemcheckbox", {
      name: "Let agents create and update Octant issues",
    });
    expect(updates).toHaveAttribute("aria-checked", "true");
    expect(updates).toHaveTextContent("Agents may create and update issues");
    await user.click(updates);
    expect(setUpdates).toHaveBeenCalledWith(expect.anything(), false);
  });

  it("renders no row again when the page renders with the same rows", async () => {
    const load = async () => view();
    const refresh = async () => view();
    const props = { load, refresh, storage: memoryStorage() };
    const { rerender } = render(<CodeProjectPullRequests {...props} />);
    await screen.findByText("List active pull requests");

    // A row formats its exact time once per render, so this counts row renders.
    const formatted = vi.spyOn(Date.prototype, "toLocaleString");
    try {
      rerender(<CodeProjectPullRequests {...props} />);
      expect(formatted).not.toHaveBeenCalled();
    } finally {
      formatted.mockRestore();
    }
  });

  it("scopes the dock presentation to one Project and drops the page shell", async () => {
    const user = userEvent.setup();
    const onSelectRow = vi.fn();
    render(
      <CodeProjectPullRequests
        load={async () => view()}
        onSelectRow={onSelectRow}
        presentation="dock"
        projectId={projectAId}
        refresh={async () => view()}
        storage={memoryStorage()}
      />,
    );

    expect(await screen.findByText("List active pull requests")).toBeVisible();
    // The dock names the surface in its own tab, so the list repeats neither a
    // page title nor a way back.
    expect(screen.queryByRole("heading", { name: "Pull requests" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Back to pull requests" })).toBeNull();
    // Another Project's notice is not this thread's business, and its absent
    // rows must not be reported as this Project's count.
    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.getByText("1 pull request")).toBeVisible();
    // A single-Project list refreshes that Project; there is nothing for a
    // cross-Project "Refresh pull requests" or the page's sort and settings to add.
    expect(screen.queryByRole("button", { name: "Refresh pull requests" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sort pull requests" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Repository settings" })).toBeNull();

    await user.click(screen.getByRole("button", { name: /List active pull requests/i }));
    expect(onSelectRow).toHaveBeenCalledWith(expect.objectContaining({ number: 12 }));
  });

  it("leaves the page's saved filters alone in an empty dock", async () => {
    const storage = memoryStorage({ "octant.code.pull-requests.filter-checks": "failing" });
    const { container } = render(
      <CodeProjectPullRequests
        load={async () => view({ rows: [] })}
        presentation="dock"
        projectId={projectAId}
        refresh={async () => view({ rows: [] })}
        storage={storage}
      />,
    );

    // The dock filters nothing, so it says its own empty state and offers no
    // way to clear filters that are the page's.
    await waitFor(() =>
      expect(container.querySelector(".code-project-pull-requests__empty")).not.toBeNull(),
    );
    expect(screen.queryByText("No pull requests match these filters")).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    expect(storage.getItem("octant.code.pull-requests.filter-checks")).toBe("failing");
  });

  it("names the snapshot as the scope of a truncated dock list, not the Project", async () => {
    const truncated = view({ repositoriesTruncated: true, pullRequestsTruncated: true });
    render(
      <CodeProjectPullRequests
        load={async () => truncated}
        presentation="dock"
        projectId={projectAId}
        refresh={async () => truncated}
      />,
    );

    expect(
      await screen.findByText(
        /Some of the snapshot's pull requests were omitted after the preview bound of 100\./,
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        /Some connected repositories in the snapshot were omitted after the preview bound of 25\./,
      ),
    ).toBeVisible();
    // Beside one Project's still-visible rows, "some pull requests were
    // omitted" would read as this Project having lost rows.
    expect(screen.queryByText(/Some pull requests were omitted/)).toBeNull();
  });

  it("says why a Project the snapshot does not cover lists no pull requests", async () => {
    render(
      <CodeProjectPullRequests
        load={async () =>
          view({
            projects: [
              {
                kind: "connected",
                projectId: projectA,
                projectName: "Octant",
                repositoryOwner: "octant",
                repositoryName: "octant",
              },
            ],
            rows: [],
          })
        }
        presentation="dock"
        projectId={folderProjectId}
        refresh={async () => view()}
      />,
    );

    expect(await screen.findByText("Pull requests can't open here")).toBeVisible();
    expect(
      screen.getByText("Choose a Project with a GitHub repository to see pull requests."),
    ).toBeVisible();
    expect(screen.queryByText("No Projects with repositories yet")).toBeNull();
  });

  it("says a Project is not on GitHub instead of asking for a refresh that cannot help", async () => {
    render(
      <CodeProjectPullRequests
        load={async () => view()}
        presentation="dock"
        projectId={projectBId}
        refresh={async () => view()}
      />,
    );

    expect(await screen.findByText(/ has no GitHub remote$/)).toBeVisible();
    // A remote added since the last look is found by checking again.
    expect(screen.getByRole("button", { name: "Check again" })).toBeVisible();
    expect(screen.queryByText(/not been checked yet|No GitHub snapshot/)).toBeNull();
    expect(screen.queryByRole("searchbox", { name: "Search pull requests" })).toBeNull();
    expect(screen.queryByText("List active pull requests")).toBeNull();
  });

  it("says so when checking an off-GitHub Project again fails", async () => {
    const user = userEvent.setup();
    render(
      <CodeProjectPullRequests
        load={async () => view()}
        presentation="dock"
        projectId={projectBId}
        refresh={async () => {
          throw new Error("offline");
        }}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Check again" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The pull-request list could not be refreshed.",
    );
  });

  it("filters the cached snapshot locally and clears the query without contacting GitHub", async () => {
    const user = userEvent.setup();
    const { load, refresh } = renderWorkspace();
    await screen.findByText("List active pull requests");

    const search = screen.getByRole("searchbox", { name: "Search pull requests" });
    await user.type(search, "missing title");
    expect(screen.getByText(/No pull requests match\./)).toBeVisible();
    expect(screen.queryByText("List active pull requests")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear pull-request search" }));
    expect(await screen.findByText("List active pull requests")).toBeVisible();
    expect(search).toHaveFocus();
    expect(load).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("keeps the side panel's search in place and says a search found nothing in the list's place", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <CodeProjectPullRequests
        presentation="dock"
        projectId={projectAId}
        load={async () => view()}
        refresh={async () => view()}
      />,
    );
    await screen.findByText("List active pull requests");
    const count = container.querySelector(".code-project-pull-requests__count");
    const total = count?.textContent ?? "";
    expect(total).toMatch(/^\d+ pull requests?$/);
    const search = screen.getByRole("searchbox", { name: "Search pull requests" });
    await user.type(search, "zzzz");
    const line = screen.getByText(/No pull requests match\./);
    // The count keeps the list's total while a search narrows it: "0 pull
    // requests" read as though the Project had none.
    expect(count).toHaveTextContent(`${total} · none match`);
    // The line follows the search in the list's place; a centred empty state
    // stood over the field in the side panel.
    expect(search.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector(".surface-empty")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(await screen.findByText("List active pull requests")).toBeVisible();
    expect(search).toHaveFocus();
  });

  it("gives the list the whole page until a pull request is chosen, then opens it beside the list", async () => {
    const user = userEvent.setup();
    const onSelectRow = vi.fn();
    render(
      <CodeProjectPullRequests
        load={async () => view()}
        onSelectRow={onSelectRow}
        refresh={async () => view()}
        renderDetail={(row) => <p>Reading #{row.number}</p>}
        storage={memoryStorage()}
      />,
    );
    await screen.findByText("List active pull requests");
    const page = document.querySelector(".pr-page");
    expect(page).toHaveAttribute("data-detail", "none");
    expect(document.querySelector(".pr-page__detail")).toBeNull();

    await user.click(screen.getByRole("button", { name: /List active pull requests/ }));
    expect(await screen.findByText("Reading #12")).toBeVisible();
    expect(page).toHaveAttribute("data-detail", "open");
    const selected = screen
      .getByRole("button", { name: /List active pull requests/ })
      .closest("li");
    expect(selected).toHaveAttribute("data-selected", "true");
    expect(selected).toContainElement(screen.getByText("Checks passing"));
    expect(selected).toContainElement(screen.getByRole("button", { name: "Pin pull request #12" }));
    expect(onSelectRow).not.toHaveBeenCalled();
  });

  it("narrows the list to a pasted pull request link", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await screen.findByText("List active pull requests");
    await user.click(screen.getByRole("searchbox", { name: "Search pull requests" }));
    await user.paste("https://github.com/octant/octant/pull/999");
    expect(screen.queryByText("List active pull requests")).not.toBeInTheDocument();
  });

  it("gives the list a column of its own only beside an open request, and never a card", () => {
    const page = readFileSync(resolve(import.meta.dirname, "pull-request-page.css"), "utf8");
    expect(ruleBody(page, '.pr-page[data-detail="open"] .pr-page__frame')).toMatch(
      /grid-template-columns:\s*clamp\([^)]+\)\s+minmax/,
    );
    expect(ruleBody(page, ".pr-page__list")).toMatch(/overflow:\s*hidden\s+auto/);
    const selection = ruleBody(page, '.pr-page__watch-row[data-selected="true"]');
    expect(selection).toContain("background-color: var(--oct-wash-selected)");
    expect(selection).not.toContain("box-shadow");
    expect(selection).not.toContain("background-image");
  });

  it("starts the list on the edge the page's name stands on, with a scroll bar drawn or without", () => {
    const page = readFileSync(resolve(import.meta.dirname, "pull-request-page.css"), "utf8");
    const list = ruleBody(page, ".pr-page__list");
    expect(list).toMatch(/scrollbar-gutter:\s*stable/);
    expect(list).toMatch(/padding:[^;]*var\(--oct-surface-gutter\);/);
  });

  it("keeps how it stands beside the description, and under the title in a narrow pane", () => {
    const page = readFileSync(resolve(import.meta.dirname, "pull-request-page.css"), "utf8");
    const wide = ruleBody(page, "\n.pr-detail__body");
    expect(wide).toContain('"head side"');
    expect(wide).toContain('"content side"');
    expect(page).toMatch(
      /@container pr-detail \(max-width: \d+px\)\s*\{\s*\.pr-detail__body\s*\{[^}]*"head"\s*"side"\s*"content"/,
    );
  });

  it("keeps the tab bar and the merge bar clear of what scrolls between them", () => {
    // Pinned inside the scroller, a bar painted over the text passing under it,
    // and under Glass that paint was a slab on the sheet.
    const page = readFileSync(resolve(import.meta.dirname, "pull-request-page.css"), "utf8");
    expect(ruleBody(page, "\n.pr-detail")).toContain("overflow: hidden;");
    for (const bar of ["\n.pr-detail__bar", "\n.pr-detail__foot"]) {
      expect(ruleBody(page, bar)).toMatch(/flex: (0 0 auto|none);/);
      expect(ruleBody(page, bar)).not.toContain("sticky");
      // The foot may stand on a quiet fill, since nothing passes under it.
      expect(ruleBody(page, bar)).not.toMatch(/background(?!: var\(--oct-fill-4\);)/);
    }
    const tools = ruleBody(page, ".pr-detail__tabs .pr-detail__bar");
    expect(tools).toContain("display: flex");
    expect(tools).toContain("flex-wrap: wrap");
    expect(ruleBody(page, ".pr-detail__bar-lead")).toContain("flex: 1 1 auto");
    expect(ruleBody(page, "\n.pr-detail__body")).toContain("overflow: hidden auto;");
    expect(page).not.toContain("animation-timeline");
  });

  it("sizes a row from its two lines and cuts the title after one", () => {
    const row = ruleBody(stylesheet, ".work-list__row");
    expect(row).toMatch(/height:\s*auto/);
    expect(row).toContain(
      "padding: var(--oct-list-row-pad, var(--oct-space-2)) var(--oct-space-2);",
    );
    expect(row).not.toMatch(/border-bottom/);
    const title = ruleBody(stylesheet, ".work-list__title");
    expect(title).toMatch(/-webkit-line-clamp:\s*1/);
    // A row's name stands apart from the line under it by its ink, not by weight.
    expect(title).toMatch(/font-weight:\s*var\(--oct-weight-regular\)/);
    expect(ruleBody(stylesheet, "\n.work-list__number")).toMatch(
      /font-variant-numeric:\s*tabular-nums/,
    );
    expect(ruleBody(stylesheet, ".work-list__row:hover")).toContain(
      "background: var(--octant-control-hover);",
    );
    expect(ruleBody(stylesheet, '.work-list__row[aria-pressed="true"]')).toContain(
      "background: var(--oct-selection);",
    );
  });

  it("groups pull requests into collapsible categories by involvement and lets the person pin rows to the top", async () => {
    const user = userEvent.setup();
    const storage = memoryStorage();
    const snapshot = view({
      rows: [
        {
          projectId: projectA,
          projectName: "Octant",
          repositoryOwner: "octant",
          repositoryName: "octant",
          number: 21,
          title: "Review requested PR",
          draft: false,
          state: "open",
          mergeability: "mergeable",
          author: "teammate",
          reviewRequestedFrom: ["henrik"],
          baseBranch: "main",
          headBranch: "feature/review-me",
          updatedAt: "2026-08-22T07:30:00.000Z",
          checks: "passing",
          review: "pending",
          linkedThreads: [],
        },
        {
          projectId: projectA,
          projectName: "Octant",
          repositoryOwner: "octant",
          repositoryName: "octant",
          number: 22,
          title: "My authored PR",
          draft: false,
          state: "open",
          mergeability: "mergeable",
          author: "henrik",
          baseBranch: "main",
          headBranch: "feature/mine",
          updatedAt: "2026-08-22T07:15:00.000Z",
          checks: "passing",
          review: "approved",
          linkedThreads: [],
        },
        {
          projectId: projectA,
          projectName: "Octant",
          repositoryOwner: "octant",
          repositoryName: "octant",
          number: 23,
          title: "Another team PR",
          draft: false,
          state: "open",
          mergeability: "mergeable",
          author: "someone-else",
          baseBranch: "main",
          headBranch: "feature/other",
          updatedAt: "2026-08-22T07:00:00.000Z",
          checks: "passing",
          review: "none",
          linkedThreads: [],
        },
      ],
    });

    render(
      <CodeProjectPullRequests
        load={async () => snapshot}
        refresh={async () => snapshot}
        storage={storage}
        viewerLogin="personal"
        projectLogins={new Map([[String(projectA), "henrik"]])}
      />,
    );

    await screen.findByText("Review requested PR");
    expect(screen.getByText("Needs your review")).toBeVisible();
    expect(screen.getByText("Your pull requests")).toBeVisible();
    expect(screen.getByText("Other open")).toBeVisible();
    expect(screen.queryByText("Pinned")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Pin pull request #23" }));
    expect(screen.getByText("Pinned")).toBeVisible();
    expect(screen.getByRole("button", { name: "Unpin pull request #23" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await user.click(screen.getByRole("button", { name: "Unpin pull request #23" }));
    expect(screen.queryByText("Pinned")).toBeNull();
  });

  it("keeps a persisted pinned pull request visible in Pinned even when it falls past the first page", async () => {
    const user = userEvent.setup();
    const storage = memoryStorage();
    const rows = Array.from({ length: 55 }, (_, index) => {
      const number = index + 1;
      const day = String(Math.max(1, 28 - Math.floor(index / 2))).padStart(2, "0");
      const hour = String(23 - (index % 24)).padStart(2, "0");
      return {
        projectId: projectA,
        projectName: "Octant",
        repositoryOwner: "octant",
        repositoryName: "octant",
        number,
        title: `Pull request ${String(number)}`,
        draft: false,
        state: "open" as const,
        mergeability: "mergeable" as const,
        author: "someone-else",
        baseBranch: "main",
        headBranch: `feature/pr-${String(number)}`,
        updatedAt: `2026-08-${day}T${hour}:00:00.000Z`,
        checks: "passing" as const,
        review: "none" as const,
        linkedThreads: [],
      };
    });
    const snapshot = view({ rows });

    const first = render(
      <CodeProjectPullRequests
        load={async () => snapshot}
        refresh={async () => snapshot}
        storage={storage}
        viewerLogin="henrik"
      />,
    );
    await screen.findByText("Pull request 1");
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await user.click(screen.getByRole("button", { name: "Pin pull request #55" }));
    first.unmount();

    render(
      <CodeProjectPullRequests
        load={async () => snapshot}
        refresh={async () => snapshot}
        storage={storage}
        viewerLogin="henrik"
      />,
    );

    await screen.findByText("Pull request 55");
    expect(screen.getByText("Pinned")).toBeVisible();
    expect(screen.getByRole("button", { name: "Unpin pull request #55" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Show more" })).toBeVisible();
  });

  it("keeps stacked pull request layers together bottom-first across review categories and pinning", async () => {
    const user = userEvent.setup();
    const storage = memoryStorage();
    const snapshot = view({
      rows: [
        {
          projectId: projectA,
          projectName: "Octant",
          repositoryOwner: "octant",
          repositoryName: "octant",
          number: 31,
          title: "Stack base layer",
          draft: false,
          state: "open",
          mergeability: "mergeable",
          author: "teammate",
          baseBranch: "main",
          headBranch: "stack/base",
          updatedAt: "2026-08-22T07:00:00.000Z",
          checks: "passing",
          review: "approved",
          linkedThreads: [],
        },
        {
          projectId: projectA,
          projectName: "Octant",
          repositoryOwner: "octant",
          repositoryName: "octant",
          number: 32,
          title: "Stack top layer",
          draft: false,
          state: "open",
          mergeability: "mergeable",
          author: "teammate",
          reviewRequestedFrom: ["henrik"],
          baseBranch: "stack/base",
          headBranch: "stack/top",
          updatedAt: "2026-08-22T09:00:00.000Z",
          checks: "passing",
          review: "pending",
          linkedThreads: [],
        },
        {
          projectId: projectA,
          projectName: "Octant",
          repositoryOwner: "octant",
          repositoryName: "octant",
          number: 33,
          title: "Unrelated open PR",
          draft: false,
          state: "open",
          mergeability: "mergeable",
          author: "someone-else",
          baseBranch: "main",
          headBranch: "feature/solo",
          updatedAt: "2026-08-22T08:00:00.000Z",
          checks: "passing",
          review: "none",
          linkedThreads: [],
        },
      ],
    });

    const { container } = render(
      <CodeProjectPullRequests
        load={async () => snapshot}
        refresh={async () => snapshot}
        storage={storage}
        viewerLogin="henrik"
      />,
    );

    await screen.findByText("Stack base layer");
    // The review request on the upper layer moves the whole stack together into
    // Needs your review, keeping base (31) before top (32) with connecting join.
    const reviewGroup = screen.getByText("Needs your review").closest("section");
    expect(reviewGroup).not.toBeNull();
    if (reviewGroup !== null) {
      const titles = [...reviewGroup.querySelectorAll(".work-list__title")].map(
        (node) => node.textContent,
      );
      expect(titles).toEqual(["Stack base layer", "Stack top layer"]);
      expect(
        [...reviewGroup.querySelectorAll("[data-stack-join]")].map((node) =>
          node.getAttribute("data-stack-join"),
        ),
      ).toEqual(["next", "previous"]);
    }

    // Pinning the upper layer moves the entire stack together into Pinned,
    // still ordered bottom first with connecting stack lines intact.
    await user.click(screen.getByRole("button", { name: "Pin pull request #32" }));
    const pinnedGroup = screen.getByText("Pinned").closest("section");
    expect(pinnedGroup).not.toBeNull();
    if (pinnedGroup !== null) {
      const titles = [...pinnedGroup.querySelectorAll(".work-list__title")].map(
        (node) => node.textContent,
      );
      expect(titles).toEqual(["Stack base layer", "Stack top layer"]);
      expect(
        [...pinnedGroup.querySelectorAll("[data-stack-join]")].map((node) =>
          node.getAttribute("data-stack-join"),
        ),
      ).toEqual(["next", "previous"]);
    }
    expect(container.querySelectorAll(".work-list__stack")).toHaveLength(2);
  });

  it("scrolls a long dock list inside the dock instead of letting the dock clip it", () => {
    // The dock's body clips (overflow: hidden) and the tool is the dock's full
    // height, so the list root has to be the bounded scroller: without a
    // height and its own overflow, rows past the dock's height had no way to
    // be reached.
    const dock = ruleBody(stylesheet, '.code-project-pull-requests[data-presentation="dock"]');
    expect(dock).toMatch(/height:\s*100%/);
    expect(dock).toMatch(/min-height:\s*0/);
    // Down only: the gutter keeps a row's hover fill inside the tile, so the
    // list never needs a sideways bar.
    expect(dock).toMatch(/overflow:\s*hidden\s+auto/);
    expect(dock).toMatch(/align-content:\s*start/);
  });
});

describe("GitLab merge requests on the Pull requests page", () => {
  const gitlabProject = {
    kind: "connected",
    projectId: projectB,
    projectName: "Platform app",
    forge: "gitlab",
    repositoryOwner: "acme/platform",
    repositoryName: "app",
    host: "code.acme.io",
  };
  const gitlabRow = {
    projectId: projectB,
    projectName: "Platform app",
    forge: "gitlab",
    repositoryOwner: "acme/platform",
    repositoryName: "app",
    number: 12,
    title: "Read merge requests",
    draft: false,
    state: "open",
    mergeability: "conflicting",
    author: "grace",
    baseBranch: "main",
    headBranch: "feature/read",
    updatedAt: "2026-08-22T07:30:00.000Z",
    checks: "failing",
    review: "changes-requested",
    linkedThreads: [],
  };
  const withGitlab = (overrides: Record<string, unknown> = {}) =>
    view({
      query: { version: 1, forges: ["gitlab"] },
      projects: [view().projects[0], gitlabProject],
      rows: [...view().rows, gitlabRow],
      projectFreshness: [
        {
          projectId: projectA,
          freshness: { status: "fresh", lastSuccessfulRefreshAt: generatedAt },
        },
        {
          projectId: projectB,
          freshness: { status: "fresh", lastSuccessfulRefreshAt: generatedAt },
        },
      ],
      ...overrides,
    });

  function renderGitlab(
    options: {
      readonly cached?: CodeProjectPullRequestView;
      readonly readGitlabConnection?: Parameters<
        typeof CodeProjectPullRequests
      >[0]["readGitlabConnection"];
      readonly onSelectRow?: (row: import("@octant/contracts").CodeProjectPullRequestRow) => void;
      readonly agentForgeChoices?: Parameters<
        typeof CodeProjectPullRequests
      >[0]["agentForgeChoices"];
      readonly storage?: Pick<Storage, "getItem" | "setItem">;
      readonly agentMerge?: Parameters<typeof CodeProjectPullRequests>[0]["agentMerge"];
    } = {},
  ) {
    const cached = options.cached ?? withGitlab();
    const firstVisitFetch = createFirstVisitFetch();
    const load = vi.fn(async (_query: CodeProjectPullRequestQuery) => cached);
    const refresh = vi.fn(async (_command: CodeProjectPullRequestRefreshCommand) => cached);
    render(
      <CodeProjectPullRequests
        babysitClient={{
          queryProjectPullRequestSwitches: vi
            .fn()
            .mockRejectedValue(new PullRequestControlsUnavailableError()),
          setProjectPullRequestAutoFix: vi.fn(),
        }}
        firstVisitFetch={firstVisitFetch}
        forges={["gitlab"]}
        load={load}
        refresh={refresh}
        storage={options.storage ?? memoryStorage()}
        {...(options.agentForgeChoices === undefined
          ? {}
          : { agentForgeChoices: options.agentForgeChoices })}
        {...(options.readGitlabConnection === undefined
          ? {}
          : { readGitlabConnection: options.readGitlabConnection })}
        {...(options.onSelectRow === undefined ? {} : { onSelectRow: options.onSelectRow })}
        {...(options.agentMerge === undefined ? {} : { agentMerge: options.agentMerge })}
      />,
    );
    return { load, refresh };
  }

  it("a GitLab merge request lists with !12, its pipeline state, review decision and mergeability", async () => {
    const { load, refresh } = renderGitlab();
    const title = await screen.findByText("Read merge requests");
    const row = title.closest("li") ?? title;
    expect(within(row as HTMLElement).getByText("!12")).toBeVisible();
    expect(row).toHaveTextContent("Pipeline failing");
    expect(
      within(row as HTMLElement).getByRole("button", { name: "Pin merge request !12" }),
    ).toBeVisible();
    // GitHub's row keeps its own words.
    expect(screen.getByRole("button", { name: "Pin pull request #12" })).toBeVisible();
    expect(load).toHaveBeenCalledWith({ version: 1, forges: ["gitlab"] });
    await userEvent.click(screen.getByRole("button", { name: "Refresh pull requests" }));
    expect(refresh).toHaveBeenCalledWith({ kind: "refresh-all", forges: ["gitlab"] });
  });

  it("distinguishes a GitLab !12 search from a GitHub #12 search", async () => {
    const user = userEvent.setup();
    renderGitlab();
    await screen.findByText("Read merge requests");
    const search = screen.getByRole("searchbox", { name: "Search pull requests" });
    await user.type(search, "!12");
    expect(screen.getByText("Read merge requests")).toBeVisible();
    expect(screen.queryByText("List active pull requests")).not.toBeInTheDocument();
    await user.clear(search);
    await user.type(search, "#12");
    expect(screen.getByText("List active pull requests")).toBeVisible();
    expect(screen.queryByText("Read merge requests")).not.toBeInTheDocument();
  });

  it("a GitLab merge request held up only by its pipeline says Pipeline, not Checks", async () => {
    renderGitlab({
      cached: withGitlab({
        rows: [
          ...view().rows,
          { ...gitlabRow, mergeability: "mergeable", review: "approved" },
          {
            ...gitlabRow,
            number: 13,
            title: "Wait for the pipeline",
            mergeability: "mergeable",
            checks: "pending",
            review: "approved",
          },
        ],
      }),
    });
    const failing = (await screen.findByText("Read merge requests")).closest("li");
    const pending = screen.getByText("Wait for the pipeline").closest("li");
    if (!(failing instanceof HTMLElement) || !(pending instanceof HTMLElement)) {
      throw new Error("Each merge request renders as a list row.");
    }
    expect(within(failing).getByText("Pipeline failing")).toBeVisible();
    expect(within(failing).queryByText("Checks failing")).toBeNull();
    expect(within(pending).getByText("Pipeline pending")).toBeVisible();
    expect(within(pending).queryByText("Checks pending")).toBeNull();
  });

  it("the first visit reads a GitLab Project never checked, and leaves GitHub's cached check alone", async () => {
    const { refresh } = renderGitlab({
      cached: withGitlab({
        rows: view().rows,
        projectFreshness: [
          {
            projectId: projectA,
            freshness: { status: "fresh", lastSuccessfulRefreshAt: generatedAt },
          },
          { projectId: projectB, freshness: { status: "empty" } },
        ],
      }),
    });
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(refresh).toHaveBeenCalledWith({
      kind: "refresh-project",
      projectId: projectB,
      forges: ["gitlab"],
    });
    // The answer is still unchecked here, and the visit does not ask twice.
    await screen.findByRole("button", { name: "Refresh pull requests" });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("a GitLab Project GitLab refused points to its connection on Settings › Integrations", async () => {
    const { refresh } = renderGitlab({
      cached: withGitlab({
        projectFreshness: [
          {
            projectId: projectA,
            freshness: { status: "fresh", lastSuccessfulRefreshAt: generatedAt },
          },
          { projectId: projectB, freshness: { status: "stale", staleReason: "disconnected" } },
        ],
      }),
    });
    expect(
      await screen.findByText(
        "Platform app: GitLab did not let Octant read this Project's merge requests. Check Settings › Integrations.",
      ),
    ).toBeVisible();
    // A refused Project has been checked, so the first visit does not ask again.
    expect(refresh).not.toHaveBeenCalled();
  });

  const gitlabTarget = {
    projectId: projectBId,
    forge: "gitlab",
    repositoryOwner: "acme/platform",
    repositoryName: "app",
    number: 12,
  } as const;

  it("starts and stops Babysit on the selected GitLab merge request and reports a lost connection", async () => {
    const user = userEvent.setup();
    const cached = withGitlab({
      rows: [
        ...view().rows,
        { ...gitlabRow, linkedThreads: [{ threadId, title: "Fix pipeline" }] },
      ],
    });
    const read = vi.fn().mockResolvedValue({ autoFix: { status: "off" } });
    const babysit = { checks: "required" };
    const write = vi
      .fn()
      .mockResolvedValueOnce({
        status: "applied",
        view: { autoFix: { status: "on", threadId, babysit } },
      })
      .mockResolvedValueOnce({ status: "unavailable", reason: "disconnected" });
    render(
      <CodeProjectPullRequests
        load={async () => cached}
        refresh={async () => cached}
        forges={["gitlab"]}
        babysitClient={{
          queryProjectPullRequestSwitches: read,
          setProjectPullRequestAutoFix: write,
        }}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Babysit acme/platform/app!12" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(read).toHaveBeenCalledWith(gitlabTarget);
    expect(dialog.getByText(/the merge request is ready to merge/)).toBeVisible();
    const start = dialog.getByRole("button", { name: "Start babysitting" });
    await waitFor(() => expect(start).toBeEnabled());
    await user.click(start);
    expect(write).toHaveBeenCalledWith({ kind: "enable", threadId, target: gitlabTarget, babysit });
    await user.click(await dialog.findByRole("button", { name: "Stop babysitting" }));
    expect(write).toHaveBeenLastCalledWith({ kind: "disable", threadId, target: gitlabTarget });
    expect(await dialog.findByRole("alert")).toHaveTextContent(/Auto-fix.*GitLab/);
    await user.click(dialog.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("button", { name: "Babysit octant/octant#12" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Babysit pull requests" }));
    expect(await screen.findByRole("checkbox", { name: /acme\/platform\/app!12/ })).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: /octant\/octant#12/ })).toBeEnabled();
  });

  it("confirms the recorded GitLab head with an allowed method and reports a train hold", async () => {
    const user = userEvent.setup();
    const sha = "a".repeat(40);
    const selected = view().rows[0]?.linkedThreads[0]?.threadId;
    if (!selected) throw new Error("Expected a linked thread.");
    const cached = withGitlab({
      rows: [
        {
          ...gitlabRow,
          linkedThreads: [{ threadId, title: "Fix pipeline" }],
          babysit: { threadId, status: "ready", stoppedAt: generatedAt, readyHeadSha: sha },
        },
      ],
    });
    const query = vi.fn().mockResolvedValue(cached);
    const current = {
      query: gitlabTarget,
      detail: {
        state: "observed",
        pullRequestState: "open",
        freshness: "fresh",
        ambiguous: false,
        headSha: sha,
        mergeability: "mergeable",
        baseBranch: "main",
        mergeOptions: { methods: ["merge"], viewerMayMerge: true, train: true },
      },
      freshness: { status: "fresh" },
    };
    const refresh = vi
      .fn()
      .mockResolvedValueOnce({ ...current, detail: { ...current.detail, headSha: "b".repeat(40) } })
      .mockResolvedValue(current);
    const merge = vi.fn().mockResolvedValue({ status: "queued", number: 12 });
    render(
      <ThreadWatchHandoff
        mayStartAutoFix
        onDismissLine={vi.fn()}
        client={{
          ...createCheckoutThreadClient({
            baseUrl: "http://127.0.0.1",
            windowCapability: "test",
            fetch: vi.fn(),
          }),
          queryProjectPullRequests: query,
          refreshProjectPullRequestDetail: refresh,
          mergeProjectPullRequest: merge,
        }}
        projectId={projectBId}
        threadId={selected}
        followUp={{
          state: "open",
          origin: "automatic",
          threadId: selected,
          createdAt: decodeUtcTimestamp(generatedAt),
          triggerSequence: 1,
          acknowledgedThroughSequence: 0,
          reason: "Pull request updates\nacme/platform/app!12 ready to merge at " + sha,
        }}
      />,
    );
    const ready = await screen.findByRole("button", { name: "Merge acme/platform/app!12" });
    await user.click(ready);
    expect(query).toHaveBeenCalledWith({ version: 1, threadId, forges: ["gitlab"] });
    expect(refresh).toHaveBeenCalledWith(gitlabTarget);
    expect(await screen.findByText(/Review the merge request again/)).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(merge).not.toHaveBeenCalled();
    await user.click(ready);
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(sha.slice(0, 7))).toHaveAttribute("title", sha);
    expect(merge).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("button", { name: "Merge !12" }));
    expect(merge).toHaveBeenCalledExactlyOnceWith({
      ...gitlabTarget,
      method: "merge",
      headSha: sha,
      confirmed: true,
    });
    expect(await screen.findByText(/GitLab added !12 to its merge train/)).toBeVisible();
    expect(screen.queryByText(/Merged acme/)).toBeNull();
  });

  it("a GitLab Project offers Agents may comment, and only that agent permission", async () => {
    const user = userEvent.setup();
    const setComments = vi.fn(async (_projectId: unknown, _enabled: boolean) => true);
    renderGitlab({
      agentForgeChoices: {
        comments: { enabledFor: () => true, setEnabled: setComments },
        defaultBranchPush: { enabledFor: () => false, setEnabled: vi.fn(async () => true) },
        ownBranchReplace: { enabledFor: () => false, setEnabled: vi.fn(async () => true) },
      },
      storage: memoryStorage({ "octant.code.pull-requests.group-by-repository": "true" }),
    });
    await screen.findByText("Read merge requests");
    await user.click(screen.getByRole("button", { name: "acme/platform/app settings" }));
    const comments = await screen.findByRole("menuitemcheckbox", {
      name: "Let agents comment on Platform app merge requests",
    });
    expect(comments).toHaveAttribute("aria-checked", "true");
    expect(comments).toHaveTextContent("Agents may comment on merge requests");
    expect(
      screen.queryByRole("menuitemcheckbox", { name: /push to the Platform app default branch/ }),
    ).toBeNull();
    expect(screen.queryByRole("menuitemcheckbox", { name: /replace their own branch/ })).toBeNull();
    await user.click(comments);
    expect(setComments).toHaveBeenCalledWith(projectB, false);
  });

  it("a GitLab Project offers Agents may merge", async () => {
    const user = userEvent.setup();
    const setMerge = vi.fn(async (_projectId: unknown, _enabled: boolean) => true);
    renderGitlab({
      agentMerge: { enabledFor: () => false, setEnabled: setMerge },
      storage: memoryStorage({ "octant.code.pull-requests.group-by-repository": "true" }),
    });
    await screen.findByText("Read merge requests");
    await user.click(screen.getByRole("button", { name: "acme/platform/app settings" }));
    const merge = await screen.findByRole("menuitemcheckbox", {
      name: "Let agents merge Platform app merge requests",
    });
    expect(merge).toHaveAttribute("aria-checked", "false");
    expect(merge).toHaveTextContent("Agents may merge");
    await user.click(merge);
    expect(setMerge).toHaveBeenCalledWith(projectB, true);
  });

  it("a nested-group project's merge request opens on its own host", async () => {
    const onSelectRow = vi.fn();
    renderGitlab({ onSelectRow });
    await userEvent.click(await screen.findByText("Read merge requests"));
    expect(onSelectRow).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: projectBId,
        forge: "gitlab",
        repositoryOwner: "acme/platform",
        repositoryName: "app",
        number: 12,
      }),
    );
  });

  it("the empty state names GitLab when no Project is on a forge", async () => {
    renderGitlab({
      cached: view({
        query: { version: 1, forges: ["gitlab"] },
        projects: [{ kind: "unconnected", projectId: projectB, projectName: "Local notes" }],
        rows: [],
        freshness: { status: "empty" },
      }),
    });
    expect(await screen.findByText("Local notes has no GitHub or GitLab remote")).toBeVisible();
  });

  it("keeps the GitHub-only empty state when the host did not include GitLab", async () => {
    renderGitlab({
      cached: view({
        projects: [{ kind: "unconnected", projectId: projectB, projectName: "Local notes" }],
        rows: [],
        freshness: { status: "empty" },
      }),
    });
    expect(await screen.findByText("Local notes has no GitHub remote")).toBeVisible();
  });

  it("asks for a GitLab sign-in on an address that holds none, with Settings' line, read once", async () => {
    const readGitlabConnection = vi.fn(async () => ({
      glab: { status: "installed" as const, version: "1.140.0" },
      minimumGlabVersion: "1.130.0",
      gitlabVersionFloor: "16.0",
      hosts: [
        {
          state: "signed-out" as const,
          host: decodeForgeHost("code.acme.io"),
          reason: "no-login" as const,
          line: "glab holds no sign-in for code.acme.io.",
          signInCommand: "glab auth login --hostname code.acme.io",
        },
      ],
    }));
    renderGitlab({
      readGitlabConnection,
      cached: view({
        query: { version: 1, forges: ["gitlab"] },
        projects: [
          view().projects[0],
          {
            kind: "unconnected",
            projectId: projectB,
            projectName: "Platform app",
            signedOut: { forge: "gitlab", host: "code.acme.io" },
          },
        ],
      }),
    });
    const group = await screen.findByRole("region", { name: "GitLab access on code.acme.io" });
    expect(
      await within(group).findByText(
        /glab holds no sign-in for code\.acme\.io\. Project: Platform app\./,
      ),
    ).toBeVisible();
    expect(within(group).getByText("glab auth login --hostname code.acme.io")).toBeVisible();
    // A signed-out GitLab Project is not "not on GitHub".
    expect(screen.queryByText(/is not on GitHub/)).toBeNull();
    expect(readGitlabConnection).toHaveBeenCalledTimes(1);
  });
});
