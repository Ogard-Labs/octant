import { decodeAggregateVersion } from "@octant/contracts";
import { decodeProjectId } from "@octant/contracts/projects";
import { ThreadSnoozeHost, ThreadSnoozeProvider } from "../projects/ThreadSnooze";
import { resolveSnoozePresets } from "@octant/domain";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { parseUnifiedDiff } from "../checkout/unifiedDiff";
import { DiffDisplayMaskContext } from "../checkout/diffDisplayMask";
import { ReviewPage, type ReviewPageProps } from "./ReviewPage";
import type { ReviewEntry } from "./reviewModel";
import type { ReviewFacts, ReviewSource } from "./reviewSource";
import type { ThreadPendingRequest } from "@octant/contracts/pending-requests";

// Keep the changed lines in plain text. Monaco's theme service reads matchMedia
// from a timer after render, which jsdom doesn't provide.
vi.mock("../checkout/monacoRuntime", () => ({ colorizeCode: async () => undefined }));

const NOW = Date.parse("2026-10-06T12:00:00Z");

const entry = (threadId: string, title: string, updatedAt: string): ReviewEntry => ({
  mode: "code",
  threadId,
  title,
  projectName: "Octant",
  updatedAt,
});

const first = entry("t1", "Fix the sidebar clip", "2026-10-06T08:00:00Z");
const second = entry("t2", "Add the export route", "2026-10-06T09:00:00Z");
const third = entry("t3", "Tidy the settings copy", "2026-10-06T10:00:00Z");

const DIFF = [
  "diff --git a/src/a.ts b/src/a.ts",
  "index 111..222 100644",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1,2 +1,3 @@",
  " keep",
  "-old line",
  "+new line",
  "+extra line",
  "diff --git a/src/b.ts b/src/b.ts",
  "index 333..444 100644",
  "--- a/src/b.ts",
  "+++ b/src/b.ts",
  "@@ -1 +1 @@",
  "-before",
  "+after",
  "",
].join("\n");

function facts(overrides: Partial<ReviewFacts> = {}): ReviewFacts {
  return {
    check: "passed",
    branch: "feature/sidebar",
    base: "main",
    commits: 2,
    changes: { files: 2, insertions: 3, deletions: 2 },
    ...overrides,
  };
}

function makeSource(overrides: Partial<ReviewSource> = {}): ReviewSource {
  return {
    loadFacts: vi.fn(async (entries: ReadonlyArray<ReviewEntry>) => {
      const byKey = new Map<string, ReviewFacts>();
      for (const item of entries) byKey.set(`${item.mode}:${item.threadId}`, facts());
      return byKey;
    }),
    loadReply: vi.fn(async (item: ReviewEntry) => ({
      text: `Reply for ${item.title}`,
      outcome: "completed" as const,
    })),
    loadOctantCheck: vi.fn(async () => ({ verdict: "passed" as const })),
    loadDiff: vi.fn(async () => ({
      status: "ready" as const,
      files: parseUnifiedDiff(DIFF),
      truncated: false,
    })),
    ...overrides,
  };
}

function props(overrides: Partial<ReviewPageProps> = {}): ReviewPageProps {
  return {
    entries: [second, third, first],
    source: makeSource(),
    changeRevision: 0,
    now: NOW,
    onClose: vi.fn(),
    onOpen: vi.fn(),
    onComplete: vi.fn(async () => ({ status: "ok" as const })),
    onSnooze: vi.fn(async () => ({ status: "ok" as const })),
    onSendBack: vi.fn(async () => ({ status: "ok" as const })),
    onMarkSeen: vi.fn(),
    ...overrides,
  };
}

/** A decision the first thread's finished turn asked, its recommended option second. */
const firstDecision = {
  mode: "code",
  kind: "decision",
  projectId: "project-code",
  threadId: "t1",
  threadTitle: "Fix the sidebar clip",
  text: "The clip is fixed. Should I open the pull request?",
  options: [
    { label: "Not yet", recommended: false },
    { label: "Open it", recommended: true },
  ],
  requestedAt: "2026-10-06T11:00:00.000Z",
  answer: { threadId: "t1", checkoutId: "checkout-1", operationId: "operation-1" },
} as unknown as ThreadPendingRequest;

