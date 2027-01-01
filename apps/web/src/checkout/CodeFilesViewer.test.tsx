import { appendComposerQuote } from "../composer/composerQuote";
import { resultQuotePlaces } from "../composer/resultQuoteDraft";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type {
  CodeCheckoutId,
  CodeFileId,
  CodeFileListingResult,
  ThreadId,
} from "@octant/contracts";
import { useState, type ReactNode } from "react";
import { RightUtilityDockSurface } from "../shell/RightUtilityDockSurface";
import { RIGHT_UTILITY_DOCK_SURFACES } from "../shell/rightUtilityDockModel";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodeFilesViewer, type CodeFilesViewerProps } from "./CodeFilesViewer";
import { FilesClosePrompt } from "./FilesClosePrompt";
import {
  filesClosePromptSnapshot,
  filesCloseScope,
  modelUri,
  registerFilesCloseEntry,
} from "./filesCloseGuard";

const editorSave = vi.fn(async () => true);
const editorDiscard = vi.fn();

vi.mock("./useCodeEditorFile", () => ({
  editorLanguageFor: () => "plaintext",
  useCodeEditorFile: (options: {
    readonly relativePath?: string;
    readonly threadId?: ThreadId;
    readonly checkoutId?: CodeCheckoutId;
  }) => ({
    file: {
      path: options.relativePath,
      state: "available",
      threadId: options.threadId,
      checkoutId: options.checkoutId ?? "00000000-0000-4000-8000-000000000912",
      fileId: `mock-${options.relativePath}`,
    },
    refresh: vi.fn(),
  }),
}));

vi.mock("./MonacoEditorPane", () => ({
  MonacoEditorPane: (props: {
    readonly file: { readonly path: string };
    readonly onDirtyChange?: (dirty: boolean) => void;
    readonly onAddSelectionToThread?: (prompt: string) => void;
    readonly onOpenInMainArea?: () => void;
    readonly onOpenInDefaultApp?: () => Promise<void>;
    readonly onReview?: () => void;
    readonly tabShowsFileName?: boolean;
    readonly readOnly?: boolean;
    readonly revealAt?: { readonly line: number };
  }) => (
    <section aria-label={`Code editor for ${props.file.path}`}>
      {props.readOnly === true ? (
        <p>Read only on this device</p>
      ) : (
        <textarea
          aria-label={`Draft for ${props.file.path}`}
          onChange={() => props.onDirtyChange?.(true)}
        />
      )}
      {props.revealAt === undefined ? null : <p>Showing line {props.revealAt.line}</p>}
      {props.tabShowsFileName === true ? null : <p>The line says the whole path</p>}
      {props.onReview === undefined ? null : (
        <button onClick={props.onReview} type="button">
          Review
        </button>
      )}
      <button
        onClick={() => {
          props.onDirtyChange?.(true);
        }}
        type="button"
      >
        Edit {props.file.path}
      </button>
      <button onClick={() => props.onAddSelectionToThread?.("Selected file text")} type="button">
        Send selection to agent
      </button>
      <button onClick={props.onOpenInMainArea} type="button">
        Open {props.file.path} in main area
      </button>
      {props.onOpenInDefaultApp === undefined ? null : (
        <button onClick={() => void props.onOpenInDefaultApp?.()} type="button">
          Open in default app
        </button>
      )}
    </section>
  ),
}));

vi.mock("./MonacoEditorAdapter", () => ({
  MonacoEditorAdapter: (props: {
    readonly ariaLabel: string;
    readonly readOnly: boolean;
    readonly value: string;
  }) => (
    <pre aria-label={props.ariaLabel} data-read-only={String(props.readOnly)}>
      {props.value}
    </pre>
  ),
}));

const threadId = "00000000-0000-4000-8000-000000000911" as ThreadId;
const checkoutId = "00000000-0000-4000-8000-000000000912" as CodeCheckoutId;
const scope = filesCloseScope(undefined, String(threadId));

const dirtyPaths = new Set<string>();
const releases: Array<() => void> = [];

function dirty(path: string) {
  dirtyPaths.add(path);
  releases.push(
    registerFilesCloseEntry({
      scope,
      key: modelUri(checkoutId, `mock-${path}` as CodeFileId),
      name: path,
      isDirty: () => dirtyPaths.has(path),
      save: async () => {
        const ok = await editorSave();
        if (ok) dirtyPaths.delete(path);
        return ok;
      },
      discard: () => {
        editorDiscard();
        dirtyPaths.delete(path);
      },
    }),
  );
}

afterEach(() => {
  // A question nobody answered stays open and shades the next test's screen.
  filesClosePromptSnapshot()?.answer("cancel");
  dirtyPaths.clear();
  while (releases.length > 0) releases.pop()?.();
  editorSave.mockReset();
  editorSave.mockResolvedValue(true);
  editorDiscard.mockReset();
});

