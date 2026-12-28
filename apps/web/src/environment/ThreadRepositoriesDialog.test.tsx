import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { decodeThreadId } from "@octant/contracts/thread-id";
import {
  decodeCodeCheckoutId,
  decodeThreadRepositoryResult,
} from "@octant/contracts/checkout-threads";
import { decodeAggregateVersion } from "@octant/contracts/events";
import { decodeBindingRevisionId } from "@octant/contracts/projects";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  confirmFilesClose,
  filesClosePromptSnapshot,
  filesCloseScope,
} from "../checkout/filesCloseGuard";
import ThreadRepositoriesDialog, { type RepositoryControls } from "./ThreadRepositoriesDialog";

const threadId = decodeThreadId("00000000-0000-4000-8000-000000000701");
const first = {
  canonicalRoot: "/projects/client",
  checkoutId: "00000000-0000-4000-8000-000000000702",
  repositoryId: "repo_" + "a".repeat(64),
  head: { kind: "branch", name: "main", oid: "a".repeat(40) },
  fileAccess: "read",
};
const second = {
  ...first,
  canonicalRoot: "/other/client",
  checkoutId: "00000000-0000-4000-8000-000000000703",
  repositoryId: "repo_" + "b".repeat(64),
  fileAccess: "edit",
};
const folder = {
  canonicalRoot: "/files/notes",
  checkoutId: "00000000-0000-4000-8000-000000000706",
  repositoryId: "repo_" + "c".repeat(64),
  plainFolder: true,
};
const verifiedFolder = { ...folder, head: { kind: "none" } };
const editableFolder = { ...verifiedFolder, fileAccess: "edit" };
const envelope = { threadId, selectionVersion: 2 };
const selection = { ...envelope, kind: "thread-repositories", repositories: [first, second] };
const metadata = {
  identity: { device: "1", inode: "55" },
  modifiedNanoseconds: "1",
  byteLength: 4,
  digest: "a".repeat(64),
};
const file = {
  ...envelope,
  checkoutId: second.checkoutId,
  kind: "thread-repository-file",
  relativePath: "notes.md",
  text: "test",
  metadata,
};
const reviewed = {
  ...envelope,
  kind: "thread-repository-diff",
  checkoutId: second.checkoutId,
  scope: "unstaged",
  paths: ["notes.md"],
  diff: { text: "+reviewed", truncated: false, byteLength: 9 },
  indexReceipt: "Q".repeat(43),
};

function sectionFor(repo: { readonly canonicalRoot: string }) {
  return within(screen.getByRole("region", { name: repo.canonicalRoot }));
}

async function setup(initial: object = selection, plan = false) {
  const execute = vi
    .fn<RepositoryControls["client"]["execute"]>()
    .mockResolvedValueOnce(decodeThreadRepositoryResult(initial));
  const selectProjectRoot = vi.fn<RepositoryControls["bridge"]["selectProjectRoot"]>();
  const onClose = vi.fn();
  const user = userEvent.setup();
  const dialog = (version: number) => (
    <ThreadRepositoriesDialog
      client={{ execute }}
      bridge={{ selectProjectRoot }}
      plan={plan}
      threadId={threadId}
      checkoutId={decodeCodeCheckoutId("00000000-0000-4000-8000-000000000704")}
      bindingRevisionId={decodeBindingRevisionId("00000000-0000-4000-8000-000000000705")}
      version={decodeAggregateVersion(version)}
      onClose={onClose}
    />
  );
  const { unmount, rerender } = render(dialog(7));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Attach repository" })).toBeEnabled(),
  );
  expect(execute).toHaveBeenCalledWith(
    { kind: THREAD_COMMAND.checkout.readRepositories, threadId, expectedVersion: 7 },
    expect.any(AbortSignal),
  );
  const setVersion = (version: number) => rerender(dialog(version));
  function updated(selectionVersion: number, repositories: ReadonlyArray<object>) {
    execute
      .mockResolvedValueOnce(
        decodeThreadRepositoryResult({
          kind: "thread-repositories-updated",
          threadId,
          selectionVersion,
        }),
      )
      .mockResolvedValueOnce(
        decodeThreadRepositoryResult({ ...selection, selectionVersion, repositories }),
      );
  }
  return { execute, user, selectProjectRoot, onClose, unmount, setVersion, updated };
}

