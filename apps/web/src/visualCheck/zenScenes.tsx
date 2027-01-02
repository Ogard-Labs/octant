import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  DEFAULT_ZEN_APPEARANCE,
  DEFAULT_ZEN_VIEWPORT,
  decodeZenFocusZone,
  decodeZenSpace,
  decodeZenThreadCatalogEntry,
  type ZenAssistantSnapshot,
  type ZenElementPayload,
  type ZenSourceContext,
  type ZenSpace,
  type ZenThreadCatalogEntry,
} from "@octant/contracts/zen";
import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import { useState, type ReactNode } from "react";
import { ThreadSubagentsContext, TurnSubagentRows } from "../agents/threadSubagents";
import { CodeTerminalPane } from "../checkout/CodeTerminalPane";
import { PermissionModePicker } from "../checkout/PermissionModePicker";
import { ComposerInput } from "../composer/ComposerInput";
import { ThreadComposer } from "../composer/ThreadComposer";
import { ThemeSettingsProvider } from "../theme/ThemeSettingsProvider";
import { approvalReason } from "../transcript/approvalReason";
import { AssistantMessageBody } from "../transcript/AssistantMessageBody";
import { PendingRequests } from "../transcript/PendingRequests";
import { ProviderApprovalPrompt } from "../transcript/ProviderApprovalPrompt";
import { ProviderQuestionCard } from "../transcript/ProviderQuestionCard";
import { SentMessageText } from "../transcript/SentMessageText";
import { ZenSurface, type ZenSurfaceProps } from "../zen/ZenSurface";
import { signInAsk } from "./askScenes";
import {
  CODE_PROJECT,
  STOREFRONT,
  SUBAGENT_TURN_STARTED_AT,
  subagentEntry,
  subagentsRead,
  VISUAL_NOW,
} from "./fixtures";
import { SHELL_NAVIGATOR, SHELL_NAVIGATOR_CONVERSATION } from "./shellFixtures";
import { SURFACE_IDS, TERMINAL_RESULT, terminalClient } from "./surfaceFixtures";
import { drawn } from "./surfaceScenes";

const noop = (): void => undefined;
const id = (last: number) => `00000000-0000-4000-8000-0000000009${String(last).padStart(2, "0")}`;

interface DeskThread {
  readonly title: string;
  readonly mode: ThreadRoute;
  readonly project: { readonly id: string; readonly name: string } | undefined;
  readonly modelId: string;
  readonly minutesAgo: number;
}

const OCTANT = { id: String(CODE_PROJECT.id), name: CODE_PROJECT.name };
const SHOP = { id: String(STOREFRONT.id), name: STOREFRONT.name };

const THREADS: ReadonlyArray<DeskThread> = [
  {
    title: "Round the order total once",
    mode: THREAD_ROUTE.checkout,
    project: SHOP,
    modelId: "claude-opus-5-6",
    minutesAgo: 0,
  },
  {
    title: "Move the queue to a worker",
    mode: THREAD_ROUTE.checkout,
    project: OCTANT,
    modelId: "gpt-6.3",
    minutesAgo: 4,
  },
  {
    title: "Release notes for the order page",
    mode: THREAD_ROUTE.folder,
    project: SHOP,
    modelId: "claude-sonnet-5-6",
    minutesAgo: 26,
  },
  {
    title: "What a customer sees when a card is declined",
    mode: THREAD_ROUTE.text,
    project: undefined,
    modelId: "claude-opus-5-6",
    minutesAgo: 190,
  },
  {
    title: "Speed up the product search",
    mode: THREAD_ROUTE.checkout,
    project: SHOP,
    modelId: "gpt-6.3",
    minutesAgo: 1_500,
  },
];

function sourceContext(index: number) {
  const thread = THREADS[index];
  if (thread === undefined) throw new Error(`The desk has no thread ${String(index)}.`);
  return {
    hostId: "local-host",
    mode: thread.mode,
    projectId: thread.project?.id ?? null,
    threadKind: thread.mode,
    threadId: id(30 + index),
  };
}

const ENTRIES: ReadonlyArray<ZenThreadCatalogEntry> = THREADS.map((thread, index) =>
  decodeZenThreadCatalogEntry({
    catalogRef: `${thread.mode}:${id(30 + index)}`,
    hostId: "local-host",
    hostLabel: "This Mac",
    mode: thread.mode,
    projectId: thread.project?.id ?? null,
    projectLabel: thread.project?.name ?? "No Project",
    threadId: id(30 + index),
    title: thread.title,
    status: "active",
    recentActivityAt: new Date(Date.parse(VISUAL_NOW) - thread.minutesAgo * 60_000).toISOString(),
    providerInstanceId: id(70),
    modelId: thread.modelId,
    sourceContext: sourceContext(index),
  }),
);

