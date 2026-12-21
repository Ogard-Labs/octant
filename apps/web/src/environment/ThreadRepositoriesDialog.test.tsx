import {
  decodeCodeCheckoutId,
  decodeCodeThreadId,
  decodeCodeThreadRepositoryResult,
} from "@octant/contracts/code";
import { decodeAggregateVersion } from "@octant/contracts/events";
import { decodeBindingRevisionId } from "@octant/contracts/projects";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  confirmFilesClose,
  filesClosePromptSnapshot,
  filesCloseScope,
} from "../code/filesCloseGuard";
import ThreadRepositoriesDialog, { type RepositoryControls } from "./ThreadRepositoriesDialog";

const threadId = decodeCodeThreadId("00000000-0000-4000-8000-000000000701");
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

async function setup(initial: object = selection, plan = false) {
  const execute = vi
    .fn<RepositoryControls["client"]["execute"]>()
    .mockResolvedValueOnce(decodeCodeThreadRepositoryResult(initial));
  const selectProjectRoot = vi.fn<RepositoryControls["bridge"]["selectProjectRoot"]>();
  const onClose = vi.fn();
  const user = userEvent.setup();
  const { unmount } = render(
    <ThreadRepositoriesDialog
      client={{ execute }}
      bridge={{ selectProjectRoot }}
      plan={plan}
      threadId={threadId}
      checkoutId={decodeCodeCheckoutId("00000000-0000-4000-8000-000000000704")}
      bindingRevisionId={decodeBindingRevisionId("00000000-0000-4000-8000-000000000705")}
      version={decodeAggregateVersion(7)}
      onClose={onClose}
    />,
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Attach repository" })).toBeEnabled(),
  );
  expect(execute).toHaveBeenCalledWith(
    { kind: "read-code-thread-repositories", threadId, expectedVersion: 7 },
    expect.any(AbortSignal),
  );
  return { execute, user, selectProjectRoot, onClose, unmount };
}

