import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { CodeClient } from "@octant/client-runtime/code-client";
import type { CodeFileListingClient } from "@octant/client-runtime/code-file-listing-client";
import type { CodeCheckoutId, CodeThreadId } from "@octant/contracts/code";
import type { CodeOperationId, CodeOperationResult } from "@octant/contracts/code-operations";
import type { WorkspaceTab } from "@octant/contracts/shell";
import type { CodeDiffProjection } from "../code/CodeDiffPane";
import type { CodeFilesViewerProps } from "../code/CodeFilesViewer";
import type { OctantHostBridge } from "../shell/hostBridge";
import { VISUAL_NOW } from "./fixtures";

/**
 * Fixed data and stand-in clients for the surface scenes: a Code thread's
 * terminal, files, review and browser panes. Shapes follow the fixtures the
 * component tests of each pane already use (`CodeDeliveryPane.test-fixtures`,
 * `CodeFilesViewer.test`, `CodeDiffPane.test`, `BrowserWorkspace.test`). A
 * call a scene never makes answers with a promise that never settles, so a
 * stray read leaves the picture as it is rather than failing it.
 */

const never = (): Promise<never> => new Promise<never>(() => undefined);

export const SURFACE_IDS = {
  thread: "b0000000-0000-4000-8000-000000000001" as CodeThreadId,
  checkout: "20000000-0000-4000-8000-000000000001" as CodeCheckoutId,
  operation: "70000000-0000-4000-8000-000000000001" as CodeOperationId,
  terminal: "80000000-0000-4000-8000-000000000001",
  transcript: "30000000-0000-4000-8000-000000000001",
  diff: "30000000-0000-4000-8000-000000000002",
  file: "40000000-0000-4000-8000-000000000001",
  browserTab: "90000000-0000-4000-8000-000000000031",
} as const;

const ESC = "\u001b[";
const reset = `${ESC}0m`;
const bold = (text: string) => `${ESC}1m${text}${reset}`;
const dim = (text: string) => `${ESC}2m${text}${reset}`;
const green = (text: string) => `${ESC}32m${text}${reset}`;
const red = (text: string) => `${ESC}31m${text}${reset}`;
const yellow = (text: string) => `${ESC}33m${text}${reset}`;
const cyan = (text: string) => `${ESC}36m${text}${reset}`;
const prompt = `${cyan("~/Dev/Repos/octant")} ${dim("on")} ${yellow("feature/composer-focus")} ${green("❯")} `;

/** A shell session as the journal would replay it: a status, a test run, a prompt. */
export const TERMINAL_OUTPUT = [
  `${prompt}git status --short`,
  `${red(" M")} apps/web/src/composer/ThreadComposer.tsx`,
  `${green("??")} apps/web/src/composer/ThreadComposer.test.tsx`,
  `${prompt}bun run test apps/web/src/composer`,
  "",
  ` ${bold(cyan("RUN"))}  v4.1.10 ${dim("/Users/example/Dev/Repos/octant/apps/web")}`,
  "",
  ` ${green("✓")} src/composer/ThreadComposer.test.tsx ${dim("(14 tests)")} ${yellow("412ms")}`,
  ` ${green("✓")} src/composer/ComposerInput.test.tsx ${dim("(22 tests)")} ${yellow("188ms")}`,
  ` ${red("×")} src/composer/useComposerSlashCommands.test.tsx ${dim("(9 tests | 1 failed)")}`,
  `   ${red("→")} keeps the typeahead open while the person types a space`,
  "",
  ` ${dim("Test Files")}  ${bold(red("1 failed"))} ${dim("|")} ${bold(green("2 passed"))} ${dim("(3)")}`,
  `      ${dim("Tests")}  ${bold(red("1 failed"))} ${dim("|")} ${bold(green("44 passed"))} ${dim("(45)")}`,
  `   ${dim("Duration")}  1.42s`,
  "",
  prompt,
].join("\r\n");

const shortPrompt = `${cyan("octant")} ${green("❯")} `;

/**
 * A session for the narrow tool column beside a thread, no line longer than 30
 * characters. The terminal takes its column count from a measurement as it
 * opens, which came out one column apart between runs; a line that has to wrap
 * then breaks in another place and moves every row under it (2026-12-03).
 */
export const NARROW_TERMINAL_OUTPUT = [
  `${shortPrompt}git status --short`,
  `${red(" M")} ThreadComposer.tsx`,
  `${green("??")} ThreadComposer.test.tsx`,
  `${shortPrompt}bun run test`,
  "",
  ` ${green("✓")} ThreadComposer ${dim("(14 tests)")}`,
  ` ${green("✓")} ComposerInput ${dim("(22 tests)")}`,
  "",
  `    ${dim("Tests")}  ${bold(green("36 passed"))}`,
  ` ${dim("Duration")}  1.42s`,
  "",
  shortPrompt,
].join("\r\n");

export const TERMINAL_RESULT = {
  kind: "terminal-state",
  operationId: SURFACE_IDS.operation,
  terminalId: SURFACE_IDS.terminal,
  state: "running",
  transcript: {
    contentId: SURFACE_IDS.transcript,
    digest: "c".repeat(64),
    byteLength: TERMINAL_OUTPUT.length,
  },
} as unknown as Extract<CodeOperationResult, { readonly kind: "terminal-state" }>;