function decisionClients() {
  return {
    folderlessThreadClient: { execute: vi.fn(async () => ({})) },
    checkoutThreadClient: {
      executeOperation: vi.fn(async () => ({ kind: "provider-turn-state", state: "running" })),
      putEvidence: vi.fn(async () => ({ evidenceId: "evidence-1" })),
    },
    workRequestClient: { execute: vi.fn(async () => ({})) },
    folderTurnClient: { startFirstTurn: vi.fn(async () => ({ kind: "accepted" })) },
  };
}

function decisions(
  clients: ReturnType<typeof decisionClients>,
): NonNullable<ReviewPageProps["decisions"]> {
  return {
    pendingRequestClient: {
      list: vi.fn(async () => ({ requests: [firstDecision], truncated: false })),
    },
    answerClients: clients as unknown as NonNullable<ReviewPageProps["decisions"]>["answerClients"],
    feedRevision: 0,
    settings: undefined,
    workspace: undefined,
    modes: ["work", "code"],
    now: NOW,
  };
}

function current() {
  return screen.getByRole("region", { name: /^Review / });
}

describe("ReviewPage decisions", () => {
  it("shows the ask and its options above the full reply, and a number key sends an option", async () => {
    const user = userEvent.setup();
    const clients = decisionClients();
    render(<ReviewPage {...props({ decisions: decisions(clients) })} />);

    const detail = current();
    const asked = await within(detail).findByRole("region", { name: "Decision" });
    const reply = await within(detail).findByRole("region", { name: "Last reply" });
    expect(asked.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      within(asked).getByText("The clip is fixed. Should I open the pull request?"),
    ).toBeVisible();
    await waitFor(() =>
      expect(within(reply).getByText("Reply for Fix the sidebar clip")).toBeVisible(),
    );

    within(asked)
      .getByRole("button", { name: /Open it/ })
      .focus();
    await user.keyboard("2");
    await waitFor(() =>
      expect(clients.checkoutThreadClient.putEvidence).toHaveBeenCalledWith("t1", "Not yet"),
    );
    expect(clients.checkoutThreadClient.executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "start-provider-turn", threadId: "t1" }),
    );
  });

  it("shows no decision for a thread that asked none", async () => {
    const clients = decisionClients();
    render(<ReviewPage {...props({ entries: [second], decisions: decisions(clients) })} />);
    await waitFor(() =>
      expect(within(current()).getByText("Reply for Add the export route")).toBeVisible(),
    );
    expect(within(current()).queryByRole("region", { name: "Decision" })).toBeNull();
  });
});