describe("thread folder and repository controls", () => {
  it("keeps linked worktrees file-only and explains detachment on their main checkout", async () => {
    await setup({
      ...selection,
      repositories: [
        first,
        { ...second, repositoryId: first.repositoryId, worktreeOf: first.checkoutId },
      ],
    });
    expect(sectionFor(first).getByText(/also detaches/)).toBeVisible();
    expect(sectionFor(first).getByRole("button", { name: "Staged changes" })).toBeEnabled();
    expect(sectionFor(second).getByText(/Files only/)).toBeVisible();
    expect(sectionFor(second).queryByRole("button", { name: /staged changes/i })).toBeNull();
    expect(sectionFor(second).getByRole("textbox")).toBeEnabled();
  });

  it("can dismiss a stalled repository read and ignore its late result", async () => {
    const { user, execute, onClose } = await setup();
    const pending = Promise.withResolvers<ReturnType<typeof decodeThreadRepositoryResult>>();
    execute.mockReturnValueOnce(pending.promise);
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    const signal = execute.mock.lastCall?.[1];
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
    expect(signal?.aborted).toBe(true);
    await act(async () => pending.resolve(decodeThreadRepositoryResult(selection)));
    expect(screen.queryByText(first.canonicalRoot)).toBeNull();
  });

  it("uses a fresh picker receipt, handles cancellation and removes only the selected checkout", async () => {
    const { user, execute, selectProjectRoot, updated } = await setup({
      ...selection,
      selectionVersion: 1,
      repositories: [first],
    });
    const attach = screen.getByRole("button", { name: "Attach repository" });
    selectProjectRoot.mockResolvedValueOnce({ kind: "cancelled" });
    await user.click(attach);
    expect(execute).toHaveBeenCalledTimes(1);
    const receiptId = "A".repeat(43);
    selectProjectRoot.mockResolvedValueOnce({ kind: "selected", receiptId, displayName: "client" });
    updated(2, [first, second]);
    await user.click(attach);
    expect(selectProjectRoot).toHaveBeenCalledWith("code");
    expect(execute).toHaveBeenNthCalledWith(
      2,
      {
        kind: THREAD_COMMAND.checkout.selectRepository,
        threadId,
        expectedVersion: 7,
        expectedSelectionVersion: 1,
        receiptId,
      },
      expect.any(AbortSignal),
    );
    updated(3, [second]);
    await user.click(
      within(screen.getByRole("region", { name: first.canonicalRoot })).getByRole("button", {
        name: "Remove",
      }),
    );
    expect(execute).toHaveBeenNthCalledWith(
      4,
      {
        kind: THREAD_COMMAND.checkout.removeRepository,
        threadId,
        expectedVersion: 7,
        expectedSelectionVersion: 2,
        checkoutId: first.checkoutId,
      },
      expect.any(AbortSignal),
    );
    expect(screen.queryByText(first.canonicalRoot)).toBeNull();
    expect(screen.getByText(second.canonicalRoot)).toBeVisible();
  });

  it("attaches a plain folder with a Code picker receipt and no implicit grants", async () => {
    const { user, execute, selectProjectRoot, updated } = await setup({
      ...selection,
      selectionVersion: 0,
      repositories: [],
    });
    const attach = screen.getByRole("button", { name: "Attach folder" });
    selectProjectRoot.mockResolvedValueOnce({ kind: "cancelled" });
    await user.click(attach);
    expect(execute).toHaveBeenCalledTimes(1);
    const receiptId = "E".repeat(43);
    selectProjectRoot.mockResolvedValueOnce({ kind: "selected", receiptId, displayName: "notes" });
    updated(1, [verifiedFolder]);
    await user.click(attach);
    expect(selectProjectRoot).toHaveBeenLastCalledWith("code");
    expect(execute).toHaveBeenNthCalledWith(
      2,
      {
        kind: THREAD_COMMAND.checkout.selectFolder,
        threadId,
        expectedVersion: 7,
        expectedSelectionVersion: 0,
        receiptId,
      },
      expect.any(AbortSignal),
    );
    const section = sectionFor(folder);
    expect(section.getByText("Plain folder")).toBeVisible();
    expect(section.queryByText("No commits")).toBeNull();
    expect(section.getByRole("combobox", { name: "File access" })).toHaveTextContent("Inspect");
    expect(section.getByRole("combobox", { name: "Agent access" })).toHaveTextContent("Off");
    expect(section.queryByLabelText("File path")).toBeNull();
    expect(execute).toHaveBeenCalledTimes(3);
    updated(2, []);
    await user.click(section.getByRole("button", { name: "Remove" }));
    expect(execute).toHaveBeenNthCalledWith(
      4,
      {
        kind: THREAD_COMMAND.checkout.removeRepository,
        threadId,
        expectedVersion: 7,
        expectedSelectionVersion: 1,
        checkoutId: folder.checkoutId,
      },
      expect.any(AbortSignal),
    );
    expect(screen.queryByText(folder.canonicalRoot)).toBeNull();
  });

  it.each([second, editableFolder])(
    "grants agent access only to $canonicalRoot and shows revocation after lowering file access",
    async (target) => {
      const { user, execute, updated } = await setup({
        ...selection,
        repositories: [first, target],
      });
      const agent = (repo: typeof first | typeof editableFolder) =>
        sectionFor(repo).getByRole("combobox", { name: "Agent access" });
      expect(agent(first)).toHaveTextContent("Off");
      expect(agent(target)).toHaveTextContent("Off");
      updated(3, [first, { ...target, agentAccess: "edit" }]);
      await user.click(agent(target));
      await user.click(await screen.findByRole("option", { name: "Edit" }));
      await waitFor(() => expect(agent(target)).toHaveTextContent("Edit"));
      expect(agent(first)).toHaveTextContent("Off");
      expect(execute).toHaveBeenNthCalledWith(
        2,
        {
          kind: THREAD_COMMAND.checkout.setRepositoryAgentAccess,
          threadId,
          expectedVersion: 7,
          expectedSelectionVersion: 2,
          checkoutId: target.checkoutId,
          agentAccess: "edit",
        },
        expect.any(AbortSignal),
      );
      updated(4, [first, { ...target, fileAccess: "read", agentAccess: "off" }]);
      await user.click(sectionFor(target).getByRole("combobox", { name: "File access" }));
      await user.click(await screen.findByRole("option", { name: "Read" }));
      await waitFor(() => expect(agent(target)).toHaveTextContent("Off"));
      expect(execute).toHaveBeenNthCalledWith(
        4,
        {
          kind: THREAD_COMMAND.checkout.setRepositoryAccess,
          threadId,
          expectedVersion: 7,
          expectedSelectionVersion: 3,
          checkoutId: target.checkoutId,
          fileAccess: "read",
        },
        expect.any(AbortSignal),
      );
      await user.click(agent(target));
      expect(await screen.findByRole("option", { name: "Edit" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      expect(screen.getByRole("option", { name: "Read" })).not.toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await user.keyboard("{Escape}");
      expect(execute).toHaveBeenCalledTimes(5);
    },
  );

  it("allows explicit agent Read on a folder in Plan and keeps files read-only", async () => {
    const { user, execute, updated } = await setup(
      { ...selection, repositories: [editableFolder] },
      true,
    );
    const agent = () => sectionFor(folder).getByRole("combobox", { name: "Agent access" });
    await user.click(agent());
    expect(await screen.findByRole("option", { name: "Edit" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    updated(3, [{ ...editableFolder, agentAccess: "read" }]);
    await user.click(screen.getByRole("option", { name: "Read" }));
    await waitFor(() => expect(agent()).toHaveTextContent("Read"));
    expect(execute).toHaveBeenNthCalledWith(
      2,
      {
        kind: THREAD_COMMAND.checkout.setRepositoryAgentAccess,
        threadId,
        expectedVersion: 7,
        expectedSelectionVersion: 2,
        checkoutId: folder.checkoutId,
        agentAccess: "read",
      },
      expect.any(AbortSignal),
    );
    execute.mockResolvedValueOnce(
      decodeThreadRepositoryResult({
        ...file,
        checkoutId: folder.checkoutId,
        selectionVersion: 3,
      }),
    );
    const section = sectionFor(folder);
    await user.type(section.getByLabelText("File path"), file.relativePath);
    await user.click(section.getByRole("button", { name: "Open file" }));
    expect(section.getByLabelText(file.relativePath)).toHaveAttribute("readonly");
    expect(section.queryByRole("button", { name: "Save file" })).toBeNull();
  });

  it("allows removal but no new file or agent grants for an unavailable folder", async () => {
    const { user, execute } = await setup({ ...selection, repositories: [folder] });
    const section = sectionFor(folder);
    expect(section.getByText("Plain folder unavailable")).toBeVisible();
    expect(section.getByRole("button", { name: "Remove" })).toBeEnabled();
    expect(section.queryByLabelText("File path")).toBeNull();
    for (const name of ["File access", "Agent access"]) {
      await user.click(section.getByRole("combobox", { name }));
      for (const choice of ["Read", "Edit"]) {
        expect(await screen.findByRole("option", { name: choice })).toHaveAttribute(
          "aria-disabled",
          "true",
        );
      }
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    }
    expect(execute).toHaveBeenCalledOnce();
  });

  it("keeps same-path changes grouped by checkout and rejects mismatched or stale responses", async () => {
    const { user, execute } = await setup();
    for (const repo of [first, second]) {
      const diff = {
        ...envelope,
        kind: "thread-repository-diff",
        checkoutId: repo.checkoutId,
        scope: "unstaged",
        paths: ["notes.md"],
        diff: { text: "changes in " + repo.canonicalRoot, truncated: false, byteLength: 45 },
      };
      execute.mockResolvedValueOnce(decodeThreadRepositoryResult(diff));
      const section = within(screen.getByRole("region", { name: repo.canonicalRoot }));
      await user.click(section.getByRole("button", { name: "Unstaged changes" }));
      expect(execute).toHaveBeenLastCalledWith(
        {
          kind: THREAD_COMMAND.checkout.readRepositoryDiff,
          threadId,
          expectedVersion: 7,
          expectedSelectionVersion: 2,
          checkoutId: repo.checkoutId,
          scope: "unstaged",
        },
        expect.any(AbortSignal),
      );
      expect(section.getByText(diff.diff.text)).toBeVisible();
      // An older host returns a readable diff without an index receipt.
      expect(section.queryByRole("button", { name: "Stage changes" })).toBeNull();
    }
    expect(screen.getAllByText(/^changes in /)).toHaveLength(2);
    const firstSection = within(screen.getByRole("region", { name: first.canonicalRoot }));
    await user.type(firstSection.getByLabelText("File path"), "notes.md");
    for (const mismatch of [file, { ...file, checkoutId: first.checkoutId, selectionVersion: 1 }]) {
      execute.mockResolvedValueOnce(decodeThreadRepositoryResult(mismatch));
      await user.click(firstSection.getByRole("button", { name: "Open file" }));
      expect(screen.queryByDisplayValue(file.text)).toBeNull();
      expect(screen.getByText(/Could not verify/)).toBeVisible();
    }
  });

  it.each([
    { scope: "unstaged", show: "Unstaged changes", action: "Stage changes" },
    { scope: "staged", show: "Staged changes", action: "Unstage changes" },
  ])(
    "confirms $action for the reviewed checkout, then refreshes",
    async ({ scope, show, action }) => {
      const { user, execute } = await setup();
      execute.mockResolvedValueOnce(decodeThreadRepositoryResult({ ...reviewed, scope }));
      const section = sectionFor(second);
      await user.click(section.getByRole("button", { name: show }));
      const ask = async () => {
        await user.click(await section.findByRole("button", { name: action }));
        return screen.findByRole("dialog", { name: action + "?" });
      };
      const confirmation = await ask();
      expect(confirmation).toHaveAccessibleDescription(
        expect.stringContaining(scope + " diff for " + second.canonicalRoot),
      );
      expect(execute).toHaveBeenCalledTimes(2);
      await user.click(within(confirmation).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: action + "?" })).toBeNull());
      expect(execute).toHaveBeenCalledTimes(2);
      execute
        .mockResolvedValueOnce(
          decodeThreadRepositoryResult({
            ...envelope,
            kind: "thread-repository-index-updated",
            checkoutId: second.checkoutId,
            scope,
          }),
        )
        .mockResolvedValueOnce(decodeThreadRepositoryResult(selection));
      await user.click(within(await ask()).getByRole("button", { name: action }));
      expect(execute).toHaveBeenNthCalledWith(
        3,
        {
          kind: THREAD_COMMAND.checkout.updateRepositoryIndex,
          threadId,
          expectedVersion: 7,
          expectedSelectionVersion: 2,
          checkoutId: second.checkoutId,
          scope,
          indexReceipt: reviewed.indexReceipt,
        },
        expect.any(AbortSignal),
      );
      await waitFor(() => expect(execute).toHaveBeenCalledTimes(4));
      expect(execute).toHaveBeenLastCalledWith(
        { kind: THREAD_COMMAND.checkout.readRepositories, threadId, expectedVersion: 7 },
        expect.any(AbortSignal),
      );
      expect(screen.queryByText(reviewed.diff.text)).toBeNull();
    },
  );

  it("drops an open confirmation when the thread version changes", async () => {
    const { user, execute, setVersion } = await setup();
    execute.mockResolvedValueOnce(decodeThreadRepositoryResult(reviewed));
    const section = sectionFor(second);
    await user.click(section.getByRole("button", { name: "Unstaged changes" }));
    await user.click(await section.findByRole("button", { name: "Stage changes" }));
    expect(await screen.findByRole("dialog", { name: "Stage changes?" })).toBeVisible();
    setVersion(8);
    expect(screen.queryByRole("dialog", { name: "Stage changes?" })).toBeNull();
    expect(screen.queryByText(reviewed.diff.text)).toBeNull();
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("clears the reviewed diff and rejects an index response for a different checkout", async () => {
    const { user, execute } = await setup();
    execute.mockResolvedValueOnce(decodeThreadRepositoryResult(reviewed)).mockResolvedValueOnce(
      decodeThreadRepositoryResult({
        ...envelope,
        kind: "thread-repository-index-updated",
        checkoutId: first.checkoutId,
        scope: reviewed.scope,
      }),
    );
    const section = sectionFor(second);
    await user.click(section.getByRole("button", { name: "Unstaged changes" }));
    await user.click(await section.findByRole("button", { name: "Stage changes" }));
    const confirmation = await screen.findByRole("dialog", { name: "Stage changes?" });
    await user.click(within(confirmation).getByRole("button", { name: "Stage changes" }));
    expect(await screen.findByText(/Could not verify/)).toBeVisible();
    expect(screen.queryByText(reviewed.diff.text)).toBeNull();
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it("withholds staging for read-only checkouts and partial diffs even with a receipt", async () => {
    const { user, execute } = await setup();
    for (const repo of [first, second]) {
      const diff = { ...reviewed.diff, truncated: repo === second };
      execute.mockResolvedValueOnce(
        decodeThreadRepositoryResult({ ...reviewed, checkoutId: repo.checkoutId, diff }),
      );
      const section = sectionFor(repo);
      await user.click(section.getByRole("button", { name: "Unstaged changes" }));
      expect(await section.findByText(diff.text)).toBeVisible();
      expect(section.queryByRole("button", { name: "Stage changes" })).toBeNull();
    }
  });

  it.each([second, editableFolder])("keeps edits on conflict in $canonicalRoot", async (target) => {
    const { user, execute, onClose } = await setup({ ...selection, repositories: [first, target] });
    const section = sectionFor(target);
    expect(section.queryAllByRole("button", { name: /staged? changes/i })).toHaveLength(
      "plainFolder" in target ? 0 : 2,
    );
    expect(sectionFor(first).getByRole("button", { name: "Staged changes" })).toBeEnabled();
    execute.mockResolvedValueOnce(
      decodeThreadRepositoryResult({ ...file, checkoutId: target.checkoutId }),
    );
    await user.type(section.getByLabelText("File path"), "notes.md");
    await user.click(section.getByRole("button", { name: "Open file" }));
    expect(execute).toHaveBeenLastCalledWith(
      {
        kind: THREAD_COMMAND.checkout.openRepositoryFile,
        threadId,
        expectedVersion: 7,
        expectedSelectionVersion: 2,
        checkoutId: target.checkoutId,
        relativePath: file.relativePath,
      },
      expect.any(AbortSignal),
    );
    const editor = section.getByLabelText("notes.md");
    await user.type(editor, "!");
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Attach folder" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Attach repository" })).toBeDisabled();
    expect(section.getByRole("button", { name: "Remove" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).not.toHaveBeenCalled();
    const save = {
      ...envelope,
      checkoutId: target.checkoutId,
      relativePath: file.relativePath,
      kind: "thread-repository-file-saved",
    };
    execute.mockResolvedValueOnce(
      decodeThreadRepositoryResult({
        ...save,
        result: { status: "conflict", failure: { category: "conflict", code: "changed" } },
      }),
    );
    await user.click(section.getByRole("button", { name: "Save file" }));
    expect(execute).toHaveBeenLastCalledWith(
      {
        kind: THREAD_COMMAND.checkout.saveRepositoryFile,
        threadId,
        expectedVersion: 7,
        expectedSelectionVersion: 2,
        checkoutId: target.checkoutId,
        relativePath: file.relativePath,
        text: "test!",
        expectedIdentity: metadata.identity,
        expectedDigest: metadata.digest,
      },
      expect.any(AbortSignal),
    );
    expect(screen.getByText(/The file changed/)).toBeVisible();
    expect(editor).toHaveValue("test!");
    await user.click(section.getByRole("button", { name: "Discard edit" }));
    expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
  });

  it("protects unsaved edits on window close and clears a stale diff after saving CRLF text", async () => {
    const { user, execute } = await setup();
    const section = within(screen.getByRole("region", { name: second.canonicalRoot }));
    execute.mockResolvedValueOnce(decodeThreadRepositoryResult({ ...file, text: "a\r\nb" }));
    await user.type(section.getByLabelText("File path"), "notes.md");
    await user.click(section.getByRole("button", { name: "Open file" }));
    execute.mockResolvedValueOnce(decodeThreadRepositoryResult(reviewed));
    await user.click(section.getByRole("button", { name: "Unstaged changes" }));
    expect(await section.findByRole("button", { name: "Stage changes" })).toBeEnabled();
    await user.type(section.getByLabelText("notes.md"), "!");
    expect(section.queryByRole("button", { name: "Stage changes" })).toBeNull();
    expect(section.getByRole("combobox", { name: "Agent access" })).toBeDisabled();
    const closing = confirmFilesClose(filesCloseScope(undefined, threadId));
    expect(filesClosePromptSnapshot()?.name).toBe("notes.md");
    filesClosePromptSnapshot()?.answer("cancel");
    expect(await closing).toBe(false);
    execute.mockResolvedValueOnce(
      decodeThreadRepositoryResult({
        ...envelope,
        checkoutId: second.checkoutId,
        relativePath: file.relativePath,
        kind: "thread-repository-file-saved",
        result: { status: "completed", metadata: { ...metadata, byteLength: 5 } },
      }),
    );
    await act(async () => {
      const retry = confirmFilesClose();
      filesClosePromptSnapshot()?.answer("save");
      expect(await retry).toBe(true);
    });
    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        checkoutId: second.checkoutId,
        text: "a\r\nb!",
        expectedDigest: metadata.digest,
      }),
      expect.any(AbortSignal),
    );
    expect(section.queryByText(reviewed.diff.text)).toBeNull();
    expect(section.getByRole("button", { name: "Save file" })).toBeDisabled();
  });

  it("keeps Inspect file-free and disables Edit under Plan even for previously editable files", async () => {
    const { user, execute } = await setup(
      { ...selection, repositories: [{ ...first, fileAccess: "inspect" }, second] },
      true,
    );
    const one = within(screen.getByRole("region", { name: first.canonicalRoot }));
    expect(one.queryByLabelText("File path")).toBeNull();
    await user.click(one.getByRole("combobox", { name: "File access" }));
    expect(await screen.findByRole("option", { name: "Edit" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    const two = within(screen.getByRole("region", { name: second.canonicalRoot }));
    for (const section of [one, two]) {
      await user.click(section.getByRole("combobox", { name: "Agent access" }));
      expect(await screen.findByRole("option", { name: "Edit" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      if (section === one)
        expect(screen.getByRole("option", { name: "Read" })).toHaveAttribute(
          "aria-disabled",
          "true",
        );
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    }
    execute.mockResolvedValueOnce(decodeThreadRepositoryResult(reviewed));
    await user.click(two.getByRole("button", { name: "Unstaged changes" }));
    expect(await two.findByText(reviewed.diff.text)).toBeVisible();
    expect(two.queryByRole("button", { name: "Stage changes" })).toBeNull();
    execute.mockResolvedValueOnce(decodeThreadRepositoryResult(file));
    await user.type(two.getByLabelText("File path"), "notes.md");
    await user.click(two.getByRole("button", { name: "Open file" }));
    expect(two.getByLabelText("notes.md")).toHaveAttribute("readonly");
    expect(two.queryByRole("button", { name: "Save file" })).toBeNull();
  });
});
