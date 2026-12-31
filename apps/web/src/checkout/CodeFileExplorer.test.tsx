import { FileDisplayMaskContext } from "../privacy/displayMask";
import type { CodeFileMetadata } from "@octant/contracts/checkout-threads";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  CodeFileExplorer,
  MAX_CODE_FILE_EXPLORER_ENTRIES,
  type CodeFileExplorerEntry,
} from "./CodeFileExplorer";

const styles = (name: string) =>
  readFileSync(resolve(import.meta.dirname, `../styles/${name}.css`), "utf8");
const filesStyles = styles("files-viewer");

describe("CodeFileExplorer", () => {
  it("keeps navigation and file actions distinct for two identical masked paths", async () => {
    const onOpenFile = vi.fn();
    const files = [file("one@example.org"), file("two@example.org")];
    const preview = (enabled: boolean) => (
      <FileDisplayMaskContext value={{ enabled }}>
        <CodeFileExplorer entries={files} onOpenFile={onOpenFile} />
      </FileDisplayMaskContext>
    );
    const user = userEvent.setup();
    const mounted = render(preview(true));
    const [first, second] = screen.getAllByRole("treeitem", { name: "••••" });
    if (!first || !second) throw new Error("Missing file");
    expect(mounted.container.innerHTML).not.toContain("example.org");
    first.focus();
    await user.keyboard("{ArrowDown}{Enter}");
    expect(second).toHaveFocus();
    expect(onOpenFile).toHaveBeenCalledWith(files[1]);
    mounted.rerender(preview(false));
    expect(screen.getByRole("treeitem", { name: "two@example.org" })).toBe(second);
    const search = screen.getByRole("searchbox");
    await user.type(search, "two@example.org");
    mounted.rerender(preview(true));
    expect(search).toHaveValue("••••");
    expect(screen.getAllByRole("treeitem")).toHaveLength(1);
    mounted.rerender(preview(false));
    expect(search).toHaveValue("two@example.org");
  });

  it("keeps Refresh beside the filter, and holds it while it works", async () => {
    const onRefresh = vi.fn();
    const tree = (refreshing: boolean) => (
      <CodeFileExplorer
        entries={entries()}
        onOpenFile={vi.fn()}
        onRefresh={onRefresh}
        refreshing={refreshing}
      />
    );
    const { rerender } = render(tree(false));
    const refresh = screen.getByRole("button", { name: "Refresh files" });
    expect(refresh.parentElement).toContainElement(
      screen.getByRole("searchbox", { name: "Filter files" }),
    );
    await userEvent.setup().click(refresh);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    rerender(tree(true));
    expect(refresh).toBeDisabled();
    expect(refresh).toHaveAttribute("data-busy", "true");
    // At rest it waits for the pointer. The keyboard and a screen nothing can
    // point at reach it all the same.
    expect(filesStyles).toMatch(
      /\.code-file-explorer:hover \.code-file-explorer__refresh,\s*\.code-file-explorer__refresh:is\(:focus-visible, \[data-busy="true"\]\) \{\s*opacity: 1;/,
    );
    expect(filesStyles).toMatch(
      /@media \(hover: none\) \{\s*\.code-file-explorer__refresh \{\s*opacity: 1;/,
    );
  });

  it("renders authoritative relative paths and opens an available file from the keyboard", async () => {
    const onOpenFile = vi.fn();
    render(
      <CodeFileExplorer
        entries={entries()}
        onOpenFile={onOpenFile}
        selectedPath={"src/index.ts" as never}
      />,
    );

    const tree = screen.getByRole("tree", { name: "Repository files" });
    expect(within(tree).getByRole("treeitem", { name: "src" })).toHaveAttribute("aria-level", "1");
    const selected = within(tree).getByRole("treeitem", { name: /index.ts/ });
    expect(selected).toHaveAttribute("aria-selected", "true");
    await userEvent.setup().type(selected, "{enter}");
    expect(onOpenFile).toHaveBeenCalledWith(expect.objectContaining({ path: "src/index.ts" }));
    expect(tree).not.toHaveTextContent("/Users/");
  });

  it("filters the bounded projection and labels binary, oversized, and unavailable files honestly", async () => {
    render(<CodeFileExplorer entries={entries()} onOpenFile={vi.fn()} />);

    await userEvent.setup().type(screen.getByRole("searchbox", { name: "Filter files" }), "asset");
    expect(screen.getByRole("treeitem", { name: /asset.bin/ })).toHaveTextContent(
      "Binary · read-only",
    );
    expect(screen.queryByRole("treeitem", { name: /index.ts/ })).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("searchbox", { name: "Filter files" }), {
      target: { value: "large" },
    });
    expect(screen.getByRole("treeitem", { name: /large.log/ })).toHaveTextContent(
      "Oversized · read-only",
    );

    fireEvent.change(screen.getByRole("searchbox", { name: "Filter files" }), {
      target: { value: "missing" },
    });
    const unavailable = screen.getByRole("treeitem", { name: /missing.txt/ });
    expect(unavailable).toHaveTextContent("Unavailable");
    expect(unavailable).toBeDisabled();
  });

  it("caps oversized projections and reports that the visible tree is incomplete", async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: MAX_CODE_FILE_EXPLORER_ENTRIES + 1 }, (_, index) =>
      file(`generated/file-${String(index).padStart(4, "0")}.txt`),
    );
    await withTreeViewportHeight(280, async () => {
      render(<CodeFileExplorer entries={many} onOpenFile={vi.fn()} />);

      expect(screen.getByRole("status")).toHaveTextContent(
        `Showing the first ${MAX_CODE_FILE_EXPLORER_ENTRIES.toLocaleString()}`,
      );
      const renderedRows = screen.getAllByRole("treeitem");
      expect(renderedRows.length).toBeGreaterThan(0);
      expect(renderedRows.length).toBeLessThan(50);

      renderedRows[0]?.focus();
      await user.keyboard("{End}");
      expect(screen.getByRole("treeitem", { name: /file-0999\.txt/ })).toHaveFocus();
      expect(screen.queryByRole("treeitem", { name: /file-1000\.txt/ })).not.toBeInTheDocument();
    });
  });

  it("virtualizes large trees to bounded DOM rows and navigates across offscreen rows", async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 500 }, (_, index) =>
      file(`src/module-${String(index).padStart(3, "0")}.ts`),
    );
    await withTreeViewportHeight(280, async () => {
      render(<CodeFileExplorer entries={many} onOpenFile={vi.fn()} />);

      const initialRows = screen.getAllByRole("treeitem");
      expect(initialRows.length).toBeGreaterThan(0);
      expect(initialRows.length).toBeLessThan(50);
      expect(screen.queryByRole("treeitem", { name: /module-499\.ts/ })).not.toBeInTheDocument();

      initialRows[0]?.focus();
      await user.keyboard("{End}");
      expect(screen.getByRole("treeitem", { name: /module-499\.ts/ })).toHaveFocus();
      expect(screen.getAllByRole("treeitem").length).toBeLessThan(50);

      const tree = screen.getByRole("tree");
      expect(tree.firstElementChild).toHaveStyle({ height: `${String(500 * 28)}px` });
      tree.scrollTop = 500 * 28 - 280;
      fireEvent.scroll(tree);
      expect(screen.queryByRole("treeitem", { name: /module-000\.ts/ })).not.toBeInTheDocument();
    });
  });

  it("searches the complete authoritative projection before capping visible matches", async () => {
    const many = Array.from({ length: MAX_CODE_FILE_EXPLORER_ENTRIES }, (_, index) =>
      file(`generated/file-${String(index).padStart(4, "0")}.txt`),
    );
    const target = file("src/only-after-cap.ts");
    render(<CodeFileExplorer entries={[...many, target]} onOpenFile={vi.fn()} />);

    await userEvent
      .setup()
      .type(screen.getByRole("searchbox", { name: "Filter files" }), "only-after-cap");

    expect(screen.getByRole("treeitem", { name: /src\/only-after-cap\.ts/ })).toBeVisible();
  });

  it("draws a folder as a folder, open or closed, in the lead its files' glyphs take", async () => {
    render(
      <CodeFileExplorer
        entries={[
          { kind: "directory", path: "src" as never },
          file("src/app.ts"),
          file("README.md"),
        ]}
        onOpenFile={vi.fn()}
        selectedPath={"src/app.ts" as never}
      />,
    );
    const folder = screen.getByRole("treeitem", { name: "src" });
    expect(folder.querySelectorAll("svg")).toHaveLength(1);
    expect(folder.querySelector("svg")).toHaveAttribute("width", "16");
    const row = screen.getByRole("treeitem", { name: /app\.ts/ });
    expect(row.querySelector("svg[data-file-kind]")).toHaveAttribute("width", "16");
    // Folder and glyph each stand in one 16px lead, so names at one level
    // start at one edge.
    for (const entry of [folder, row, screen.getByRole("treeitem", { name: /README/ })]) {
      expect(entry.firstElementChild).toHaveClass("code-file-explorer__lead");
      expect(entry.querySelectorAll(".code-file-explorer__lead")).toHaveLength(1);
    }
    expect(filesStyles).toMatch(/\.code-file-explorer__lead \{[^}]*flex:\s*0 0 16px/);
    // With no arrow beside it, the drawing itself says whether it is open.
    const open = folder.querySelector("svg")?.innerHTML;
    await userEvent.setup().click(folder);
    expect(folder).toHaveAttribute("aria-expanded", "false");
    expect(folder.querySelector("svg")?.innerHTML).not.toBe(open);
  });

  it("draws each file kind with its own glyph, named by file or extension", () => {
    const names: ReadonlyArray<readonly [string, string]> = [
      ["app.ts", "typescript"],
      ["View.tsx", "typescript"],
      ["main.js", "javascript"],
      ["build.mjs", "javascript"],
      ["config.json", "data"],
      ["ci.yml", "data"],
      ["theme.scss", "style"],
      ["README.md", "document"],
      ["logo.png", "image"],
      ["install.sh", "shell"],
      ["package.json", "package"],
      ["bun.lock", "package"],
      ["Cargo.toml", "package"],
      [".gitignore", "git"],
      ["tool.py", "code"],
      ["Makefile", "file"],
    ];
    render(
      <CodeFileExplorer
        entries={names.map(([name]) => file(name))}
        onOpenFile={vi.fn()}
        selectedPath={"app.ts" as never}
      />,
    );
    const drawings = new Map<string, string>();
    for (const [name, kind] of names) {
      const svg = screen
        .getByRole("treeitem", { name: new RegExp(`${name.replace(".", "\\.")}$`) })
        .querySelector("svg[data-file-kind]");
      expect(svg, name).toHaveAttribute("data-file-kind", kind);
      drawings.set(kind, svg?.innerHTML ?? "");
    }
    // One drawing per kind: no two kinds share a glyph.
    expect(new Set(drawings.values()).size).toBe(drawings.size);
  });

  it("tells file kinds apart by shape and never by a colour", () => {
    for (const sheet of ["files-viewer", "checkout-workspace", "dock"]) {
      expect(styles(sheet), sheet).not.toMatch(/data-file-kind/);
    }
  });

  it("draws dotfolders and ignored folders in the quiet ink", () => {
    render(
      <CodeFileExplorer
        entries={[
          { kind: "directory", path: ".github" as never },
          file(".github/ci.yml"),
          { kind: "directory", path: "node_modules" as never },
          { kind: "directory", path: "src" as never },
        ]}
        onOpenFile={vi.fn()}
      />,
    );
    expect(screen.getByRole("treeitem", { name: ".github" })).toHaveAttribute("data-muted", "true");
    expect(screen.getByRole("treeitem", { name: "node_modules" })).toHaveAttribute(
      "data-muted",
      "true",
    );
    expect(screen.getByRole("treeitem", { name: "src" })).not.toHaveAttribute("data-muted");
  });

  it("keeps the list's row and column dimensions: 28px rows, 13px text, 14px indent, a column of 260px narrowing to 192px", () => {
    expect(filesStyles).toMatch(/\.code-file-explorer \{[^}]*--oct-file-row-h:\s*28px/);
    expect(filesStyles).toMatch(
      /\.code-file-explorer \{[^}]*--oct-tree-indent:\s*calc\(var\(--oct-space-1\) \* 3\.5\)/,
    );
    expect(filesStyles).toMatch(
      /\.code-file-explorer__entry \{[^}]*font-size:\s*var\(--oct-text-detail\)/,
    );
    // At 760px a fixed 260px tree took the room the file needed.
    expect(filesStyles).toMatch(
      /\.code-files-viewer__tree \{[^}]*width:\s*clamp\(192px, 28%, 260px\)/,
    );
  });

  it("names the folder for each file when two visible basenames match", () => {
    render(
      <CodeFileExplorer
        entries={[file("src/index.ts"), file("test/index.ts"), file("src/only.ts")]}
        onOpenFile={vi.fn()}
      />,
    );

    const source = screen.getByRole("treeitem", { name: "src/index.ts" });
    expect(within(source).getByText("src")).toBeVisible();
    const test = screen.getByRole("treeitem", { name: "test/index.ts" });
    expect(within(test).getByText("test")).toBeVisible();
    // The unique basename keeps the tree's own folder above it; only the
    // rows that cannot be told apart spend the width on the hint.
    expect(
      within(screen.getByRole("treeitem", { name: "src/only.ts" })).queryByText("src"),
    ).toBeNull();
  });

  it("counts duplicate basenames from the rows on screen", async () => {
    const user = userEvent.setup();
    render(
      <CodeFileExplorer
        entries={[
          { kind: "directory", path: "src" as never },
          file("src/index.ts"),
          { kind: "directory", path: "test" as never },
          file("test/index.ts"),
        ]}
        onOpenFile={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("treeitem", { name: "src" }));
    const source = screen.getByRole("treeitem", { name: "src/index.ts" });
    expect(within(source).queryByText("src")).toBeNull();

    await user.click(screen.getByRole("treeitem", { name: "test" }));
    expect(within(source).getByText("src")).toBeVisible();
    expect(
      within(screen.getByRole("treeitem", { name: "test/index.ts" })).getByText("test"),
    ).toBeVisible();
  });

  it("keeps a reachable tab stop when the first visible row cannot open", () => {
    render(
      <CodeFileExplorer
        entries={[unavailable("gone.txt"), file("src/index.ts")]}
        onOpenFile={vi.fn()}
      />,
    );

    const gone = screen.getByRole("treeitem", { name: /gone\.txt/ });
    expect(gone).toBeDisabled();
    // A disabled button cannot take focus, so the stop passes to the next
    // row instead of leaving the tree with none.
    expect(screen.getByRole("treeitem", { name: "src/index.ts" })).toHaveAttribute("tabindex", "0");
  });

  it("steps over an unavailable file from the arrow keys, Home, and End", async () => {
    const user = userEvent.setup();
    render(
      <CodeFileExplorer
        entries={[
          file("src/a.ts"),
          unavailable("src/b.ts"),
          file("src/c.ts"),
          unavailable("src/d.ts"),
          file("src/e.ts"),
        ]}
        onOpenFile={vi.fn()}
      />,
    );

    const first = screen.getByRole("treeitem", { name: "src/a.ts" });
    const third = screen.getByRole("treeitem", { name: "src/c.ts" });
    const last = screen.getByRole("treeitem", { name: "src/e.ts" });

    first.focus();
    await user.keyboard("{ArrowDown}");
    expect(third).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(last).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(third).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(first).toHaveFocus();
    await user.keyboard("{End}");
    expect(last).toHaveFocus();
    await user.keyboard("{Home}");
    expect(first).toHaveFocus();
  });

  it("collapses nested folders and expands them as a real repository tree", async () => {
    const user = userEvent.setup();
    render(
      <CodeFileExplorer
        entries={[
          { kind: "directory", path: "src" as never },
          { kind: "directory", path: "src/lib" as never },
          file("src/lib/format.ts"),
          file("src/index.ts"),
        ]}
        onOpenFile={vi.fn()}
      />,
    );

    expect(screen.getByRole("treeitem", { name: "src" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("treeitem", { name: "src/lib" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("treeitem", { name: "src" }));
    expect(screen.getByRole("treeitem", { name: "src/lib" })).toBeVisible();
    expect(screen.queryByRole("treeitem", { name: /format\.ts/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("treeitem", { name: "src/lib" }));
    expect(screen.getByRole("treeitem", { name: /src\/lib\/format\.ts/ })).toBeVisible();
    expect(screen.queryByText("Available")).not.toBeInTheDocument();
  });

  it("draws an opened folder's children directly under it, not after the rest of the tree", async () => {
    const user = userEvent.setup();
    render(
      <CodeFileExplorer
        entries={[
          file("check-notes.txt"),
          { kind: "directory", path: "docs" as never },
          file("package.json"),
          file("README.md"),
          { kind: "directory", path: "src" as never },
          { kind: "directory", path: "test" as never },
          // A folder's listing arrives after the top level it belongs to.
          file("docs/notes.md"),
          file("src/list.ts"),
          file("src/restore.ts"),
          file("test/list.test.ts"),
        ]}
        onOpenFile={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("treeitem", { name: "docs" }));
    await user.click(screen.getByRole("treeitem", { name: "src" }));
    const rows = within(screen.getByRole("tree", { name: "Repository files" }))
      .getAllByRole("treeitem")
      .map((row) => row.getAttribute("data-path"));
    // Folders come first, then the files beside them.
    expect(rows).toEqual([
      "docs",
      "docs/notes.md",
      "src",
      "src/list.ts",
      "src/restore.ts",
      "test",
      "check-notes.txt",
      "package.json",
      "README.md",
    ]);
  });

  it("names an empty checkout instead of reporting a filter that is not set", () => {
    render(<CodeFileExplorer entries={[]} onOpenFile={vi.fn()} />);

    expect(screen.getByText("No files in this folder yet.")).toBeVisible();
    expect(screen.queryByText(/No files match/)).not.toBeInTheDocument();
  });

  it("names the query when a filter matches nothing", async () => {
    render(<CodeFileExplorer entries={entries()} onOpenFile={vi.fn()} />);

    await userEvent
      .setup()
      .type(screen.getByRole("searchbox", { name: "Filter files" }), "zzz-nothing");

    expect(screen.getByText("No files match “zzz-nothing”.")).toBeVisible();
  });

  it("keeps matching paths in their tree and restores the original expansion after filtering", async () => {
    const user = userEvent.setup();
    render(
      <CodeFileExplorer
        entries={[
          { kind: "directory", path: "app" as never },
          { kind: "directory", path: "app/src" as never },
          file("app/src/index.ts"),
          file("app/src/other.ts"),
          file("app/readme.md"),
          { kind: "directory", path: "test" as never },
          file("test/index.ts"),
        ]}
        onOpenFile={vi.fn()}
      />,
    );
    const row = (name: string) => screen.getByRole("treeitem", { name });
    await user.click(row("test"));
    await user.type(screen.getByRole("searchbox"), "index");
    expect(row("app")).toHaveAttribute("aria-expanded", "true");
    expect(row("app/src")).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByText("other.ts")).toBeNull();
    row("app/src/index.ts").focus();
    await user.keyboard("{ArrowLeft}");
    expect(row("app/src")).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(screen.queryByRole("treeitem", { name: "app/src/index.ts" })).toBeNull();
    await user.keyboard("{ArrowRight}");
    expect(row("app/src/index.ts")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Clear file search" }));
    expect(row("app")).toHaveAttribute("aria-expanded", "false");
    expect(row("test")).toHaveAttribute("aria-expanded", "true");
  });

  it("shows which folder held a filtered match and keeps the whole path on the row", async () => {
    const path = "packages/provider-sdk/src/drivers/normalized-runtime-event-adapter.ts";
    render(<CodeFileExplorer entries={[file(path)]} onOpenFile={vi.fn()} />);

    await userEvent
      .setup()
      .type(screen.getByRole("searchbox", { name: "Filter files" }), "drivers");

    const row = screen.getByRole("treeitem", { name: path });
    expect(within(row).getByText("drivers")).toBeVisible();
    await userEvent.setup().hover(row);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(path);
  });

  it("labels a long file with its whole path so the truncated name can be resolved", () => {
    const path = "packages/provider-sdk/src/drivers/normalized-runtime-event-adapter.ts";
    render(<CodeFileExplorer entries={[file(path)]} onOpenFile={vi.fn()} />);

    const row = screen.getByRole("treeitem", { name: path });
    expect(row).toHaveTextContent("normalized-runtime-event-adapter.ts");
  });

  it("shows Git letters and reveals the full path on keyboard focus without changing selection", async () => {
    const user = userEvent.setup();
    const onOpenFile = vi.fn();
    const added = file("src/lib/format.ts");
    const modified = file("src/index.ts");
    render(
      <CodeFileExplorer
        entries={[modified, added]}
        changes={
          new Map([
            ["src/index.ts", "modified"],
            ["src/lib/format.ts", "added"],
          ])
        }
        selectedPath={modified.path}
        onOpenFile={onOpenFile}
      />,
    );
    const selected = screen.getByRole("treeitem", { name: "src/index.ts (modified)" });
    const other = screen.getByRole("treeitem", { name: "src/lib/format.ts (added)" });
    expect(within(selected).getByText("M")).toBeVisible();
    expect(within(other).getByText("A")).toBeVisible();
    selected.focus();
    await user.keyboard("{ArrowDown}");
    expect(other).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("src/lib/format.ts (added)");
    expect(selected).toHaveAttribute("aria-selected", "true");
    expect(onOpenFile).not.toHaveBeenCalled();
  });

  it("expands, collapses, and walks the tree from the arrow keys", async () => {
    const user = userEvent.setup();
    render(
      <CodeFileExplorer
        entries={[
          { kind: "directory", path: "src" as never },
          { kind: "directory", path: "src/lib" as never },
          file("src/lib/format.ts"),
          file("src/index.ts"),
        ]}
        onOpenFile={vi.fn()}
      />,
    );

    const source = screen.getByRole("treeitem", { name: "src" });
    // The tree is one tab stop: the row that holds focus is the only one Tab
    // returns to, and the arrow keys move between rows from there.
    expect(source).toHaveAttribute("tabindex", "0");

    source.focus();
    await user.keyboard("{ArrowRight}");
    expect(source).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{ArrowRight}");
    const library = screen.getByRole("treeitem", { name: "src/lib" });
    expect(library).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(library).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{ArrowDown}");
    const format = screen.getByRole("treeitem", { name: /src\/lib\/format\.ts/ });
    expect(format).toHaveFocus();
    expect(format).toHaveAttribute("tabindex", "0");
    expect(source).toHaveAttribute("tabindex", "-1");
    await user.keyboard("{ArrowLeft}");
    expect(library).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(library).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("treeitem", { name: /format\.ts/ })).not.toBeInTheDocument();
  });

  it("draws the filter as a row of the tree, as high as the line over the file beside it", () => {
    render(<CodeFileExplorer entries={entries()} onOpenFile={vi.fn()} />);
    // Two heights would leave a step between the tree and the open file.
    expect(ruleBody(filesStyles, ".code-file-explorer__head")).toMatch(/height:\s*36px/);
    expect(ruleBody(filesStyles, ".file-head")).toMatch(/height:\s*36px/);
    // Its glass stands over the rows' marks and it has no box of its own, in
    // the side panel and in the bottom one.
    expect(ruleBody(filesStyles, ".code-file-explorer__head")).not.toMatch(/border|box-shadow/);
    expect(styles("dock")).not.toMatch(/code-file-explorer/);
    expect(screen.getByRole("searchbox", { name: "Filter files" })).not.toHaveClass("oct-field");
  });

  describe("folders that hold one folder and nothing else", () => {
    const folder = (path: string): CodeFileExplorerEntry => ({
      kind: "directory",
      path: path as never,
    });
    const deep = [
      folder("apps"),
      folder("apps/web"),
      folder("apps/web/src"),
      file("apps/web/src/app.css"),
      file("apps/web/src/main.ts"),
      folder("docs"),
      file("docs/notes.md"),
    ];

    it("share one row, with one step of indent and one press", async () => {
      const user = userEvent.setup();
      render(<CodeFileExplorer entries={deep} onOpenFile={vi.fn()} />);
      const joined = screen.getByRole("treeitem", { name: "apps/web/src" });
      expect(joined).toHaveTextContent("apps/web/src");
      expect(screen.getAllByRole("treeitem")).toHaveLength(2);
      expect(joined).toHaveAttribute("aria-level", "1");
      expect(joined).toHaveAttribute("aria-posinset", "1");
      expect(joined).toHaveAttribute("aria-setsize", "2");

      await user.click(joined);
      const main = screen.getByRole("treeitem", { name: "apps/web/src/main.ts" });
      expect(main).toHaveAttribute("aria-level", "2");
      expect(main).toHaveAttribute("aria-posinset", "2");
      expect(main).toHaveAttribute("aria-setsize", "2");
      main.focus();
      await user.keyboard("{ArrowLeft}");
      expect(joined).toHaveFocus();
      await user.keyboard("{ArrowLeft}");
      expect(joined).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("treeitem", { name: "apps/web/src/main.ts" })).toBeNull();
    });

    it("leave the names above them to the folder they stand under", async () => {
      const user = userEvent.setup();
      render(
        <CodeFileExplorer
          entries={[
            folder("packages"),
            folder("packages/ui"),
            folder("packages/ui/src"),
            file("packages/ui/src/index.ts"),
            file("packages/readme.md"),
          ]}
          onOpenFile={vi.fn()}
        />,
      );
      await user.click(screen.getByRole("treeitem", { name: "packages" }));
      const joined = screen.getByRole("treeitem", { name: "packages/ui/src" });
      expect(joined).toHaveTextContent(/^ui\/src$/);
      expect(joined).toHaveAttribute("aria-level", "2");
    });

    it("stay open when one of them comes to hold more", async () => {
      const user = userEvent.setup();
      const { rerender } = render(<CodeFileExplorer entries={deep} onOpenFile={vi.fn()} />);
      await user.click(screen.getByRole("treeitem", { name: "apps/web/src" }));
      rerender(
        <CodeFileExplorer entries={[...deep, file("apps/readme.md")]} onOpenFile={vi.fn()} />,
      );
      expect(screen.getByRole("treeitem", { name: "apps" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      expect(screen.getByRole("treeitem", { name: "apps/web/src" })).toHaveTextContent(
        /^web\/src$/,
      );
      expect(screen.getByRole("treeitem", { name: "apps/web/src/main.ts" })).toHaveAttribute(
        "aria-level",
        "3",
      );
    });

    it("show the file that is open inside them", () => {
      render(
        <CodeFileExplorer
          entries={deep}
          onOpenFile={vi.fn()}
          selectedPath={"apps/web/src/main.ts" as never}
        />,
      );
      expect(screen.getByRole("treeitem", { name: "apps/web/src/main.ts" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });

    it("each keep a row while the listing is incomplete, since more may stand beside them", () => {
      render(<CodeFileExplorer entries={deep} onOpenFile={vi.fn()} truncated />);
      expect(screen.getByRole("treeitem", { name: "apps" })).toBeVisible();
      expect(screen.queryByRole("treeitem", { name: "apps/web/src" })).toBeNull();
    });
  });

  it("keeps focus on a folder when expanding or collapsing crosses the virtualization threshold", async () => {
    const user = userEvent.setup();
    const topFiles = Array.from({ length: 39 }, (_, index) =>
      file(`file-${String(index).padStart(2, "0")}.ts`),
    );
    const expandedChildren = Array.from({ length: 5 }, (_, index) =>
      file(`big/child-${String(index).padStart(2, "0")}.ts`),
    );
    await withTreeViewportHeight(280, async () => {
      render(
        <CodeFileExplorer
          entries={[{ kind: "directory", path: "big" as never }, ...expandedChildren, ...topFiles]}
          onOpenFile={vi.fn()}
        />,
      );

      const folder = screen.getByRole("treeitem", { name: "big" });
      folder.focus();
      expect(folder).toHaveFocus();

      await user.keyboard("{ArrowRight}");
      expect(screen.getByRole("treeitem", { name: "big" })).toBe(folder);
      expect(folder).toHaveAttribute("aria-expanded", "true");
      expect(folder).toHaveFocus();

      await user.keyboard("{ArrowLeft}");
      expect(screen.getByRole("treeitem", { name: "big" })).toBe(folder);
      expect(folder).toHaveAttribute("aria-expanded", "false");
      expect(folder).toHaveFocus();
    });
  });

  it("sets aria-posinset and aria-setsize within each sibling group", () => {
    render(
      <CodeFileExplorer
        entries={[
          { kind: "directory", path: "src" as never },
          file("src/a.ts"),
          file("src/b.ts"),
          file("README.md"),
        ]}
        onOpenFile={vi.fn()}
        selectedPath={"src/a.ts" as never}
      />,
    );

    const src = screen.getByRole("treeitem", { name: "src" });
    expect(src).toHaveAttribute("aria-posinset", "1");
    expect(src).toHaveAttribute("aria-setsize", "2");

    const readme = screen.getByRole("treeitem", { name: "README.md" });
    expect(readme).toHaveAttribute("aria-posinset", "2");
    expect(readme).toHaveAttribute("aria-setsize", "2");

    const childA = screen.getByRole("treeitem", { name: "src/a.ts" });
    expect(childA).toHaveAttribute("aria-posinset", "1");
    expect(childA).toHaveAttribute("aria-setsize", "2");

    const childB = screen.getByRole("treeitem", { name: "src/b.ts" });
    expect(childB).toHaveAttribute("aria-posinset", "2");
    expect(childB).toHaveAttribute("aria-setsize", "2");
  });

  it("measures rows taller than the 28px minimum so adjacent rows do not overlap", async () => {
    const getBoundingClientRect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function mockRowRect() {
      if (this instanceof HTMLElement && this.dataset.index === "0") {
        return new DOMRect(0, 0, 300, 44);
      }
      if (this instanceof HTMLElement && this.getAttribute("role") === "treeitem") {
        return new DOMRect(0, 0, 300, 28);
      }
      return getBoundingClientRect.call(this);
    };
    const many = Array.from({ length: 50 }, (_, index) =>
      file(`src/row-${String(index).padStart(2, "0")}.ts`),
    );
    try {
      await withTreeViewportHeight(280, async () => {
        render(<CodeFileExplorer entries={many} onOpenFile={vi.fn()} />);
        const secondRow = screen.getByRole("treeitem", { name: /row-01\.ts/ });
        expect(secondRow).toHaveStyle({ transform: "translateY(44px)" });
      });
    } finally {
      Element.prototype.getBoundingClientRect = getBoundingClientRect;
    }
  });
});

function entries(): ReadonlyArray<CodeFileExplorerEntry> {
  return [
    { kind: "directory", path: "src" as never },
    file("src/index.ts"),
    file("assets/asset.bin", "binary"),
    file("logs/large.log", "oversized"),
    unavailable("missing.txt"),
  ];
}

function file(
  path: string,
  readOnlyReason?: "binary" | "oversized",
): Extract<CodeFileExplorerEntry, { readonly kind: "file" }> {
  const metadata = {
    identity: { device: "1", inode: path },
    byteLength: readOnlyReason === "oversized" ? 6 * 1024 * 1024 : 12,
    modifiedNanoseconds: "1",
    digest: "a".repeat(64),
  } as CodeFileMetadata;
  return {
    kind: "file",
    fileId: "10000000-0000-4000-8000-000000000001" as never,
    path: path as never,
    availability:
      readOnlyReason === undefined
        ? { status: "available", metadata }
        : { status: "read-only", metadata, reason: readOnlyReason },
  };
}

function unavailable(path: string): Extract<CodeFileExplorerEntry, { readonly kind: "file" }> {
  return {
    kind: "file",
    fileId: "10000000-0000-4000-8000-000000000004" as never,
    path: path as never,
    availability: { status: "unavailable", reason: "The file no longer exists." },
  };
}

async function withTreeViewportHeight(height: number, run: () => Promise<void>): Promise<void> {
  const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
  const clientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get() {
      if (this instanceof HTMLElement && this.classList.contains("code-file-explorer__tree")) {
        return height;
      }
      return offsetHeight?.get?.call(this) ?? 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get() {
      if (this instanceof HTMLElement && this.classList.contains("code-file-explorer__tree")) {
        return height;
      }
      return clientHeight?.get?.call(this) ?? 0;
    },
  });
  try {
    await run();
  } finally {
    if (offsetHeight === undefined) {
      Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
    } else {
      Object.defineProperty(HTMLElement.prototype, "offsetHeight", offsetHeight);
    }
    if (clientHeight === undefined) {
      Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
    } else {
      Object.defineProperty(HTMLElement.prototype, "clientHeight", clientHeight);
    }
  }
}

function ruleBody(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, "s"));
  return match?.[1] ?? "";
}
