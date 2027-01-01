import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CodeGitPane } from "./CodeGitPane";
import {
  checkoutThreadClient,
  evidence,
  gitObservation,
  ids,
  scope,
  unbornGitObservation,
} from "./CodeDeliveryPane.test-fixtures";

describe("CodeGitPane", () => {
  it("marks each change with its letter, says the word in its name, and stages a file when it is ticked into the commit", async () => {
    const client = checkoutThreadClient();
    render(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={gitObservation}
        scope={scope}
      />,
    );

    expect(screen.getByText("feature/delivery")).toBeVisible();
    expect(screen.getAllByText("M")).toHaveLength(2);
    expect(
      screen.getAllByRole("button", { name: /^Show the changes in .* \(changed/ }),
    ).toHaveLength(2);
    expect(screen.getByRole("checkbox", { name: "Include src/staged.ts" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Include src/changed.ts" })).not.toBeChecked();
    expect(screen.queryByRole("button", { name: /0 files/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Include src/changed.ts" }));
    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "stage-git", paths: ["src/changed.ts"] }),
      ),
    );
  });

  it("shows the chosen file's lines under the list, the first changed file until one is chosen", async () => {
    const diff = [
      "diff --git a/src/changed.ts b/src/changed.ts",
      "--- a/src/changed.ts",
      "+++ b/src/changed.ts",
      "@@ -1 +1 @@",
      "-const answer = 41;",
      "+const answer = 42;",
      "diff --git a/src/staged.ts b/src/staged.ts",
      "--- a/src/staged.ts",
      "+++ b/src/staged.ts",
      "@@ -1 +1,2 @@",
      " export {};",
      "+export const staged = true;",
      "",
    ].join("\n");
    const user = userEvent.setup();
    render(
      <CodeGitPane
        client={checkoutThreadClient({ evidence: diff })}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={gitObservation}
        scope={scope}
      />,
    );

    const first = await screen.findByRole("region", { name: "Changes in src/changed.ts" });
    expect(first).toHaveTextContent("const answer = 42;");
    // The letter says what happened for the eye, the name says it in a word,
    // and the row counts its own lines.
    const chosen = screen.getByRole("button", {
      name: "Show the changes in src/changed.ts (changed)",
    });
    const row = chosen.closest("li");
    expect(row).toHaveTextContent(/\+1−1M$/);
    expect(row?.querySelector("[data-file-mark]")).toHaveAttribute("data-file-mark", "typescript");
    await user.click(
      screen.getByRole("button", { name: /^Show the changes in src\/staged\.ts \(/ }),
    );
    const second = await screen.findByRole("region", { name: "Changes in src/staged.ts" });
    expect(second).toHaveTextContent("export const staged = true;");
    expect(
      screen.getByRole("button", { name: /^Show the changes in src\/staged\.ts \(/ }),
    ).toHaveAttribute("aria-current", "true");
  });

  it("says a cut diff is not complete, and that a file past the cut is not shown", async () => {
    const diff = [
      "diff --git a/src/changed.ts b/src/changed.ts",
      "--- a/src/changed.ts",
      "+++ b/src/changed.ts",
      "@@ -1 +1 @@",
      "-const answer = 41;",
      "+const answer = 42;",
      "",
    ].join("\n");
    const user = userEvent.setup();
    render(
      <CodeGitPane
        client={checkoutThreadClient({ evidence: diff })}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={{ ...gitObservation, diff: evidence(true) as never }}
        scope={scope}
      />,
    );

    const first = await screen.findByRole("region", { name: "Changes in src/changed.ts" });
    expect(first).toHaveTextContent("const answer = 42;");
    expect(first).toHaveTextContent("This diff is truncated and is not complete.");
    await user.click(
      screen.getByRole("button", { name: /^Show the changes in src\/staged\.ts \(/ }),
    );
    const second = await screen.findByRole("region", { name: "Changes in src/staged.ts" });
    expect(second).toHaveTextContent("This file's diff is not shown");
    expect(second).toHaveTextContent("it was cut before staged.ts");
    expect(second).not.toHaveTextContent("holds no lines");
  });

  it("says what a greyed Commit is waiting for, and drops the line once it can commit", () => {
    render(
      <CodeGitPane
        client={checkoutThreadClient()}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={gitObservation}
        scope={scope}
      />,
    );
    const commit = screen.getByRole("button", { name: "Commit 1 file" });
    expect(commit).toBeDisabled();
    expect(commit).toHaveAccessibleDescription("Write a message to commit.");
    fireEvent.change(screen.getByLabelText("Commit message"), { target: { value: "Fix it" } });
    expect(commit).toBeEnabled();
    expect(screen.queryByText("Write a message to commit.")).not.toBeInTheDocument();
  });

  it("says the folder is clean instead of offering commits of nothing", () => {
    render(
      <CodeGitPane
        client={checkoutThreadClient()}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={{ ...gitObservation, status: [], changedPaths: [] }}
        scope={scope}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Nothing to commit");
    expect(screen.queryByRole("button", { name: /^Commit/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Commit message")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Push to origin" })).toBeEnabled();
  });

  it("names a branch with no commits yet and offers staging but not push", async () => {
    const client = checkoutThreadClient();
    render(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={unbornGitObservation}
        scope={scope}
      />,
    );

    expect(screen.getByText("main (no commits yet)")).toBeVisible();
    // Nothing exists to push, but the first commit must still be reachable.
    expect(screen.getByRole("button", { name: "Push to origin" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Include src/changed.ts" }));
    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "stage-git", paths: ["src/changed.ts"] }),
      ),
    );
  });

  it("has no active mutation controls in Plan and prompts before approval-gated staging", async () => {
    const client = checkoutThreadClient();
    const requestApproval = vi.fn(async () => ids.approval as never);
    const { rerender } = render(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="plan"
        observation={gitObservation}
        scope={scope}
      />,
    );
    expect(
      screen.queryByRole("button", { name: /^(stage|unstage|commit|push)/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();

    rerender(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="approval-gated"
        observation={gitObservation}
        requestApproval={requestApproval}
        scope={scope}
      />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Include src/changed.ts" }));
    await waitFor(() =>
      expect(requestApproval).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "stage-git",
          operationId: ids.operation,
          paths: ["src/changed.ts"],
        }),
      ),
    );
    expect(requestApproval.mock.invocationCallOrder[0]).toBeLessThan(
      (client.executeOperation as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]!,
    );
  });

  it("uses the exact approval identity for approval-gated push", async () => {
    const client = checkoutThreadClient();
    render(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="approval-gated"
        observation={gitObservation}
        requestApproval={vi.fn(async () => ids.approval as never)}
        scope={scope}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Push to origin" }));
    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "push-git",
          authorization: { kind: "approved", approvalId: ids.approval },
        }),
      ),
    );
  });

  it("commits only the exact observed staged summary", async () => {
    const client = checkoutThreadClient();
    render(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={gitObservation}
        scope={scope}
      />,
    );
    fireEvent.change(screen.getByLabelText("Commit message"), {
      target: { value: "feat: deliver panes" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Commit 1 file" }));
    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "commit-git",
          message: "feat: deliver panes",
          stagedSummary: [{ path: "src/staged.ts", index: "M", worktree: " " }],
        }),
      ),
    );
  });

  it("unstages a staged file when it is left out of the commit", async () => {
    const client = checkoutThreadClient();
    render(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={gitObservation}
        scope={scope}
      />,
    );

    fireEvent.click(screen.getByRole("checkbox", { name: "Include src/staged.ts" }));
    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "unstage-git", paths: ["src/staged.ts"] }),
      ),
    );
  });

  it("marks a partly staged file and the list's head as mixed, and includes the rest when either is pressed", async () => {
    const client = checkoutThreadClient();
    const status = [
      { path: "src/part.ts", index: "M", worktree: "M" },
      { path: "src/staged.ts", index: "M", worktree: " " },
      { path: "src/changed.ts", index: " ", worktree: "M" },
    ];
    const pane = (entries: ReadonlyArray<unknown>) => (
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={{ ...gitObservation, status: entries } as never}
        scope={scope}
      />
    );
    const { rerender } = render(pane(status));

    expect(screen.getByText("2 included")).toBeVisible();
    expect(screen.getByTitle("changed, partly included")).toHaveTextContent("M");
    const part = screen.getByRole("checkbox", { name: "Include src/part.ts" });
    const head = screen.getByRole("checkbox", { name: "Include every file" });
    expect(part).toBePartiallyChecked();
    expect(head).toBePartiallyChecked();
    expect(screen.getByRole("checkbox", { name: "Include src/staged.ts" })).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "Include src/changed.ts" }),
    ).not.toBePartiallyChecked();

    fireEvent.click(part);
    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: "stage-git", paths: ["src/part.ts"] }),
      ),
    );
    await waitFor(() => expect(head).toBeEnabled());
    fireEvent.click(head);
    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: "stage-git", paths: ["src/part.ts", "src/changed.ts"] }),
      ),
    );

    rerender(pane(status.map((entry) => ({ ...entry, index: "M", worktree: " " }))));
    expect(screen.getByRole("checkbox", { name: "Leave every file out" })).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "Leave every file out" }),
    ).not.toBePartiallyChecked();
    rerender(pane(status.map((entry) => ({ ...entry, index: " ", worktree: "M" }))));
    expect(screen.getByText("None included")).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "Include every file" })).not.toBePartiallyChecked();
  });

  it("leaves a conflicted file out of the count and unticked until it is ticked as settled", async () => {
    const client = checkoutThreadClient();
    const conflict = { path: "src/both.ts", index: "U", worktree: "U" };
    const { rerender } = render(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={{ ...gitObservation, status: [conflict] } as never}
        scope={scope}
      />,
    );
    const box = screen.getByRole("checkbox", { name: "Include src/both.ts" });
    expect(screen.getByTitle("conflict")).toHaveTextContent("!");
    expect(screen.getByText("None included")).toBeVisible();
    expect(box).not.toBeChecked();
    expect(box).not.toBePartiallyChecked();
    expect(screen.getByRole("button", { name: "Commit" })).toBeDisabled();

    // The host compares a commit with everything Git lists in its index, so
    // Git's own refusal is what the person reads while a conflict stands.
    const staged = { path: "src/staged.ts", index: "M", worktree: " " };
    rerender(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={{ ...gitObservation, status: [conflict, staged] } as never}
        scope={scope}
      />,
    );
    expect(screen.getByText("1 included")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Commit message"), { target: { value: "Merge" } });
    fireEvent.click(screen.getByRole("button", { name: "Commit 1 file" }));
    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: "commit-git", stagedSummary: [conflict, staged] }),
      ),
    );

    await waitFor(() => expect(box).toBeEnabled());
    fireEvent.click(box);
    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: "stage-git", paths: ["src/both.ts"] }),
      ),
    );
  });

  it("sends both halves of a staged rename so the rename cannot half-apply", async () => {
    const client = checkoutThreadClient();
    const renamed: typeof gitObservation = {
      ...gitObservation,
      status: [
        { path: "src/new.ts", originalPath: "src/old.ts", index: "R", worktree: " " },
      ] as unknown as typeof gitObservation.status,
    };
    render(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={renamed}
        scope={scope}
      />,
    );

    expect(screen.getByText("R")).toBeVisible();
    expect(
      screen.getByRole("button", { name: /^Show the changes in src\/new\.ts \(renamed/ }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("checkbox", { name: "Include src/new.ts" }));
    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "unstage-git", paths: ["src/new.ts", "src/old.ts"] }),
      ),
    );
  });

  it("asks before discarding and sends nothing if the answer is to keep the changes", async () => {
    const user = userEvent.setup();
    const client = checkoutThreadClient();
    render(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={gitObservation}
        scope={scope}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Discard changes to src/changed.ts" }));
    expect(client.executeOperation).not.toHaveBeenCalled();

    const opener = screen.getByRole("button", {
      name: "Discard changes to src/changed.ts",
      hidden: true,
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Keep changes" })).toHaveFocus());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(opener).toHaveFocus());
    expect(client.executeOperation).not.toHaveBeenCalled();
    await user.click(opener);
    await user.click(screen.getByRole("button", { name: "Keep changes" }));
    await waitFor(() => expect(opener).toHaveFocus());
    expect(client.executeOperation).not.toHaveBeenCalled();

    await user.click(opener);
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "discard-git-changes", paths: ["src/changed.ts"] }),
      ),
    );
  });

  it("fills the commit message from a provider draft the user can still edit", async () => {
    const client = checkoutThreadClient();
    (client.executeOperation as ReturnType<typeof vi.fn>).mockResolvedValue({
      kind: "git-draft-state",
      operationId: ids.operation,
      purpose: "commit-message",
      state: "completed",
      title: "Add the unstage button",
      body: "The index was the only way back.",
    });
    render(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={gitObservation}
        scope={scope}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Suggest a commit message" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Commit message")).toHaveValue(
        "Add the unstage button\n\nThe index was the only way back.",
      ),
    );
    expect(client.executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "draft-git-text", purpose: "commit-message" }),
    );
  });

  it("says so rather than inventing a message when the provider drafts nothing", async () => {
    const client = checkoutThreadClient();
    (client.executeOperation as ReturnType<typeof vi.fn>).mockResolvedValue({
      kind: "git-draft-state",
      operationId: ids.operation,
      purpose: "commit-message",
      state: "unavailable",
    });
    render(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={gitObservation}
        scope={scope}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Suggest a commit message" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Write one yourself/i);
    expect(screen.getByLabelText("Commit message")).toHaveValue("");
  });

  it("renders an actionable Git command failure", async () => {
    const client = checkoutThreadClient();
    (client.executeOperation as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("offline"));
    render(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={gitObservation}
        scope={scope}
      />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Include src/changed.ts" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Git command failed/i);
  });

  it("shows Git's own words when a mutation fails and says why", async () => {
    const client = checkoutThreadClient();
    (client.executeOperation as ReturnType<typeof vi.fn>).mockResolvedValue({
      kind: "git-mutation-state",
      operationId: ids.operation,
      gitOperationId: ids.git,
      mutation: "commit",
      state: "failed",
      detail: "fatal: unable to auto-detect email address (got 'unknown@Henrik-MBPr.local')",
    });
    render(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={gitObservation}
        scope={scope}
      />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Include src/changed.ts" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Stage failed\. fatal: unable to auto-detect email address/i,
    );
  });

  it("says a push whose connection broke may have reached the remote", async () => {
    const client = checkoutThreadClient();
    (client.executeOperation as ReturnType<typeof vi.fn>).mockResolvedValue({
      kind: "git-mutation-state",
      operationId: ids.operation,
      gitOperationId: ids.git,
      mutation: "push",
      state: "failed",
      detail: "fatal: the remote end hung up unexpectedly",
      unconfirmed: true,
    });
    render(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={gitObservation}
        scope={scope}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Push to origin" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Push may have reached the remote.*Refresh to check the remote branch before pushing again/i,
    );
  });

  it("names the profile setting when a commit has no identity to use", async () => {
    const client = checkoutThreadClient();
    (client.executeOperation as ReturnType<typeof vi.fn>).mockResolvedValue({
      kind: "git-mutation-state",
      operationId: ids.operation,
      gitOperationId: ids.git,
      mutation: "commit",
      state: "rejected",
      reason: "identity-missing",
    });
    render(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={gitObservation}
        scope={scope}
      />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Include src/changed.ts" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Stage needs an identity.*Settings.*General/i,
    );
  });

  it("exposes a pull-request review entry point when navigation is available", () => {
    const onReviewPullRequest = vi.fn();
    const { rerender } = render(
      <CodeGitPane
        client={checkoutThreadClient()}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={gitObservation}
        scope={scope}
      />,
    );
    expect(screen.queryByRole("button", { name: "Review pull request" })).not.toBeInTheDocument();

    rerender(
      <CodeGitPane
        client={checkoutThreadClient()}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="plan"
        observation={gitObservation}
        onReviewPullRequest={onReviewPullRequest}
        scope={scope}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Review pull request" }));
    expect(onReviewPullRequest).toHaveBeenCalledOnce();
  });

  it("distinguishes accepted Git work from authoritative completion", async () => {
    const client = checkoutThreadClient();
    render(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={gitObservation}
        scope={scope}
      />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Include src/changed.ts" }));

    expect(await screen.findByText(/stage requested.*refresh/i)).toHaveAttribute("role", "status");
    expect(screen.queryByText(/stage completed/i)).not.toBeInTheDocument();
  });

  it("offers Change access beside the Plan-mode notice and opens the Access menu without changing mode", () => {
    const client = checkoutThreadClient();
    const onOpenModeMenu = vi.fn();
    render(
      <CodeGitPane
        client={client}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="plan"
        observation={gitObservation}
        onOpenModeMenu={onOpenModeMenu}
        scope={scope}
      />,
    );

    expect(
      screen.getByText("Plan access is read-only. Git mutation is unavailable."),
    ).toBeVisible();
    const changeMode = screen.getByRole("button", { name: "Change access" });
    expect(changeMode).toBeVisible();
    fireEvent.click(changeMode);
    expect(onOpenModeMenu).toHaveBeenCalledOnce();
    expect(client.executeOperation).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: /^(stage|unstage|commit|push)/i }),
    ).not.toBeInTheDocument();
  });

  it("hides the repository picker for a single repository and switches repositories when several are reachable", async () => {
    const user = userEvent.setup();
    const onSelectRepository = vi.fn();
    const repoB = "10000000-0000-4000-8000-000000000099" as never;
    const { rerender } = render(
      <CodeGitPane
        client={checkoutThreadClient()}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={gitObservation}
        onSelectRepository={onSelectRepository}
        repositories={[{ checkoutId: scope.checkoutId, label: "repo-a" }]}
        scope={scope}
      />,
    );
    expect(screen.queryByLabelText("Repository")).not.toBeInTheDocument();

    rerender(
      <CodeGitPane
        client={checkoutThreadClient()}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={gitObservation}
        onSelectRepository={onSelectRepository}
        repositories={[
          { checkoutId: scope.checkoutId, label: "repo-a" },
          { checkoutId: repoB, label: "repo-b" },
        ]}
        scope={scope}
      />,
    );
    const picker = screen.getByRole("combobox", { name: "Repository" });
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: "repo-b" }));
    expect(onSelectRepository).toHaveBeenCalledWith(repoB);
  });

  it("lists submodules with state and pointer diff and offers Try again when initialization failed", async () => {
    const user = userEvent.setup();
    const onRetrySubmodules = vi.fn();
    render(
      <CodeGitPane
        client={checkoutThreadClient()}
        createGitOperationId={() => ids.git as never}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        observation={gitObservation}
        onRetrySubmodules={onRetrySubmodules}
        scope={scope}
        submodules={{
          kind: "checkout-submodules",
          checkoutId: scope.checkoutId,
          initFailure: "Git blocked file transport while initializing libs/core.",
          submodules: [
            {
              name: "core",
              path: "libs/core",
              state: "modified",
              expectedOid: "1111111111111111111111111111111111111111",
              headOid: "2222222222222222222222222222222222222222",
              dirty: true,
            },
          ],
        }}
      />,
    );

    expect(await screen.findByText("libs/core")).toBeVisible();
    expect(screen.getByText("1111111 → 2222222")).toBeVisible();
    expect(screen.getByText("Uncommitted changes")).toBeVisible();
    expect(
      screen.getByText("Git blocked file transport while initializing libs/core."),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetrySubmodules).toHaveBeenCalledTimes(1);
  });
});