function file(path: string, index: number) {
  return {
    kind: "file",
    fileId: `00000000-0000-4000-8000-00000000092${index}`,
    path,
    byteLength: 4,
    availability: { status: "available" },
  };
}

const listing = {
  status: "listed",
  listing: {
    kind: "code-file-listing",
    threadId,
    checkoutId,
    entries: [
      file("a.ts", 1),
      file("b.ts", 2),
      file("notes.md", 3),
      file("logo.png", 4),
      file("data.bin", 5),
      file("src/a.ts", 6),
      file("brief.PDF", 7),
    ],
    truncated: false,
    observedAt: "2026-08-14T08:00:00.000Z",
  },
} as unknown as CodeFileListingResult;

function DocumentDock(props: { readonly files: (openDocument: () => void) => ReactNode }) {
  const [active, setActive] = useState("files");
  const tab = (id: string) => RIGHT_UTILITY_DOCK_SURFACES.find((item) => item.id === id)!;
  return (
    <RightUtilityDockSurface
      tabs={[tab("files"), tab("document")]}
      activeTabId={active}
      onSelectSurface={setActive}
      onCloseTab={vi.fn()}
      resolution={{ kind: "surface", surface: tab(active) }}
      panel={{
        narrow: false,
        resolveSurface: (id) => ({ kind: "surface", surface: tab(id) }),
        onMoveTab: vi.fn(),
        onShowBeside: vi.fn(),
        onShowAlone: vi.fn(),
        onPagesSideBySide: vi.fn(),
        onResizeSplit: vi.fn(),
        add: { tools: [], onChoose: vi.fn() },
      }}
      document={<p>Reading brief.PDF</p>}
      files={props.files(() => setActive("document"))}
    />
  );
}

function mount(
  options: {
    readonly status?: ReadonlyArray<unknown>;
    readonly listingFails?: boolean;
    readonly dock?: boolean;
    readonly onOpenDocument?: CodeFilesViewerProps["onOpenDocument"];
    readonly hostBridge?: CodeFilesViewerProps["hostBridge"];
    readonly checkoutKind?: "worktree" | "remote-root";
    readonly pendingDraft?: string;
    readonly openCitedFile?: (...args: ReadonlyArray<unknown>) => Promise<unknown>;
    readonly content?: (contentId: string) => Promise<Uint8Array>;
    readonly requestedFile?: CodeFilesViewerProps["requestedFile"];
    readonly readOnly?: boolean;
  } = {},
) {
  const onOpenInMainArea = vi.fn();
  const onReviewFile = vi.fn();
  const setPendingDraft = vi.fn((_text: string) => undefined);
  const executeOperation = vi.fn(async () =>
    options.status === undefined
      ? { kind: "operation-failed", failure: { message: "unavailable" } }
      : { kind: "git-observed", status: options.status },
  );
  const view = {
    thread: { id: threadId, projectId: "p", executionPolicy: "full-access" },
    checkout: {
      id: checkoutId,
      kind: options.checkoutKind ?? "worktree",
      head: { kind: "branch", name: "main" },
    },
  } as unknown as CodeFilesViewerProps["view"];
  const files = (onOpenDocument = options.onOpenDocument) => (
    <div>
      <p>Thread conversation</p>
      <CodeFilesViewer
        controller={
          {
            client: {
              executeOperation,
              ...(options.openCitedFile === undefined
                ? {}
                : { openCitedFile: options.openCitedFile }),
              ...(options.content === undefined ? {} : { content: options.content }),
            },
            conversation: [],
            editorDrafts: undefined,
            pendingDraft: options.pendingDraft ?? "",
            setPendingDraft,
          } as unknown as CodeFilesViewerProps["controller"]
        }
        explorer={{
          threadId,
          checkoutId,
          client: {
            list: vi.fn(async () => {
              if (options.listingFails === true) throw new Error("Code checkout is unavailable.");
              return listing;
            }),
            watch: vi.fn(async function* () {}),
          } as never,
        }}
        {...(options.hostBridge === undefined ? {} : { hostBridge: options.hostBridge })}
        {...(onOpenDocument === undefined ? {} : { onOpenDocument })}
        filesCloseScope={scope}
        onOpenInMainArea={onOpenInMainArea}
        onReviewFile={onReviewFile}
        {...(options.readOnly === true ? { readOnly: true } : {})}
        {...(options.requestedFile === undefined ? {} : { requestedFile: options.requestedFile })}
        view={view}
      />
      <FilesClosePrompt />
    </div>
  );
  render(
    options.dock ? (
      <DocumentDock files={(openDocument) => files(async () => openDocument())} />
    ) : (
      files()
    ),
  );
  return { onOpenInMainArea, onReviewFile, setPendingDraft };
}

const tabNames = () => screen.queryAllByRole("tab").map((tab) => tab.textContent);

