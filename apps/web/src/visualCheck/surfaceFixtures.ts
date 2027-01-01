import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { CodeFileListingClient } from "@octant/client-runtime/code-file-listing-client";
import type { BrowserCapture, BrowserThreadId } from "@octant/contracts";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { CodeCheckoutId } from "@octant/contracts/checkout-threads";
import type { CodeOperationId, CodeOperationResult } from "@octant/contracts/code-operations";
import type { WorkspaceTab } from "@octant/contracts/shell";
import type { CodeDiffProjection } from "../checkout/CodeDiffPane";
import type { CodeFilesViewerProps } from "../checkout/CodeFilesViewer";
import type { OctantHostBridge } from "../shell/hostBridge";
import { VISUAL_NOW } from "./fixtures";

/**
 * Fixed data and stand-in clients for the surface scenes: a checkout thread's
 * terminal, files, review and browser panes. Shapes follow the fixtures the
 * component tests of each pane already use (`CodeDeliveryPane.test-fixtures`,
 * `CodeFilesViewer.test`, `CodeDiffPane.test`, `BrowserWorkspace.test`). A
 * call a scene never makes answers with a promise that never settles, so a
 * stray read leaves the picture as it is rather than failing it.
 */

const never = (): Promise<never> => new Promise<never>(() => undefined);

