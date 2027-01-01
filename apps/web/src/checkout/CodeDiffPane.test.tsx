import { createWorkspaceViewStore, WorkspaceViewStateContext } from "../shell/workspaceViewState";
import { checkoutUnreadableReason } from "./checkoutUnreadableReason";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { CodeOperationResult } from "@octant/contracts/code-operations";
import {
  decodeCheckoutTurnReviewCapture,
  decodeThreadId,
  decodeCodeOperationId,
} from "@octant/contracts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MonacoDiffRuntime } from "./MonacoEditorAdapter";
import { CodeDiffPane, type CodeDiffProjection } from "./CodeDiffPane";
import { DiffDisplayMaskContext } from "./diffDisplayMask";
import { SidePanelPanes } from "../shell/SidePanelPanes";
import { chooseReviewView, reviewMenuRows, reviewViewIsOn } from "./reviewMenuTestHelpers";

// Keep the changed lines in plain text. Monaco's theme service reads matchMedia
// from a timer after render, which jsdom doesn't provide.
vi.mock("./monacoRuntime", () => ({ colorizeCode: async () => undefined }));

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

/** The side-by-side layout is where the file list and the editor live. */
async function chooseSideBySide() {
  await chooseReviewView("Side by side");
}

describe("CodeDiffPane", () => {
  it("toggles display masking in both layouts without rereading evidence or changing review anchors", async () => {
    const path = "config/owner/.env";
    const patch = [
      `diff --git a/${path} b/${path}`,
      "@@ -1,3 +1,3 @@",
      " -----BEGIN PRIVATE KEY-----",
      "-private-old",
      "+private-new",
      " -----END PRIVATE KEY-----",
      "@@ -12 +12 @@",
      "-café old@example.test",
      "+café new@example.test",
      "",
    ].join("\n");
    const bytes = new TextEncoder().encode(patch);
    const originalBytes = bytes.slice();
    const code = client({ bytes });
    const fixture = runtime();
    const select = vi.fn();
    const diff = available();
    const preview = (enabled: boolean) => (
      <DiffDisplayMaskContext value={{ enabled, identities: ["owner"] }}>
        <CodeDiffPane
          client={code}
          diff={diff}
          loadRuntime={fixture.loadRuntime}
          onSelectReviewLine={select}
        />
      </DiffDisplayMaskContext>
    );
    const { container, rerender } = render(preview(false));
    expect(await screen.findByRole("table", { name: `Diff for ${path}` })).toHaveTextContent(
      "private-new",
    );
    rerender(preview(true));
    expect(screen.getByRole("table", { name: "Diff for config/••••/.env" })).toHaveTextContent(
      "café ••••",
    );
    expect(container.innerHTML).not.toMatch(/owner|private-|PRIVATE KEY|example\.test/);
    await chooseSideBySide();
    expect(screen.getByRole("region", { name: "Diff for config/••••/.env" })).toBeVisible();
    expect(container.innerHTML).not.toMatch(/owner|private-|PRIVATE KEY|example\.test/);
    await waitFor(() => expect(fixture.options?.original).toBe("••••\n••••\n••••\n\ncafé ••••"));
    expect(fixture.options?.modified).toBe("••••\n••••\n••••\n\ncafé ••••");
    fixture.options?.onSelectLine?.({ side: "original", line: 5 });
    expect(select).toHaveBeenCalledWith(
      { path, side: "original", line: 12, reviewOperationId: ids.operation },
      "café old@example.test",
    );
    rerender(preview(false));
    await waitFor(() => expect(fixture.options?.modified).toContain("private-new"));
    expect(fixture.options?.original).toContain("private-old");
    expect(screen.getByRole("heading", { name: path })).toHaveAttribute("title", path);
    expect(code.operationContent).toHaveBeenCalledOnce();
    expect(code.executeOperation).not.toHaveBeenCalled();
    expect(bytes).toEqual(originalBytes);
  });

  it("toggles a file's modified gutter and legend using the shown comparison", async () => {
    const bytes = new TextEncoder().encode(
      DIFF.replace(
        "diff --git a/src/index.ts b/src/index.ts",
        "diff --git a/src/index.ts b/src/index.ts\nindex abc1234..def5678 100644",
      ),
    );
    const code = client({ bytes });
    const read = vi.fn<NonNullable<CheckoutThreadClient["readLineAttribution"]>>(async () => ({
      status: "attributed",
      ranges: [{ startLine: 12, endLine: 13, origin: { kind: "not-recorded" } }],
      turns: [],
    }));
    code.readLineAttribution = read;
    const fixture = runtime();
    render(<CodeDiffPane client={code} diff={available()} loadRuntime={fixture.loadRuntime} />);
    const file = within(await screen.findByRole("region", { name: "src/index.ts" }));
    const toggle = file.getByRole("button", { name: "Attribute lines" });
    await userEvent.setup().click(toggle);
    expect(await file.findByText("Not yet recorded")).toBeVisible();
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "src/index.ts",
        expectedBlob: "def5678",
        startLine: 12,
        endLine: 13,
      }),
      expect.any(AbortSignal),
    );
    expect(file.getAllByTitle("Not yet recorded")).toHaveLength(2);
    await userEvent.setup().click(toggle);
    expect(file.queryByText("Not yet recorded")).toBeNull();
    expect(file.queryByTitle("Not yet recorded")).toBeNull();

    await chooseSideBySide();
    // Each side is numbered as in the file, not from the top of what is shown.
    await waitFor(() =>
      expect(fixture.session?.setLineNumbers).toHaveBeenLastCalledWith(
        expect.objectContaining({ modified: [12, 13] }),
      ),
    );
    // The header shows Attribute lines itself, so no menu opens on nothing.
    expect(screen.queryByRole("button", { name: /^More actions for / })).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Attribute lines" }));
    await waitFor(() =>
      expect(fixture.session?.setLineAttribution).toHaveBeenLastCalledWith([
        expect.objectContaining({ line: 1, label: "Not yet recorded" }),
        expect.objectContaining({ line: 2, label: "Not yet recorded" }),
      ]),
    );
  });

  it("offers supplementary reads only for the current checkout and keeps its Git comparison", async () => {
    const code = client();
    const read = vi.fn<NonNullable<CheckoutThreadClient["readProviderFileReview"]>>(async (input) =>
      input.kind === "availability"
        ? { status: "available" }
        : {
            status: "ready",
            file: {
              path: input.path,
              checkpoint: "",
              scopes: [{ id: "manual:0", label: "Manual edit 1", source: "manual-edit" }],
              comparison: {
                scopeId: "manual:0",
                change: "modified",
                before: "before",
                after: "after",
              },
              anchors: [{ side: "after", line: 1 }],
            },
          },
    );
    code.readProviderFileReview = read;
    const fixture = runtime();
    render(<CodeDiffPane client={code} diff={available()} loadRuntime={fixture.loadRuntime} />);
    const file = await screen.findByRole("region", { name: "src/index.ts" });
    const open = await within(file).findByRole("button", { name: "Provider checkpoint" });
    expect(read).toHaveBeenCalledTimes(1);
    await userEvent.setup().click(open);
    expect(
      await screen.findByRole("region", { name: "Provider checkpoint for src/index.ts" }),
    ).toBeVisible();
    expect(await screen.findByRole("combobox", { name: "Provider edit scope" })).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Provider checkpoint · src/index.ts" }),
    ).toHaveFocus();
    expect(screen.getByRole("region", { name: "README.md" })).toBeVisible();
    await waitFor(() =>
      expect(fixture.options?.modelUriBase).toBe(
        `octant-code://${ids.checkout}/provider-review/${ids.thread}/src%2Findex.ts/${encodeURIComponent("manual:0")}`,
      ),
    );
    expect(code.executeOperation).not.toHaveBeenCalled();
    expect(read).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ kind: "file", path: "src/index.ts" }),
      expect.any(AbortSignal),
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Close checkpoint" }));
    expect(open).toHaveFocus();
  });

  it.each(["approve", "revert", "unavailable", "saved"] as const)(
    "requires a visible provider comparison for a review action (%s)",
    async (decision) => {
      const code = client();
      const user = userEvent.setup();
      const onRefresh = vi.fn();
      const revision = "f".repeat(64);
      const scopeId = decision === "saved" ? "checkout:1" : "native-turn:1";
      const decide = vi.fn<NonNullable<CheckoutThreadClient["decideProviderFileReview"]>>(
        async () => ({
          status: "applied",
        }),
      );
      code.decideProviderFileReview = decide;
      code.readProviderFileReview = async (input) =>
        input.kind === "availability"
          ? { status: "available" }
          : {
              status: "ready",
              revision,
              file: {
                path: input.path,
                checkpoint: "before",
                anchors: [],
                scopes: [
                  {
                    id: scopeId,
                    label: "Provider turn 1",
                    source: decision === "saved" ? "checkout-turn" : "provider-turn",
                  },
                ],
                comparison: { scopeId, change: "modified", before: "before", after: "after" },
              },
            };
      const loadRuntime =
        decision === "unavailable"
          ? async () => {
              throw new Error("Editor unavailable");
            }
          : runtime().loadRuntime;
      render(
        <CodeDiffPane
          client={code}
          diff={available()}
          executionPolicy="approval-gated"
          onRefresh={onRefresh}
          loadRuntime={loadRuntime}
        />,
      );
      const file = within(await screen.findByRole("region", { name: "src/index.ts" }));
      await user.click(await file.findByRole("button", { name: "Provider checkpoint" }));
      if (decision === "unavailable") {
        const checkpoint = within(
          await screen.findByRole("region", { name: "Provider checkpoint for src/index.ts" }),
        );
        expect(await checkpoint.findByRole("alert")).toHaveTextContent("Couldn't load the editor");
        expect(checkpoint.queryByRole("button", { name: /Approve edit|Revert edit/ })).toBeNull();
        expect(decide).not.toHaveBeenCalled();
        return;
      }
      const action = await screen.findByRole("button", {
        name:
          decision === "saved"
            ? "Mark reviewed"
            : decision === "approve"
              ? "Approve edit"
              : "Revert edit",
      });
      await user.click(action);
      if (decision === "revert") {
        expect(decide).not.toHaveBeenCalled();
        await user.click(await screen.findByRole("button", { name: "Cancel" }));
        await waitFor(() => expect(action).toHaveFocus());
        expect(decide).not.toHaveBeenCalled();
        await user.click(action);
        await user.click(await screen.findByRole("button", { name: "Revert edit" }));
      }
      await waitFor(() => expect(decide).toHaveBeenCalledOnce());
      expect(decide).toHaveBeenCalledWith(
        {
          kind: "decide",
          threadId: ids.thread,
          checkoutId: ids.checkout,
          path: "src/index.ts",
          scopeId,
          revision,
          decision: decision === "saved" ? "approve" : decision,
        },
        expect.any(AbortSignal),
      );
      if (decision === "saved")
        expect(await screen.findByText("Marked reviewed in Octant.")).toBeVisible();
      expect(code.executeOperation).not.toHaveBeenCalled();
      expect(onRefresh).toHaveBeenCalledTimes(decision === "revert" ? 1 : 0);
    },
  );

  it("cancels a supplementary read when its selected comparison changes and withholds the late answer", async () => {
    const code = client();
    let answer:
      | ((
          value: Awaited<ReturnType<NonNullable<CheckoutThreadClient["readProviderFileReview"]>>>,
        ) => void)
      | undefined;
    let signal: AbortSignal | undefined;
    code.readProviderFileReview = vi.fn<
      NonNullable<CheckoutThreadClient["readProviderFileReview"]>
    >(async (input, readSignal) => {
      if (input.kind === "availability") return { status: "available" };
      signal = readSignal;
      return new Promise((resolve) => {
        answer = resolve;
      });
    });
    const fixture = runtime();
    const mounted = render(
      <CodeDiffPane client={code} diff={available()} loadRuntime={fixture.loadRuntime} />,
    );
    const file = await screen.findByRole("region", { name: "src/index.ts" });
    await userEvent
      .setup()
      .click(await within(file).findByRole("button", { name: "Provider checkpoint" }));
    expect(await screen.findByText("Reading provider checkpoint")).toBeVisible();
    mounted.rerender(
      <CodeDiffPane
        client={code}
        diff={{ state: "loading", message: "Refresh" } as never}
        loadRuntime={fixture.loadRuntime}
      />,
    );
    expect(signal?.aborted).toBe(true);
    answer?.({
      status: "ready",
      file: { path: "src/index.ts", checkpoint: "late private content", scopes: [], anchors: [] },
    });
    expect(screen.queryByText("late private content")).not.toBeInTheDocument();
  });

  it("restores the selected review file from the same captured diff without performing a Git effect", async () => {
    const namespace = `review-view-${crypto.randomUUID()}`;
    const store = createWorkspaceViewStore(namespace);
    const code = client();
    const first = render(
      <WorkspaceViewStateContext.Provider value={store}>
        <CodeDiffPane client={code} diff={available()} loadRuntime={runtime().loadRuntime} />
      </WorkspaceViewStateContext.Provider>,
    );
    await chooseSideBySide();
    await userEvent.setup().click(await screen.findByRole("button", { name: /README.md/ }));
    first.unmount();
    store.flush();
    const restored = createWorkspaceViewStore(namespace);
    render(
      <WorkspaceViewStateContext.Provider value={restored}>
        <CodeDiffPane client={code} diff={available()} loadRuntime={runtime().loadRuntime} />
      </WorkspaceViewStateContext.Provider>,
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /README.md/ }).getAttribute("aria-current")).toBe(
        "true",
      ),
    );
    expect(code.executeOperation).not.toHaveBeenCalled();
  });

  beforeEach(() => {
    sessionStorage.clear();
  });

  it("shows one state with the host's reason and Try again when the changes cannot be read", async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();
    render(
      <CodeDiffPane
        client={client()}
        diff={{ state: "unavailable", message: "The checkout folder is missing." }}
        loadRuntime={runtime().loadRuntime}
        onRefresh={onRefresh}
      />,
    );
    const state = screen.getByRole("alert");
    expect(state).toHaveTextContent("This checkout can't be read");
    expect(state).toHaveTextContent("The checkout folder is missing.");
    // The one state is the whole pane: no file list and no second notice.
    expect(screen.queryByRole("navigation", { name: "Changed files" })).toBeNull();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    await user.click(within(state).getByRole("button", { name: "Try again" }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("says a folder that cannot be opened in the person's words, not the host's about its authority", () => {
    render(
      <CodeDiffPane
        client={client()}
        diff={{ state: "unavailable", message: "Code checkout authority is unavailable." }}
        loadRuntime={runtime().loadRuntime}
        onRefresh={vi.fn()}
      />,
    );
    const state = screen.getByRole("alert");
    // Files gets "Code file authority is unavailable." for the same folder:
    // both panes give the one reason.
    expect(state).toHaveTextContent(
      checkoutUnreadableReason("Code file authority is unavailable."),
    );
    expect(state).toHaveTextContent(
      "The thread's folder can't be opened. It may have been moved, renamed or deleted, or this window no longer has access to it.",
    );
    expect(state).not.toHaveTextContent("authority");
  });

  it("stacks every changed file with its numbered lines by default", async () => {
    render(
      <CodeDiffPane client={client()} diff={available()} loadRuntime={runtime().loadRuntime} />,
    );

    const index = await screen.findByRole("region", { name: "src/index.ts" });
    expect(
      within(index)
        .getAllByRole("row")
        .map((row) => row.textContent),
    ).toEqual([
      "11 unchanged lines",
      "12−const answer = 41;",
      "12+const answer = 42;",
      "1313 export { answer };",
    ]);
    expect(screen.getByRole("region", { name: "README.md" })).toBeVisible();
    expect(screen.getByRole("navigation", { name: "Changed files" })).toBeInTheDocument();
  });

  it("draws a changed file's path as one left-to-right run, so a dot-folder keeps its leading dot", () => {
    // The row cuts a long path from its start by running right to left; the
    // path itself must not, or ".config/x" draws as "config/x.".
    const css = readFileSync(resolve(import.meta.dirname, "../styles/code.css"), "utf8");
    const run = css.slice(css.indexOf("\n.code-diff-pane__file-run {"));
    const body = run.slice(0, run.indexOf("}"));
    expect(body).toMatch(/direction:\s*ltr/);
    expect(body).toMatch(/unicode-bidi:\s*isolate/);
  });

  it("leaves the folder out of a path when only a sliver of it would fit beside the name", () => {
    // The folder asks for a few letters' room and wraps without it. Reversed
    // and packed at the end, the wrapped lines leave the name on the one line
    // that shows. Shrunk to nothing instead, its "…" was cut in half.
    const css = readFileSync(resolve(import.meta.dirname, "../styles/code.css"), "utf8");
    const rule = (selector: string) => {
      const from = css.indexOf(`\n${selector} {`);
      return css.slice(from, css.indexOf("}", from));
    };
    const path = rule(".code-diff-pane__file-path");
    expect(path).toMatch(/height:\s*1lh/);
    expect(path).toMatch(/overflow:\s*hidden/);
    expect(path).toMatch(/flex-wrap:\s*wrap-reverse/);
    expect(path).toMatch(/align-content:\s*flex-end/);
    const folder = rule(".code-diff-pane__file-folder");
    expect(folder).toMatch(/flex:\s*1 1 5ch/);
    expect(folder).toMatch(/max-width:\s*max-content/);
  });

  it("keeps the selected captured path and editor identity across reordered versions, and explicitly refuses to retarget a missing path", async () => {
    const code = client();
    const fixture = runtime();
    const selected = vi.fn();
    const turn = (text: string, version: number, paths: string[]): CodeDiffProjection => {
      const capture = decodeCheckoutTurnReviewCapture({
        checkoutId: ids.checkout,
        cursor: version * 10,
        version,
        baseline: "a".repeat(40),
        tree: "b".repeat(40),
        diff: {
          contentId: ids.content,
          digest: "c".repeat(64),
          byteLength: new TextEncoder().encode(text).byteLength,
        },
        changedFiles: {
          files: paths.map((path) => ({ path, insertions: 1, deletions: 1 })),
          total: paths.length,
          truncated: false,
        },
        capturedAt: "2026-11-03T00:00:00.000Z",
        final: false,
      });
      return {
        state: "turn",
        checkoutId: capture.checkoutId,
        threadId: decodeThreadId(ids.thread),
        operationId: decodeCodeOperationId(ids.operation),
        capture,
        text,
      };
    };
    const readmeAt = DIFF.indexOf("diff --git a/README.md");
    const index = DIFF.slice(0, readmeAt);
    const readme = DIFF.slice(readmeAt);
    const mounted = render(
      <CodeDiffPane
        client={code}
        diff={turn(DIFF, 1, ["src/index.ts", "README.md"])}
        loadRuntime={fixture.loadRuntime}
        onSelectReviewLine={selected}
      />,
    );
    await chooseSideBySide();
    await userEvent.setup().click(screen.getByRole("button", { name: "new:README.md+1" }));
    await waitFor(() => expect(fixture.options?.modelUriBase).toContain("README.md"));
    const loads = fixture.loadRuntime.mock.calls.length;
    mounted.rerender(
      <CodeDiffPane
        client={code}
        diff={turn(readme + index, 2, ["README.md", "src/index.ts"])}
        loadRuntime={fixture.loadRuntime}
        onSelectReviewLine={selected}
        ignoreWhitespace={{ value: true, onChange: vi.fn() }}
      />,
    );
    expect(screen.getByRole("button", { name: "new:README.md+1" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(fixture.loadRuntime).toHaveBeenCalledTimes(loads);
    expect(fixture.session?.setIgnoreTrimWhitespace).toHaveBeenCalledWith(true);
    mounted.rerender(
      <CodeDiffPane
        client={code}
        diff={turn(index, 3, ["src/index.ts"])}
        loadRuntime={fixture.loadRuntime}
        onSelectReviewLine={selected}
      />,
    );
    expect(screen.getByText(/previously selected file is absent/)).toBeVisible();
    const chooser = screen.getByRole("navigation", { name: "Choose a captured file" });
    await userEvent.setup().click(within(chooser).getByRole("button", { name: "src/index.ts" }));
    await waitFor(() =>
      expect(fixture.options?.modelUriBase).toContain(encodeURIComponent("src/index.ts")),
    );
    fixture.options?.onSelectLine?.({ side: "original", line: 1 });
    expect(selected).toHaveBeenLastCalledWith(
      {
        reviewOperationId: ids.operation,
        captureCursor: 30,
        path: "src/index.ts",
        side: "original",
        line: 12,
      },
      "const answer = 41;",
    );
    expect(code.operationContent).not.toHaveBeenCalled();
  });

  it("offers Ignore whitespace only when the owner can reread the diff, and reports the choice", async () => {
    const onChange = vi.fn();
    const view = render(
      <CodeDiffPane client={client()} diff={available()} loadRuntime={runtime().loadRuntime} />,
    );
    await screen.findByRole("region", { name: "src/index.ts" });
    expect(await reviewMenuRows()).toEqual(["Unified", "Side by side"]);

    view.rerender(
      <CodeDiffPane
        client={client()}
        diff={available()}
        ignoreWhitespace={{ value: false, onChange }}
        loadRuntime={runtime().loadRuntime}
      />,
    );
    expect(await reviewMenuRows()).toEqual(["Unified", "Side by side", "Ignore whitespace"]);
    await chooseReviewView("Ignore whitespace");

    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("keeps its More menu in a side panel tile's bar when the menu is its only control, as a turn's review has", async () => {
    render(
      <SidePanelPanes
        focusedTabId="review"
        onFocusPane={() => {}}
        onResizeSplit={() => {}}
        renderPane={(tabId) => ({
          key: tabId,
          label: "Review",
          surface: "review",
          bodyClassName: "right-utility-dock__tool",
          inset: false,
          children: (
            <CodeDiffPane
              client={client()}
              diff={available()}
              loadRuntime={runtime().loadRuntime}
            />
          ),
        })}
        share={1}
        shownTabIds={["review"]}
      />,
    );
    await screen.findByRole("region", { name: "src/index.ts" });
    const bar = document.querySelector(".dock-tile__bar");
    if (!(bar instanceof HTMLElement)) throw new Error("The tile has no bar");
    expect(within(bar).getByRole("button", { name: "More review actions" })).toBeInTheDocument();
    expect(bar).toHaveAttribute("data-has-controls", "true");
  });

  it("leaves Refresh as the bar's one bare icon beside its More menu, which holds hunk selection", async () => {
    const user = userEvent.setup();
    render(
      <SidePanelPanes
        focusedTabId="review"
        onFocusPane={() => {}}
        onResizeSplit={() => {}}
        renderPane={(tabId) => ({
          key: tabId,
          label: "Review",
          surface: "review",
          bodyClassName: "right-utility-dock__tool",
          inset: false,
          children: (
            <CodeDiffPane
              client={client()}
              createGitOperationId={() => ids.git as never}
              createOperationId={() => ids.operation as never}
              diff={available()}
              executionPolicy="approval-gated"
              loadRuntime={runtime().loadRuntime}
              onRefresh={vi.fn()}
              requestApproval={vi.fn()}
            />
          ),
        })}
        share={1}
        shownTabIds={["review"]}
      />,
    );
    await screen.findByRole("region", { name: "src/index.ts" });
    const bar = document.querySelector(".dock-tile__bar");
    if (!(bar instanceof HTMLElement)) throw new Error("The tile has no bar");
    expect(within(bar).queryByRole("button", { name: "Select Git hunks" })).toBeNull();
    expect(within(bar).getByRole("button", { name: "Refresh review" })).toBeInTheDocument();
    await user.click(within(bar).getByRole("button", { name: "More review actions" }));
    expect(
      await screen.findByRole("menuitemcheckbox", { name: "Select Git hunks" }),
    ).toBeInTheDocument();
  });

  it("says how many new files Git counts that the diff leaves out", async () => {
    const diff = available();
    const withNewFile = {
      ...diff,
      observation: {
        ...diff.observation,
        status: [...diff.observation.status, { path: "notes.txt", index: "?", worktree: "?" }],
      },
    } as typeof diff;
    render(
      <CodeDiffPane client={client()} diff={withNewFile} loadRuntime={runtime().loadRuntime} />,
    );
    await screen.findByRole("region", { name: "src/index.ts" });
    const status = screen
      .getByRole("region", { name: "Review" })
      .querySelector(".code-diff-pane__status") as HTMLElement;
    expect(status).toHaveTextContent("2 files changed · +2 −1 · 1 new file not shown");
  });

  it("keeps a zero in the summary's muted ink, not the removal colour", async () => {
    const onlyAdded = DIFF.split("diff --git a/README.md")[1] ?? "";
    render(
      <CodeDiffPane
        client={client({ bytes: new TextEncoder().encode(`diff --git a/README.md${onlyAdded}`) })}
        diff={available()}
        loadRuntime={runtime().loadRuntime}
      />,
    );
    await screen.findByRole("region", { name: "README.md" });
    const totals = screen
      .getByRole("region", { name: "Review" })
      .querySelector(".code-diff-pane__totals") as HTMLElement;
    expect(totals).toHaveTextContent("+1 −0");
    expect(within(totals).getByText("+1")).toHaveClass("code-diff-pane__file-additions");
    expect(within(totals).getByText("−0")).not.toHaveClass("code-diff-pane__file-deletions");
  });

  it.each([320, 640])(
    "keeps every named control on the status row, with no toolbar row of its own, in a %ipx pane",
    async (width) => {
      render(
        <div style={{ width, height: 400 }}>
          <CodeDiffPane
            client={client()}
            diff={available()}
            ignoreWhitespace={{ value: false, onChange: vi.fn() }}
            loadRuntime={runtime().loadRuntime}
            onRefresh={vi.fn()}
          />
        </div>,
      );
      await screen.findByRole("region", { name: "src/index.ts" });
      const pane = screen.getByRole("region", { name: "Review" });
      // A row of its own held a lone "⋯" over an empty bar.
      expect(pane.querySelector(":scope > header")).toBeNull();
      const status = pane.querySelector(".code-diff-pane__status") as HTMLElement;
      expect(status).toHaveTextContent("2 files changed");
      // Layout and whitespace are one menu; Refresh stays beside it.
      for (const name of ["More review actions", "Refresh review"]) {
        expect(within(status).getByRole("button", { name })).toBeInTheDocument();
      }
      expect(within(status).queryByRole("button", { name: "Unified" })).toBeNull();
    },
  );

  it("keeps the review's bars from shrinking so the content below cannot cover them", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../styles/code.css"), "utf8");
    const block = (selector: string) => {
      const from = css.lastIndexOf(`\n${selector} {`);
      expect(from, selector).toBeGreaterThanOrEqual(0);
      return css.slice(from, css.indexOf("}", from));
    };
    expect(block(".code-diff-pane__end")).toMatch(/flex:\s*none/);
    expect(block(".git-history__toolbar")).toMatch(/flex:\s*none/);
    // The status line keeps at least the bar's height; its words never wrap
    // inside themselves, so a narrow pane moves the marks to a second line
    // while the controls and Commit stay at the end of the first.
    expect(block(".code-diff-pane__status")).toMatch(/flex:\s*none/);
    expect(block(".code-diff-pane__status")).toMatch(/min-height:\s*var\(--oct-pane-header-h\)/);
    expect(block(".code-diff-pane__status")).toMatch(/white-space:\s*nowrap/);
    expect(block(".code-diff-pane__summary")).toMatch(/flex-wrap:\s*wrap/);
    expect(block(".code-diff-pane__body")).toMatch(/overflow:\s*auto/);
    expect(block(".code-diff-pane__body")).toMatch(/flex:\s*1 1 0/);
  });

  it("keeps the checks and findings words in a narrow tile instead of folding them to glyphs", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../styles/code.css"), "utf8");
    // In a 360px sheet the bare glyphs read as unnamed icons; the words take a
    // second status line instead, and one that is still too long is cut short.
    const words = [...css.matchAll(/[^{}]*\.review-status-chip__words[^{}]*\{([^}]*)\}/g)];
    expect(words).toHaveLength(1);
    expect(words[0]?.[1]).toMatch(/text-overflow:\s*ellipsis/);
    expect(words[0]?.[1]).not.toMatch(/display|visibility|clip/);
  });

  it("draws every diff line at the one diff line height", () => {
    const read = (file: string) => readFileSync(resolve(import.meta.dirname, file), "utf8");
    const tokens = read("../styles/octant.css");
    expect(tokens.match(/^\s*--oct-line-diff:/gm)).toHaveLength(1);
    const table = read("../styles/unified-diff.css");
    const from = table.indexOf("\n.unified-diff__table {");
    expect(table.slice(from, table.indexOf("}", from))).toMatch(
      /line-height:\s*var\(--oct-line-diff\)/,
    );
    // Long lines wrap at every width, so no code runs out of sight.
    expect(table).toMatch(
      /\n\.unified-diff__code \{[^}]*white-space: pre-wrap;[^}]*overflow-wrap: anywhere;/,
    );
    // The pull request's diff reads the same token; the description's original
    // source shares the wrapper and is left at the code block's reading size.
    expect(read("./project-pull-request-review.css")).toMatch(
      /code-block__pre\):not\(\s*\.code-pr-review__source \*\s*\)\s*\{[^}]*line-height:\s*var\(--oct-line-diff\)/,
    );
  });

  it("loads exact Git evidence and compares one changed file at a time", async () => {
    const code = client();
    const fixture = runtime();
    render(<CodeDiffPane client={code} diff={available()} loadRuntime={fixture.loadRuntime} />);
    await chooseSideBySide();

    expect(await screen.findByRole("heading", { name: "Local changes" })).toBeVisible();
    expect(code.operationContent).toHaveBeenCalledWith(ids.thread, ids.operation, ids.content);
    expect(code.content).not.toHaveBeenCalled();

    // Both sides come from the host's own diff evidence; nothing is refetched.
    await waitFor(() =>
      expect(fixture.options?.original).toBe("const answer = 41;\nexport { answer };"),
    );
    expect(fixture.options?.modified).toBe("const answer = 42;\nexport { answer };");
    expect(fixture.options?.modelUriBase).toContain(
      `octant-code://${ids.checkout}/diff/${ids.content}`,
    );
    expect(fixture.options?.modelUriBase).not.toContain("/Users/");
    expect(screen.queryByText(/incomplete/i)).not.toBeInTheDocument();
  });

  it("lists every changed file with its change kind and line counts", async () => {
    render(
      <CodeDiffPane client={client()} diff={available()} loadRuntime={runtime().loadRuntime} />,
    );
    await chooseSideBySide();

    const files = await screen.findByRole("navigation", { name: "Changed files" });
    // The folder and the name are apart, so the folder gives way and the name stays whole.
    expect(
      [...files.querySelectorAll(".code-diff-pane__file-path")].map((path) => path.textContent),
    ).toEqual(["src/index.ts", "README.md"]);
    expect(
      [...files.querySelectorAll(".code-diff-pane__file-name")].map((name) => name.textContent),
    ).toEqual(["index.ts", "README.md"]);
    const entries = within(files).getAllByRole("button");
    // A side with no lines is left out, never "−0".
    expect(entries.map((entry) => entry.textContent)).toEqual([
      "changed: src/index.ts+1−1M",
      "new: README.md+1A",
    ]);
    expect(
      [...files.querySelectorAll("[data-file-mark]")].map((mark) =>
        mark.getAttribute("data-file-mark"),
      ),
    ).toEqual(["typescript", "markdown"]);
    expect(entries[0]).toHaveAttribute("aria-current", "true");
    const first = within(files).getByRole("button", { name: /index\.ts/ });
    fireEvent.keyDown(window, { key: "Tab" });
    first.focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("src/index.ts");
  });

  it("switches the comparison to the file the user selects", async () => {
    const user = userEvent.setup();
    const fixture = runtime();
    render(<CodeDiffPane client={client()} diff={available()} loadRuntime={fixture.loadRuntime} />);
    await chooseSideBySide();

    await user.click(await screen.findByRole("button", { name: /README\.md/ }));
    await waitFor(() => expect(fixture.options?.modified).toBe("Octant"));
    expect(fixture.options?.original).toBe("");
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("README.md");
  });

  it("mounts the editor only for the side-by-side layout and returns to the stack", async () => {
    const user = userEvent.setup();
    const fixture = runtime();
    render(<CodeDiffPane client={client()} diff={available()} loadRuntime={fixture.loadRuntime} />);

    expect(await screen.findByRole("region", { name: "src/index.ts" })).toBeVisible();
    expect(fixture.loadRuntime).not.toHaveBeenCalled();
    await chooseReviewView("Side by side");
    await waitFor(() => expect(fixture.options?.renderSideBySide).toBe(true));
    expect(await reviewViewIsOn("Side by side")).toBe(true);
    await chooseReviewView("Unified");
    expect(await screen.findByRole("region", { name: "README.md" })).toBeVisible();
  });

  it("hands the selected file to the editor", async () => {
    const user = userEvent.setup();
    const onOpenFile = vi.fn();
    render(
      <CodeDiffPane
        client={client()}
        diff={available()}
        loadRuntime={runtime().loadRuntime}
        onOpenFile={onOpenFile}
      />,
    );

    await user.click((await screen.findAllByRole("button", { name: "Open" }))[0]!);
    expect(onOpenFile).toHaveBeenCalledWith("src/index.ts");
  });

  it("offers no editor handoff when no editor is bound", async () => {
    render(
      <CodeDiffPane client={client()} diff={available()} loadRuntime={runtime().loadRuntime} />,
    );
    expect(await screen.findByRole("heading", { name: "Local changes" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Open" })).not.toBeInTheDocument();
  });

  it("marks truncated diff evidence as visibly incomplete", async () => {
    render(<CodeDiffPane client={client()} diff={available(true)} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This diff is truncated and is not complete",
    );
    expect(screen.getByText("2,048 bytes retained")).toBeVisible();
  });

  it.each([
    [{ state: "loading" }, "Loading diff"],
    [{ state: "stale", message: "Git state changed; refresh the diff." }, "Git state changed"],
    [{ state: "unavailable", message: "Git observation is unavailable." }, "unavailable"],
  ] as const)("renders purposeful $state state", (diff, message) => {
    const code = client();
    render(<CodeDiffPane client={code} diff={diff as CodeDiffProjection} />);
    expect(screen.getByText(new RegExp(message, "i"))).toBeVisible();
    expect(code.content).not.toHaveBeenCalled();
  });

  it("rejects non-text diff evidence without mounting Monaco", async () => {
    const fixture = runtime();
    render(
      <CodeDiffPane
        client={client({ bytes: new Uint8Array([0xff]) })}
        diff={available()}
        loadRuntime={fixture.loadRuntime}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("valid UTF-8");
    expect(fixture.loadRuntime).not.toHaveBeenCalled();
  });

  it("discards a tracked file only after confirmation and an approval receipt", async () => {
    const user = userEvent.setup();
    const code = client();
    const executeOperation = vi.fn(async () => ({
      kind: "git-mutation-state" as const,
      state: "completed" as const,
    }));
    const requestApproval = vi.fn(async () => "40000000-0000-4000-8000-000000000009" as never);
    render(
      <CodeDiffPane
        client={{ ...code, executeOperation } as never}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        diff={available()}
        executionPolicy="approval-gated"
        loadRuntime={runtime().loadRuntime}
        requestApproval={requestApproval}
      />,
    );

    await chooseSideBySide();
    const opener = await screen.findByRole("button", { name: "Discard changes" });
    await user.click(opener);
    // Nothing happens on the first click: the change is gone for good, so the
    // pane asks before it asks the host.
    expect(executeOperation).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: "Keep changes" })).toHaveFocus());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(opener).toHaveFocus());
    expect(requestApproval).not.toHaveBeenCalled();
    expect(executeOperation).not.toHaveBeenCalled();
    await user.click(opener);
    await user.click(screen.getByRole("button", { name: "Keep changes" }));
    await waitFor(() => expect(opener).toHaveFocus());
    expect(requestApproval).not.toHaveBeenCalled();
    expect(executeOperation).not.toHaveBeenCalled();
    await user.click(opener);
    await user.click(screen.getByRole("button", { name: "Discard changes" }));

    const command = {
      kind: "discard-git-changes",
      operationId: ids.operation,
      gitOperationId: ids.git,
      paths: ["src/index.ts"],
      expectedStateToken: "b".repeat(64),
      threadId: ids.thread,
      checkoutId: ids.checkout,
    };
    expect(requestApproval).toHaveBeenCalledWith(command);
    expect(executeOperation).toHaveBeenCalledWith(command);
    expect(await screen.findByText("Discarded uncommitted changes to src/index.ts.")).toBeVisible();
  });

  it("keeps the file when the approval is refused", async () => {
    const user = userEvent.setup();
    const executeOperation = vi.fn();
    render(
      <CodeDiffPane
        client={{ ...client(), executeOperation } as never}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        diff={available()}
        executionPolicy="approval-gated"
        loadRuntime={runtime().loadRuntime}
        requestApproval={vi.fn(async () => undefined)}
      />,
    );

    await chooseSideBySide();
    await user.click(await screen.findByRole("button", { name: "Discard changes" }));
    await user.click(screen.getByRole("button", { name: "Discard changes" }));

    expect(executeOperation).not.toHaveBeenCalled();
    expect(
      await screen.findByText("src/index.ts was not discarded. The change is untouched."),
    ).toBeVisible();
  });

  it("shows a compact clean state rather than an empty comparison", () => {
    const code = client();
    render(<CodeDiffPane client={code} diff={clean()} />);
    expect(screen.getByRole("heading", { name: "Checkout is clean" })).toBeVisible();
    expect(screen.getByText("This checkout has no local changes to review.")).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "Changed files" })).not.toBeInTheDocument();
    expect(code.operationContent).not.toHaveBeenCalled();
  });

  it("compares a run against its base without offering checkout discard", async () => {
    render(
      <CodeDiffPane
        client={client()}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        diff={runReviewed()}
        executionPolicy="full-access"
        loadRuntime={runtime().loadRuntime}
      />,
    );

    expect(
      await screen.findByRole("heading", { name: "Changes vs origin/development" }),
    ).toBeVisible();
    await chooseSideBySide();
    expect(await screen.findByRole("navigation", { name: "Changed files" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Discard changes" })).not.toBeInTheDocument();
  });

  it("keeps the current comparison when Git state has moved and offers a refresh", async () => {
    const onRefresh = vi.fn();
    render(
      <CodeDiffPane
        client={client()}
        diff={available()}
        loadRuntime={runtime().loadRuntime}
        staleNotice={{ message: "Git state changed; refresh the diff.", onRefresh }}
      />,
    );

    await chooseSideBySide();
    expect(await screen.findByRole("navigation", { name: "Changed files" })).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Git state changed; refresh the diff.");
    await userEvent.setup().click(screen.getByRole("button", { name: "Refresh" }));
    expect(onRefresh).toHaveBeenCalledOnce();
  });

  it("offers no discard for Plan mode, for an untracked file, or without a way to approve", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <CodeDiffPane
        client={client()}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        diff={available()}
        executionPolicy="plan"
        loadRuntime={runtime().loadRuntime}
      />,
    );
    expect(await screen.findByRole("heading", { name: "src/index.ts" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Discard changes" })).not.toBeInTheDocument();

    // Approval-gated with no approval path: the control would only fail later.
    rerender(
      <CodeDiffPane
        client={client()}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        diff={available()}
        executionPolicy="approval-gated"
        loadRuntime={runtime().loadRuntime}
      />,
    );
    expect(await screen.findByRole("heading", { name: "src/index.ts" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Discard changes" })).not.toBeInTheDocument();

    // Full access can discard, but an untracked file has nothing to restore.
    rerender(
      <CodeDiffPane
        client={client()}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        diff={available()}
        executionPolicy="full-access"
        loadRuntime={runtime().loadRuntime}
      />,
    );
    await chooseSideBySide();
    expect(await screen.findByRole("button", { name: "Discard changes" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "new:README.md+1" }));
    expect(screen.queryByRole("button", { name: "Discard changes" })).not.toBeInTheDocument();
  });

  it("blocks Discard changes while keeping Open in editor when a staged rename has a non-UTF-8 source and valid destination", async () => {
    const renameDiff = [
      'diff --git "a/file-\\303.txt" b/report.txt',
      "similarity index 100%",
      'rename from "file-\\303.txt"',
      "rename to report.txt",
      "",
    ].join("\n");
    const base = available();
    const diffWithRename: Extract<CodeDiffProjection, { readonly state: "available" }> = {
      ...base,
      observation: {
        ...base.observation,
        status: [{ path: "report.txt", index: "R", worktree: " " }],
        changedPaths: ["report.txt"],
      } as unknown as CodeOperationResult & { readonly kind: "git-observed" },
    };

    render(
      <CodeDiffPane
        client={client({ bytes: new TextEncoder().encode(renameDiff) })}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        defaultLayout="side-by-side"
        diff={diffWithRename}
        executionPolicy="full-access"
        loadRuntime={runtime().loadRuntime}
        onOpenFile={vi.fn()}
      />,
    );

    expect(await screen.findByRole("heading", { name: "report.txt" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Open in editor" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Discard changes" })).not.toBeInTheDocument();
  });

  it("allows Discard changes for a staged copy from a non-UTF-8 source when the destination is valid UTF-8", async () => {
    const copyDiff = [
      'diff --git "a/file-\\303.txt" b/copy.txt',
      "similarity index 100%",
      'copy from "file-\\303.txt"',
      "copy to copy.txt",
      "",
    ].join("\n");
    const base = available();
    const diffWithCopy: Extract<CodeDiffProjection, { readonly state: "available" }> = {
      ...base,
      observation: {
        ...base.observation,
        status: [{ path: "copy.txt", index: "C", worktree: " " }],
        changedPaths: ["copy.txt"],
      } as unknown as CodeOperationResult & { readonly kind: "git-observed" },
    };

    render(
      <CodeDiffPane
        client={client({ bytes: new TextEncoder().encode(copyDiff) })}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        defaultLayout="side-by-side"
        diff={diffWithCopy}
        executionPolicy="full-access"
        loadRuntime={runtime().loadRuntime}
        onOpenFile={vi.fn()}
      />,
    );

    expect(await screen.findByRole("heading", { name: "copy.txt" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Open in editor" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Discard changes" })).toBeVisible();
  });

  it("uses the Settings default until a thread stores its own layout", async () => {
    render(
      <CodeDiffPane
        client={client()}
        defaultLayout="side-by-side"
        diff={available()}
        loadRuntime={runtime().loadRuntime}
      />,
    );
    expect(await reviewViewIsOn("Side by side")).toBe(true);
    expect(screen.getByRole("navigation", { name: "Changed files" })).toBeVisible();
  });

  it("follows a later Settings default while the thread has no stored layout", async () => {
    const { rerender } = render(
      <CodeDiffPane
        client={client()}
        defaultLayout="unified"
        diff={available()}
        loadRuntime={runtime().loadRuntime}
      />,
    );
    expect(await reviewViewIsOn("Unified")).toBe(true);

    rerender(
      <CodeDiffPane
        client={client()}
        defaultLayout="side-by-side"
        diff={available()}
        loadRuntime={runtime().loadRuntime}
      />,
    );
    expect(await reviewViewIsOn("Side by side")).toBe(true);
  });

  it("keeps a chosen layout when storage refuses the write and the Settings default later changes", async () => {
    const user = userEvent.setup();
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    const { rerender } = render(
      <CodeDiffPane client={client()} diff={available()} loadRuntime={runtime().loadRuntime} />,
    );
    await chooseReviewView("Side by side");
    expect(await reviewViewIsOn("Side by side")).toBe(true);

    rerender(
      <CodeDiffPane
        client={client()}
        defaultLayout="unified"
        diff={available()}
        loadRuntime={runtime().loadRuntime}
      />,
    );
    expect(await reviewViewIsOn("Side by side")).toBe(true);
    setItem.mockRestore();
  });

  it("remembers one thread's layout without rewriting another", async () => {
    const user = userEvent.setup();
    const first = render(
      <CodeDiffPane client={client()} diff={available()} loadRuntime={runtime().loadRuntime} />,
    );
    await chooseReviewView("Side by side");
    expect(await reviewViewIsOn("Side by side")).toBe(true);
    first.unmount();

    const otherThread = {
      ...available(),
      threadId: "20000000-0000-4000-8000-000000000006" as never,
    };
    const other = render(
      <CodeDiffPane client={client()} diff={otherThread} loadRuntime={runtime().loadRuntime} />,
    );
    expect(await reviewViewIsOn("Unified")).toBe(true);
    expect(screen.getByRole("navigation", { name: "Changed files" })).toBeInTheDocument();
    other.unmount();

    render(
      <CodeDiffPane client={client()} diff={available()} loadRuntime={runtime().loadRuntime} />,
    );
    expect(await reviewViewIsOn("Side by side")).toBe(true);
  });

  it("shows a repository picker only when multiple repositories are reachable and switches on selection", async () => {
    const user = userEvent.setup();
    const onSelectRepository = vi.fn();
    const repoB = "20000000-0000-4000-8000-000000000099" as never;
    const { rerender } = render(
      <CodeDiffPane
        client={client()}
        diff={clean()}
        onSelectRepository={onSelectRepository}
        repositories={[{ checkoutId: ids.checkout as never, label: "repo-a" }]}
        selectedCheckoutId={ids.checkout as never}
      />,
    );
    expect(screen.queryByLabelText("Repository")).not.toBeInTheDocument();

    rerender(
      <CodeDiffPane
        client={client()}
        diff={clean()}
        onSelectRepository={onSelectRepository}
        repositories={[
          { checkoutId: ids.checkout as never, label: "repo-a" },
          { checkoutId: repoB, label: "repo-b" },
        ]}
        selectedCheckoutId={ids.checkout as never}
      />,
    );
    const picker = screen.getByRole("combobox", { name: "Repository" });
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: "repo-b" }));
    expect(onSelectRepository).toHaveBeenCalledWith(repoB);
  });
});

const ids = {
  checkout: "20000000-0000-4000-8000-000000000001",
  content: "20000000-0000-4000-8000-000000000002",
  git: "20000000-0000-4000-8000-000000000003",
  operation: "20000000-0000-4000-8000-000000000004",
  thread: "20000000-0000-4000-8000-000000000005",
} as const;

function clean(): Extract<CodeDiffProjection, { readonly state: "available" }> {
  const dirty = available();
  return {
    ...dirty,
    observation: {
      ...dirty.observation,
      status: [],
      changedPaths: [],
    },
  };
}

function runReviewed(): Extract<CodeDiffProjection, { readonly state: "run" }> {
  return {
    state: "run",
    checkoutId: ids.checkout as never,
    threadId: ids.thread as never,
    run: {
      kind: "run-reviewed",
      operationId: ids.operation,
      gitOperationId: ids.git,
      outcome: {
        branch: "feature/editor",
        baseRef: "origin/development",
        head: "a".repeat(40),
        ahead: 2,
        behind: 0,
        changedPaths: ["src/index.ts", "README.md"],
        diff: {
          contentId: ids.content,
          digest: "c".repeat(64),
          byteLength: 2_048,
        },
        uncommittedPaths: [],
        mergeability: "clean",
      },
    } as never,
  };
}

function available(
  truncated = false,
): Extract<CodeDiffProjection, { readonly state: "available" }> {
  return {
    state: "available",
    checkoutId: ids.checkout as never,
    threadId: ids.thread as never,
    observation: {
      kind: "git-observed",
      operationId: ids.operation,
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
    } as unknown as CodeOperationResult & { readonly kind: "git-observed" },
  };
}

function client(options: { readonly bytes?: Uint8Array } = {}): CheckoutThreadClient {
  return {
    searchTranscript: vi.fn(),
    bootstrap: vi.fn(),
    navigation: vi.fn(),
    queryBoard: vi.fn(),
    queryProjectPullRequests: vi.fn(),
    refreshProjectPullRequests: vi.fn(),
    queryProjectPullRequestDetail: vi.fn(),
    refreshProjectPullRequestDetail: vi.fn(),
    conversation: vi.fn(async (threadId) => ({
      version: 3 as const,
      threadId,
      turns: [],
      nextCursor: 0,
      hasMore: false,
    })),
    content: vi.fn(async () => options.bytes ?? new TextEncoder().encode(DIFF)),
    operationContent: vi.fn(async () => options.bytes ?? new TextEncoder().encode(DIFF)),
    execute: vi.fn(),
    executeOperation: vi.fn(),
    inspectTerminal: vi.fn(),
    putAttachment: vi.fn(),
    discardAttachment: vi.fn(),
    attachment: vi.fn(),
    putEvidence: vi.fn(),
    save: vi.fn(),
    subscribe: vi.fn(),
    subscribeOperation: vi.fn(),
    thread: vi.fn(),
    readFollowUp: vi.fn(async (threadId) => ({ threadId, followUpVersion: 0 }) as never),
    executeFollowUp: vi.fn(),
    openFile: vi.fn(),
  };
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
        setIgnoreTrimWhitespace: vi.fn(),
        setLineAttribution: vi.fn(),
        setLineNumbers: vi.fn(),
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