describe("CodeFilesViewer", () => {
  it("keeps an unsaved editor and its other tabs across Files → Document → Files", async () => {
    const user = userEvent.setup();
    mount({ dock: true });
    await user.dblClick(await screen.findByRole("treeitem", { name: "b.ts" }));
    await user.click(screen.getByRole("treeitem", { name: "a.ts" }));
    await user.type(await screen.findByRole("textbox", { name: "Draft for a.ts" }), "pending edit");
    await user.click(screen.getByRole("treeitem", { name: "brief.PDF" }));
    expect(await screen.findByText("Reading brief.PDF")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Code editor for a.ts" })).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Files" }));
    expect(await screen.findByRole("region", { name: "Code editor for a.ts" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Draft for a.ts" })).toHaveValue("pending edit");
    expect(screen.getByRole("tab", { name: "a.ts, unsaved changes" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "b.ts" })).toBeVisible();
  });

  it("ignores a delayed citation once a later tree choice starts", async () => {
    const user = userEvent.setup();
    const citation = Promise.withResolvers<unknown>();
    const onOpenDocument = vi.fn(async (_path: string, _signal: AbortSignal) => undefined);
    mount({
      onOpenDocument,
      openCitedFile: () => citation.promise,
      requestedFile: { file: { path: "older.pdf" } },
    });
    await user.click(await screen.findByRole("treeitem", { name: "brief.PDF" }));
    await act(async () => citation.resolve({ status: "checkout", relativePath: "older.pdf" }));
    expect(onOpenDocument).toHaveBeenCalledTimes(1);
    expect(onOpenDocument.mock.calls[0]?.[1].aborted).toBe(false);
  });

  it("cancels a delayed document lookup on selecting an existing editor tab", async () => {
    const user = userEvent.setup();
    const lookup = Promise.withResolvers<void>();
    const show = vi.fn();
    mount({
      onOpenDocument: async (path, signal) => {
        await lookup.promise;
        if (!signal.aborted) show(path);
      },
    });
    await user.dblClick(await screen.findByRole("treeitem", { name: "b.ts" }));
    await user.click(screen.getByRole("treeitem", { name: "a.ts" }));
    await user.click(screen.getByRole("treeitem", { name: "brief.PDF" }));
    await user.click(screen.getByRole("tab", { name: "b.ts" }));
    await act(async () => lookup.resolve());
    expect(show).not.toHaveBeenCalled();
    expect(screen.getByRole("region", { name: "Code editor for b.ts" })).toBeVisible();
  });

  it("hands explicit local Office and PDF choices to Document and preserves the source editor", async () => {
    const user = userEvent.setup();
    const onOpenDocument = vi.fn(async () => undefined);
    mount({ onOpenDocument });
    await user.click(await screen.findByRole("treeitem", { name: "notes.md" }));
    expect(await screen.findByRole("region", { name: "Code editor for notes.md" })).toBeVisible();
    await user.click(screen.getByRole("treeitem", { name: "brief.PDF" }));
    expect(onOpenDocument).toHaveBeenCalledExactlyOnceWith("brief.PDF", expect.any(AbortSignal));
    expect(tabNames()).toEqual(["notes.md, preview"]);
  });

  it("opens a cited file in the checkout as an editor tab at the line the reply named", async () => {
    const openCitedFile = vi.fn(async () => ({ status: "checkout", relativePath: "b.ts" }));
    mount({ openCitedFile, requestedFile: { file: { path: "/work/repo/b.ts", line: 12 } } });

    const editor = await screen.findByRole("region", { name: "Code editor for b.ts" });
    expect(within(editor).getByText("Showing line 12")).toBeVisible();
    expect(openCitedFile).toHaveBeenCalledWith(threadId, checkoutId, "/work/repo/b.ts");
    expect(tabNames()).toEqual(["b.ts"]);
  });

  it("shows a cited file from outside the checkout read-only, by its full path, in a tab of its own", async () => {
    const user = userEvent.setup();
    const contentId = "00000000-0000-4000-8000-000000000999";
    const openCitedFile = vi.fn(async () => ({
      status: "host-file",
      path: "/private/tmp/scratch/concepts.html",
      content: { contentId, digest: "a".repeat(64), byteLength: 18 },
    }));
    const content = vi.fn(async () => new TextEncoder().encode("<h1>Concepts</h1>\n"));
    mount({
      openCitedFile,
      content,
      requestedFile: { file: { path: "/private/tmp/scratch/concepts.html" } },
    });

    // HTML citations open in a strictly sandboxed preview iframe by default.
    const frame = await screen.findByTitle("HTML preview of concepts.html");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(frame.getAttribute("srcdoc")).toContain("<h1>Concepts</h1>");
    expect(content).toHaveBeenCalledWith(contentId);
    expect(screen.getByText("Outside this checkout · read only")).toBeVisible();
    expect(tabNames()).toEqual(["concepts.html"]);

    // Switching to Source reveals the read-only Monaco editor.
    await user.click(screen.getByRole("button", { name: "Source" }));
    const view = await screen.findByLabelText(
      "Editor for /private/tmp/scratch/concepts.html, read only",
    );
    expect(view).toHaveTextContent("<h1>Concepts</h1>");
    expect(view).toHaveAttribute("data-read-only", "true");

    // Choosing a checkout file shows it, and the host file's tab stays.
    await user.click(await screen.findByRole("treeitem", { name: "a.ts" }));
    expect(await screen.findByRole("region", { name: "Code editor for a.ts" })).toBeVisible();
    expect(tabNames()).toEqual(["a.ts, preview", "concepts.html"]);
  });

  it("renders cited Markdown, SVG, and raster image previews and keeps binary/oversized notices honest", async () => {
    const user = userEvent.setup();
    const mdId = "00000000-0000-4000-8000-000000000991";
    const svgId = "00000000-0000-4000-8000-000000000992";
    const pngId = "00000000-0000-4000-8000-000000000993";
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const openCitedFile = vi.fn(async (_thread: unknown, _checkout: unknown, rawPath: unknown) => {
      const path = String(rawPath);
      if (path.endsWith(".md")) {
        return {
          status: "host-file",
          path: "/private/tmp/notes.md",
          content: { contentId: mdId, digest: "a".repeat(64), byteLength: 20 },
        };
      }
      if (path.endsWith(".svg")) {
        return {
          status: "host-file",
          path: "/private/tmp/logo.svg",
          content: { contentId: svgId, digest: "b".repeat(64), byteLength: 42 },
        };
      }
      if (path.endsWith(".png")) {
        return {
          status: "host-image",
          path: "/private/tmp/diagram.png",
          mediaType: "image/png",
          content: { contentId: pngId, digest: "c".repeat(64), byteLength: pngBytes.byteLength },
        };
      }
      return {
        status: "host-read-only",
        path: "/private/tmp/archive.bin",
        byteLength: 4096,
        reason: "binary",
      };
    });
    const content = vi.fn(async (id: unknown) => {
      if (id === mdId) return new TextEncoder().encode("# Roadmap\n\nShip **previews**.");
      if (id === svgId)
        return new TextEncoder().encode(
          '<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>',
        );
      return pngBytes;
    });

    // Markdown defaults to formatted preview and toggles to Source.
    const first = mount({
      openCitedFile,
      content,
      requestedFile: { file: { path: "/private/tmp/notes.md" } },
    });
    expect(await screen.findByRole("heading", { name: "Roadmap" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Source" }));
    expect(
      await screen.findByLabelText("Editor for /private/tmp/notes.md, read only"),
    ).toHaveTextContent("# Roadmap");
    expect(first.onOpenInMainArea).not.toHaveBeenCalled();

    // SVG renders through <img>, never inline SVG DOM.
    const svgView = render(
      <CodeFilesViewer
        controller={
          {
            client: { executeOperation: vi.fn(), openCitedFile, content },
            conversation: [],
            editorDrafts: undefined,
            pendingDraft: "",
            setPendingDraft: vi.fn(),
          } as unknown as CodeFilesViewerProps["controller"]
        }
        explorer={{
          threadId,
          checkoutId,
          client: {
            list: vi.fn(async () => listing),
            watch: vi.fn(async function* () {}),
          } as never,
        }}
        filesCloseScope={scope}
        requestedFile={{ file: { path: "/private/tmp/logo.svg" } }}
        view={
          {
            thread: { id: threadId, projectId: "p", executionPolicy: "full-access" },
            checkout: { id: checkoutId, kind: "worktree", head: { kind: "branch", name: "main" } },
          } as unknown as CodeFilesViewerProps["view"]
        }
      />,
    );
    const svgImg = await within(svgView.container).findByRole("img", { name: "logo.svg" });
    expect(svgImg.getAttribute("src")).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(svgView.container.querySelector("script")).toBeNull();
    svgView.unmount();

    // Raster PNG renders as <img> instead of a binary notice.
    const pngView = render(
      <CodeFilesViewer
        controller={
          {
            client: { executeOperation: vi.fn(), openCitedFile, content },
            conversation: [],
            editorDrafts: undefined,
            pendingDraft: "",
            setPendingDraft: vi.fn(),
          } as unknown as CodeFilesViewerProps["controller"]
        }
        explorer={{
          threadId,
          checkoutId,
          client: {
            list: vi.fn(async () => listing),
            watch: vi.fn(async function* () {}),
          } as never,
        }}
        filesCloseScope={scope}
        requestedFile={{ file: { path: "/private/tmp/diagram.png" } }}
        view={
          {
            thread: { id: threadId, projectId: "p", executionPolicy: "full-access" },
            checkout: { id: checkoutId, kind: "worktree", head: { kind: "branch", name: "main" } },
          } as unknown as CodeFilesViewerProps["view"]
        }
      />,
    );
    const pngImg = await within(pngView.container).findByRole("img", { name: "diagram.png" });
    expect(pngImg.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
    pngView.unmount();

    // Non-image binary still displays the honest read-only notice.
    const binView = render(
      <CodeFilesViewer
        controller={
          {
            client: { executeOperation: vi.fn(), openCitedFile, content },
            conversation: [],
            editorDrafts: undefined,
            pendingDraft: "",
            setPendingDraft: vi.fn(),
          } as unknown as CodeFilesViewerProps["controller"]
        }
        explorer={{
          threadId,
          checkoutId,
          client: {
            list: vi.fn(async () => listing),
            watch: vi.fn(async function* () {}),
          } as never,
        }}
        filesCloseScope={scope}
        requestedFile={{ file: { path: "/private/tmp/archive.bin" } }}
        view={
          {
            thread: { id: threadId, projectId: "p", executionPolicy: "full-access" },
            checkout: { id: checkoutId, kind: "worktree", head: { kind: "branch", name: "main" } },
          } as unknown as CodeFilesViewerProps["view"]
        }
      />,
    );
    expect(await within(binView.container).findByText("Binary files are read-only.")).toBeVisible();
    binView.unmount();
  });

  it("says why a cited file did not open", async () => {
    const openCitedFile = vi.fn(async () => ({
      status: "refused",
      reason: "person-only",
      message: "Only this computer's own person can open a file outside the thread's folder.",
    }));
    mount({ openCitedFile, requestedFile: { file: { path: "~/notes/plan.md" } } });

    expect(
      await screen.findByText(
        "~/notes/plan.md: Only this computer's own person can open a file outside the thread's folder.",
      ),
    ).toBeVisible();
    expect(tabNames()).toEqual([]);
  });

  it("opens every file read-only where the host keeps edits to its own windows", async () => {
    mount({ readOnly: true });
    await userEvent.click(await screen.findByRole("treeitem", { name: "a.ts" }));
    const editor = await screen.findByRole("region", { name: "Code editor for a.ts" });
    expect(within(editor).getByText("Read only on this device")).toBeVisible();
  });

  it("opens a clicked file beside the thread and never in the main area", async () => {
    const { onOpenInMainArea } = mount();
    await userEvent.click(await screen.findByRole("treeitem", { name: "a.ts" }));
    expect(await screen.findByRole("region", { name: "Code editor for a.ts" })).toBeVisible();
    expect(screen.getByText("Thread conversation")).toBeVisible();
    expect(onOpenInMainArea).not.toHaveBeenCalled();
  });

  it("keeps a result quote's original delivery when inserting an editor selection", async () => {
    const user = userEvent.setup();
    const scope = `thread.checkout:${threadId}`;
    const quote = { source: "a subagent result", text: "Relevant finding", comment: "" };
    const pendingDraft = appendComposerQuote("", quote, {
      threadId: scope,
      result: { label: quote.source, threadId: scope, row: "delivery", block: "0" },
    });
    const { setPendingDraft } = mount({ pendingDraft });
    await user.click(await screen.findByRole("treeitem", { name: "a.ts" }));
    await user.click(await screen.findByRole("button", { name: "Send selection to agent" }));
    const next = `${pendingDraft}\n\nSelected file text`;
    expect(setPendingDraft).toHaveBeenCalledWith(next);
    expect(resultQuotePlaces(scope, next).map((place) => place.source.row)).toEqual(["delivery"]);
  });

  it("replaces the preview tab on the next single click and keeps a double-clicked one", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByRole("treeitem", { name: "a.ts" }));
    expect(tabNames()).toEqual(["a.ts, preview"]);
    await user.click(screen.getByRole("treeitem", { name: "b.ts" }));
    expect(tabNames()).toEqual(["b.ts, preview"]);
    await user.dblClick(screen.getByRole("treeitem", { name: "b.ts" }));
    expect(tabNames()).toEqual(["b.ts"]);
    await user.click(screen.getByRole("treeitem", { name: "notes.md" }));
    expect(tabNames()).toEqual(["b.ts", "notes.md, preview"]);
  });

  it("lets the tree stand still until a double click on the first file is over", async () => {
    const user = userEvent.setup();
    mount({ dock: true });
    await user.click(await screen.findByRole("treeitem", { name: "a.ts" }));
    // The file is open at once; the bar that would push the tree down is not.
    expect(await screen.findByRole("button", { name: "Edit a.ts" })).toBeVisible();
    expect(screen.queryByRole("tab", { name: /a\.ts/ })).toBeNull();
    await user.dblClick(screen.getByRole("treeitem", { name: "a.ts" }));
    expect(screen.getByRole("tab", { name: "a.ts" })).toBeVisible();
    await user.click(screen.getByRole("treeitem", { name: "b.ts" }));
    expect(screen.getByRole("tab", { name: "a.ts" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "b.ts, preview" })).toBeVisible();
  });

  it("shows the first file's tab by itself after a single click", async () => {
    const user = userEvent.setup();
    mount({ dock: true });
    await user.click(await screen.findByRole("treeitem", { name: "a.ts" }));
    expect(await screen.findByRole("tab", { name: "a.ts, preview" })).toBeVisible();
  });

  it("keeps the first row's file when a slow second click lands on another row", async () => {
    const user = userEvent.setup();
    mount({ dock: true });
    await user.click(await screen.findByRole("treeitem", { name: "b.ts" }));
    await screen.findByRole("tab", { name: "b.ts, preview" });
    const above = screen.getByRole("treeitem", { name: "a.ts" });
    fireEvent.click(above, { detail: 2 });
    fireEvent.doubleClick(above, { detail: 2 });
    expect(screen.getByRole("tab", { name: "b.ts" })).toBeVisible();
    expect(screen.queryByRole("tab", { name: /^a\.ts/ })).toBeNull();
  });

  it("keeps the file when the second click lands where a narrow pane drew it", async () => {
    const width = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 360, 600));
    try {
      const user = userEvent.setup();
      mount();
      await user.click(await screen.findByRole("treeitem", { name: "a.ts" }));
      expect(tabNames()).toEqual(["a.ts, preview"]);
      const editor = await screen.findByRole("button", { name: "Edit a.ts" });
      // The browser counts clicks by place and time, not by what lies there.
      fireEvent.click(editor, { detail: 2 });
      expect(tabNames()).toEqual(["a.ts"]);
    } finally {
      width.mockRestore();
    }
  });

  describe("in a pane too narrow for the tree and a file", () => {
    let paneWidth = 360;
    const resized = new Set<() => void>();
    /** The pane is dragged to a width, as the person does it. */
    const drag = (width: number) =>
      act(() => {
        paneWidth = width;
        for (const read of resized) read();
      });
    const treeShown = () =>
      document.querySelector(".code-files-viewer__frame")?.getAttribute("data-tree");

    beforeEach(() => {
      paneWidth = 360;
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
        () => new DOMRect(0, 0, paneWidth, 600),
      );
      vi.stubGlobal(
        "ResizeObserver",
        class {
          readonly #read: () => void;
          constructor(read: () => void) {
            this.#read = read;
          }
          observe() {
            resized.add(this.#read);
          }
          unobserve() {}
          disconnect() {
            resized.delete(this.#read);
          }
        },
      );
    });
    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      resized.clear();
    });

    it("shows the file a reply cited, not the tree over it", async () => {
      mount({
        openCitedFile: async () => ({ status: "checkout", relativePath: "b.ts" }),
        requestedFile: { file: { path: "/work/repo/b.ts", line: 12 } },
      });
      await screen.findByRole("region", { name: "Code editor for b.ts" });
      expect(treeShown()).toBe("closed");
    });

    it("lays the tree over the file while it is asked for, and any file chosen sends it away", async () => {
      const user = userEvent.setup();
      mount();
      // Nothing open: the tree is how a file is chosen.
      expect(treeShown()).toBe("open");
      await user.dblClick(await screen.findByRole("treeitem", { name: "a.ts" }));
      expect(treeShown()).toBe("closed");
      await user.click(screen.getByRole("button", { name: "Show file tree" }));
      expect(treeShown()).toBe("open");
      await user.click(screen.getByRole("tab", { name: "a.ts" }));
      expect(treeShown()).toBe("closed");
    });

    it("has the tree back beside the file once there is room, unless the person put it away there", async () => {
      const user = userEvent.setup();
      mount();
      await user.click(await screen.findByRole("treeitem", { name: "a.ts" }));
      drag(900);
      expect(treeShown()).toBe("open");
      await user.click(screen.getByRole("button", { name: "Hide file tree" }));
      drag(360);
      await user.click(screen.getByRole("button", { name: "Show file tree" }));
      drag(900);
      expect(treeShown()).toBe("closed");
    });
  });

  it("offers Review for a file that differs from the last commit, and for no other", async () => {
    const user = userEvent.setup();
    const { onReviewFile } = mount({ status: [{ path: "a.ts", index: " ", worktree: "M" }] });
    await user.click(await screen.findByRole("treeitem", { name: "b.ts" }));
    await screen.findByRole("region", { name: "Code editor for b.ts" });
    expect(screen.queryByRole("button", { name: "Review" })).toBeNull();
    await user.click(await screen.findByRole("treeitem", { name: "a.ts (modified)" }));
    await user.click(await screen.findByRole("button", { name: "Review" }));
    expect(onReviewFile).toHaveBeenCalledExactlyOnceWith("a.ts");
  });

  it("distinguishes open tabs and their close buttons when two files have the same name", async () => {
    const user = userEvent.setup();
    mount();
    await user.dblClick(await screen.findByRole("treeitem", { name: "a.ts" }));
    expect(await screen.findByRole("region", { name: "Code editor for a.ts" })).toBeVisible();
    expect(screen.queryByText("The line says the whole path")).toBeNull();
    await user.click(screen.getByRole("treeitem", { name: "src/a.ts" }));
    expect(tabNames()).toEqual(["a.ts", "src/a.ts, preview"]);
    expect(screen.getByRole("button", { name: "Close src/a.ts" })).toBeVisible();
    expect(await screen.findByText("The line says the whole path")).toBeVisible();
  });

  it("keeps a previewed file once it is edited", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByRole("treeitem", { name: "a.ts" }));
    await user.click(await screen.findByRole("button", { name: "Edit a.ts" }));
    await user.click(screen.getByRole("treeitem", { name: "b.ts" }));
    expect(tabNames()).toEqual(["a.ts, unsaved changes", "b.ts, preview"]);
  });

  it("closes a tab and falls back to its neighbour", async () => {
    const user = userEvent.setup();
    mount();
    await user.dblClick(await screen.findByRole("treeitem", { name: "a.ts" }));
    await user.dblClick(screen.getByRole("treeitem", { name: "b.ts" }));
    await user.click(screen.getByRole("button", { name: "Close b.ts" }));
    expect(tabNames()).toEqual(["a.ts"]);
    expect(await screen.findByRole("region", { name: "Code editor for a.ts" })).toBeVisible();
  });

  it("selects the right neighbour when the selected tab closes, else the left, without reordering the rest", async () => {
    const user = userEvent.setup();
    mount();
    await user.dblClick(await screen.findByRole("treeitem", { name: "a.ts" }));
    await user.dblClick(screen.getByRole("treeitem", { name: "b.ts" }));
    await user.dblClick(screen.getByRole("treeitem", { name: "notes.md" }));
    await user.click(screen.getByRole("tab", { name: "b.ts" }));
    await user.click(screen.getByRole("button", { name: "Close b.ts" }));
    expect(tabNames()).toEqual(["a.ts", "notes.md"]);
    expect(screen.getByRole("tab", { name: "notes.md" })).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByRole("button", { name: "Close notes.md" }));
    expect(screen.getByRole("tab", { name: "a.ts" })).toHaveAttribute("aria-selected", "true");
  });

  it("gives a file's tab the mark its row in the tree has", async () => {
    const user = userEvent.setup();
    mount();
    await user.dblClick(await screen.findByRole("treeitem", { name: "a.ts" }));
    await user.dblClick(screen.getByRole("treeitem", { name: "logo.png" }));
    const mark = (tab: string) =>
      screen
        .getByRole("tab", { name: tab })
        .querySelector("[data-file-mark]")
        ?.getAttribute("data-file-mark");
    expect(mark("a.ts")).toBe("typescript");
    expect(mark("logo.png")).toBe("image");
  });

  it("offers the file as a workspace tab only from the file menu action", async () => {
    const user = userEvent.setup();
    const { onOpenInMainArea } = mount();
    await user.click(await screen.findByRole("treeitem", { name: "a.ts" }));
    await user.click(await screen.findByRole("button", { name: "Open a.ts in main area" }));
    expect(onOpenInMainArea).toHaveBeenCalledWith("a.ts");
  });

  it("gives the whole pane to one state when the checkout cannot be read", async () => {
    mount({ listingFails: true });
    const state = await screen.findByRole("alert");
    expect(state).toHaveTextContent("This checkout can't be read");
    expect(state).toHaveTextContent("Octant can't reach the thread's checkout right now.");
    expect(within(state).getByRole("button", { name: "Try again" })).toBeVisible();
    // No tree to browse and no file to choose: the pane says so, and the
    // stylesheet takes the tab row and the viewer's own column away.
    const viewer = state.closest(".code-files-viewer");
    await waitFor(() => expect(viewer).toHaveAttribute("data-unavailable", "true"));
    const styles = readFileSync(resolve(process.cwd(), "src/styles/files-viewer.css"), "utf8");
    expect(styles).toMatch(
      /\.code-files-viewer\[data-unavailable="true"\] > \.code-files-viewer__strip,\s*\.code-files-viewer\[data-unavailable="true"\] \.code-files-viewer__main \{\s*display: none;/,
    );
  });

  it("hides and shows the file tree from the strip", async () => {
    const user = userEvent.setup();
    mount();
    await screen.findByRole("treeitem", { name: "a.ts" });
    await user.click(screen.getByRole("button", { name: "Hide file tree" }));
    expect(screen.getByRole("button", { name: "Show file tree" })).toBeVisible();
    expect(screen.getByRole("complementary", { name: "Files", hidden: true })).toBeInTheDocument();
  });

  it("draws each file by type and marks the changed ones", async () => {
    mount({ status: [{ path: "a.ts", index: " ", worktree: "M" }] });
    const kind = (name: string | RegExp) =>
      screen
        .getByRole("treeitem", { name })
        .querySelector("[data-file-mark]")
        ?.getAttribute("data-file-mark");
    await screen.findByRole("treeitem", { name: /^a\.ts/ });
    expect(kind(/^a\.ts/)).toBe("typescript");
    expect(kind("notes.md")).toBe("markdown");
    expect(kind("logo.png")).toBe("image");
    expect(kind("data.bin")).toBe("binary");
    await waitFor(() =>
      expect(screen.getByRole("treeitem", { name: "a.ts (modified)" })).toBeVisible(),
    );
    expect(screen.getByRole("treeitem", { name: "b.ts" })).toBeVisible();
  });

  describe("closing a file with unsaved edits", () => {
    async function openDirty() {
      const user = userEvent.setup();
      mount();
      await user.dblClick(await screen.findByRole("treeitem", { name: "a.ts" }));
      await user.click(await screen.findByRole("button", { name: "Edit a.ts" }));
      dirty("a.ts");
      return user;
    }
    const closeA = (user: ReturnType<typeof userEvent.setup>) =>
      user.click(screen.getByRole("button", { name: "Close a.ts" }));

    it("closes a clean tab without asking", async () => {
      const user = userEvent.setup();
      mount();
      await user.dblClick(await screen.findByRole("treeitem", { name: "a.ts" }));
      await user.click(screen.getByRole("button", { name: "Close a.ts" }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(tabNames()).toEqual([]);
    });

    it("marks the tab with a dot and asks before closing it", async () => {
      const user = await openDirty();
      expect(screen.getByTestId("tab-dirty-dot")).toBeInTheDocument();
      await closeA(user);
      expect(await screen.findByRole("dialog", { name: "Save changes to a.ts?" })).toBeVisible();
      expect(screen.getByText("Your edits will be lost if you don't save them.")).toBeVisible();
    });

    it("keeps the tab when the person cancels", async () => {
      editorSave.mockClear();
      const user = await openDirty();
      await closeA(user);
      await user.click(await screen.findByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(tabNames()).toHaveLength(1);
      expect(editorSave).not.toHaveBeenCalled();
    });

    it("saves and then closes the tab on Save", async () => {
      editorSave.mockClear();
      const user = await openDirty();
      await closeA(user);
      await user.click(await screen.findByRole("button", { name: "Save" }));
      await waitFor(() => expect(tabNames()).toEqual([]));
      expect(editorSave).toHaveBeenCalledTimes(1);
    });

    it("says the save failed, asks again, and keeps the tab when the person cancels", async () => {
      editorSave.mockResolvedValueOnce(false);
      const user = await openDirty();
      await closeA(user);
      await user.click(await screen.findByRole("button", { name: "Save" }));
      expect(
        await screen.findByText("a.ts could not be saved. Your edits are still here."),
      ).toBeVisible();
      await user.click(await screen.findByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(tabNames()).toHaveLength(1);
    });

    it("asks only about the file that is closing, not another dirty one", async () => {
      const user = await openDirty();
      dirty("b.ts");
      await closeA(user);
      await user.click(await screen.findByRole("button", { name: "Don't save" }));
      await waitFor(() => expect(tabNames()).toEqual([]));
      expect(dirtyPaths.has("b.ts")).toBe(true);
    });

    it("drops the edits and closes the tab on Don't save", async () => {
      editorDiscard.mockClear();
      const user = await openDirty();
      await closeA(user);
      await user.click(await screen.findByRole("button", { name: "Don't save" }));
      await waitFor(() => expect(tabNames()).toEqual([]));
      expect(editorDiscard).toHaveBeenCalledTimes(1);
    });
  });

  describe("open in default app availability", () => {
    it("wires Open in default app on the desktop through the existing desktop bridge", async () => {
      const user = userEvent.setup();
      const openCodeExternalEditor = vi.fn(async () => undefined);
      mount({
        hostBridge: { openCodeExternalEditor } as unknown as CodeFilesViewerProps["hostBridge"],
      });
      await user.click(await screen.findByRole("treeitem", { name: "logo.png" }));
      const openButton = await screen.findByRole("button", { name: "Open in default app" });
      await user.click(openButton);
      expect(openCodeExternalEditor).toHaveBeenCalledWith({
        threadId,
        checkoutId,
        fileId: "mock-logo.png",
        line: 1,
        column: 1,
        defaultApplication: true,
      });
    });

    it("omits Open in default app on a paired browser session with no desktop host bridge", async () => {
      const user = userEvent.setup();
      mount();
      await user.click(await screen.findByRole("treeitem", { name: "logo.png" }));
      expect(await screen.findByRole("region", { name: "Code editor for logo.png" })).toBeVisible();
      expect(screen.queryByRole("button", { name: "Open in default app" })).not.toBeInTheDocument();
    });

    it("omits Open in default app for a remote-root checkout even on desktop", async () => {
      const user = userEvent.setup();
      const openCodeExternalEditor = vi.fn(async () => undefined);
      mount({
        checkoutKind: "remote-root",
        hostBridge: { openCodeExternalEditor } as unknown as CodeFilesViewerProps["hostBridge"],
      });
      await user.click(await screen.findByRole("treeitem", { name: "logo.png" }));
      expect(await screen.findByRole("region", { name: "Code editor for logo.png" })).toBeVisible();
      expect(screen.queryByRole("button", { name: "Open in default app" })).not.toBeInTheDocument();
    });
  });
});
