import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DiffDisplayMaskContext } from "./diffDisplayMask";
import { UnifiedDiffList } from "./UnifiedDiffList";
import { parseUnifiedDiff } from "./unifiedDiff";

// Keep the changed lines in plain text. Monaco's theme service reads matchMedia
// from a timer after render, which jsdom doesn't provide.
vi.mock("./monacoRuntime", () => ({ colorizeCode: async () => undefined }));

describe("UnifiedDiffList", () => {
  it("gives every file's line numbers the room the longest in the list needs", () => {
    const patch = (path: string, start: number) =>
      [
        `diff --git a/${path} b/${path}`,
        `--- a/${path}`,
        `+++ b/${path}`,
        `@@ -${String(start)},1 +${String(start)},1 @@`,
        "-before",
        "+after",
      ].join("\n");
    const digits = (container: HTMLElement) =>
      container
        .querySelector<HTMLElement>(".unified-diff")
        ?.style.getPropertyValue("--unified-diff-digits");
    const { container, rerender } = render(
      <UnifiedDiffList files={parseUnifiedDiff(`${patch("a.ts", 7)}\n`)} />,
    );
    // Two short files side by side keep one place for their code.
    expect(digits(container)).toBe("3");
    rerender(
      <UnifiedDiffList
        files={parseUnifiedDiff(`${patch("a.ts", 7)}\n${patch("b.ts", 10_000)}\n`)}
      />,
    );
    expect(digits(container)).toBe("5");
  });

  it("keeps a file's heading at the top of what scrolls, over a ground that hides what goes under it", () => {
    const css = readFileSync(
      resolve(import.meta.dirname, "../styles/unified-diff.css"),
      "utf8",
    ).replace(/\/\*[\s\S]*?\*\//g, "");
    const bodies = (selector: string) =>
      [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter((rule) => rule[1]?.trim() === selector)
        .map((rule) => rule[2] ?? "")
        .join("\n");
    expect(bodies(".unified-diff__file-header")).toMatch(/position: sticky;[^}]*top: 0;/);
    expect(bodies(".unified-diff__file-header")).toMatch(
      /background:[^;]*,\s+var\(--octant-pane-cover, var\(--octant-panel-opaque, var\(--oct-bg\)\)\);/,
    );
    // A file that scrolled by itself would carry its heading away with it.
    expect(bodies(".unified-diff__file")).toContain("overflow: clip;");
    expect(bodies(".unified-diff__file")).not.toMatch(/overflow[^:]*: (?:hidden|auto|scroll)/);
  });

  it("masks rename paths and highlighted lines only for display, keeping actions on the original file", () => {
    const path = "src/home/fixture/.env";
    const previousPath = "src/Users/previous/.env";
    const patch = [
      `diff --git a/${previousPath} b/${path}`,
      `rename from ${previousPath}`,
      `rename to ${path}`,
      "@@ -10,2 +11,2 @@",
      " Contact lea@example.test on 192.0.2.8",
      "-old APP_TOKEN=before-value",
      "+new APP_TOKEN=after-value",
    ].join("\n");
    const files = parseUnifiedDiff(patch, { retainSource: true });
    const original = JSON.stringify(files);
    const onSelectLine = vi.fn();
    const onOpenFile = vi.fn();
    const onDiscardFile = vi.fn();
    const preview = (
      <UnifiedDiffList
        files={files}
        onSelectLine={onSelectLine}
        onOpenFile={onOpenFile}
        onDiscardFile={onDiscardFile}
        canDiscardFile={() => true}
      />
    );
    const { container, rerender } = render(preview);
    const unmasked = container.innerHTML;
    expect(screen.getByRole("heading", { name: path })).toHaveAttribute("title", path);
    expect(container).toHaveTextContent("new APP_TOKEN=after-value");
    rerender(<DiffDisplayMaskContext value={{ enabled: true }}>{preview}</DiffDisplayMaskContext>);
    expect(container.innerHTML).not.toMatch(
      /fixture|previous|lea@|192\.0|before-value|after-value/,
    );
    expect(screen.getByRole("heading", { name: "src/home/••••/.env" })).toHaveAttribute(
      "title",
      "src/home/••••/.env",
    );
    expect(screen.getByTitle("src/Users/••••/.env")).toHaveTextContent("from src/Users/••••/.env");
    const table = screen.getByRole("table", { name: "Diff for src/home/••••/.env" });
    expect(table).toHaveTextContent("Contact •••• on ••••");
    expect(table).toHaveTextContent("old APP_••••");
    expect(table).toHaveTextContent("new APP_••••");
    expect([...table.querySelectorAll("mark")].map((mark) => mark.textContent)).toEqual([
      "old",
      "new",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard changes to src/home/••••/.env" }));
    expect(onOpenFile).toHaveBeenCalledWith(path);
    expect(onDiscardFile).toHaveBeenCalledWith(path);
    fireEvent.click(
      screen.getByRole("button", { name: "Comment on src/home/••••/.env modified line 12" }),
    );
    expect(onSelectLine).toHaveBeenCalledWith({
      path,
      side: "modified",
      line: 12,
      text: "new APP_TOKEN=after-value",
    });
    rerender(<DiffDisplayMaskContext value={{ enabled: false }}>{preview}</DiffDisplayMaskContext>);
    expect(container.innerHTML).toBe(unmasked);
    expect(JSON.stringify(files)).toBe(original);
  });

  it("checks both complete sides before virtualizing even when only one contains a key block", () => {
    const files = parseUnifiedDiff(
      [
        "diff --git a/keys.txt b/keys.txt",
        "@@ -1,3 +1,3 @@",
        "-old start",
        "+-----BEGIN PRIVATE KEY-----",
        " shared-fragment",
        "-old end",
        "+-----END PRIVATE KEY-----",
        "@@ -20,72 +20,72 @@",
        "------BEGIN PRIVATE KEY-----",
        "+new start",
        ...Array.from({ length: 70 }, (_, index) => ` hidden-fragment-${index}`),
        "------END PRIVATE KEY-----",
        "+new end",
      ].join("\n"),
    );
    const { scroller, cleanup } = createScrollContainer(400);
    try {
      render(
        <DiffDisplayMaskContext value={{ enabled: true }}>
          <UnifiedDiffList files={files} />
        </DiffDisplayMaskContext>,
        { container: scroller },
      );
      expect(scroller.querySelector(".unified-diff--virtualized")).toBeInTheDocument();
      expect(scroller).toHaveTextContent("old start");
      expect(scroller).toHaveTextContent("new start");
      expect(
        scroller.querySelectorAll('[data-kind="context"] .unified-diff__code').length,
      ).toBeGreaterThan(1);
      expect(scroller).toHaveTextContent("••••");
      expect(scroller.innerHTML).not.toMatch(/PRIVATE KEY|fragment/);
    } finally {
      cleanup();
    }
  });

  it("keeps the filename separate from the directory in each diff heading", () => {
    const paths = ["ThreadComposer.tsx", "ThreadComposer.test.tsx"].map(
      (name) => `apps/web/src/composer/${name}`,
    );
    const files = parseUnifiedDiff(
      paths
        .map(
          (path) =>
            `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+new\n`,
        )
        .join(""),
    );
    render(<UnifiedDiffList files={files} />);
    for (const path of paths) {
      const heading = screen.getByRole("heading", { name: path });
      expect(heading).toHaveAttribute("title", path);
      expect(within(heading).getByText(path.slice(path.lastIndexOf("/") + 1))).toBeVisible();
      // The same mark the file has in every list.
      expect(heading.querySelector("[data-file-mark]")).toHaveAttribute("data-file-mark", "react");
    }
  });

  it("names what is out of the ordinary with the Git list's word, and lets counts speak for a changed file", () => {
    const files = parseUnifiedDiff(
      [
        "diff --git a/README.md b/README.md",
        "--- a/README.md",
        "+++ b/README.md",
        "@@ -1 +1,2 @@",
        " same",
        "+added",
        "diff --git a/NEW.md b/NEW.md",
        "new file mode 100644",
        "--- /dev/null",
        "+++ b/NEW.md",
        "@@ -0,0 +1 @@",
        "+added",
        "",
      ].join("\n"),
    );
    render(<UnifiedDiffList files={files} />);
    const changed = screen.getByRole("region", { name: "README.md" });
    expect(changed).not.toHaveTextContent(/Modified|Changed/);
    expect(within(changed).getByText("+1")).toBeVisible();
    expect(within(screen.getByRole("region", { name: "NEW.md" })).getByText("New")).toBeVisible();
  });

  it("puts one file's lines away and opens it again when the panel is asked for it", async () => {
    const files = parseUnifiedDiff(
      ["one.ts", "two.ts"]
        .flatMap((name) => [
          `diff --git a/${name} b/${name}`,
          `--- a/${name}`,
          `+++ b/${name}`,
          "@@ -1 +1,2 @@",
          " same",
          `+from ${name}`,
        ])
        .concat("")
        .join("\n"),
    );
    const { rerender } = render(<UnifiedDiffList files={files} />);
    const user = userEvent.setup();
    const fold = screen.getByRole("button", { name: "Lines of one.ts" });
    expect(fold).toHaveAttribute("aria-expanded", "true");
    await user.click(fold);
    expect(fold).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("from one.ts")).toBeNull();
    expect(screen.getByText("from two.ts")).toBeVisible();
    // A refresh reads the same files again; what was put away stays away.
    rerender(<UnifiedDiffList files={[...files]} />);
    expect(screen.queryByText("from one.ts")).toBeNull();
    rerender(<UnifiedDiffList files={files} requestedFile={{ path: "one.ts" }} />);
    expect(screen.getByText("from one.ts")).toBeVisible();
  });

  it("offers no fold on the only file", () => {
    render(
      <UnifiedDiffList
        files={parseUnifiedDiff(
          "diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1 +1,2 @@\n same\n+added\n",
        )}
      />,
    );
    expect(screen.queryByRole("button", { name: "Lines of README.md" })).toBeNull();
  });

  it("renders small diffs directly with headers, gaps, and line actions", () => {
    const onOpenFile = vi.fn();
    const onSelectLine = vi.fn();
    const files = parseUnifiedDiff(
      [
        "diff --git a/src/example.ts b/src/example.ts",
        "--- a/src/example.ts",
        "+++ b/src/example.ts",
        "@@ -1,1 +1,1 @@",
        "-const oldOne = 1;",
        "+const newOne = 1;",
        "@@ -10,1 +10,1 @@",
        "-const oldTwo = 2;",
        "+const newTwo = 2;",
        "",
      ].join("\n"),
    );

    render(
      <UnifiedDiffList
        files={files}
        onOpenFile={onOpenFile}
        onSelectLine={onSelectLine}
        requestedFile={{
          path: "src/example.ts",
          line: { side: "original", number: 10, stateToken: "a".repeat(64) },
        }}
      />,
    );
    expect(screen.getByText("oldTwo", { selector: "mark" }).closest("tr")).toHaveAttribute(
      "aria-current",
      "location",
    );

    expect(screen.getByRole("region", { name: "src/example.ts" })).toBeVisible();
    expect(screen.getByText("8 unchanged lines")).toBeVisible();
    screen.getByRole("button", { name: "Open" }).click();
    expect(onOpenFile).toHaveBeenCalledWith("src/example.ts");

    screen.getByRole("button", { name: "Comment on src/example.ts modified line 10" }).click();
    expect(onSelectLine).toHaveBeenCalledWith({
      path: "src/example.ts",
      side: "modified",
      line: 10,
      text: "const newTwo = 2;",
    });
  });

  it("marks changed identifiers and insertions without changing line text or marking whole new lines", () => {
    const files = parseUnifiedDiff(
      [
        "diff --git a/input.tsx b/input.tsx",
        "@@ -1,3 +1,4 @@",
        "-    key={props.draftRevision}",
        "-    autoFocus",
        "-    mode={state.old ?? 10}",
        "+    key={props.threadId}",
        "+    autoFocus={!sending}",
        "+    mode={state.next ?? 20}",
        "+    onSubmit={props.onSubmit}",
      ].join("\n"),
    );
    const { container } = render(<UnifiedDiffList files={files} />);
    expect([...container.querySelectorAll("mark")].map((mark) => mark.textContent)).toEqual([
      "draftRevision",
      "old",
      "10",
      "threadId",
      "={!sending}",
      "next",
      "20",
    ]);
    expect(screen.getByText("threadId").parentElement?.textContent).toBe(
      "    key={props.threadId}",
    );
    expect(screen.getByText("threadId").closest("tr")).toHaveTextContent("1+");
  });

  it("holds a comment open right under its line and keeps what was typed there", () => {
    const files = parseUnifiedDiff(
      ["diff --git a/a.ts b/a.ts", "@@ -1,2 +1,2 @@", " one", "-two", "+three"].join("\n"),
    );
    const host = document.createElement("div");
    const typed = document.createElement("textarea");
    host.append(typed);
    const view = render(
      <UnifiedDiffList comment={{ path: "a.ts", side: "original", line: 2, host }} files={files} />,
    );
    expect(host.closest("tr")?.previousElementSibling).toHaveTextContent("two");
    typed.value = "Why?";

    view.rerender(
      <UnifiedDiffList comment={{ path: "a.ts", side: "modified", line: 1, host }} files={files} />,
    );
    expect(host.closest("tr")?.previousElementSibling).toHaveTextContent("one");
    expect(host.querySelector("textarea")).toHaveValue("Why?");

    view.rerender(<UnifiedDiffList files={files} />);
    expect(view.container).not.toContainElement(host);
  });

  it("keeps a line number's button from setting the row's height", () => {
    const files = parseUnifiedDiff(
      [
        "diff --git a/a.ts b/a.ts",
        "--- a/a.ts",
        "+++ b/a.ts",
        "@@ -1,1 +1,1 @@",
        "-a",
        "+b",
        "",
      ].join("\n"),
    );
    render(<UnifiedDiffList files={files} onSelectLine={vi.fn()} />);
    const number = screen.getByRole("button", { name: "Comment on a.ts modified line 1" });
    expect(number).toHaveClass("h-auto");
  });

  it("renders non-selectable end-of-file newline notices in position so adding and removing a final newline stay distinct", () => {
    const onSelectLine = vi.fn();
    const files = parseUnifiedDiff(
      [
        "diff --git a/add-eof.txt b/add-eof.txt",
        "--- a/add-eof.txt",
        "+++ b/add-eof.txt",
        "@@ -1 +1 @@",
        "-hello",
        "\\ No newline at end of file",
        "+hello",
        "diff --git a/remove-eof.txt b/remove-eof.txt",
        "--- a/remove-eof.txt",
        "+++ b/remove-eof.txt",
        "@@ -1 +1 @@",
        "-hello",
        "+hello",
        "\\ No newline at end of file",
      ].join("\n"),
    );

    render(<UnifiedDiffList files={files} onSelectLine={onSelectLine} />);

    const addedSection = screen.getByRole("region", { name: "add-eof.txt" });
    const addedRows = Array.from(addedSection.querySelectorAll("tbody tr"));
    expect(addedRows.map((row) => row.className)).toEqual([
      "unified-diff__line",
      "unified-diff__meta",
      "unified-diff__line",
    ]);
    expect(addedRows[1]).toHaveTextContent("No newline at end of file");
    expect(addedRows[1]?.getAttribute("data-kind")).toBe("removed");
    expect(within(addedRows[1] as HTMLElement).queryByRole("button")).not.toBeInTheDocument();

    const removedSection = screen.getByRole("region", { name: "remove-eof.txt" });
    const removedRows = Array.from(removedSection.querySelectorAll("tbody tr"));
    expect(removedRows.map((row) => row.className)).toEqual([
      "unified-diff__line",
      "unified-diff__line",
      "unified-diff__meta",
    ]);
    expect(removedRows[2]).toHaveTextContent("No newline at end of file");
    expect(removedRows[2]?.getAttribute("data-kind")).toBe("added");
    fireEvent.click(removedRows[2] as HTMLElement);
    expect(onSelectLine).not.toHaveBeenCalled();
  });

  it("names a new or deleted file in words, says only an unusual mode, and keeps honest empty-file copy", () => {
    const files = parseUnifiedDiff(
      [
        "diff --git a/scripts/empty.sh b/scripts/empty.sh",
        "new file mode 100755",
        "index 0000000..e69de29",
        "diff --git a/obsolete.txt b/obsolete.txt",
        "deleted file mode 100644",
        "index e69de29..0000000",
        "diff --git a/scripts/start.sh b/scripts/start.sh",
        "new file mode 100755",
        "index 0000000..abcdef1",
        "--- /dev/null",
        "+++ b/scripts/start.sh",
        "@@ -0,0 +1 @@",
        "+#!/bin/sh",
        "diff --git a/assets/new.png b/assets/new.png",
        "new file mode 100644",
        "index 0000000..1234567",
        "Binary files /dev/null and b/assets/new.png differ",
      ].join("\n"),
    );

    render(<UnifiedDiffList files={files} onOpenFile={vi.fn()} />);

    const emptyAdded = screen.getByRole("region", { name: "scripts/empty.sh" });
    expect(within(emptyAdded).getByText("Executable")).toBeVisible();
    expect(within(emptyAdded).getByText("New")).toBeVisible();
    expect(emptyAdded).not.toHaveTextContent(/mode|100755/);
    expect(within(emptyAdded).getByText("Empty file added.")).toBeVisible();

    const emptyDeleted = screen.getByRole("region", { name: "obsolete.txt" });
    expect(within(emptyDeleted).getByText("Deleted")).toBeVisible();
    // The ordinary file mode is not news.
    expect(emptyDeleted).not.toHaveTextContent(/mode|100644/);
    expect(within(emptyDeleted).getByText("Empty file deleted.")).toBeVisible();
    expect(within(emptyDeleted).queryByRole("button", { name: "Open" })).not.toBeInTheDocument();

    const executableAdded = screen.getByRole("region", { name: "scripts/start.sh" });
    expect(within(executableAdded).getByText("Executable")).toBeVisible();
    expect(within(executableAdded).getByText("New")).toBeVisible();
    expect(within(executableAdded).getByText("#!/bin/sh")).toBeVisible();

    const binaryAdded = screen.getByRole("region", { name: "assets/new.png" });
    expect(within(binaryAdded).getByText("New")).toBeVisible();
    expect(binaryAdded).not.toHaveTextContent(/mode|100644/);
    expect(
      within(binaryAdded).getByText(
        "This file changed without a textual diff, so there is nothing to compare.",
      ),
    ).toBeVisible();
  });

  it("names an empty deleted file whose path contains spaces as deleted", () => {
    const files = parseUnifiedDiff(
      [
        "diff --git a/my file.txt b/my file.txt",
        "deleted file mode 100644",
        "index e69de29..0000000",
      ].join("\n"),
    );

    render(<UnifiedDiffList files={files} onOpenFile={vi.fn()} />);

    const deletedSection = screen.getByRole("region", { name: "my file.txt" });
    expect(within(deletedSection).getByText("Deleted")).toBeVisible();
    expect(within(deletedSection).queryByText(/^New$|mode/i)).not.toBeInTheDocument();
    expect(within(deletedSection).getByText("Empty file deleted.")).toBeVisible();
    expect(within(deletedSection).queryByRole("button", { name: "Open" })).not.toBeInTheDocument();
  });

  it("omits Open and Provider checkpoint buttons when a diff file has a non-UTF-8 path", () => {
    const files = parseUnifiedDiff(
      [
        'diff --git "a/file-\\303.txt" "b/file-\\303.txt"',
        '--- "a/file-\\303.txt"',
        '+++ "b/file-\\303.txt"',
        "@@ -1 +1 @@",
        "-a",
        "+b",
        'diff --git "a/file-\\357\\277\\275.txt" "b/file-\\357\\277\\275.txt"',
        '--- "a/file-\\357\\277\\275.txt"',
        '+++ "b/file-\\357\\277\\275.txt"',
        "@@ -1 +1 @@",
        "-c",
        "+d",
      ].join("\n"),
    );

    render(<UnifiedDiffList files={files} onOpenFile={vi.fn()} onReadProviderFile={vi.fn()} />);

    const invalidSection = screen.getByRole("region", { name: "file-\\303.txt" });
    expect(within(invalidSection).queryByRole("button", { name: "Open" })).not.toBeInTheDocument();
    expect(
      within(invalidSection).queryByRole("button", { name: "Provider checkpoint" }),
    ).not.toBeInTheDocument();

    const validSection = screen.getByRole("region", { name: "file-\uFFFD.txt" });
    expect(within(validSection).getByRole("button", { name: "Open" })).toBeVisible();
    expect(within(validSection).getByRole("button", { name: "Provider checkpoint" })).toBeVisible();
  });

  it("virtualizes large single-file diffs to bounded DOM rows while scrolling", () => {
    const lines = Array.from(
      { length: 600 },
      (_, index) => `+const line_${String(index)} = ${String(index)};`,
    );
    const files = parseUnifiedDiff(
      [
        "diff --git a/src/huge.ts b/src/huge.ts",
        "--- /dev/null",
        "+++ b/src/huge.ts",
        "@@ -0,0 +1,600 @@",
        ...lines,
        "",
      ].join("\n"),
    );

    const { scroller, cleanup } = createScrollContainer(400);
    try {
      render(<UnifiedDiffList files={files} />, { container: scroller });

      const initialRows = scroller.querySelectorAll("tr.unified-diff__line");
      expect(initialRows.length).toBeGreaterThan(0);
      expect(initialRows.length).toBeLessThan(80);
      expect(screen.getByRole("region", { name: "src/huge.ts" })).toBeVisible();
      expect(screen.getByText("const line_0 = 0;")).toBeVisible();
      expect(screen.queryByText("const line_599 = 599;")).not.toBeInTheDocument();

      scroller.scrollTop = 6_000;
      fireEvent.scroll(scroller);

      const scrolledRows = scroller.querySelectorAll("tr.unified-diff__line");
      expect(scrolledRows.length).toBeGreaterThan(0);
      expect(scrolledRows.length).toBeLessThan(80);
      expect(screen.getByRole("region", { name: "src/huge.ts" })).toBeVisible();
      expect(screen.queryByText("const line_0 = 0;")).not.toBeInTheDocument();
    } finally {
      cleanup();
    }
  });

  it("virtualizes multi-file diffs so only visible file sections mount", () => {
    const raw = Array.from({ length: 50 }, (_, fileIndex) => {
      const prefix = `src/file-${String(fileIndex).padStart(2, "0")}.ts`;
      const chunkLines = Array.from(
        { length: 10 },
        (_, lineIndex) =>
          `+export const v_${String(fileIndex)}_${String(lineIndex)} = ${String(lineIndex)};`,
      );
      return [
        `diff --git a/${prefix} b/${prefix}`,
        "--- /dev/null",
        `+++ b/${prefix}`,
        "@@ -0,0 +1,10 @@",
        ...chunkLines,
      ].join("\n");
    }).join("\n");
    const files = parseUnifiedDiff(`${raw}\n`);

    const { scroller, cleanup } = createScrollContainer(400);
    try {
      render(<UnifiedDiffList files={files} />, { container: scroller });

      const renderedSections = within(scroller).getAllByRole("region");
      expect(renderedSections.length).toBeGreaterThan(0);
      expect(renderedSections.length).toBeLessThan(15);
      expect(screen.queryByRole("region", { name: "src/file-49.ts" })).not.toBeInTheDocument();
    } finally {
      cleanup();
    }
  });

  it("lands on the requested file across measured headers, binary notices and each file's own line", async () => {
    const raw = Array.from({ length: 35 }, (_, fileIndex) => {
      const prefix = `src/file-${String(fileIndex).padStart(2, "0")}.ts`;
      if (fileIndex === 2) {
        return [
          `diff --git a/${prefix} b/${prefix}`,
          `Binary files a/${prefix} and b/${prefix} differ`,
        ].join("\n");
      }
      const chunkLines = Array.from(
        { length: 4 },
        (_, lineIndex) =>
          `+export const v_${String(fileIndex)}_${String(lineIndex)} = ${String(lineIndex)};`,
      );
      return [
        `diff --git a/${prefix} b/${prefix}`,
        "--- /dev/null",
        `+++ b/${prefix}`,
        "@@ -0,0 +1,4 @@",
        ...chunkLines,
      ].join("\n");
    }).join("\n");
    const files = parseUnifiedDiff(`${raw}\n`);

    const offsetHeightDescriptor = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "offsetHeight",
    );
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get() {
        if (this instanceof HTMLElement) {
          if (this.classList.contains("unified-diff__file-header")) return 50;
          if (this.classList.contains("unified-diff__binary")) return 40;
          // A frame no other number here explains: the list must read it.
          if (this.classList.contains("unified-diff__file")) return this.clientHeight + 3;
          if (this.classList.contains("unified-diff__line")) return 22;
        }
        return offsetHeightDescriptor?.get?.call(this) ?? 0;
      },
    });

    const { scroller, cleanup } = createScrollContainer(400);
    try {
      const { rerender } = render(<UnifiedDiffList files={files} />, { container: scroller });

      const binaryNotice = scroller.querySelector<HTMLElement>("p.unified-diff__binary");
      expect(binaryNotice?.dataset.index).toBeDefined();
      const firstHeader = scroller.querySelector<HTMLElement>("header.unified-diff__file-header");
      expect(firstHeader?.dataset.index).toBeDefined();

      // Measure a couple of files by scrolling past the start before jumping
      // so the virtualizer holds measured header and binary sizes.
      scroller.scrollTop = 260;
      fireEvent.scroll(scroller);

      rerender(<UnifiedDiffList files={files} requestedFile={{ path: "src/file-30.ts" }} />);
      fireEvent.scroll(scroller);
      // Allow scrollToIndex reconciliation frames after overscan elements report
      // their measured heights before verifying final scroll offset alignment.
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      fireEvent.scroll(scroller);
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      fireEvent.scroll(scroller);

      const targetSection = screen.getByRole("region", { name: "src/file-30.ts" });
      expect(targetSection).toBeVisible();

      // Sum heights of elements preceding file-30 inside the list container
      // (topSpacer plus any overscanned sections above file-30).
      const listContainer = scroller.querySelector<HTMLElement>(".unified-diff--virtualized");
      expect(listContainer).not.toBeNull();
      let measuredTopOfTarget = 0;
      for (const child of Array.from(listContainer?.children ?? [])) {
        if (child === targetSection) break;
        if (!(child instanceof HTMLElement)) continue;
        if (child.getAttribute("aria-hidden") === "true") {
          measuredTopOfTarget += Number.parseFloat(child.style.height || "0");
        } else if (child.classList.contains("unified-diff__file")) {
          const header = child.querySelector<HTMLElement>(".unified-diff__file-header");
          measuredTopOfTarget += (header?.offsetHeight ?? 0) + 3;
          for (const tr of child.querySelectorAll<HTMLElement>("tr")) {
            const spacer = tr.querySelector<HTMLElement>(".unified-diff__spacer");
            measuredTopOfTarget +=
              spacer !== null ? Number.parseFloat(spacer.style.height || "0") : tr.offsetHeight;
          }
        }
      }
      expect(measuredTopOfTarget).toBeGreaterThan(2_000);
      expect(Math.abs(scroller.scrollTop - measuredTopOfTarget)).toBeLessThanOrEqual(2);
    } finally {
      if (offsetHeightDescriptor === undefined) {
        Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
      } else {
        Object.defineProperty(HTMLElement.prototype, "offsetHeight", offsetHeightDescriptor);
      }
      cleanup();
    }
  });

  it("refreshes scrollMargin when a preceding collapsible details sibling toggles", async () => {
    const raw = Array.from({ length: 12 }, (_, fileIndex) => {
      const prefix = `src/mod-${String(fileIndex).padStart(2, "0")}.ts`;
      const chunkLines = Array.from(
        { length: 8 },
        (_, lineIndex) =>
          `+export const n_${String(fileIndex)}_${String(lineIndex)} = ${String(lineIndex)};`,
      );
      return [
        `diff --git a/${prefix} b/${prefix}`,
        "--- /dev/null",
        `+++ b/${prefix}`,
        "@@ -0,0 +1,8 @@",
        ...chunkLines,
      ].join("\n");
    }).join("\n");
    const files = parseUnifiedDiff(`${raw}\n`);

    const { scroller, cleanup } = createScrollContainer(400);
    let siblingExpanded = true;
    try {
      const { rerender } = render(
        <>
          <details data-testid="preceding-details" open>
            <summary>Changed summary</summary>
            <div>Details content</div>
          </details>
          <UnifiedDiffList files={files} />
        </>,
        { container: scroller },
      );

      const listEl = scroller.querySelector<HTMLElement>(".unified-diff--virtualized");
      expect(listEl).not.toBeNull();
      if (listEl !== null) {
        Object.defineProperty(listEl, "getBoundingClientRect", {
          configurable: true,
          value: () => new DOMRect(0, siblingExpanded ? 1_200 : 40, 720, 400),
        });
      }

      const details = screen.getByTestId("preceding-details");
      siblingExpanded = false;
      details.removeAttribute("open");
      await Promise.resolve();
      rerender(
        <>
          <details data-testid="preceding-details">
            <summary>Changed summary</summary>
            <div>Details content</div>
          </details>
          <UnifiedDiffList files={files} />
        </>,
      );

      scroller.scrollTop = 1_100;
      fireEvent.scroll(scroller);
      expect(screen.queryByRole("region", { name: "src/mod-00.ts" })).not.toBeInTheDocument();
      expect(screen.getByRole("region", { name: "src/mod-06.ts" })).toBeVisible();
    } finally {
      cleanup();
    }
  });
});

function createScrollContainer(height: number): {
  readonly scroller: HTMLDivElement;
  readonly cleanup: () => void;
} {
  const scroller = document.createElement("div");
  scroller.style.height = `${String(height)}px`;
  scroller.style.overflowY = "auto";
  Object.defineProperty(scroller, "clientHeight", { configurable: true, value: height });
  Object.defineProperty(scroller, "offsetHeight", { configurable: true, value: height });
  Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 20_000 });
  Object.defineProperty(scroller, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(0, 0, 720, height),
  });
  Object.defineProperty(scroller, "scrollTo", {
    configurable: true,
    value: (options: ScrollToOptions | number, y?: number) => {
      scroller.scrollTop = typeof options === "number" ? (y ?? 0) : (options.top ?? 0);
    },
  });
  document.body.append(scroller);
  return {
    scroller,
    cleanup: () => {
      scroller.remove();
    },
  };
}