const place = (x: number, y: number, width: number, height: number, zIndex: number) => ({
  geometry: { x, y, width, height },
  zIndex,
  minimized: false,
  locked: false,
});

function space(elements: ReadonlyArray<unknown>) {
  return decodeZenSpace({
    spaceId: id(12),
    windowId: id(11),
    version: 1,
    elements,
    viewport: DEFAULT_ZEN_VIEWPORT,
    appearance: DEFAULT_ZEN_APPEARANCE,
    active: true,
    barCollapsed: false,
    layout: "arrange",
    assistant: null,
    research: null,
    createdAt: VISUAL_NOW,
    updatedAt: VISUAL_NOW,
  });
}

/** Two threads, a terminal, a timer, a note and a list, as a person arranges them. */
const DESK = space([
  {
    elementId: id(21),
    kind: "thread",
    sourceContext: sourceContext(0),
    ...place(48, 72, 492, 480, 1),
  },
  {
    elementId: id(22),
    kind: "thread",
    sourceContext: sourceContext(1),
    ...place(556, 72, 492, 480, 6),
  },
  {
    elementId: id(23),
    kind: "terminal",
    title: "Storefront",
    sourceContext: sourceContext(0),
    checkoutId: id(80),
    terminalId: id(81),
    ...place(1064, 72, 488, 300, 2),
  },
  {
    elementId: id(24),
    kind: "timer",
    title: "Focus",
    durationMs: 1_500_000,
    remainingMs: 1_122_000,
    status: "paused",
    startedAt: null,
    deadlineAt: null,
    clockSessionId: null,
    monotonicStartedMs: null,
    ...place(1064, 388, 236, 164, 3),
  },
  {
    elementId: id(25),
    kind: "notes",
    title: "Notes",
    widgetVersion: 0,
    content: "Ask about rounding on old invoices. The email already matches.",
    ...place(1316, 388, 236, 164, 4),
  },
  {
    elementId: id(26),
    kind: "checklist",
    title: "Release",
    widgetVersion: 1,
    items: [
      { itemId: id(41), text: "Round once in the cart", done: true },
      { itemId: id(42), text: "Check the invoice email", done: true },
      { itemId: id(43), text: "Check the invoice PDF", done: false },
      { itemId: id(44), text: "Write release notes", done: false },
    ],
    ...place(48, 568, 492, 236, 5),
  },
]);

/** The same desk over a scenery of its own, where the app's ground was. */
const UNDERSEA_DESK: ZenSpace = {
  ...DESK,
  appearance: {
    ...DESK.appearance,
    background: { kind: "scene", scene: "undersea", dots: "medium", still: false },
  },
};

/**
 * Three threads that each wait on another kind of request, and a fourth that
 * waits in a card the live three leave paused, over the same small windows.
 */
const ASKING_DESK = space([
  {
    elementId: id(21),
    kind: "thread",
    sourceContext: sourceContext(2),
    ...place(48, 72, 492, 480, 3),
  },
  {
    elementId: id(22),
    kind: "thread",
    sourceContext: sourceContext(3),
    ...place(556, 72, 492, 480, 6),
  },
  {
    elementId: id(27),
    kind: "thread",
    sourceContext: sourceContext(4),
    ...place(1064, 72, 492, 480, 2),
  },
  {
    elementId: id(28),
    kind: "thread",
    sourceContext: sourceContext(1),
    ...place(48, 568, 492, 236, 1),
  },
  ...DESK.elements
    .filter(({ kind }) => kind === "notes" || kind === "checklist")
    .map((element, index) => ({
      ...element,
      ...place(556 + 508 * index, 568, 492, 236, 4 + index),
    })),
]);

const ZONE = decodeZenFocusZone({
  windowId: id(11),
  activeSpaceId: id(12),
  version: 1,
  spaces: [
    { spaceId: id(12), name: "Order page", position: 0 },
    { spaceId: id(13), name: "Launch", position: 1 },
  ],
  createdAt: VISUAL_NOW,
  updatedAt: VISUAL_NOW,
});

const AGENTS = [
  subagentEntry(1, {
    role: "review",
    task: "Invoice email",
    lifecycleStatus: "completed",
    createdAt: "2026-08-18T08:52:00.000Z",
    updatedAt: "2026-08-18T08:52:48.000Z",
  }),
  subagentEntry(2, {
    role: "review",
    task: "Invoice PDF",
    lifecycleStatus: "running",
    createdAt: "2026-08-18T08:56:30.000Z",
    updatedAt: "2026-08-18T08:59:50.000Z",
  }),
  subagentEntry(3, {
    role: "review",
    task: "Order page",
    lifecycleStatus: "running",
    createdAt: "2026-08-18T08:57:40.000Z",
    updatedAt: "2026-08-18T08:59:50.000Z",
  }),
];