describe("thread repository controls", () => {
  it("can dismiss a stalled repository read and ignore its late result", async () => {
    const { user, execute, onClose } = await setup();
    const pending = Promise.withResolvers<ReturnType<typeof decodeCodeThreadRepositoryResult>>();
    execute.mockReturnValueOnce(pending.promise);
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    const signal = execute.mock.lastCall?.[1];
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
    expect(signal?.aborted).toBe(true);
    await act(async () => pending.resolve(decodeCodeThreadRepositoryResult(selection)));
    expect(screen.queryByText(first.canonicalRoot)).toBeNull();
  });

  it("uses a fresh picker receipt, handles cancellation and removes only the selected checkout", async () => {
    const { user, execute, selectProjectRoot } = await setup({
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
    execute
      .mockResolvedValueOnce(
        decodeCodeThreadRepositoryResult({ ...envelope, kind: "thread-repositories-updated" }),
      )
      .mockResolvedValueOnce(decodeCodeThreadRepositoryResult(selection));
    await user.click(attach);
    expect(selectProjectRoot).toHaveBeenCalledWith("code");
    expect(execute).toHaveBeenNthCalledWith(
      2,
      {
        kind: "select-code-thread-repository",
        threadId,
        expectedVersion: 7,
        expectedSelectionVersion: 1,
        receiptId,
      },
      expect.any(AbortSignal),
    );
    execute
      .mockResolvedValueOnce(
        decodeCodeThreadRepositoryResult({
          ...envelope,
          selectionVersion: 3,
          kind: "thread-repositories-updated",
        }),
      )
      .mockResolvedValueOnce(
        decodeCodeThreadRepositoryResult({
          ...selection,
          selectionVersion: 3,
          repositories: [second],
        }),
      );
    await user.click(
      within(screen.getByRole("region", { name: first.canonicalRoot })).getByRole("button", {
        name: "Remove",
      }),
    );
    expect(execute).toHaveBeenNthCalledWith(
      4,
      {
        kind: "remove-code-thread-repository",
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
      execute.mockResolvedValueOnce(decodeCodeThreadRepositoryResult(diff));
      const section = within(screen.getByRole("region", { name: repo.canonicalRoot }));
      await user.click(section.getByRole("button", { name: "Unstaged changes" }));
      expect(execute).toHaveBeenLastCalledWith(
        {
          kind: "read-code-thread-repository-diff",
          threadId,
          expectedVersion: 7,
          expectedSelectionVersion: 2,
          checkoutId: repo.checkoutId,
          scope: "unstaged",
        },
        expect.any(AbortSignal),
      );
      expect(section.getByText(diff.diff.text)).toBeVisible();
    }
    expect(screen.getAllByText(/^changes in /)).toHaveLength(2);
    const firstSection = within(screen.getByRole("region", { name: first.canonicalRoot }));
    await user.type(firstSection.getByLabelText("File path"), "notes.md");
    for (const mismatch of [file, { ...file, checkoutId: first.checkoutId, selectionVersion: 1 }]) {
      execute.mockResolvedValueOnce(decodeCodeThreadRepositoryResult(mismatch));
      await user.click(firstSection.getByRole("button", { name: "Open file" }));
      expect(screen.queryByDisplayValue(file.text)).toBeNull();
      expect(screen.getByText(/Could not verify/)).toBeVisible();
    }
  });

  it("saves against the opened identity and preserves edits on conflict", async () => {
    const { user, execute, onClose } = await setup();
    const section = within(screen.getByRole("region", { name: second.canonicalRoot }));
    execute.mockResolvedValueOnce(decodeCodeThreadRepositoryResult(file));
    await user.type(section.getByLabelText("File path"), "notes.md");
    await user.click(section.getByRole("button", { name: "Open file" }));
    const editor = section.getByLabelText("notes.md");
    await user.type(editor, "!");
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).not.toHaveBeenCalled();
    const save = {
      ...envelope,
      checkoutId: second.checkoutId,
      relativePath: file.relativePath,
      kind: "thread-repository-file-saved",
    };
    execute.mockResolvedValueOnce(
      decodeCodeThreadRepositoryResult({
        ...save,
        result: { status: "conflict", failure: { category: "conflict", code: "changed" } },
      }),
    );
    await user.click(section.getByRole("button", { name: "Save file" }));
    expect(execute).toHaveBeenLastCalledWith(
      {
        kind: "save-code-thread-repository-file",
        threadId,
        expectedVersion: 7,
        expectedSelectionVersion: 2,
        checkoutId: second.checkoutId,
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
    execute.mockResolvedValueOnce(decodeCodeThreadRepositoryResult({ ...file, text: "a\r\nb" }));
    await user.type(section.getByLabelText("File path"), "notes.md");
    await user.click(section.getByRole("button", { name: "Open file" }));
    execute.mockResolvedValueOnce(
      decodeCodeThreadRepositoryResult({
        ...envelope,
        checkoutId: second.checkoutId,
        kind: "thread-repository-diff",
        scope: "unstaged",
        paths: ["notes.md"],
        diff: { text: "previous changes", truncated: false, byteLength: 16 },
      }),
    );
    await user.click(section.getByRole("button", { name: "Unstaged changes" }));
    expect(section.getByText("previous changes")).toBeVisible();
    await user.type(section.getByLabelText("notes.md"), "!");
    const closing = confirmFilesClose(filesCloseScope(undefined, threadId));
    expect(filesClosePromptSnapshot()?.name).toBe("notes.md");
    filesClosePromptSnapshot()?.answer("cancel");
    expect(await closing).toBe(false);
    execute.mockResolvedValueOnce(
      decodeCodeThreadRepositoryResult({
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
    expect(section.queryByText("previous changes")).toBeNull();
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
    const two = within(screen.getByRole("region", { name: second.canonicalRoot }));
    execute.mockResolvedValueOnce(decodeCodeThreadRepositoryResult(file));
    await user.type(two.getByLabelText("File path"), "notes.md");
    await user.click(two.getByRole("button", { name: "Open file" }));
    expect(two.getByLabelText("notes.md")).toHaveAttribute("readonly");
    expect(two.queryByRole("button", { name: "Save file" })).toBeNull();
  });
});
