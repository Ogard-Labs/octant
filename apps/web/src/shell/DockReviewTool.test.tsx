import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { CodeOperationResult } from "@octant/contracts/code-operations";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MonacoDiffRuntime } from "../checkout/MonacoEditorAdapter";
import type { CheckoutThreadView } from "@octant/contracts/checkout-threads";
import { PhoneContinuationContext } from "../continuity/PhoneContinuation";
import { DockReviewTool } from "./DockReviewTool";
import { chooseReviewView, reviewViewIsOn } from "../checkout/reviewMenuTestHelpers";

// Keep the changed lines in plain text. Monaco's theme service reads matchMedia
// from a timer after render, which jsdom doesn't provide.
vi.mock("../checkout/monacoRuntime", () => ({ colorizeCode: async () => undefined }));

const DIFF = [
  "diff --git a/src/index.ts b/src/index.ts",
  "--- a/src/index.ts",
  "+++ b/src/index.ts",
  "@@ -12,2 +12,2 @@",
  "-const answer = 41;",
  "+const answer = 42;",
  " export { answer };",
  "diff --git a/README.md b/README.md",
  "--- /dev/null",
  "+++ b/README.md",
  "@@ -0,0 +1 @@",
  "+Octant",
  "",
].join("\n");

const RUN_DIFF = [
  "diff --git a/src/run.ts b/src/run.ts",
  "--- a/src/run.ts",
  "+++ b/src/run.ts",
  "@@ -1 +1 @@",
  "-old",
  "+new",
  "",
].join("\n");

/**
 * The file list, its counts, and the per-file controls belong to the
 * side-by-side layout; the stacked default has no separate file navigation.
 */
async function chooseSideBySide() {
  if (!(await reviewViewIsOn("Side by side"))) await chooseReviewView("Side by side");
}