describe("ReviewPage", () => {
  it("selects the right diff when masking makes two changed paths look identical", async () => {
    const files = parseUnifiedDiff(
      DIFF.replaceAll("src/a.ts", "src/home/first/config.ts")
        .replaceAll("src/b.ts", "src/home/second/config.ts")
        .replace("+after", "+after ops@example.test"),
    );
    const source = makeSource({
      loadDiff: vi.fn(async () => ({ status: "ready" as const, files, truncated: false })),
    });
    const page = props({ entries: [first], source });
    const view = (enabled: boolean) => (
      <DiffDisplayMaskContext value={{ enabled }}>
        <ReviewPage {...page} />
      </DiffDisplayMaskContext>
    );
    const { container, rerender } = render(view(true));
    const list = await screen.findByRole("list", { name: "Files" });
    const buttons = within(list).getAllByRole("button", { name: /src\/home\/••••\/config.ts/ });
    expect(buttons).toHaveLength(2);
    await userEvent.click(buttons[1] as HTMLElement);
    expect(
      screen.getByRole("table", { name: "Diff for src/home/••••/config.ts" }),
    ).toHaveTextContent("after ••••");
    expect(container.innerHTML).not.toMatch(/home\/(first|second)|ops@example/);
    rerender(view(false));
    expect(
      screen.getByRole("table", { name: "Diff for src/home/second/config.ts" }),
    ).toHaveTextContent("after ops@example.test");
    expect(source.loadDiff).toHaveBeenCalledOnce();
  });

  it("asks to open a checkout thread's Project instead of reading what the window may not read", async () => {
    const elsewhere: ReviewEntry = { ...first, projectId: "p2", projectName: "Billing" };
    const source = makeSource();
    const onOpenProject = vi.fn();
    const view = render(
      <ReviewPage
        {...props({
          entries: [elsewhere],
          source,
          codeProjectAccess: { boundProjectId: "p1", onOpenProject },
        })}
      />,
    );

    expect(
      await within(current()).findByText(
        "This thread is in Billing. Open that Project to see its reply, checks and changes.",
      ),
    ).toBeInTheDocument();
    expect(source.loadReply).not.toHaveBeenCalled();
    expect(source.loadDiff).not.toHaveBeenCalled();
    expect(within(current()).queryByText("Code thread is unauthorized.")).toBeNull();

    await userEvent.click(within(current()).getByRole("button", { name: "Open Billing" }));
    expect(onOpenProject).toHaveBeenCalledWith(elsewhere);

    view.rerender(
      <ReviewPage
        {...props({
          entries: [elsewhere],
          source,
          codeProjectAccess: { boundProjectId: "p2", onOpenProject },
        })}
      />,
    );
    expect(
      await within(current()).findByText("Reply for Fix the sidebar clip"),
    ).toBeInTheDocument();
  });

  it("lists the unread threads oldest first with what changed and whether it worked", async () => {
    render(<ReviewPage {...props()} />);

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("To review");
    expect(screen.getByText("3 unread threads")).toBeVisible();
    const rows = within(screen.getByRole("navigation", { name: "Threads to review" })).getAllByRole(
      "button",
    );
    expect(rows.map((row) => row.querySelector(".review-row__title")?.textContent)).toEqual([
      "Fix the sidebar clip",
      "Add the export route",
      "Tidy the settings copy",
    ]);
    await waitFor(() => expect(rows[0]).toHaveTextContent("Octant · 2 files · +3 −2"));
    expect(rows[0]?.querySelector('[data-diff-kind="addition"]')).toHaveTextContent("+3");
    expect(rows[0]?.querySelector('[data-diff-kind="deletion"]')).toHaveTextContent("−2");
    expect(rows[0]).toHaveTextContent("passed");
    expect(rows[0]).toHaveTextContent("4h ago");
    expect(rows[0]).toHaveAttribute("aria-current", "true");
  });

  it("shows the selected thread's last reply, checks, and the diff of one changed file", async () => {
    const user = userEvent.setup();
    render(<ReviewPage {...props()} />);

    const detail = current();
    expect(within(detail).getByRole("heading", { name: "Fix the sidebar clip" })).toBeVisible();
    await waitFor(() =>
      expect(within(detail).getByText("Reply for Fix the sidebar clip")).toBeVisible(),
    );
    expect(detail).toHaveTextContent("Octant · feature/sidebar → main · 2 commits");
    await waitFor(() => expect(detail).toHaveTextContent("Octant check passed"));
    expect(detail).toHaveTextContent("CI passed");
    const files = await within(detail).findByRole("list", { name: "Files" });
    expect(
      within(files)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["src/a.ts+2 −1", "src/b.ts+1 −1"]);
    expect(within(detail).getByRole("table", { name: "Diff for src/a.ts" })).toBeVisible();
    expect(within(detail).queryByRole("table", { name: "Diff for src/b.ts" })).toBeNull();

    await user.click(within(files).getByRole("button", { name: /src\/b\.ts/ }));
    expect(within(detail).getByRole("table", { name: "Diff for src/b.ts" })).toBeVisible();
    expect(within(detail).queryByRole("table", { name: "Diff for src/a.ts" })).toBeNull();
  });

  it("moves with J and K, opens with Enter, and marks seen with E", async () => {
    const user = userEvent.setup();
    const page = props();
    render(<ReviewPage {...page} />);
    await waitFor(() => expect(screen.getByText("Reply for Fix the sidebar clip")).toBeVisible());

    await user.keyboard("j");
    expect(within(current()).getByRole("heading", { name: "Add the export route" })).toBeVisible();
    await waitFor(() => expect(screen.getByText("Reply for Add the export route")).toBeVisible());
    await user.keyboard("jj");
    // The last row is the end of the list, not a wrap-around.
    expect(
      within(current()).getByRole("heading", { name: "Tidy the settings copy" }),
    ).toBeVisible();
    await user.keyboard("k");
    expect(within(current()).getByRole("heading", { name: "Add the export route" })).toBeVisible();

    await user.keyboard("{Enter}");
    expect(page.onOpen).toHaveBeenCalledWith(second);
    await user.keyboard("e");
    expect(page.onMarkSeen).toHaveBeenCalledWith(second);
  });

  it("leaves its keys alone while focus is elsewhere in the window", async () => {
    const user = userEvent.setup();
    const page = props();
    render(
      <>
        <button type="button">Sidebar row</button>
        <ReviewPage {...page} />
      </>,
    );
    await waitFor(() => expect(screen.getByText("Reply for Fix the sidebar clip")).toBeVisible());

    screen.getByRole("button", { name: "Sidebar row" }).focus();
    await user.keyboard("jce");

    expect(within(current()).getByRole("heading", { name: "Fix the sidebar clip" })).toBeVisible();
    expect(page.onComplete).not.toHaveBeenCalled();
    expect(page.onMarkSeen).not.toHaveBeenCalled();

    // A click on a part of the window that takes no focus leaves it on the
    // body, which is not the page either.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    await user.keyboard("c");
    expect(page.onComplete).not.toHaveBeenCalled();
  });

  it("keeps its keys when the row holding focus leaves with its thread", async () => {
    const user = userEvent.setup();
    const page = props();
    const view = render(<ReviewPage {...page} />);
    const rows = () =>
      within(screen.getByRole("navigation", { name: "Threads to review" })).getAllByRole("button");
    act(() => rows()[0]?.focus());
    expect(rows()[0]).toHaveFocus();

    view.rerender(<ReviewPage {...page} entries={[second, third]} />);
    await user.keyboard("c");

    expect(page.onComplete).toHaveBeenCalledOnce();
  });

  it("leaves its keys alone when a row leaves after a click already moved focus off the page", async () => {
    const user = userEvent.setup();
    const page = props();
    const view = render(<ReviewPage {...page} />);
    const rows = () =>
      within(screen.getByRole("navigation", { name: "Threads to review" })).getAllByRole("button");
    act(() => rows()[0]?.focus());
    expect(rows()[0]).toHaveFocus();
    // A click on a part of the window that takes no focus drops it to the body
    // while the row is still there.
    await act(async () => rows()[0]?.blur());
    expect(document.activeElement).toBe(document.body);

    view.rerender(<ReviewPage {...page} entries={[second, third]} />);
    await user.keyboard("c");

    expect(page.onComplete).not.toHaveBeenCalled();
  });

  it("acts on the row that has focus, and moves that focus with J and K", async () => {
    const user = userEvent.setup();
    const page = props();
    render(<ReviewPage {...page} />);
    const rows = () =>
      within(screen.getByRole("navigation", { name: "Threads to review" })).getAllByRole("button");

    act(() => rows()[1]?.focus());
    expect(within(current()).getByRole("heading", { name: "Add the export route" })).toBeVisible();
    await user.keyboard("{Enter}");
    expect(page.onOpen).toHaveBeenLastCalledWith(second);

    await user.keyboard("j");
    expect(rows()[2]).toHaveFocus();
    await user.keyboard("c");
    expect(page.onComplete).toHaveBeenCalledWith(third);
  });

  it("puts the selected thread away with C and shows a host refusal in the host's words", async () => {
    const user = userEvent.setup();
    const onComplete = vi
      .fn()
      .mockResolvedValueOnce({
        status: "refused",
        message: "This thread is waiting on you, so it cannot be put away.",
      })
      .mockResolvedValue({ status: "ok" });
    render(<ReviewPage {...props({ onComplete })} />);

    expect(within(current()).getByRole("button", { name: /^Settle/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Complete/ })).toBeNull();
    await user.keyboard("c");
    expect(onComplete).toHaveBeenCalledWith(first);
    expect(await within(current()).findByRole("alert")).toHaveTextContent(
      "This thread is waiting on you, so it cannot be put away.",
    );

    // The refusal belongs to the thread it concerned.
    await user.keyboard("j");
    expect(within(current()).queryByRole("alert")).toBeNull();
  });

  it("sends a thread back from a one-line field, and its keys do not act while typing", async () => {
    const user = userEvent.setup();
    const page = props();
    render(<ReviewPage {...page} />);

    await user.keyboard("s");
    const field = await screen.findByRole("textbox", {
      name: "Follow-up for Fix the sidebar clip",
    });
    await waitFor(() => expect(field).toHaveFocus());
    await user.keyboard("cjz keep the width{Enter}");

    expect(page.onComplete).not.toHaveBeenCalled();
    expect(page.onSendBack).toHaveBeenCalledWith(first, "cjz keep the width");
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: /Follow-up for/ })).toBeNull(),
    );
    expect(within(current()).getByRole("heading", { name: "Fix the sidebar clip" })).toBeVisible();
  });

  it("cancels a follow-up with Escape and keeps it when the host refuses it", async () => {
    const user = userEvent.setup();
    const onSendBack = vi.fn(async () => ({
      status: "refused" as const,
      message: "A turn is already running on this thread.",
    }));
    render(<ReviewPage {...props({ onSendBack })} />);

    await user.keyboard("s");
    const field = await screen.findByRole("textbox", { name: /Follow-up for/ });
    await user.keyboard("try again{Enter}");
    expect(await within(current()).findByRole("alert")).toHaveTextContent(
      "A turn is already running on this thread.",
    );
    expect(field).toHaveValue("try again");

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("textbox", { name: /Follow-up for/ })).toBeNull();
  });

  it("snoozes with Z from the current clock even if the list is stale", async ({
    onTestFinished,
  }) => {
    const current = NOW + 86_400_000;
    vi.useFakeTimers({ toFake: ["Date"], now: current });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const user = userEvent.setup();
    const page = props();
    render(<ReviewPage {...page} />);

    await user.keyboard("z");
    const tomorrow = resolveSnoozePresets(new Date(current)).find(
      (preset) => preset.id === "tomorrow",
    );
    await user.click(await screen.findByRole("button", { name: /Tomorrow/ }));

    expect(page.onSnooze).toHaveBeenCalledWith(first, tomorrow?.until);
  });

  it("opens pending checks from Review and retains the request when going back from Custom", async () => {
    const target = {
      projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
      forge: "github",
      host: "github.com",
      repositoryOwner: "example",
      repositoryName: "app",
      number: 12,
      headSha: "a".repeat(40),
    } as const;
    const user = userEvent.setup();
    const choice = { target, expectedVersion: decodeAggregateVersion(4) };
    const page = props({ loadPendingChecks: vi.fn(async () => [choice]) });
    render(
      <ThreadSnoozeProvider>
        <ThreadSnoozeHost />
        <ReviewPage {...page} />
      </ThreadSnoozeProvider>,
    );
    expect(page.loadPendingChecks).not.toHaveBeenCalled();
    await user.keyboard("z");
    expect(
      await screen.findByRole("button", { name: /Until checks finish.*GitHub #12/ }),
    ).toBeVisible();
    expect(page.loadPendingChecks).toHaveBeenCalledWith(first.threadId);
    await user.click(screen.getByRole("button", { name: "Custom…" }));
    await user.click(await screen.findByRole("button", { name: "Back to snooze choices" }));
    const dialog = await screen.findByRole("dialog", { name: "Snooze" });
    await user.click(
      await within(dialog).findByRole("button", { name: /Until checks finish.*GitHub #12/ }),
    );
    expect(page.onSnooze).toHaveBeenCalledWith(first, choice);
  });

  it("keeps the reviewed thread as the target while a custom snooze is open", async () => {
    const user = userEvent.setup();
    const page = props();
    render(
      <ThreadSnoozeProvider>
        <ThreadSnoozeHost />
        <ReviewPage {...page} />
      </ThreadSnoozeProvider>,
    );
    await user.keyboard("z");
    await user.click(await screen.findByRole("button", { name: "Custom…" }));
    const dialog = await screen.findByRole("dialog", { name: "Snooze until" });
    expect(within(dialog).getByText(first.title)).toBeVisible();
    expect(page.onSnooze).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Snooze" }));
    expect(page.onSnooze).toHaveBeenCalledWith(first, expect.any(String));
  });

  it("moves to the next thread when the selected one is completed elsewhere", async () => {
    const user = userEvent.setup();
    const page = props();
    const view = render(<ReviewPage {...page} />);
    await user.keyboard("j");
    expect(within(current()).getByRole("heading", { name: "Add the export route" })).toBeVisible();

    view.rerender(<ReviewPage {...page} entries={[third, first]} />);

    expect(screen.getByText("2 unread threads")).toBeVisible();
    expect(
      within(current()).getByRole("heading", { name: "Tidy the settings copy" }),
    ).toBeVisible();
    view.rerender(<ReviewPage {...page} entries={[]} />);
    expect(screen.getByRole("status")).toHaveTextContent("No unread threads to review");
  });

  it("keeps the selected thread when board facts re-sort the list after the first paint", async () => {
    const source = makeSource({
      loadFacts: vi.fn(async (entries: ReadonlyArray<ReviewEntry>) => {
        // The first thread's turn ended after the second's, which the thread
        // records alone could not say.
        const byKey = new Map<string, ReviewFacts>();
        for (const item of entries) {
          byKey.set(
            `${item.mode}:${item.threadId}`,
            facts({
              finishedAt: item.threadId === "t1" ? "2026-10-06T11:30:00Z" : "2026-10-06T10:00:00Z",
            }),
          );
        }
        return byKey;
      }),
    });
    render(<ReviewPage {...props({ entries: [first, second], source })} />);

    await waitFor(() => {
      const titles = within(screen.getByRole("navigation", { name: "Threads to review" }))
        .getAllByRole("button")
        .map((row) => row.querySelector(".review-row__title")?.textContent);
      expect(titles).toEqual(["Add the export route", "Fix the sidebar clip"]);
    });
    expect(within(current()).getByRole("heading", { name: "Fix the sidebar clip" })).toBeVisible();
    await waitFor(() => expect(screen.getByText("Reply for Fix the sidebar clip")).toBeVisible());
    // Moving the list under the selection must not read the thread again.
    expect(source.loadReply).toHaveBeenCalledTimes(1);
  });

  it("lists a thread with no board facts by its title and Project alone", async () => {
    const source = makeSource({
      loadFacts: vi.fn(async () => {
        throw new Error("board unavailable");
      }),
      loadDiff: vi.fn(async () => undefined),
      loadOctantCheck: vi.fn(async () => undefined),
    });
    render(<ReviewPage {...props({ source })} />);

    const row = within(screen.getByRole("navigation", { name: "Threads to review" })).getAllByRole(
      "button",
    )[0];
    await waitFor(() => expect(source.loadFacts).toHaveBeenCalled());
    expect(row).toHaveTextContent("Octant");
    expect(row).not.toHaveTextContent("files");
    expect(await screen.findByText("Reply for Fix the sidebar clip")).toBeVisible();
  });

  it("says when the changes cannot be read instead of leaving the section blank", async () => {
    const source = makeSource({
      loadDiff: vi.fn(async () => ({
        status: "unavailable" as const,
        message: "The checkout is not available right now.",
      })),
    });
    render(<ReviewPage {...props({ source })} />);

    expect(await screen.findByText("The checkout is not available right now.")).toBeVisible();
  });

  it("shows the finished receipt above the last reply and prefills send-back with claimed or failed items", async () => {
    const user = userEvent.setup();
    const source = makeSource({
      loadFinishedReceipt: vi.fn(async () => ({
        receipt: {
          receiptId: "11111111-1111-4111-8111-111111111111" as never,
          threadId: "22222222-2222-4222-8222-222222222222",
          mode: "code" as const,
          projectId: "33333333-3333-4333-8333-333333333333" as never,
          summary: "Fixed the sidebar clip and ran tests.",
          items: [
            {
              kind: "check" as const,
              label: "bun run test sidebar",
              command: "bun run test sidebar",
              status: "proven" as const,
              exitCode: 0,
            },
            {
              kind: "goal-criterion" as const,
              criterionId: "c1" as never,
              label: "Confirm visual spacing in dark mode",
              status: "claimed" as const,
            },
          ],
          diff: { status: "observed" as const, changedFiles: 2, insertions: 14, deletions: 3 },
          recordedAt: "2026-10-06T11:30:00.000Z" as never,
        },
        status: "proven" as const,
        stale: false,
        provenCount: 1,
        claimedCount: 1,
        failedCount: 0,
        unavailableCount: 0,
      })),
    });
    render(<ReviewPage {...props({ source })} />);

    const receiptSection = await screen.findByRole("region", { name: "Finished, with proof" });
    const replySection = screen.getByRole("region", { name: "Last reply" });
    expect(
      Boolean(
        receiptSection.compareDocumentPosition(replySection) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    expect(within(receiptSection).getByText("Fixed the sidebar clip and ran tests.")).toBeVisible();

    await user.click(screen.getByRole("button", { name: /Send back/ }));
    const input = screen.getByRole("textbox", { name: /Follow-up for/ });
    expect(input).toHaveValue(
      "Please address before finishing: Confirm visual spacing in dark mode (unverified)",
    );
  });
});