const TERMINAL = terminalClient(
  [
    "\u001b[32mready\u001b[0m in 412 ms",
    "",
    "\u001b[90mLocal\u001b[0m  http://localhost:5173",
    "\u001b[90m12:04\u001b[0m  page reload src/cart/total.ts",
    "\u001b[90m12:06\u001b[0m  page reload src/order/Summary.tsx",
    "",
  ].join("\r\n"),
);

/** A thread as its card shows it: the end of the conversation over its composer. */
function CardThread(props: {
  readonly children: ReactNode;
  readonly ask?: ReactNode;
  /** The composer's own row under the prompt, as a thread's has it. */
  readonly strip?: ReactNode;
}) {
  return (
    <section aria-label="Thread conversation" className="checkout-workspace">
      <div className="checkout-workspace__conversation transcript-scroll">
        <div className="checkout-workspace__transcript thread-column">{props.children}</div>
      </div>
      {props.ask === undefined ? null : <PendingRequests>{props.ask}</PendingRequests>}
      <ThreadComposer
        className="thread-composer checkout-workspace__composer thread-column"
        input={
          <ComposerInput
            aria-label="Follow-up message"
            className="composer-input"
            onChange={noop}
            placeholder="Reply…"
            value=""
          />
        }
        notices={[]}
        row={{
          actions: { kind: "send", send: { ariaLabel: "Send", disabled: true } },
          ...(props.strip === undefined ? {} : { access: props.strip }),
        }}
      />
    </section>
  );
}

/** What a thread on the desk waits on. */
const ASKS: Readonly<Record<string, ReactNode>> = {
  [id(31)]: (
    <ProviderApprovalPrompt
      command="bun run migrate"
      kind="command"
      onAnswer={noop}
      reason={approvalReason("ask-first")}
      summary="Run the migration?"
    />
  ),
  [id(32)]: (
    <ProviderApprovalPrompt
      command="docs/releases/order-page.md"
      declineWithReason={noop}
      kind="edit"
      onAnswer={noop}
      reason={approvalReason("ask-first")}
      summary="Edit this file?"
    />
  ),
  [id(33)]: (
    <ProviderQuestionCard
      onAnswer={noop}
      options={[
        { label: "Say that the bank declined it" },
        { label: "Only ask for another card" },
        { label: "Show the bank's own words" },
      ]}
      prompt="What should the page say when a card is declined?"
    />
  ),
  [id(34)]: signInAsk,
};

/** What the window knows to wait, for a card that does not draw it. */
const WAITING = new Map([[id(31), "approval"]] as const);

function liveThread(context: ZenSourceContext): ReactNode {
  const threadId = String(context.threadId);
  if (threadId === id(30)) {
    return (
      <CardThread>
        <article aria-label="Your message" className="checkout-workspace__message turn-user">
          <div className="bubble">
            <SentMessageText text="Can you check that the invoice email and the PDF show the same total?" />
          </div>
        </article>
        <article aria-label="Assistant message" className="checkout-workspace__message turn-agent">
          <AssistantMessageBody body="I'll check every place that draws a total. Three agents are on it, one for each." />
          <ThreadSubagentsContext value={subagentsRead(AGENTS)}>
            <div className="turn-activity__card">
              <TurnSubagentRows window={{ from: SUBAGENT_TURN_STARTED_AT }} />
            </div>
          </ThreadSubagentsContext>
        </article>
      </CardThread>
    );
  }
  return (
    <CardThread
      ask={ASKS[threadId]}
      {...(threadId === id(31)
        ? {}
        : { strip: <PermissionModePicker autoSupported onChange={noop} value="ask-first" /> })}
    >
      <article aria-label="Assistant message" className="checkout-workspace__message turn-agent">
        <AssistantMessageBody
          body={
            "The worker takes jobs now, and the old loop is gone. Two jobs that failed before pass on the first try.\n\n```ts\nawait queue.take(job, { retries: 3 });\n```\n\nI need your answer before I turn it on."
          }
        />
      </article>
    </CardThread>
  );
}