export const SURFACE_IDS = {
  thread: "b0000000-0000-4000-8000-000000000001" as ThreadId,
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
  CheckoutThreadClient,
  "executeOperation" | "operationContent" | "subscribeOperation" | "watchTerminal"
> {
  return {
    executeOperation: never,
    operationContent: async () => new TextEncoder().encode(output),
    subscribeOperation: quietStream,
    watchTerminal: quietStream,
  } as unknown as Pick<
    CheckoutThreadClient,
    "executeOperation" | "operationContent" | "subscribeOperation" | "watchTerminal"
  >;
}

/** The file the Files scene opens, with what the thread changed in it. */
export const OPEN_FILE_PATH = "apps/web/src/composer/ThreadComposer.tsx";

const OPEN_FILE = `import { useEffect, useRef } from "react";
import { ComposerBar } from "./ComposerBar";
import { ComposerInput } from "./ComposerInput";
import { useSend } from "./useSend";

interface ThreadComposerProps {
  readonly threadId: string;
  readonly asking: boolean;
}

/** The message box under a thread. */
export function ThreadComposer(props: ThreadComposerProps) {
  const box = useRef<HTMLDivElement>(null);
  const { draft, send, sending } = useSend(props.threadId);

  // A card that asks keeps the keyboard until it is answered.
  useEffect(() => {
    if (!props.asking) box.current?.focus({ preventScroll: true });
  }, [props.asking]);

  return (
    <div className="composer" data-sending={sending} ref={box}>
      <ComposerInput
        key={props.threadId}
        maxLength={64_000}
        placeholder="Ask for follow-up changes"
        value={draft}
        onSubmit={send}
      />
      <ComposerBar busy={sending} />
    </div>
  );
}
`;

const OPEN_FILE_PATCH = `diff --git a/apps/web/src/composer/ThreadComposer.tsx b/apps/web/src/composer/ThreadComposer.tsx
index cbae444..5557f80 100644
--- a/apps/web/src/composer/ThreadComposer.tsx
+++ b/apps/web/src/composer/ThreadComposer.tsx
@@ -5,6 +5,7 @@ import { useSend } from "./useSend";
 
 interface ThreadComposerProps {
   readonly threadId: string;
+  readonly asking: boolean;
 }
 
 /** The message box under a thread. */
@@ -12,15 +13,17 @@ export function ThreadComposer(props: ThreadComposerProps) {
   const box = useRef<HTMLDivElement>(null);
   const { draft, send, sending } = useSend(props.threadId);
 
+  // A card that asks keeps the keyboard until it is answered.
   useEffect(() => {
-    box.current?.focus();
-  }, []);
+    if (!props.asking) box.current?.focus({ preventScroll: true });
+  }, [props.asking]);
 
   return (
     <div className="composer" data-sending={sending} ref={box}>
       <ComposerInput
-        autoFocus
         key={props.threadId}
+        maxLength={64_000}
+        placeholder="Ask for follow-up changes"
         value={draft}
         onSubmit={send}
       />
`;

const FILE_METADATA = {
  identity: { device: "1", inode: "2" },
  byteLength: OPEN_FILE.length,
  modifiedNanoseconds: "3",
  digest: "d".repeat(64),
};

/** The checkout down to the open file: folders first, as the tree lists them, then files. */
const CHECKOUT_ENTRIES = [
  ...[
    "apps",
    "apps/web",
    "apps/web/src",
    "apps/web/src/composer",
    "apps/web/src/shell",
    "apps/web/src/theme",
    "docs",
    "packages",
    "scripts",
  ].map((path) => ({ kind: "directory", path })),
  ...[
    "apps/web/src/composer/ComposerBar.tsx",
    "apps/web/src/composer/ComposerInput.tsx",
    "apps/web/src/composer/composer.css",
    "apps/web/src/composer/ThreadComposer.test.tsx",
    OPEN_FILE_PATH,
    "apps/web/src/composer/useSend.ts",
    ".gitignore",
    "AGENTS.md",
    "README.md",
    "package.json",
    "tsconfig.json",
  ].map((path, index) => ({
    kind: "file",
    fileId: `40000000-0000-4000-8000-0000000000${String(index + 10)}`,
    path,
    byteLength: path === OPEN_FILE_PATH ? OPEN_FILE.length : 1_024,
    availability: { status: "available" },
  })),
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
    // The tree's marks and, asked for the open file, what changed in it.
    executeOperation: async (operation: { readonly diffPaths?: ReadonlyArray<string> }) => ({
      kind: "git-observed",
      status: [
        { path: "apps/web/src/composer/composer.css", index: " ", worktree: "M" },
        { path: "apps/web/src/composer/ThreadComposer.test.tsx", index: "?", worktree: "?" },
        { path: OPEN_FILE_PATH, index: " ", worktree: "M" },
        { path: "apps/web/src/composer/useSend.ts", index: " ", worktree: "M" },
      ],
      diff: {
        contentId: SURFACE_IDS.diff,
        digest: "e".repeat(64),
        byteLength: operation.diffPaths === undefined ? 0 : OPEN_FILE_PATCH.length,
      },
    }),
    openCitedFile: async () => ({ status: "checkout", relativePath: OPEN_FILE_PATH }),
    openFile: async () => ({
      status: "editable",
      fileId: "40000000-0000-4000-8000-000000000014",
      metadata: FILE_METADATA,
      content: { contentId: SURFACE_IDS.file, digest: "d".repeat(64), byteLength: 0 },
    }),
    content: async () => new TextEncoder().encode(OPEN_FILE),
    operationContent: async () => new TextEncoder().encode(OPEN_FILE_PATCH),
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
        entries: CHECKOUT_ENTRIES,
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
  CheckoutThreadClient,
  "operationContent" | "executeOperation" | "readProviderFileReview"
> {
  return {
    operationContent: async () => new TextEncoder().encode(REVIEW_DIFF),
    executeOperation: never,
  } as unknown as Pick<
    CheckoutThreadClient,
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

/**
 * A page's picture: a dark header, two lines of text and a blue button, as a
 * 144 x 96 JPEG, the kind of poster the Browser draws from a recording's
 * first kept frame.
 */
const PAGE_PICTURE =
  "data:image/jpeg;base64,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";

const CAPTURES_THREAD = "c1000000-0000-4000-8000-000000000031" as BrowserThreadId;

function keptCapture(
  index: number,
  title: string,
  facts: Pick<BrowserCapture, "mime"> & Partial<BrowserCapture>,
): BrowserCapture {
  return {
    captureId: `c2000000-0000-4000-8000-00000000003${String(index)}`,
    threadId: CAPTURES_THREAD,
    origin: "https://shop.example",
    url: `https://shop.example/checkout/${String(index)}`,
    title,
    hash: "a".repeat(64),
    size: 4_096,
    capturedAt: VISUAL_NOW,
    ...facts,
  } as BrowserCapture;
}

/**
 * A thread that kept a recording with its poster, an older recording kept
 * before posters (its tile shows the play mark alone), and a screenshot.
 */
export const BROWSER_CAPTURES: {
  readonly threadId: BrowserThreadId;
  readonly captures: ReadonlyArray<BrowserCapture>;
} = {
  threadId: CAPTURES_THREAD,
  captures: [
    keptCapture(1, "Checkout", {
      mime: "video/webm",
      recording: { frames: 48, durationMs: 2_400 },
    }),
    keptCapture(2, "Cart", {
      mime: "video/webm",
      recording: { frames: 90, durationMs: 4_500 },
    }),
    keptCapture(3, "Order placed", { mime: "image/jpeg" }),
  ],
};

/** The captures above; only the first recording has a poster. */
export function browserCapturesClient(): BrowserAutomationClient {
  const client: Pick<BrowserAutomationClient, "listCaptures" | "readCapture"> = {
    listCaptures: async () => ({ captures: BROWSER_CAPTURES.captures }),
    readCapture: async (input) => {
      const recording = input.captureId === BROWSER_CAPTURES.captures[0]?.captureId;
      const screenshot = input.captureId === BROWSER_CAPTURES.captures[2]?.captureId;
      if ((input.poster === true && recording) || (input.poster !== true && screenshot))
        return { captureId: input.captureId, dataUrl: PAGE_PICTURE };
      throw new Error("No picture.");
    },
  };
  return client as BrowserAutomationClient;
}

const BROWSER_CONTEXT_ID = "60000000-0000-4000-8000-000000000031";

/** What the host answers about a thread's live page in one Browser context. */
function livePage(threadId: string, contextId: string) {
  return {
    status: "running",
    threadId,
    evidence: [],
    context: {
      contextId,
      threadId,
      actionId: "70000000-0000-4000-8000-000000000031",
      correlationId: "80000000-0000-4000-8000-000000000031",
      authority: {
        hostId: "20000000-0000-4000-8000-000000000031",
        mode: THREAD_ROUTE.folder,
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
  };
}

/** A thread whose Browser holds a live page on this desktop. */
export function browserLivePageClient(): BrowserAutomationClient {
  const running = async () => livePage(SURFACE_IDS.thread, BROWSER_CONTEXT_ID);
  return { ...browserClient(), inspectThread: running } as unknown as BrowserAutomationClient;
}

const CARD_PAGES = [
  { contextId: BROWSER_CONTEXT_ID, title: "Checkout", url: "https://shop.example/checkout" },
  {
    contextId: "60000000-0000-4000-8000-000000000032",
    title: "Order placed",
    url: "https://shop.example/orders/1042",
  },
  {
    contextId: "60000000-0000-4000-8000-000000000033",
    title: "Release notes",
    url: "https://docs.example/releases",
  },
] as const;

/**
 * The pages of a Browser the side panel holds without showing them: the
 * thread's own tab, and two pages in contexts of their own.
 */
export const BROWSER_CARD_PAGES = [
  { tabId: "browser" },
  { tabId: "page-2", contextId: CARD_PAGES[1].contextId },
  { tabId: "page-3", contextId: CARD_PAGES[2].contextId },
] as const;

/**
 * A thread whose Browser holds those three pages, each live with a picture
 * the host took of it: what the picture-in-picture cards read.
 */
export function browserPageCardsClient(threadId: string): BrowserAutomationClient {
  const read = (page: (typeof CARD_PAGES)[number]) => ({
    ...livePage(threadId, page.contextId),
    observation: {
      contextId: page.contextId,
      title: page.title,
      url: page.url,
      screenshotDataUrl: PAGE_PICTURE,
      observedAt: "2026-08-18T08:50:01.000Z",
      stale: false,
    },
  });
  return {
    ...browserClient(),
    inspectThread: async () => read(CARD_PAGES[0]),
    inspect: async (input: { readonly contextId: unknown }) =>
      read(CARD_PAGES.find((page) => page.contextId === String(input.contextId)) ?? CARD_PAGES[0]),
  } as unknown as BrowserAutomationClient;
}

/**
 * The desktop host's Browser bridge for a live page: the page itself is a
 * native view the picture never shows. With `find` the host asks for the find
 * row as soon as the pane listens, as it does when Find is pressed inside the
 * page.
 */
export function browserFindHostBridge(find = true): OctantHostBridge {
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
      if (!find) return () => undefined;
      const timer = setTimeout(() => listener({ contextId: BROWSER_CONTEXT_ID, kind: "open" }));
      return () => clearTimeout(timer);
    },
  } as unknown as OctantHostBridge;
}

/** The pages the side panel's Browser holds in its own scenes, newest first. */
export const BROWSER_PANEL_PAGES = [
  {
    tabId: "00000000-0000-4000-8000-000000000051",
    contextId: "60000000-0000-4000-8000-000000000051",
    title: "Order 1042",
    url: "https://shop.example/orders/1042",
    openedAt: "2026-08-18T08:41:00.000Z",
    picture: { ground: "white", ink: "black", heading: "Order 1042", total: "130.00" },
  },
  {
    tabId: "00000000-0000-4000-8000-000000000052",
    contextId: "60000000-0000-4000-8000-000000000052",
    title: "Invoice 1042",
    url: "https://shop.example/invoices/1042.pdf",
    openedAt: "2026-08-18T08:12:00.000Z",
    picture: { ground: "linen", ink: "black", heading: "Invoice 1042", total: "130.01" },
  },
  {
    tabId: "00000000-0000-4000-8000-000000000053",
    contextId: "60000000-0000-4000-8000-000000000053",
    title: "Your cart",
    url: "https://shop.example/cart",
    openedAt: "2026-08-17T14:20:00.000Z",
    picture: { ground: "white", ink: "black", heading: "Your cart", total: "0.00" },
  },
  {
    tabId: "00000000-0000-4000-8000-000000000054",
    contextId: "60000000-0000-4000-8000-000000000054",
    title: "Rounding rules",
    url: "https://docs.example/money/rounding",
    openedAt: "2026-08-15T10:05:00.000Z",
    picture: { ground: "white", ink: "black", heading: "Rounding rules", total: "2 of 6" },
  },
] as const;

type BrowserPanelPage = (typeof BROWSER_PANEL_PAGES)[number];

/** A page's picture as the host would have captured it: a heading, three rows and a sum. */
function pagePicture({ picture }: BrowserPanelPage): string {
  const rows = [0, 1, 2]
    .map(
      (row) =>
        `<rect x="40" y="${String(190 + row * 92)}" width="60" height="60" rx="8" fill="tan"/><rect x="124" y="${String(200 + row * 92)}" width="${String(150 - row * 22)}" height="14" rx="4" fill="${picture.ink}"/><rect x="124" y="${String(226 + row * 92)}" width="96" height="10" rx="4" fill="darkgray"/><rect x="452" y="${String(208 + row * 92)}" width="68" height="14" rx="4" fill="${picture.ink}"/>`,
    )
    .join("");
  const text = `font-family="sans-serif" font-weight="700" fill="${picture.ink}"`;
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="860" viewBox="0 0 560 860"><rect width="560" height="860" fill="${picture.ground}"/><text x="40" y="60" font-size="18" ${text}>Storefront</text><rect x="0" y="86" width="560" height="1" fill="lightgray"/><text x="40" y="150" font-size="32" ${text}>${picture.heading}</text>${rows}<text x="40" y="520" font-size="22" ${text}>Total</text><text x="520" y="520" text-anchor="end" font-size="22" ${text}>${picture.total}</text></svg>`,
  )}`;
}

/** One of those pages, open: a browser window sees the host's picture of it. */
export function browserPanelPageClient(page: BrowserPanelPage): BrowserAutomationClient {
  const running = async () => ({
    ...livePage(SURFACE_IDS.thread, page.contextId),
    observation: {
      contextId: page.contextId,
      title: page.title,
      url: page.url,
      screenshotDataUrl: pagePicture(page),
      observedAt: VISUAL_NOW,
      stale: false,
    },
  });
  return {
    ...browserClient(),
    inspectThread: running,
    takeOver: never,
  } as unknown as BrowserAutomationClient;
}

/** The desktop's bridge for those pages, with an agent on one of them. */
export function browserPanelHostBridge(agentOn: string): OctantHostBridge {
  const stateOf = (contextId: string) => {
    const page =
      BROWSER_PANEL_PAGES.find((candidate) => candidate.contextId === contextId) ??
      BROWSER_PANEL_PAGES[0];
    return {
      contextId: page.contextId,
      url: page.url,
      title: page.title,
      loading: false,
      canGoBack: true,
      canGoForward: false,
      control: page.tabId === agentOn ? "agent" : "idle",
      tabs: [{ tabId: "tab-1", url: page.url, title: page.title }],
      activeTabId: "tab-1",
    };
  };
  const idle = async () => undefined;
  return {
    getHostCapabilities: async () => ({ liveBrowserSupported: true }),
    attachBrowserSurface: async (request: { readonly contextId: string }) =>
      stateOf(request.contextId),
    updateBrowserSurfaceBounds: idle,
    detachBrowserSurface: idle,
  } as unknown as OctantHostBridge;
}

export const BROWSER_TAB = {
  kind: "browser",
  id: SURFACE_IDS.browserTab,
  mode: THREAD_ROUTE.folder,
  title: "Browser",
  threadId: SURFACE_IDS.thread,
} as unknown as Extract<WorkspaceTab, { readonly kind: "browser" }>;