/** Waits until the pane lets go of the stream, so the shell reads as running and quiet. */
async function* quietStream(_query: unknown, signal?: AbortSignal): AsyncGenerator<never> {
  await new Promise<void>((resolve) => {
    if (signal === undefined) return;
    if (signal.aborted) resolve();
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

export function terminalClient(
  output: string = TERMINAL_OUTPUT,
): Pick<
  CodeClient,
  "executeOperation" | "operationContent" | "subscribeOperation" | "watchTerminal"
> {
  return {
    executeOperation: never,
    operationContent: async () => new TextEncoder().encode(output),
    subscribeOperation: quietStream,
    watchTerminal: quietStream,
  } as unknown as Pick<
    CodeClient,
    "executeOperation" | "operationContent" | "subscribeOperation" | "watchTerminal"
  >;
}

const PACKAGE_JSON = `{
  "name": "@octant/web",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "test": "vitest run --testTimeout=15000",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@octant/contracts": "workspace:*",
    "react": "^19.2.0",
    "react-dom": "^19.2.0"
  }
}
`;

const FILE_METADATA = {
  identity: { device: "1", inode: "2" },
  byteLength: PACKAGE_JSON.length,
  modifiedNanoseconds: "3",
  digest: "d".repeat(64),
};

/** The checkout's root: folders first, as the tree lists them, then its files. */
const ROOT_ENTRIES = [
  { kind: "directory", path: "apps" },
  { kind: "directory", path: "docs" },
  { kind: "directory", path: "packages" },
  { kind: "directory", path: "scripts" },
  ...[".gitignore", "AGENTS.md", "README.md", "package.json", "tsconfig.json"].map(
    (path, index) => ({
      kind: "file",
      fileId: `40000000-0000-4000-8000-00000000000${String(index + 1)}`,
      path,
      byteLength: path === "package.json" ? PACKAGE_JSON.length : 1_024,
      availability: { status: "available" },
    }),
  ),
];

export const FILES_VIEW = {
  thread: {
    id: SURFACE_IDS.thread,
    projectId: "00000000-0000-4000-8000-000000000101",
    executionPolicy: "full-access",
  },
  checkout: {
    id: SURFACE_IDS.checkout,
    kind: "worktree",
    head: { kind: "branch", name: "feature/composer-focus" },
  },
} as unknown as CodeFilesViewerProps["view"];

export function filesController(): CodeFilesViewerProps["controller"] {
  const client = {
    // The tree's changed-file marks: the edited file and the new test.
    executeOperation: async () => ({
      kind: "git-observed",
      status: [
        { path: "package.json", index: " ", worktree: "M" },
        { path: "README.md", index: "?", worktree: "?" },
      ],
    }),
    openFile: async () => ({
      status: "editable",
      fileId: "40000000-0000-4000-8000-000000000004",
      metadata: FILE_METADATA,
      content: { contentId: SURFACE_IDS.file, digest: "d".repeat(64), byteLength: 0 },
    }),
    content: async () => new TextEncoder().encode(PACKAGE_JSON),
    save: never,
  };
  return {
    client,
    conversation: [],
    editorDrafts: undefined,
    pendingDraft: "",
    setPendingDraft: () => undefined,
  } as unknown as CodeFilesViewerProps["controller"];
}

export function filesListingClient(): CodeFileListingClient {
  return {
    list: async () => ({
      status: "listed",
      listing: {
        kind: "code-file-listing",
        threadId: SURFACE_IDS.thread,
        checkoutId: SURFACE_IDS.checkout,
        entries: ROOT_ENTRIES,
        truncated: false,
        observedAt: VISUAL_NOW,
      },
    }),
    watch: quietStream,
    search: never,
  } as unknown as CodeFileListingClient;
}

/** The turn's two changes: a small edit with context, and a new test file. */
const REVIEW_DIFF = [
  "diff --git a/apps/web/src/composer/ThreadComposer.tsx b/apps/web/src/composer/ThreadComposer.tsx",
  "index 1a2b3c4..5d6e7f8 100644",
  "--- a/apps/web/src/composer/ThreadComposer.tsx",
  "+++ b/apps/web/src/composer/ThreadComposer.tsx",
  "@@ -41,9 +41,10 @@ export function ThreadComposer(props: ThreadComposerProps) {",
  '   const sending = props.row.actions.kind === "stop";',
  "   return (",
  "     <div className={props.className}>",
  "       <ComposerInput",
  "-        key={props.draftRevision}",
  "-        autoFocus",
  "+        key={props.threadId}",
  "+        autoFocus={!sending}",
  "+        onSubmit={props.onSubmit}",
  "         {...props.input}",
  "       />",
  "     </div>",
  "   );",
  "diff --git a/apps/web/src/composer/ThreadComposer.test.tsx b/apps/web/src/composer/ThreadComposer.test.tsx",
  "new file mode 100644",
  "index 0000000..9a8b7c6",
  "--- /dev/null",
  "+++ b/apps/web/src/composer/ThreadComposer.test.tsx",
  "@@ -0,0 +1,6 @@",
  '+it("keeps focus in the editor after a send", async () => {',
  "+  const { user, editor } = renderComposer();",
  '+  await user.type(editor, "Ship it{Enter}");',
  "+  expect(editor).toHaveFocus();",
  "+});",
  "+",
  "",
].join("\n");

export const REVIEW_PROJECTION: CodeDiffProjection = {
  state: "available",
  checkoutId: SURFACE_IDS.checkout,
  threadId: SURFACE_IDS.thread,
  observation: {
    kind: "git-observed",
    operationId: SURFACE_IDS.operation,
    gitOperationId: "60000000-0000-4000-8000-000000000001",
    head: { kind: "branch", name: "feature/composer-focus", oid: "a".repeat(40) },
    stateToken: "b".repeat(64),
    status: [
      { path: "apps/web/src/composer/ThreadComposer.tsx", index: " ", worktree: "M" },
      { path: "apps/web/src/composer/ThreadComposer.test.tsx", index: "?", worktree: "?" },
    ],
    changedPaths: [
      "apps/web/src/composer/ThreadComposer.tsx",
      "apps/web/src/composer/ThreadComposer.test.tsx",
    ],
    diff: { contentId: SURFACE_IDS.diff, digest: "c".repeat(64), byteLength: REVIEW_DIFF.length },
    remotes: [],
    upstream: null,
    worktrees: [],
  } as unknown as Extract<CodeOperationResult, { readonly kind: "git-observed" }>,
} as CodeDiffProjection;

export function reviewClient(): Pick<
  CodeClient,
  "operationContent" | "executeOperation" | "readProviderFileReview"
> {
  return {
    operationContent: async () => new TextEncoder().encode(REVIEW_DIFF),
    executeOperation: never,
  } as unknown as Pick<
    CodeClient,
    "operationContent" | "executeOperation" | "readProviderFileReview"
  >;
}

/** A browser that holds no page yet: the thread owns it and nothing is open. */
export function browserClient(): BrowserAutomationClient {
  const ready = async () => ({ status: "ready", threadId: SURFACE_IDS.thread, evidence: [] });
  return {
    resolve: never,
    create: never,
    inspect: never,
    inspectThread: ready,
    releaseThread: ready,
    act: never,
    cancel: never,
    stop: never,
  } as unknown as BrowserAutomationClient;
}

const BROWSER_CONTEXT_ID = "60000000-0000-4000-8000-000000000031";

/** A thread whose Browser holds a live page on this desktop. */
export function browserLivePageClient(): BrowserAutomationClient {
  const running = async () => ({
    status: "running",
    threadId: SURFACE_IDS.thread,
    evidence: [],
    context: {
      contextId: BROWSER_CONTEXT_ID,
      threadId: SURFACE_IDS.thread,
      actionId: "70000000-0000-4000-8000-000000000031",
      correlationId: "80000000-0000-4000-8000-000000000031",
      authority: {
        hostId: "20000000-0000-4000-8000-000000000031",
        mode: "work",
        projectId: "30000000-0000-4000-8000-000000000031",
        rootId: "40000000-0000-4000-8000-000000000031",
        providerInstanceId: "50000000-0000-4000-8000-000000000031",
        extension: { kind: "core" },
      },
      policy: {
        profileMode: "isolated",
        allowedOrigins: ["https://example.com"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
      state: "active",
      createdAt: "2026-08-18T08:50:00.000Z",
    },
  });
  return { ...browserClient(), inspectThread: running } as unknown as BrowserAutomationClient;
}

/**
 * The desktop host's Browser bridge for a live page: the page itself is a
 * native view the picture never shows, and the host asks for the find row as
 * soon as the pane listens, as it does when Find is pressed inside the page.
 */
export function browserFindHostBridge(): OctantHostBridge {
  const state = {
    contextId: BROWSER_CONTEXT_ID,
    url: "https://example.com/",
    title: "Example Domain",
    loading: false,
    canGoBack: false,
    canGoForward: false,
    control: "idle",
    tabs: [{ tabId: "tab-1", url: "https://example.com/", title: "Example Domain" }],
    activeTabId: "tab-1",
  } as const;
  const idle = async () => undefined;
  return {
    getHostCapabilities: async () => ({ liveBrowserSupported: true }),
    attachBrowserSurface: async () => state,
    updateBrowserSurfaceBounds: idle,
    detachBrowserSurface: idle,
    findInBrowserSurface: idle,
    subscribeBrowserSurfaceFind: (listener: (event: unknown) => void) => {
      const timer = setTimeout(() => listener({ contextId: BROWSER_CONTEXT_ID, kind: "open" }));
      return () => clearTimeout(timer);
    },
  } as unknown as OctantHostBridge;
}

export const BROWSER_TAB = {
  kind: "browser",
  id: SURFACE_IDS.browserTab,
  mode: "work",
  title: "Browser",
  threadId: SURFACE_IDS.thread,
} as unknown as Extract<WorkspaceTab, { readonly kind: "browser" }>;