describe("Review beside the active thread", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  const since = { checkoutId: ids.checkout as never, sinceOperationId: ids.operation as never };
  const snapshot = {
    status: "ready",
    baseline: "a".repeat(40),
    tree: "b".repeat(40),
    capturedAt: "2026-12-18T10:00:00.000Z",
    changedFiles: { files: [], total: 2, truncated: false },
    diff: { text: DIFF, truncated: false },
  };

  it("compares the selected message with one snapshot until Full review is requested", async () => {
    const user = userEvent.setup();
    const read = vi.fn().mockResolvedValue(snapshot);
    const props = bound({ readChangesSinceMessage: read });
    render(<DockReviewTool {...props} requestedCodeReviewFile={since} />);
    expect(await screen.findByText(/Before this message/)).toHaveTextContent("aaaaaaaa");
    expect(screen.getByText(/Snapshot/)).toHaveTextContent("bbbbbbbb");
    expect(screen.getByText(/other people/)).toBeVisible();
    expect(screen.getByRole("region", { name: "Changes since this message" })).toHaveTextContent(
      "const answer = 42;",
    );
    expect(read).toHaveBeenCalledWith(
      {
        checkoutId: ids.checkout,
        threadId: ids.thread,
        turnOperationId: ids.operation,
      },
      expect.any(AbortSignal),
    );
    expect(props.client.executeOperation).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Comment on|Discard|Stage/ })).toBeNull();
    await user.tab();
    expect(screen.getByRole("button", { name: "Full review" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("button", { name: "Refresh review" })).toBeVisible();
    expect(screen.queryByText(/Before this message/)).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("offers Full review when the client cannot compare changes since a message", () => {
    const props = bound();
    render(<DockReviewTool {...props} requestedCodeReviewFile={since} />);
    expect(
      screen.getByText("This version of Octant cannot show changes since a message."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Full review" })).toBeEnabled();
    expect(props.client.executeOperation).not.toHaveBeenCalled();
  });

  it("never substitutes the working tree for a missing checkpoint, lost access or Plan", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce({
        status: "unavailable",
        explanation: "No checkpoint for this message.",
      })
      .mockRejectedValueOnce(new Error("denied"));
    const props = bound({ readChangesSinceMessage: read });
    const { rerender } = render(<DockReviewTool {...props} requestedCodeReviewFile={since} />);
    expect(await screen.findByText(/No checkpoint/)).toBeVisible();
    rerender(
      <DockReviewTool
        {...props}
        requestedCodeReviewFile={{ ...since, checkoutId: ids.otherCheckout as never }}
      />,
    );
    expect(screen.getByText(/different checkout/)).toBeVisible();
    rerender(
      <DockReviewTool
        {...bound({ readChangesSinceMessage: read }, "plan")}
        requestedCodeReviewFile={since}
      />,
    );
    expect(screen.getByText(/Plan/)).toBeVisible();
    expect(read).toHaveBeenCalledOnce();
    rerender(<DockReviewTool {...props} requestedCodeReviewFile={since} />);
    expect(await screen.findByText(/Check your access/)).toBeVisible();
    expect(props.client.executeOperation).not.toHaveBeenCalled();
  });

  it("distinguishes no net changes from a truncated patch when opening the same message again", async () => {
    const empty = {
      ...snapshot,
      changedFiles: { files: [], total: 0, truncated: false },
      diff: { text: "", truncated: false },
    };
    const read = vi
      .fn()
      .mockResolvedValueOnce(empty)
      .mockResolvedValueOnce({
        ...empty,
        diff: { text: "", truncated: true },
      });
    const props = bound({ readChangesSinceMessage: read });
    const { rerender } = render(<DockReviewTool {...props} requestedCodeReviewFile={since} />);
    expect(await screen.findByText("No changes since this message")).toBeVisible();
    rerender(<DockReviewTool {...props} requestedCodeReviewFile={{ ...since }} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Partial comparison");
    expect(screen.queryByText("No changes since this message")).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("drops a late snapshot on rebind and identifies incomplete diffs", async () => {
    const late = Promise.withResolvers<typeof snapshot>();
    const read = vi
      .fn()
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce({
        ...snapshot,
        diff: { text: RUN_DIFF, truncated: true },
      });
    const props = bound({ readChangesSinceMessage: read });
    const { rerender } = render(<DockReviewTool {...props} requestedCodeReviewFile={since} />);
    rerender(
      <DockReviewTool
        {...props}
        view={{
          ...props.view,
          checkout: { ...props.view.checkout, id: ids.otherCheckout as never },
        }}
        requestedCodeReviewFile={since}
      />,
    );
    expect(read.mock.calls[0]?.[1].aborted).toBe(true);
    await act(async () => late.resolve(snapshot));
    expect(
      screen.getByRole("region", { name: "Changes since this message" }),
    ).not.toHaveTextContent("const answer = 42;");
    rerender(<DockReviewTool {...props} requestedCodeReviewFile={since} />);
    expect(await screen.findByText(/partial/i)).toBeVisible();
    expect(screen.getByText(/run.ts/)).toBeVisible();
  });

  it("offers only the chosen file of the working checkout to a phone", async () => {
    const offer = vi.fn();
    const user = userEvent.setup();
    render(
      <PhoneContinuationContext value={offer}>
        <DockReviewTool {...bound()} loadRuntime={runtime().loadRuntime} />
      </PhoneContinuationContext>,
    );
    // Continuing on a phone is a row of the file's own menu, not a bare glyph.
    await user.click(await screen.findByRole("button", { name: "More actions for README.md" }));
    await user.click(await screen.findByRole("menuitem", { name: "Continue on phone" }));
    expect(offer).toHaveBeenCalledWith({
      mode: "code",
      threadId: ids.thread,
      diff: { checkoutId: ids.checkout, path: "README.md" },
    });
  });

  it("carries the selected removed line and the observed checkout revision to a phone", async () => {
    const offer = vi.fn();
    const user = userEvent.setup();
    render(
      <PhoneContinuationContext value={offer}>
        <DockReviewTool {...bound()} loadRuntime={runtime().loadRuntime} />
      </PhoneContinuationContext>,
    );
    await user.click(
      await screen.findByRole("button", { name: "Comment on src/index.ts original line 12" }),
    );
    await user.click(screen.getByRole("button", { name: "More actions for src/index.ts" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Continue on phone · original line 12" }),
    );
    expect(offer).toHaveBeenCalledWith({
      mode: "code",
      threadId: ids.thread,
      diff: {
        checkoutId: ids.checkout,
        path: "src/index.ts",
        line: { side: "original", number: 12, stateToken: "b".repeat(64) },
      },
    });
  });

  it("shows changed files, line counts, and the selected-file comparison", async () => {
    const fixture = runtime();
    render(<DockReviewTool {...bound()} loadRuntime={fixture.loadRuntime} />);

    expect(screen.getByText("Loading diff")).toBeVisible();
    await chooseSideBySide();
    const files = await screen.findByRole("navigation", { name: "Changed files" });
    expect(
      within(files)
        .getAllByRole("button")
        .map((entry) => entry.textContent),
    ).toEqual(["changed: src/index.ts+1−1M", "new: README.md+1A"]);
    expect(screen.getByRole("heading", { name: "Local changes" })).toBeVisible();
    await waitFor(() =>
      expect(fixture.options?.original).toBe("const answer = 41;\nexport { answer };"),
    );
    expect(screen.queryByRole("heading", { name: "Loading review" })).not.toBeInTheDocument();
  });

  it("opens the side-by-side editor and returns to the stacked list", async () => {
    const user = userEvent.setup();
    const fixture = runtime();
    render(<DockReviewTool {...bound()} loadRuntime={fixture.loadRuntime} />);
    await chooseSideBySide();
    await screen.findByRole("navigation", { name: "Changed files" });
    await waitFor(() => expect(fixture.options?.renderSideBySide).toBe(true));
    await chooseReviewView("Unified");
    expect(screen.getByRole("navigation", { name: "Changed files" })).toBeInTheDocument();
  });

  it("puts the diff controls in one toolbar row and the counts in one status row", async () => {
    render(<DockReviewTool {...bound()} loadRuntime={runtime().loadRuntime} />);
    expect(await screen.findByRole("button", { name: "More review actions" })).toBeVisible();
    // Layout and whitespace are reached from the menu, not drawn on the bar.
    for (const name of ["Unified", "Side by side", "Ignore whitespace"])
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh review" })).toBeVisible();
    expect(await screen.findByText(/^2 files$/)).toHaveTextContent("2 files changed");
    expect(screen.getByRole("button", { name: /Checkout changes only/ })).toBeInTheDocument();
  });

  it("states checks and findings as quiet status, with no empty-state paragraphs", async () => {
    render(<DockReviewTool {...bound()} loadRuntime={runtime().loadRuntime} />);
    expect(await screen.findByText("No open findings")).toBeVisible();
    expect(screen.getByText("No tests run")).toBeVisible();
    for (const text of [/No local findings/, /No recorded test result/, /GitHub review mutation/])
      expect(screen.queryByText(text)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refresh findings and checks" })).toBeNull();
  });

  it("names the checks and findings in words, with the same words on their tooltips", async () => {
    render(<DockReviewTool {...bound()} loadRuntime={runtime().loadRuntime} />);
    const findings = (await screen.findByText("No open findings")).closest(".review-status-chip");
    expect(findings).toHaveAttribute("title", "No open findings");
    expect(screen.getByText("No tests run").closest(".review-status-chip")).toHaveAttribute(
      "title",
      expect.stringContaining("No tests run"),
    );
    expect(screen.getByText("No open findings")).toHaveClass("review-status-chip__words");
  });

  it("takes the diff to a file chosen in the changed-files list", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    render(<DockReviewTool {...bound()} loadRuntime={runtime().loadRuntime} />);
    const files = await screen.findByRole("navigation", { name: "Changed files" });
    await userEvent.setup().click(within(files).getByRole("button", { name: /README\.md/ }));
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
  });

  it("shows a compact clean state when the checkout and run have nothing to compare", async () => {
    render(
      <DockReviewTool
        {...bound({
          executeOperation: vi.fn(async (command) =>
            command.kind === "observe-git"
              ? cleanObservation(command.operationId)
              : failed(command),
          ),
        })}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Checkout is clean" })).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "Changed files" })).not.toBeInTheDocument();
  });

  it("never substitutes a run diff when the working tree file from the phone is gone", async () => {
    render(
      <DockReviewTool
        {...bound({
          executeOperation: vi.fn(async (command) => {
            if (command.kind === "observe-git") return cleanObservation(command.operationId);
            if (command.kind === "review-run") return runReviewed(command.operationId);
            return failed(command);
          }),
        })}
        requestedCodeReviewFile={{ checkoutId: ids.checkout as never, path: "src/index.ts" }}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Checkout is clean" })).toBeVisible();
    expect(screen.getByRole("note")).toHaveTextContent("src/index.ts");
    expect(screen.queryByRole("region", { name: "Line notes" })).toBeNull();
  });

  it("reviews a finished run against its base when the worktree checkout is clean", async () => {
    render(
      <DockReviewTool
        {...bound({
          executeOperation: vi.fn(async (command) => {
            if (command.kind === "observe-git") return cleanObservation(command.operationId);
            if (command.kind === "review-run") return runReviewed(command.operationId);
            return failed(command);
          }),
          operationContent: vi.fn(async () => new TextEncoder().encode(RUN_DIFF)),
        })}
        loadRuntime={runtime().loadRuntime}
      />,
    );
    expect(
      await screen.findByRole("heading", { name: "Changes vs origin/development" }),
    ).toBeVisible();
    await chooseSideBySide();
    expect(await screen.findByRole("button", { name: /src\/run\.ts/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Discard changes" })).not.toBeInTheDocument();
  });

  it("marks truncated checkout evidence as incomplete", async () => {
    render(
      <DockReviewTool
        {...bound({
          executeOperation: vi.fn(async (command) =>
            command.kind === "observe-git"
              ? dirtyObservation(command.operationId, true)
              : failed(command),
          ),
        })}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This diff is truncated and is not complete",
    );
  });

  it("states when Git status is unavailable", async () => {
    render(
      <DockReviewTool
        {...bound({
          executeOperation: vi.fn(async () => {
            throw new Error("offline");
          }),
        })}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Git status is unavailable");
  });

  it("clears the previous thread's files before the next checkout loads", async () => {
    const first = bound();
    const { rerender } = render(<DockReviewTool {...first} loadRuntime={runtime().loadRuntime} />);
    await chooseSideBySide();
    expect(await screen.findByRole("button", { name: /src\/index\.ts/ })).toBeVisible();

    let resolveNext: (value: CodeOperationResult) => void = () => undefined;
    const secondClient = {
      ...first.client,
      executeOperation: vi.fn(
        async () =>
          new Promise<CodeOperationResult>((resolve) => {
            resolveNext = resolve;
          }),
      ),
    };
    rerender(
      <DockReviewTool
        {...first}
        checkoutId={ids.otherCheckout as never}
        {...review(ids.otherThread, secondClient as never)}
        loadRuntime={runtime().loadRuntime}
        threadId={ids.otherThread as never}
      />,
    );
    expect(screen.queryByRole("button", { name: /src\/index\.ts/ })).not.toBeInTheDocument();
    expect(screen.getByText("Loading diff")).toBeVisible();
    resolveNext(dirtyObservation(ids.operation));
    await chooseSideBySide();
    expect(await screen.findByRole("navigation", { name: "Changed files" })).toBeVisible();
  });

  it("keeps discard behind the same approval a destructive Git effect needs", async () => {
    const user = userEvent.setup();
    const executeOperation = vi.fn(async (command) => {
      if (command.kind === "observe-git") return dirtyObservation(command.operationId);
      if (command.kind === "discard-git-changes") {
        return {
          kind: "git-mutation-state",
          operationId: command.operationId,
          gitOperationId: command.gitOperationId,
          mutation: "discard",
          state: "completed",
        } as never;
      }
      return failed(command);
    });
    const requestApproval = vi.fn(async () => "40000000-0000-4000-8000-000000000009");
    render(
      <DockReviewTool
        {...bound({ executeOperation: executeOperation as never }, "approval-gated")}
        hostBridge={{ requestCodeOperationApproval: requestApproval } as never}
        loadRuntime={runtime().loadRuntime}
      />,
    );

    await chooseSideBySide();
    await user.click(await screen.findByRole("button", { name: "Discard changes" }));
    expect(executeOperation).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "discard-git-changes" }),
    );
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(requestApproval).toHaveBeenCalled();
    expect(executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "discard-git-changes", paths: ["src/index.ts"] }),
    );
  });

  it("offers no discard in Plan mode", async () => {
    render(<DockReviewTool {...bound({}, "plan")} loadRuntime={runtime().loadRuntime} />);
    await chooseSideBySide();
    expect(await screen.findByRole("navigation", { name: "Changed files" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Discard changes" })).not.toBeInTheDocument();
  });

  it("marks the open comparison stale when the checkout moves and refreshes on request", async () => {
    const user = userEvent.setup();
    const watch = vi.fn(async function* () {
      yield { paths: ["src/index.ts"], truncated: false };
    });
    const executeOperation = vi.fn(async (command) =>
      command.kind === "observe-git" ? dirtyObservation(command.operationId) : failed(command),
    );
    render(
      <DockReviewTool
        {...bound({ executeOperation })}
        loadRuntime={runtime().loadRuntime}
        watchClient={{ watch: watch as never }}
      />,
    );
    await chooseSideBySide();
    expect(await screen.findByRole("navigation", { name: "Changed files" })).toBeVisible();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Git state changed; refresh the diff.",
    );
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(
      executeOperation.mock.calls.filter((call) => call[0].kind === "observe-git").length,
    ).toBe(2);
  });

  it("does not keep a previous thread's Review when this thread is still loading", () => {
    render(<DockReviewTool {...review(ids.otherThread)} threadId={ids.thread as never} />);
    expect(screen.getByRole("heading", { name: "Loading review" })).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "Changed files" })).not.toBeInTheDocument();
  });
});

const ids = {
  checkout: "20000000-0000-4000-8000-000000000001",
  content: "20000000-0000-4000-8000-000000000002",
  git: "20000000-0000-4000-8000-000000000003",
  operation: "20000000-0000-4000-8000-000000000004",
  otherCheckout: "20000000-0000-4000-8000-000000000006",
  otherThread: "20000000-0000-4000-8000-000000000007",
  thread: "20000000-0000-4000-8000-000000000005",
} as const;

function bound(
  client: Partial<CheckoutThreadClient> = {},
  executionPolicy: "plan" | "approval-gated" | "full-access" = "full-access",
): {
  readonly client: CheckoutThreadClient;
  readonly view: CheckoutThreadView;
  readonly threadId: never;
  readonly checkoutId: never;
} {
  return {
    ...review(ids.thread, client, executionPolicy),
    threadId: ids.thread as never,
    checkoutId: ids.checkout as never,
  };
}

function review(
  threadId: string,
  client: Partial<CheckoutThreadClient> = {},
  executionPolicy: "plan" | "approval-gated" | "full-access" = "full-access",
): { readonly client: CheckoutThreadClient; readonly view: CheckoutThreadView } {
  const executeOperation =
    client.executeOperation ??
    vi.fn(async (command) =>
      command.kind === "observe-git" ? dirtyObservation(command.operationId) : failed(command),
    );
  return {
    view: {
      checkout: { id: threadId === ids.thread ? ids.checkout : ids.otherCheckout },
      thread: {
        id: threadId,
        executionPolicy,
        checkoutId: threadId === ids.thread ? ids.checkout : ids.otherCheckout,
      },
    },
    client: {
      operationContent: vi.fn(async () => new TextEncoder().encode(DIFF)),
      executeOperation,
      ...client,
    },
  } as never;
}

function dirtyObservation(operationId: string, truncated = false): GitObservation {
  return {
    kind: "git-observed",
    operationId,
    gitOperationId: ids.git,
    head: { kind: "branch", name: "feature/editor", oid: "a".repeat(40) },
    stateToken: "b".repeat(64),
    status: [
      { path: "src/index.ts", index: " ", worktree: "M" },
      { path: "README.md", index: "?", worktree: "?" },
    ],
    changedPaths: ["src/index.ts", "README.md"],
    diff: {
      contentId: ids.content,
      digest: "c".repeat(64),
      byteLength: 2_048,
      ...(truncated ? { truncated: true } : {}),
    },
    remotes: [],
    upstream: null,
    worktrees: [],
  } as unknown as GitObservation;
}

function cleanObservation(operationId: string): GitObservation {
  return {
    ...dirtyObservation(operationId),
    status: [],
    changedPaths: [],
  };
}

function runReviewed(operationId: string): RunReviewed {
  return {
    kind: "run-reviewed",
    operationId,
    gitOperationId: ids.git,
    outcome: {
      branch: "feature/editor",
      baseRef: "origin/development",
      head: "a".repeat(40),
      ahead: 2,
      behind: 0,
      changedPaths: ["src/run.ts"],
      diff: {
        contentId: ids.content,
        digest: "c".repeat(64),
        byteLength: 64,
      },
      uncommittedPaths: [],
      mergeability: "clean",
    },
  } as unknown as RunReviewed;
}

function failed(command: { readonly operationId: string }): CodeOperationResult {
  return {
    kind: "operation-failed",
    operationId: command.operationId,
    failure: { category: "unavailable", message: "unavailable" },
  } as CodeOperationResult;
}

function runtime() {
  let options: Parameters<MonacoDiffRuntime["mountDiff"]>[1] | undefined;
  let session: ReturnType<MonacoDiffRuntime["mountDiff"]> | undefined;
  const loadRuntime = vi.fn(async (): Promise<MonacoDiffRuntime> => ({
    mountDiff: (_element, value) => {
      options = value;
      session = {
        dispose: vi.fn(),
        setRenderSideBySide: vi.fn(),
        setTypography: vi.fn(),
        setValues: vi.fn(),
      };
      return session;
    },
  }));
  return {
    loadRuntime,
    get options() {
      return options;
    },
    get session() {
      return session;
    },
  };
}

type GitObservation = Extract<CodeOperationResult, { readonly kind: "git-observed" }>;
type RunReviewed = Extract<CodeOperationResult, { readonly kind: "run-reviewed" }>;

it("maps a selected side-by-side hunk row to its original source coordinate", async () => {
  const f = runtime();
  const props = bound();
  render(<DockReviewTool {...props} loadRuntime={f.loadRuntime} />);
  await chooseSideBySide();
  await waitFor(() => expect(f.options?.onSelectLine).toBeDefined());
  await act(async () => f.options?.onSelectLine?.({ side: "original", line: 1 }));
  await waitFor(() =>
    expect(props.client.executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "prepare-review-target",
        path: "src/index.ts",
        side: "original",
        line: 12,
      }),
      expect.any(AbortSignal),
    ),
  );
});

it("refuses receipt navigation whose recorded checkout is no longer current", () => {
  const props = bound();
  render(
    <DockReviewTool
      {...props}
      requestedCodeReviewFile={{
        checkoutId: ids.otherCheckout as never,
        path: "src/index.ts",
        receiptOperationId: ids.operation as never,
      }}
    />,
  );
  expect(screen.getByText(/belongs to an earlier checkout/)).toBeVisible();
  expect(props.client.executeOperation).not.toHaveBeenCalled();
});

it("sends notes on two changed lines as one follow-up message naming both anchors", async () => {
  const user = userEvent.setup();
  const onSendLineNotes = vi.fn(async (_message: string) => ({ status: "sent" as const }));
  render(
    <DockReviewTool
      {...bound()}
      requestedCodeReviewFile={{
        checkoutId: ids.checkout as never,
        path: "src/index.ts",
        receiptOperationId: ids.operation as never,
      }}
      onSendLineNotes={onSendLineNotes}
    />,
  );

  await user.click(
    await screen.findByRole("button", { name: "Comment on src/index.ts modified line 12" }),
  );
  const notes = screen.getByRole("region", { name: "Line notes" });
  await user.type(within(notes).getByLabelText("Note"), "Why 42?");
  await user.click(within(notes).getByRole("button", { name: "Add note" }));
  await user.click(screen.getByRole("button", { name: "Comment on README.md modified line 1" }));
  await user.type(within(notes).getByLabelText("Note"), "Say what Octant is.");
  await user.click(within(notes).getByRole("button", { name: "Add note" }));
  await user.click(within(notes).getByRole("button", { name: "Send 2 notes" }));

  expect(onSendLineNotes).toHaveBeenCalledTimes(1);
  const message = onSendLineNotes.mock.calls[0]?.[0] ?? "";
  expect(message).toContain("1. src/index.ts, new line 12\n   > const answer = 42;\n   Why 42?");
  expect(message).toContain("2. README.md, new line 1\n   > Octant\n   Say what Octant is.");
  await waitFor(() =>
    expect(within(notes).queryByRole("button", { name: /^Send/ })).not.toBeInTheDocument(),
  );
});

it("holds Send while a pending note is being edited, then sends the saved edit", async () => {
  const user = userEvent.setup();
  const onSendLineNotes = vi.fn(async (_message: string) => ({ status: "sent" as const }));
  render(
    <DockReviewTool
      {...bound()}
      requestedCodeReviewFile={{
        checkoutId: ids.checkout as never,
        path: "src/index.ts",
        receiptOperationId: ids.operation as never,
      }}
      onSendLineNotes={onSendLineNotes}
    />,
  );

  await user.click(
    await screen.findByRole("button", { name: "Comment on src/index.ts modified line 12" }),
  );
  const notes = screen.getByRole("region", { name: "Line notes" });
  await user.type(within(notes).getByLabelText("Note"), "Old text");
  await user.click(within(notes).getByRole("button", { name: "Add note" }));
  await user.click(
    within(notes).getByRole("button", { name: "Edit note on src/index.ts, new line 12" }),
  );
  await user.clear(within(notes).getByLabelText("Note"));
  await user.type(within(notes).getByLabelText("Note"), "New text");

  expect(within(notes).getByRole("button", { name: "Send 1 note" })).toBeDisabled();
  expect(within(notes).getByText(/Save or cancel the note you are editing/)).toBeVisible();

  await user.click(within(notes).getByRole("button", { name: "Save note" }));
  await user.click(within(notes).getByRole("button", { name: "Send 1 note" }));
  expect(onSendLineNotes).toHaveBeenCalledTimes(1);
  expect(onSendLineNotes.mock.calls[0]?.[0]).toContain("New text");
  expect(onSendLineNotes.mock.calls[0]?.[0]).not.toContain("Old text");
});

it("defaults a plain-folder primary checkout prop to its first linked Git checkout", async () => {
  const props = bound();
  const plainView = {
    ...props.view,
    checkout: {
      ...props.view.checkout,
      kind: "plain-folder" as const,
      head: { kind: "none" as const },
    },
    thread: {
      ...props.view.thread,
      linkedCheckouts: [
        {
          checkoutId: ids.otherCheckout as never,
          repositoryId: ids.otherCheckout as never,
          label: "api",
        },
      ],
    },
  };
  render(<DockReviewTool {...props} checkoutId={plainView.checkout.id} view={plainView} />);
  await waitFor(() =>
    expect(props.client.executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "observe-git",
        checkoutId: ids.otherCheckout,
      }),
    ),
  );
});
