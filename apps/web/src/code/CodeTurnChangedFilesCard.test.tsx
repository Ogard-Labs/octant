import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { decodeCodeConversationPage } from "@octant/contracts/code-operations";
import { describe, expect, it, vi } from "vitest";
import { CodeTurnChangedFilesCard } from "./CodeTurnChangedFilesCard";

type ChangedFiles = NonNullable<
  ReturnType<typeof decodeCodeConversationPage>["turns"][number]["changedFiles"]
>;

function record(paths: ReadonlyArray<string>, extra: Partial<ChangedFiles> = {}): ChangedFiles {
  const page = decodeCodeConversationPage({
    version: 3,
    threadId: "90000000-0000-4000-8000-000000000002",
    turns: [
      {
        operationId: "90000000-0000-4000-8000-000000000011",
        providerInstanceId: "90000000-0000-4000-8000-000000000012",
        modelId: "model-one",
        sessionId: "90000000-0000-4000-8000-000000000004",
        prompt: {
          contentId: "90000000-0000-4000-8000-000000000013",
          digest: "d".repeat(64),
          byteLength: 4,
        },
        assistant: [],
        status: "completed",
        startedAt: "2026-07-21T12:00:00.000Z",
        updatedAt: "2026-07-21T12:01:00.000Z",
        changedFiles: {
          files: paths.map((path, index) => ({ path, insertions: index + 1, deletions: index })),
          total: paths.length,
          truncated: false,
          ...extra,
        },
      },
    ],
    nextCursor: 1,
    hasMore: false,
  });
  const changedFiles = page.turns[0]?.changedFiles;
  if (changedFiles === undefined) throw new Error("fixture lost its record");
  return changedFiles;
}

describe("the files a Code turn changed", () => {
  it("names each path with its line counts, and never says who wrote it", () => {
    render(<CodeTurnChangedFilesCard changedFiles={record(["src/app.ts", "README.md"])} />);

    const card = screen.getByRole("region", { name: "Files changed while this ran" });
    expect(within(card).getByRole("heading")).toHaveTextContent("2 files changed while this ran");
    const rows = within(card).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("src/app.ts");
    expect(rows[0]).toHaveTextContent("+1");
    expect(rows[1]).toHaveTextContent("README.md");
    expect(rows[1]).toHaveTextContent("−1");
    // A side with no lines says nothing rather than "−0".
    expect(rows[0]).not.toHaveTextContent("−");
    // An observation, not an attribution: another process may have written it.
    expect(card).not.toHaveTextContent(/wrote|created|edited by/i);
  });

  it("folds a long list behind one line so it cannot bury the reply", async () => {
    const user = userEvent.setup();
    const paths = Array.from({ length: 8 }, (_, index) => `src/file-${index}.ts`);
    render(<CodeTurnChangedFilesCard changedFiles={record(paths)} />);

    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    const fold = screen.getByRole("button", { name: "Show 3 more" });
    expect(fold).toHaveAttribute("aria-expanded", "false");
    await user.click(fold);
    expect(screen.getAllByRole("listitem")).toHaveLength(8);
    expect(screen.getByRole("button", { name: "Show fewer" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("says when the list is incomplete instead of summing what it never saw", () => {
    render(
      <CodeTurnChangedFilesCard
        changedFiles={record(["src/app.ts"], { total: 40, truncated: true })}
      />,
    );

    expect(screen.getByRole("heading")).toHaveTextContent("40 files changed while this ran");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Showing 1 of 40. Review shows the current checkout comparison.",
    );
    // A total over one listed row would read as the whole change's size.
    expect(screen.getByRole("heading").parentElement).not.toHaveTextContent("+1");
  });

  it("marks a binary file rather than printing zero lines for it", () => {
    const changedFiles = record(["assets/logo.png"]);
    render(
      <CodeTurnChangedFilesCard
        changedFiles={{
          ...changedFiles,
          files: changedFiles.files.map((file) => ({ ...file, binary: true as const })),
        }}
      />,
    );
    expect(screen.getByRole("listitem")).toHaveTextContent("Binary");
  });

  it("groups multi-repository changed files by repository and passes the file's checkout on review", async () => {
    const user = userEvent.setup();
    const onReviewFile = vi.fn();
    const checkoutA = "90000000-0000-4000-8000-000000000021" as never;
    const checkoutB = "90000000-0000-4000-8000-000000000022" as never;
    const base = record(["src/a.ts", "src/b.ts"]);
    render(
      <CodeTurnChangedFilesCard
        changedFiles={{
          ...base,
          files: [
            { ...base.files[0]!, repository: "repo-a", checkoutId: checkoutA },
            { ...base.files[1]!, repository: "repo-b", checkoutId: checkoutB },
          ],
        }}
        onReviewFile={onReviewFile}
      />,
    );

    expect(screen.getByRole("heading", { name: "repo-a" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "repo-b" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Review src/b.ts in repo-b" }));
    expect(onReviewFile).toHaveBeenCalledWith("src/b.ts", checkoutB);
  });

  it("draws file-type icons for edited paths and wires Review and Undo actions in the header", async () => {
    const user = userEvent.setup();
    const onReviewAll = vi.fn();
    const onUndo = vi.fn();
    const { container } = render(
      <CodeTurnChangedFilesCard
        changedFiles={record(["src/app.ts", "styles/main.css", "README.md"])}
        onReviewAll={onReviewAll}
        onUndo={onUndo}
      />,
    );

    const kinds = [...container.querySelectorAll(".code-turn-files__icon")].map((icon) =>
      icon.getAttribute("data-file-kind"),
    );
    expect(kinds).toEqual(["typescript", "style", "document"]);
    expect(container).not.toHaveTextContent(/Checkout-only observation/i);

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Review" }));
    expect(onReviewAll).toHaveBeenCalledOnce();
  });
});
