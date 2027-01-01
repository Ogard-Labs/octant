import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RewindDialog, composerAfterRewind } from "./RewindDialog";

describe("composerAfterRewind", () => {
  it("returns the rewound message and keeps a draft the person was already writing below it", () => {
    expect(composerAfterRewind("rewrite the parser", "")).toBe("rewrite the parser");
    expect(composerAfterRewind("rewrite the parser", "  ")).toBe("rewrite the parser");
    expect(composerAfterRewind("rewrite the parser", "and add tests")).toBe(
      "rewrite the parser\n\nand add tests",
    );
  });
});

it("promises the message back only where the person wrote it", () => {
  const dialog = (returnsMessage: boolean) => (
    <RewindDialog
      busy={false}
      files={{ kind: "unchanged" }}
      onClose={() => undefined}
      onRewind={() => undefined}
      open
      removedTurns={1}
      returnsMessage={returnsMessage}
    />
  );
  const { rerender } = render(dialog(true));
  expect(screen.getByText(/your message comes back to the composer/)).toBeVisible();
  rerender(dialog(false));
  expect(screen.getByText(/They stop reaching the model\.$/)).toBeVisible();
});

describe("Rewind file selection", () => {
  it("keeps the folder opt-in available when every changed path matches", async () => {
    const user = userEvent.setup();
    const onRewind = vi.fn();
    render(
      <RewindDialog
        open
        busy={false}
        onClose={vi.fn()}
        onRewind={onRewind}
        removedTurns={1}
        returnsMessage
        files={{
          kind: "changes",
          previewOperationId: "preview" as never,
          total: 1,
          threadPaths: ["mine.ts"],
          otherPaths: [],
        }}
      />,
    );
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.queryByText(/Other edits/)).toBeNull();
    const checkbox = dialog.getByRole("checkbox", { name: "Restore the whole folder" });
    expect(checkbox).not.toBeChecked();
    const confirm = dialog.getByRole("button", { name: "Rewind and restore files" });
    await user.click(confirm);
    expect(onRewind).toHaveBeenLastCalledWith("both", "thread");
    await user.click(checkbox);
    expect(dialog.getByText(/also overwrites/)).toBeVisible();
    await user.click(confirm);
    expect(onRewind).toHaveBeenLastCalledWith("both", "folder");
  });

  it.each([true, false])(
    "only offers the whole folder after an explicit choice (matching files %s)",
    async (matches) => {
      const user = userEvent.setup();
      const onRewind = vi.fn();
      const threadPaths = matches ? ["src/parser.ts"] : [];
      render(
        <RewindDialog
          open
          busy={false}
          onClose={vi.fn()}
          onRewind={onRewind}
          removedTurns={2}
          returnsMessage
          files={{
            kind: "changes",
            previewOperationId: "preview" as never,
            total: threadPaths.length + 3,
            threadPaths,
            otherPaths: ["notes.txt", "other/thread.ts"],
          }}
        />,
      );
      const dialog = within(await screen.findByRole("dialog"));
      // With no file to put back on its own, the choice that works comes first.
      if (!matches) {
        expect(dialog.getByRole("button", { name: "Rewind" })).toBeEnabled();
        await user.click(dialog.getByText("Conversation and files"));
      }
      const checkbox = dialog.getByRole("checkbox", { name: "Restore the whole folder" });
      expect(checkbox).not.toBeChecked();
      expect(dialog.getByText("Other edits").parentElement).toHaveTextContent("Stays");
      expect(dialog.getByText("and 1 more")).toBeVisible();
      const confirm = dialog.getByRole("button", { name: "Rewind and restore files" });
      if (!matches) {
        expect(confirm).toBeDisabled();
        expect(confirm).toHaveAccessibleDescription(
          "Tick Restore the whole folder, or choose Conversation only.",
        );
      }
      await user.click(checkbox);
      expect(dialog.getByText("Other edits").parentElement).toHaveTextContent("Goes back");
      expect(dialog.getByText(/also overwrites/)).toBeVisible();
      await user.click(confirm);
      expect(onRewind).toHaveBeenCalledWith("both", "folder");
      await user.click(dialog.getByText("Files only"));
      expect(checkbox).not.toBeChecked();
      if (matches) {
        await user.click(dialog.getByRole("button", { name: "Restore files" }));
        expect(onRewind).toHaveBeenLastCalledWith("files", "thread");
      }
    },
  );

  it.each([
    [["mine.ts"], [], "The files below go back to how they were before it."],
    [
      ["mine.ts"],
      ["notes.txt"],
      "The files changed during this thread’s turns go back to how they were before it.",
    ],
    [[], ["notes.txt"], "The files below stay as they are."],
  ])("says what happens to the files it lists (%s, %s)", async (threadPaths, otherPaths, said) => {
    const user = userEvent.setup();
    render(
      <RewindDialog
        open
        busy={false}
        onClose={vi.fn()}
        onRewind={vi.fn()}
        removedTurns={1}
        returnsMessage
        files={{
          kind: "changes",
          previewOperationId: "preview" as never,
          total: threadPaths.length + otherPaths.length,
          threadPaths,
          otherPaths,
        }}
      />,
    );
    const dialog = within(await screen.findByRole("dialog"));
    await user.click(dialog.getByText("Conversation and files"));
    expect(dialog.getByText(/This removes this message/)).toHaveTextContent(said);
    // Ticking the whole folder takes every listed file back.
    await user.click(dialog.getByRole("checkbox", { name: "Restore the whole folder" }));
    expect(dialog.getByText(/This removes this message/)).toHaveTextContent(
      "The files below go back to how they were before it.",
    );
  });
});