/** What the desk reads of Navigator: a model that can add and arrange windows. */
const NAVIGATOR_ON_DESK: ZenAssistantSnapshot = {
  status: "ready",
  binding: null,
  provider: {
    providerInstanceId: id(70) as never,
    providerLabel: "Claude",
    modelId: "claude-opus-5-6" as never,
    modelLabel: "Claude Opus 5.6",
    readiness: "ready",
    toolCapability: "supported",
  },
  transcript: [],
  manualControls: ["threads", "widgets", "add", "placement", "appearance"],
};

const NIGHT = { ...DEFAULT_THEME_SETTINGS, mode: "dark" as const };

/**
 * A note or a list where the host puts a space's next one: in two columns, row
 * under row. The host knows no window, so a seventh is below most of them.
 */
function addedByHost(kind: "notes" | "checklist", onDesk: ReadonlyArray<ZenElementPayload>) {
  const count = onDesk.length;
  const x = 64 + (count % 2) * 452;
  const y = 96 + Math.floor(count / 2) * 292;
  const front = Math.max(0, ...onDesk.map(({ zIndex }) => zIndex));
  return space([
    {
      elementId: id(50 + count),
      kind,
      widgetVersion: 0,
      ...(kind === "notes" ? { content: "" } : { items: [] }),
      ...place(x, y, 420, 260, front + 1),
    },
  ]).elements;
}

/**
 * The desk in the theme the window lends it: dark, whichever mode the picture
 * is of. Its host takes every card it is sent, so one can be moved and sized.
 */
function Desk({ space: shown = DESK, ...props }: Partial<ZenSurfaceProps>) {
  const [elements, setElements] = useState(shown.elements);
  return (
    <ThemeSettingsProvider overWindow rememberMode={false} settings={NIGHT}>
      <div style={{ position: "fixed", inset: 0 }}>
        <ZenSurface
          barCollapsed={false}
          focusZone={ZONE}
          onAddSpace={noop}
          onCreateReference={noop}
          onCreateWidget={(kind) =>
            setElements((current) => [...current, ...addedByHost(kind, current)])
          }
          onExit={noop}
          onExpandBar={noop}
          onHideBar={noop}
          onOpenAssistant={noop}
          onOpenThread={noop}
          onOpenThreads={noop}
          onRemoveSpace={noop}
          onShowSpace={noop}
          onUpdateElement={(next) =>
            setElements((current) =>
              current.map((element) => (element.elementId === next.elementId ? next : element)),
            )
          }
          onUpdateViewport={noop}
          renderLiveThread={({ activity, sourceContext: context }) =>
            activity.activity === "frozen"
              ? { status: "paused", reason: activity.reason }
              : { status: "streaming", surface: liveThread(context) }
          }
          renderTerminal={() => (
            <CodeTerminalPane
              client={TERMINAL}
              createOperationId={() => SURFACE_IDS.operation}
              executionPolicy="full-access"
              result={TERMINAL_RESULT}
              scope={{ checkoutId: SURFACE_IDS.checkout, threadId: SURFACE_IDS.thread }}
            />
          )}
          space={{ ...shown, elements }}
          threadEntries={ENTRIES}
          waitingThreadAsks={WAITING}
          {...props}
        />
      </div>
    </ThemeSettingsProvider>
  );
}

const TERMINAL_DRAWN = drawn(".zen-el .xterm-rows > div, .zen-el .xterm-screen canvas");

/** Opens the Add sheet, once: a scene settles twice, and a second press would shut the sheet. */
async function addOpened(): Promise<void> {
  await TERMINAL_DRAWN();
  if (document.querySelector(".zen-add") === null)
    document.querySelector<HTMLElement>('.zen-bar [aria-label="Add"]')?.click();
  await drawn(".zen-add")();
}

export const ZEN_RENDERERS = [
  { id: "zen-desk", render: () => <Desk />, settled: TERMINAL_DRAWN },
  { id: "zen-added", render: () => <Desk />, settled: addOpened },
  { id: "zen-requests", render: () => <Desk space={ASKING_DESK} /> },
  { id: "zen-threads", render: () => <Desk threadPickerOpen /> },
  { id: "zen-add", render: () => <Desk space={space([])} /> },
  { id: "zen-appearance", render: () => <Desk space={space([])} /> },
  {
    id: "zen-ground-scenery",
    render: () => <Desk space={UNDERSEA_DESK} />,
    settled: TERMINAL_DRAWN,
  },
  {
    id: "zen-navigator",
    render: () => (
      <Desk
        assistant={NAVIGATOR_ON_DESK}
        assistantOpen
        navigatorAssistant={SHELL_NAVIGATOR}
        navigatorConversation={SHELL_NAVIGATOR_CONVERSATION}
        space={space([])}
      />
    ),
    settled: drawn(".navigator-panel__conversation [role='textbox']"),
  },
];
