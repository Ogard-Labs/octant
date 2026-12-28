// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileCheckoutConversationTurn } from "@octant/client-runtime";
import { automationFollowUpTurnPrompt } from "@octant/contracts/automation";
import { agentThreadMessageHeader } from "@octant/domain/agent-thread-message";
import { resolveFolderlessMessageParts } from "@octant/domain/folderless-message-parts";
import { STOPPED_BY_ANOTHER } from "@octant/domain/turn-outcome-words";
import { ThemeProvider } from "../../../design-system/theme";
import { typography } from "../../../design-system/tokens";
import { ThreadTranscript, useThreadTranscriptRows, type TranscriptRow } from "./ThreadTranscript";
import { messageTime } from "../../ui/turnTime";
import { changedRows } from "./readingPositions";
import { SenderThreadsContext, type SenderThreads } from "./senderThreads";
import { transcriptListBasics } from "./transcriptListShape";

vi.hoisted(() => Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true }));
vi.mock("react-native", () => vi.importActual("react-native-web"));
const preferences = vi.hoisted(() => ({ threadDensity: "comfortable" }));
vi.mock("../../appearance/AppearanceContext", () => ({ useAppearance: () => ({ preferences }) }));
const accessibility = vi.hoisted(() => ({ screenReader: false }));
vi.mock("../../ui/useScreenReader", () => ({
  useScreenReaderRunning: () => accessibility.screenReader,
}));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));
const copyText = vi.hoisted(() => vi.fn(async (_value: string) => true));
vi.mock("expo-clipboard", () => ({ setStringAsync: copyText }));
// The real blocks, with each time they are drawn noted.
const drawnBlocks = vi.hoisted(() => vi.fn());
vi.mock("../../ui/MessageBlocks", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../ui/MessageBlocks")>();
  return {
    ...original,
    MessageBlocks: (props: Parameters<typeof original.MessageBlocks>[0]) => {
      drawnBlocks(props.text);
      return createElement(original.MessageBlocks, props);
    },
  };
});
vi.mock("../../../design-system", async () => ({
  ...(await import("../../../design-system/theme")),
  ...(await import("../../../design-system/tokens")),
}));

const roots: Root[] = [];
afterEach(() => {
  preferences.threadDensity = "comfortable";
  accessibility.screenReader = false;
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => root?.unmount());
  }
  document.body.replaceChildren();
});

const turn = (index: number): MobileCheckoutConversationTurn => ({
  operationId: `op${index}`,
  status: "completed",
  prompt: `Question ${index}`,
  reply: `Answer ${index}`,
  steps: [],
  stepsTruncated: false,
  routines: [],
  startedAt: "2026-11-25T08:00:00.000Z",
  updatedAt: "2026-11-25T08:01:00.000Z",
});

function render(
  turns: ReadonlyArray<MobileCheckoutConversationTurn>,
  onContinueOnDesktop?: (turnId: string) => void,
  agentLabels?: ReadonlyMap<string, string>,
) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() =>
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(ThreadTranscript, {
          allowProductMutations: true,
          textState: { view: undefined } as never,
          checkoutConversation: { turns, hasEarlier: false, hasLater: false } as never,
          replyDetail: "low",
          onContinueOnDesktop,
          agentLabels,
          turnActionsFor: () => [
            {
              id: "fork",
              label: "Fork from here",
              icon: "git-branch-outline" as const,
              onPress: () => {},
            },
          ],
          folderTurns: undefined,
        }),
      ),
    ),
  );
  return host;
}

describe("message actions in a long thread", () => {
  it("keeps picked computer and Project names in a sent bubble and copies the exact route", async () => {
    accessibility.screenReader = true;
    const tag =
      "@computer(98000000-0000-4000-8000-000000000001, project=98000000-0000-4000-8000-000000000002)";
    const prompt = "Build on " + tag;
    const labels = new Map([[tag, "@[Cabin / Research]"]]);
    const host = render([{ ...turn(1), prompt }], undefined, labels);
    expect(host.textContent).toContain("Build on @[Cabin / Research]");
    expect(host.textContent).not.toContain("98000000");
    await act(async () => host.querySelector<HTMLElement>('[aria-label="Copy"]')?.click());
    expect(copyText).toHaveBeenCalledWith(prompt);
  });

  it("shows short references while Copy keeps the original prompt", async () => {
    accessibility.screenReader = true;
    const provider = "ff000000-0000-4000-8000-000000000456";
    const prompt = "Review @model(" + provider + "/swift)";
    const host = render([{ ...turn(1), prompt }]);
    expect(host.textContent).toContain("swift");
    expect(host.textContent).not.toContain(provider);
    await act(async () => host.querySelector<HTMLElement>('[aria-label="Copy"]')?.click());
    expect(copyText).toHaveBeenCalledWith(prompt);
  });

  it.each(["chat", "work", "code"])(
    "withholds %s message menus and accessible actions until the live read",
    (mode) => {
      accessibility.screenReader = true;
      const host = document.createElement("div");
      document.body.append(host);
      const root = createRoot(host);
      roots.push(root);
      const turnActionsFor = vi.fn(() => []);
      const prompt = "Question";
      const response = "Answer\n\n```js\n42\n```";
      const view = {
        thread: { id: "chat" },
        turns: [],
        attachments: [],
        citations: [],
        workItems: [],
        contents: [
          { contentId: "q", role: "user", body: prompt },
          { contentId: "a", role: "assistant", body: response },
        ],
      };
      const draw = (awaitingLiveRead: boolean, allowProductMutations: boolean) => {
        act(() =>
          root.render(
            createElement(
              ThemeProvider,
              null,
              createElement(ThreadTranscript, {
                awaitingLiveRead,
                allowProductMutations,
                textState: { view: mode === "chat" ? view : undefined } as never,
                checkoutConversation:
                  mode === "code"
                    ? ({ turns: [{ ...turn(1), prompt, reply: response }] } as never)
                    : undefined,
                folderTurns:
                  mode === "work"
                    ? ([{ turnId: "work", prompt, response, status: "completed" }] as never)
                    : undefined,
                onContinueOnDesktop: awaitingLiveRead ? vi.fn() : undefined,
                turnActionsFor,
                replyDetail: "low",
              }),
            ),
          ),
        );
      };
      draw(true, false);
      expect(host.textContent).toMatch(/Question.*Answer.*42/s);
      expect(host.querySelector('[aria-label="Copy prompt link"]')).toBeNull();
      expect(host.querySelector('[aria-label="Copy code"]')).toBeNull();
      expect(host.querySelector('[data-testid$="-actions"]')).toBeNull();
      expect(host.querySelector('[role="button"]')).toBeNull();
      expect(turnActionsFor).not.toHaveBeenCalled();
      // An ordinary saved page still offers its local actions, as does a live one.
      for (const live of [false, true]) {
        draw(false, live);
        expect(host.querySelector('[aria-label="Copy prompt link"]')).not.toBeNull();
        expect(host.querySelector('[aria-label="Copy code"]')).not.toBeNull();
      }
    },
  );

  it("renders and copies a streamed Chat reply as one answer across fragment boundaries", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    const draw = (outcome: "streaming" | "completed", tail: string) => {
      const reply = ["SIL", "VER-OT", "TER-417\n\n```octant-", tail].map((body, index) => ({
        body,
        parts: resolveFolderlessMessageParts({ role: "assistant", body }),
        role: "assistant",
        contentId: `answer-${index}`,
        digest: String(index),
      }));
      const view = {
        thread: { id: "chat" },
        turns: [
          {
            id: "t1",
            userMessageRef: { contentId: "question" },
            attempts: [{ outcome, responseRefs: reply }],
          },
        ],
        contents: [
          { contentId: "question", role: "user", body: "Ask the other computer" },
          ...reply.toReversed(),
        ],
        attachments: [],
        citations: [],
        workItems: [],
      };
      act(() =>
        root.render(
          createElement(
            ThemeProvider,
            null,
            createElement(ThreadTranscript, {
              textState: { view } as never,
              folderTurns: undefined,
              checkoutConversation: undefined,
              focus: { turnId: "t1", message: { role: "assistant", contentId: "answer-2" } },
              allowProductMutations: true,
              turnActionsFor: () => [],
              replyDetail: "low",
            }),
          ),
        ),
      );
      const focused = host.querySelector('[data-testid="mobile-thread-focused-message"]');
      expect(focused?.textContent).toContain("SILVER-OTTER-417");
      expect(host.textContent).not.toMatch(/octant-|suggestions/);
      expect(host.querySelector('[data-testid="mobile-message-answer-0"]')).not.toBeNull();
      expect(host.querySelector('[data-testid="mobile-message-answer-1"]')).toBeNull();
    };
    draw("streaming", "follow");
    draw("completed", 'follow-ups\n{"suggestions":[]}\n```');
    await act(async () => host.querySelector<HTMLElement>('[aria-label="Copy"]')?.click());
    expect(copyText).toHaveBeenLastCalledWith("SILVER-OTTER-417");
  });

  it("shows only committed Tools off text and paging without turn or retry actions", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    const turnActionsFor = vi.fn(() => []);
    const user = { contentId: "question", digest: "user" };
    const reply = { contentId: "answer", digest: "assistant" };
    const textState = {
      view: {
        thread: { id: "chat", toolsOff: true },
        turns: [
          {
            id: "first",
            userMessageRef: user,
            attempts: [{ outcome: "completed", responseRefs: [reply] }],
          },
          {
            id: "second",
            userMessageRef: { contentId: "follow-up", digest: "next" },
            attempts: [{ outcome: "failed", responseRefs: [{ contentId: "partial" }] }],
          },
        ],
        contents: [
          { ...reply, role: "assistant", body: "A clear sky" },
          { ...user, role: "user", body: "What do you see?" },
          { contentId: "follow-up", digest: "next", role: "user", body: "And now?" },
          { contentId: "partial", role: "assistant", body: "Unfinished response" },
        ],
      },
      retryableAttempt: { outcome: "failed" },
    } as never;
    act(() =>
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(ThreadTranscript, {
            textState,
            checkoutConversation: undefined,
            folderTurns: undefined,
            allowProductMutations: true,
            onContinueOnDesktop: vi.fn(),
            turnActionsFor,
            replyDetail: "low",
            earlier: { state: "idle", onLoad: vi.fn() },
            focus: { turnId: "first", message: { role: "assistant", contentId: "answer" } },
          }),
        ),
      ),
    );
    expect(host.textContent).toMatch(/What do you see\?.*A clear sky.*And now\?/s);
    expect(host.textContent).toContain("No reply was received.");
    expect(host.textContent).not.toContain("Unfinished response");
    expect(host.querySelector('[data-testid="mobile-thread-load-earlier"]')).not.toBeNull();
    const focused = host.querySelector('[data-testid="mobile-thread-focused-message"]');
    expect(focused?.textContent).toContain("A clear sky");
    expect(host.querySelector('[aria-label^="Retry"]')).toBeNull();
    expect(host.querySelector('[aria-label="Continue on desktop"]')).toBeNull();
    expect(turnActionsFor).not.toHaveBeenCalled();
  });

  it("tightens the conversation with the device's row density and keeps the reply and controls at reading and touch size", () => {
    const gapAt = (density: string) => {
      preferences.threadDensity = density;
      const host = render([turn(1)]);
      const prompt = host.querySelector('[data-testid="mobile-checkout-prompt-op1"]');
      const reply = host.querySelector('[data-testid="mobile-checkout-reply-op1-prose"]');
      const copy = host.querySelector('[aria-label="Copy"]');
      const text = reply?.querySelector('[data-testid="mobile-message-blocks"]')?.firstElementChild;
      if (!prompt?.parentElement || !text || !copy?.parentElement) throw new Error("Missing turn");
      const body = getComputedStyle(text);
      expect(parseFloat(body.lineHeight)).toBe(typography.body.lineHeight);
      expect(parseFloat(body.fontSize)).toBe(typography.body.fontSize);
      expect(parseFloat(getComputedStyle(copy).minHeight)).toBeGreaterThanOrEqual(44);
      expect(getComputedStyle(copy.parentElement).flexWrap).toBe("wrap");
      return parseFloat(getComputedStyle(prompt.parentElement).gap);
    };
    const comfortable = gapAt("comfortable");
    expect(gapAt("compact")).toBeLessThan(comfortable);
    expect(gapAt("spacious")).toBeGreaterThan(comfortable);
  });

  it("offers the displayed reply’s operation on desktop without using a fork or rewind target", async () => {
    const request = vi.fn();
    const host = render([turn(1), turn(2)], request);
    const button = host.querySelector<HTMLElement>('[aria-label="Continue on desktop"]');
    expect(button).not.toBeNull();
    await act(async () => button?.click());
    expect(request).toHaveBeenCalledWith("op2", { role: "assistant" });
  });
  it("draws a streamed Code reply as one message, without the block meant for the computer", () => {
    const reply = [
      "Checked `AGENTS.md` and the guide.",
      "",
      "```octant-follow-ups",
      '{"suggestions":[{"id":"s1","text":"Next"}]}',
      "```",
    ].join("\n");
    const host = render([{ ...turn(1), reply }]);
    expect(
      host.querySelectorAll('[data-testid^="mobile-checkout-reply-"][data-testid$="-prose"]'),
    ).toHaveLength(1);
    expect(host.textContent).toContain("Checked AGENTS.md and the guide.");
    expect(host.textContent).not.toMatch(/suggestions|octant-follow-ups/);
    expect(host.querySelector('[aria-label="Copy code"]')).toBeNull();
  });
  it("draws a call of the running checkout turn as running, and one an older turn left as not", () => {
    const steps = [{ kind: "tool", toolCallId: "c", toolName: "Bash", state: "running" }] as never;
    const host = render([
      { ...turn(1), status: "incomplete", steps },
      { ...turn(2), status: "incomplete", reply: "", steps },
    ]);
    const activity = (id: string) =>
      host.querySelector(`[data-testid="mobile-checkout-activity-${id}"]`)?.outerHTML ?? "";
    expect(activity("op2")).toMatch(/running/i);
    expect(activity("op1")).not.toMatch(/running/i);
    // One its provider stopped at a usage limit is still held, with nothing running.
    const held = { ...turn(3), status: "waiting" as const, reply: "", steps };
    const limited = render([{ ...held, usageLimit: { kind: "temporary" } }]);
    expect(limited.innerHTML).not.toMatch(/running/i);
    expect(render([held]).innerHTML).toMatch(/running/i);
  });
  it("shows one action row, under the newest reply, for a thread of ten turns", () => {
    const host = render(Array.from({ length: 10 }, (_, index) => turn(index)));
    const rows = [...host.querySelectorAll('[data-testid$="-actions"]')].map((row) =>
      row.getAttribute("data-testid"),
    );
    expect(rows).toEqual(["mobile-checkout-reply-op9-actions"]);
    // Every message is still one element a screen reader can land on and act on.
    expect(host.querySelectorAll('[aria-label="Question 3"]').length).toBe(1);
    expect(host.querySelectorAll('[aria-label="Answer 3"]').length).toBe(1);
  });
});

describe("the transcript while the person types", () => {
  it("keeps its rows when only the screen's own closures and objects are new", () => {
    const turns = Array.from({ length: 3 }, (_, index) => turn(index));
    const transport = { hostId: "host", authenticatedFetch: vi.fn() };
    const seen: Array<ReadonlyArray<TranscriptRow>> = [];
    const textState = { view: undefined } as never;
    const checkoutConversation = { turns, hasEarlier: false, hasLater: false } as never;
    const turnActionsFor = () => [];
    function Rows() {
      // New on every render, as the screen builds them on each keystroke.
      const rows = useThreadTranscriptRows({
        allowProductMutations: true,
        textState,
        checkoutConversation,
        replyDetail: "low",
        turnActionsFor,
        folderTurns: undefined,
        onOpenReview: () => undefined,
        onOpenCitedFile: () => undefined,
        attachments: { transport, mode: "code", threadId: "t1" },
        connectorApps: { transport, origin: "https://host.example", threadId: "t1" },
      });
      seen.push(rows);
      return null;
    }
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    const mount = () =>
      act(() => root.render(createElement(ThemeProvider, null, createElement(Rows))));
    mount();
    mount();
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.at(-1)).toBe(seen[0]);
  });
});

describe("loading earlier turns", () => {
  function rowsOf(props: Partial<Parameters<typeof useThreadTranscriptRows>[0]>) {
    let rows: ReadonlyArray<TranscriptRow> = [];
    function Rows() {
      rows = useThreadTranscriptRows({
        allowProductMutations: true,
        textState: { view: undefined } as never,
        checkoutConversation: undefined,
        replyDetail: "low",
        turnActionsFor: () => [],
        folderTurns: undefined,
        earlier: { state: "idle", onLoad: () => undefined },
        ...props,
      });
      return null;
    }
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    act(() => root.render(createElement(ThemeProvider, null, createElement(Rows))));
    return rows;
  }
  // The list keeps the first row in view where it was when turns arrive above
  // it. A row that stays above the turns does not move, so holding on to it
  // showed the top of the new page instead of the turn being read.
  const rowsTheListWillNotHold = (rows: ReadonlyArray<TranscriptRow>) =>
    rows
      .filter(
        (row) => !transcriptListBasics.maintainVisibleContentPosition.shouldRestorePosition(row),
      )
      .map((row) => row.key);

  it("keeps the reader on a checkout turn, not on Load earlier, when earlier turns arrive", () => {
    const rows = rowsOf({
      checkoutConversation: {
        turns: Array.from({ length: 3 }, (_, index) => turn(index)),
        hasEarlier: true,
        hasLater: false,
      } as never,
    });
    expect(rows.map((row) => row.key)).toEqual([
      "earlier",
      "thread.checkout:op0",
      "thread.checkout:op1",
      "thread.checkout:op2",
    ]);
    expect(rowsTheListWillNotHold(rows)).toEqual(["earlier"]);
  });

  it("uses the reported file total and never infers a failed check from a failed tool", () => {
    const rows = rowsOf({
      checkoutConversation: {
        turns: [
          {
            ...turn(1),
            steps: [{ kind: "tool", toolName: "Read", state: "failed", summary: "tests failed" }],
            changedFiles: { files: [{ path: "notes.md" }], total: 3, truncated: true },
          },
        ],
        hasEarlier: false,
        hasLater: false,
      } as never,
    });
    expect(rows.at(-1)?.mark).toEqual({ status: "completed", files: 3 });
  });

  it("keeps the reader on a Chat message, not on Load earlier or the work above the messages", () => {
    const rows = rowsOf({
      textState: {
        view: {
          thread: { id: "t-chat", version: 1, providerInstanceId: "p", modelId: "m" },
          turns: [
            {
              id: "turn-1",
              userMessageRef: { contentId: "m1" },
              attempts: [
                { outcome: "completed", responseRefs: [{ contentId: "m2" }, { contentId: "m3" }] },
              ],
              createdAt: "2026-11-27T10:00:00Z",
            },
          ],
          attachments: [],
          citations: [],
          workItems: [],
          contents: [
            { contentId: "m1", role: "user", body: "first" },
            { contentId: "m2", role: "assistant", body: "part" },
            { contentId: "m3", role: "assistant", body: "reply" },
          ],
          lastSequence: 1,
        },
        activeAttempt: undefined,
        retryableAttempt: undefined,
        retry: async () => undefined,
        completeWorkItem: () => undefined,
        cancelWorkItem: () => undefined,
        completeFollowUp: () => undefined,
      } as never,
    });
    expect(rows.map((row) => row.key)).toContain("thread.text:m1");
    expect(rowsTheListWillNotHold(rows)).toEqual(["earlier", "thread.text.head"]);
    const replies = changedRows(rows, { key: "thread.text:m1", status: "streaming" });
    expect(replies.map((row) => [row.key, row.mark?.status])).toEqual([
      ["thread.text:m2", "completed"],
    ]);
  });
});

type Props = Parameters<typeof useThreadTranscriptRows>[0];

const opened = vi.fn();
/** The open thread and the one other the phone lists beside it. */
const listed: Readonly<Record<string, string>> = { budget: "Budget numbers", open: "Release" };
const senderThreads: SenderThreads = {
  reading: "open",
  place: ({ kind, threadId }) => {
    const title = threadId === undefined || kind === "computer" ? undefined : listed[threadId];
    return title === undefined ? {} : { thread: { title } };
  },
  open: opened,
};

/** The transcript drawn whole, and drawn again with whatever changed. */
function transcript(first: Partial<Props>, senders = senderThreads) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const fixed: Props = {
    allowProductMutations: true,
    textState: { view: undefined } as never,
    checkoutConversation: undefined,
    replyDetail: "low",
    turnActionsFor: () => [],
    folderTurns: undefined,
  };
  const draw = (props: Partial<Props>) =>
    act(() =>
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(
            SenderThreadsContext.Provider,
            { value: senders },
            createElement(ThreadTranscript, { ...fixed, ...props }),
          ),
        ),
      ),
    );
  draw(first);
  return {
    host,
    draw,
    text: (testID: string) =>
      host.querySelector(`[data-testid="${testID}"]`)?.textContent ?? undefined,
  };
}

const code = (turns: ReadonlyArray<Partial<MobileCheckoutConversationTurn>>): Partial<Props> => ({
  checkoutConversation: {
    turns: turns.map((fields, index) => ({ ...turn(index + 1), ...fields })),
    hasEarlier: false,
    hasLater: false,
  } as never,
});
const work = (turns: ReadonlyArray<object>): Partial<Props> => ({
  folderTurns: turns.map((fields, index) => ({
    turnId: `w${index + 1}`,
    threadId: "work",
    requestId: `r${index + 1}`,
    projectId: "project",
    prompt: `Question ${index + 1}`,
    status: "completed",
    response: `Answer ${index + 1}`,
    acceptedAt: "2026-11-25T08:00:00.000Z",
    updatedAt: "2026-11-25T08:01:00.000Z",
    ...fields,
  })) as never,
});
interface TextTurnFixture {
  readonly attempts: ReadonlyArray<
    { readonly outcome: string; readonly reply?: string } & Record<string, unknown>
  >;
  readonly fields?: Record<string, unknown>;
}
/** Turn n's question is `q<n>`, its attempts `a<n>-<m>` and their replies `r<n>-<m>`. */
function textTranscript(turns: ReadonlyArray<TextTurnFixture>, more: Record<string, unknown> = {}) {
  const contents: object[] = [];
  const drawn = turns.map(({ attempts, fields }, turnAt) => {
    const n = turnAt + 1;
    contents.push({ contentId: `q${n}`, role: "user", body: `Question ${n}` });
    return {
      id: `t${n}`,
      userMessageRef: { contentId: `q${n}`, digest: `q${n}` },
      createdAt: "2026-11-25T08:00:00.000Z",
      attempts: attempts.map(({ reply, ...attempt }, at) => {
        const contentId = `r${n}-${at + 1}`;
        if (reply !== undefined)
          contents.push({ contentId, digest: contentId, role: "assistant", body: reply });
        return {
          id: `a${n}-${at + 1}`,
          turnId: `t${n}`,
          threadId: "chat",
          createdAt: "2026-11-25T08:00:00.000Z",
          updatedAt: "2026-11-25T08:01:05.000Z",
          responseRefs: reply === undefined ? [] : [{ contentId, digest: contentId }],
          ...attempt,
        };
      }),
      ...fields,
    };
  });
  const { retryableAttempt, retry, activeAttempt, ...view } = more;
  return {
    textState: {
      activeAttempt,
      retryableAttempt,
      retry: retry ?? (async () => undefined),
      view: {
        thread: { id: "chat", version: 1, providerInstanceId: "p", modelId: "m" },
        turns: drawn,
        contents,
        attachments: [],
        citations: [],
        workItems: [],
        lastSequence: 1,
        ...view,
      },
    } as never,
  } satisfies Partial<Props>;
}

describe("how a turn that did not finish ended", () => {
  it("says a folder turn failed under what it had written, once", () => {
    const failure = { category: "unavailable", message: "The provider is unavailable." };
    const { text, draw, host } = transcript(
      work([{ status: "failed", response: "Half an answer", failure }]),
    );
    expect(text("mobile-folder-reply-w1")).toContain("Half an answer");
    expect(text("mobile-folder-outcome-w1")).toMatch(/Failed.*The provider is unavailable\./s);
    // A computer can give the reason as the reply, which has said it already.
    draw(work([{ status: "failed", response: failure.message, failure }]));
    expect(host.textContent?.split(failure.message)).toHaveLength(2);
    draw(work([{ status: "cancelled", response: "" }]));
    expect(text("mobile-folder-outcome-w1")).toBe("You stopped this turn");
  });

  it("shows a reason as the computer gave it, with its paths and line breaks", () => {
    const message = "ENOENT: no such file, open '/Users/me/app/x.ts'\n\nCheck the password store.";
    const { text } = transcript(work([{ status: "failed", failure: { message } }]));
    expect(text("mobile-folder-outcome-w1")).toBe(`Failed${message}`);
    const refused = { outcome: "failed", reply: "Half", failure: { code: "unauthorized" } };
    expect(
      transcript(textTranscript([{ attempts: [refused] }])).text("mobile-text-outcome-a1-1"),
    ).toBe("FailedThe provider refused this turn's authorization.");
  });

  it("says why a folder turn cut off mid-way waits for the person, with its calls left unfinished", () => {
    const step = { toolCallId: "c1", toolName: "Bash", state: "running", summary: "bun test" };
    const failure = {
      category: "interrupted",
      message: "Provider turn timed out with an ambiguous outcome.",
    };
    const { host, text, draw } = transcript(
      work([{ status: "waiting", response: "", toolSteps: [step], failure }]),
    );
    expect(text("mobile-folder-outcome-w1")).toBe(`Needs you${failure.message}`);
    expect(host.textContent).not.toContain("Running");
    // One that waits for an answer is still under way, and its card says for what.
    draw(work([{ status: "waiting", response: "", toolSteps: [step] }]));
    expect(text("mobile-folder-outcome-w1")).toBeUndefined();
    expect(host.textContent).toContain("Running");
  });

  it("keeps one line for each usage-limit stop of a folder thread but the one the working pill names", () => {
    const resetsAt = "2026-11-25T14:30:00.000Z";
    const held = (kind: string, reset?: string) => ({
      status: "waiting",
      response: "",
      authority: { providerInstanceId: "p", modelId: "m" },
      failure: {
        category: "unavailable",
        message: "429 too many requests",
        usageLimit: { kind, ...(reset === undefined ? {} : { resetsAt: reset }) },
      },
    });
    const thread: Partial<Props> = {
      ...work([
        held("exhausted", resetsAt),
        held("temporary"),
        held("billing", resetsAt),
        held("temporary", resetsAt),
      ]),
      providerDirectory: [
        {
          providerInstanceId: "p",
          displayName: "Work account",
          models: [{ modelId: "m", displayName: "Swift" }],
        },
      ] as never,
    };
    const { host, text, draw } = transcript({ ...thread, stopInPill: "w4" });
    expect(text("mobile-folder-limit-w1")).toBe(
      `Work account — Swift's usage allowance on this account is exhausted. It resets at ${messageTime(resetsAt, new Date())}.`,
    );
    expect(text("mobile-folder-limit-w2")).toBe(
      "Work account — Swift reached a temporary rate limit. The provider did not say when this clears.",
    );
    expect(text("mobile-folder-limit-w3")).toBe(
      "Work account — Swift reports a billing or credit problem on this account.",
    );
    expect(text("mobile-folder-limit-w4")).toBeUndefined();
    expect(host.textContent).not.toContain("429");
    // A saved page has no pill, and neither has a stop another account took over.
    draw(thread);
    expect(text("mobile-folder-limit-w4")).toMatch(/reached a temporary rate limit/);
  });

  it("keeps a line for the stop that holds a checkout thread, and for no stop before it", () => {
    const held = { status: "waiting" as const, reply: "", usageLimit: { kind: "temporary" } };
    const thread = code([held, held] as never);
    const { text, draw } = transcript({ ...thread, stopInPill: "op2" });
    expect(text("mobile-checkout-limit-op1")).toBeUndefined();
    expect(text("mobile-checkout-limit-op2")).toBeUndefined();
    draw(thread);
    expect(text("mobile-checkout-limit-op1")).toBeUndefined();
    expect(text("mobile-checkout-limit-op2")).toMatch(/reached a temporary rate limit/);
    // The thread went on after this older page, so nothing on it is held.
    draw({ checkoutConversation: { ...thread.checkoutConversation, hasLater: true } as never });
    expect(text("mobile-checkout-limit-op2")).toBeUndefined();
  });

  it("keeps a line for a folderless attempt that stopped at a usage limit before it wrote a word", () => {
    const held = {
      outcome: "waiting",
      providerInstanceId: "p",
      modelId: "m",
      usageLimit: { kind: "temporary" },
    };
    const step = { toolCallId: "c1", toolName: "search", state: "running", summary: "Bergen" };
    const { host, text } = transcript({
      ...textTranscript([
        { attempts: [{ ...held, toolSteps: [step] }] },
        { attempts: [held] },
        { attempts: [held] },
      ]),
      stopInPill: "a3-1",
    });
    const line =
      "The provider reached a temporary rate limit. The provider did not say when this clears.";
    expect(text("mobile-text-limit-a1-1")).toBe(line);
    expect(text("mobile-text-limit-a2-1")).toBe(line);
    expect(text("mobile-text-limit-a3-1")).toBeUndefined();
    expect(host.textContent).not.toContain("Running");
  });

  it("tells a checkout turn the person stopped from one that failed", () => {
    const { text } = transcript(
      code([
        { status: "failed", reply: "", failure: { message: "The worktree is gone." } },
        { status: "interrupted", reply: "", failure: { message: "Code turn was cancelled." } },
        { status: "interrupted", reply: "", failure: { message: "The provider went away." } },
        { status: "completed" },
        {
          status: "interrupted",
          reply: "",
          stopRequested: true,
          failure: { message: "The provider ended the turn." },
        },
        {
          status: "interrupted",
          reply: "",
          stopRequested: true,
          failure: { message: STOPPED_BY_ANOTHER },
        },
      ]),
    );
    expect(text("mobile-checkout-outcome-op1")).toMatch(/Failed.*The worktree is gone\./s);
    expect(text("mobile-checkout-outcome-op2")).toBe("You stopped this turn");
    expect(text("mobile-checkout-outcome-op3")).toMatch(/Interrupted.*The provider went away\./s);
    expect(text("mobile-checkout-outcome-op4")).toBeUndefined();
    expect(text("mobile-checkout-outcome-op5")).toMatch(/^You stopped this turn/);
    expect(text("mobile-checkout-outcome-op6")).toMatch(/Interrupted/);
    expect(text("mobile-checkout-outcome-op6")).toContain(STOPPED_BY_ANOTHER);
  });

  it("says why a Chat reply failed under that reply, with Retry there and nothing above the thread", async () => {
    const retry = vi.fn(async () => undefined);
    const failed = {
      outcome: "failed",
      reply: "Half an answer",
      failure: { code: "rate-limited" },
    };
    const { host, text, draw } = transcript({
      ...textTranscript(
        [{ attempts: [failed] }, { attempts: [{ ...failed, reply: "Again half" }] }],
        {
          retryableAttempt: { id: "a2-1", outcome: "failed" },
          retry,
        },
      ),
    });
    const row = host.querySelector('[data-testid="mobile-message-r1-1"]')?.parentElement;
    expect(row?.textContent).toMatch(/Half an answer.*Failed.*rate-limited/s);
    expect(host.textContent?.indexOf("Failed")).toBeGreaterThan(
      host.textContent?.indexOf("Question 1") ?? Infinity,
    );
    const retries = host.querySelectorAll<HTMLElement>('[aria-label="Retry"]');
    expect(retries).toHaveLength(1);
    await act(async () => retries[0]?.click());
    expect(retry).toHaveBeenCalledOnce();
    // A usage limit is the reason, in a line of its own with the reset.
    draw(textTranscript([{ attempts: [{ ...failed, usageLimit: { kind: "exhausted" } }] }]));
    expect(text("mobile-text-outcome-a1-1")).toBe("Failed");
    expect(text("mobile-text-limit-a1-1")).toMatch(/usage allowance on this account is exhausted/);
    draw(textTranscript([{ attempts: [{ outcome: "cancelled", reply: "Half" }] }]));
    expect(text("mobile-text-outcome-a1-1")).toBe("You stopped this turn");
  });
});

describe("what a folderless attempt did", () => {
  const steps = [{ toolCallId: "c1", toolName: "search", state: "running", summary: "Bergen" }];

  it("shows an attempt at work before it has written a word, under the question", () => {
    const { host, text, draw } = transcript(
      textTranscript([{ attempts: [{ outcome: "queued" }] }]),
    );
    expect(text("mobile-text-activity-a1-1")).toContain("Thinking");
    draw(textTranscript([{ attempts: [{ outcome: "streaming", toolSteps: steps }] }]));
    expect(text("mobile-text-activity-a1-1")).toContain("Bergen");
    draw(
      textTranscript([{ attempts: [{ outcome: "streaming", toolSteps: steps, reply: "It is" }] }]),
    );
    expect(host.querySelectorAll('[data-testid="mobile-text-activity-a1-1"]')).toHaveLength(1);
    expect(host.textContent).toMatch(/Question 1.*Bergen.*It is/s);
  });

  it("keeps the calls of an attempt that failed without writing anything, and why it failed", () => {
    const { host, text } = transcript(
      textTranscript([
        {
          attempts: [
            {
              outcome: "failed",
              toolSteps: [{ ...steps[0], state: "completed" }],
              failure: { code: "timed-out" },
            },
          ],
        },
        { attempts: [{ outcome: "completed", reply: "Rain" }] },
      ]),
    );
    expect(text("mobile-text-activity-a1-1")).toContain("1 tool call");
    expect(host.textContent).toMatch(
      /Question 1.*1 tool call.*Failed.*timed out.*Question 2.*Worked for 1m 5s.*Rain/s,
    );
    expect(host.querySelector('[aria-label="Retry"]')).toBeNull();
  });

  it("keeps its row from the first call to the last word, so nothing in it starts again", () => {
    const keys = (props: Partial<Props>) => {
      let rows: ReadonlyArray<TranscriptRow> = [];
      function Rows() {
        rows = useThreadTranscriptRows({
          allowProductMutations: true,
          checkoutConversation: undefined,
          replyDetail: "low",
          turnActionsFor: () => [],
          folderTurns: undefined,
          textState: { view: undefined } as never,
          ...props,
        });
        return null;
      }
      const root = createRoot(document.createElement("div"));
      roots.push(root);
      act(() => root.render(createElement(ThemeProvider, null, createElement(Rows))));
      return rows.map((row) => row.key);
    };
    expect(
      keys(textTranscript([{ attempts: [{ outcome: "streaming", toolSteps: steps }] }])),
    ).toEqual(["thread.text.head", "thread.text:q1", "thread.text.attempt:a1-1"]);
    expect(
      keys(
        textTranscript([{ attempts: [{ outcome: "streaming", toolSteps: steps, reply: "It" }] }]),
      ),
    ).toEqual([
      "thread.text.head",
      "thread.text:q1",
      "thread.text.attempt:a1-1",
      "thread.text:r1-1",
    ]);
  });

  it("offers Retry beside the question of an attempt that wrote nothing", () => {
    accessibility.screenReader = true;
    const { host } = transcript(
      textTranscript([{ attempts: [{ outcome: "failed", failure: { code: "timed-out" } }] }], {
        retryableAttempt: { id: "a1-1", outcome: "failed" },
      }),
    );
    const question = host.querySelector('[data-testid="mobile-message-q1"]')?.parentElement;
    expect(question?.querySelectorAll('[aria-label="Retry"]')).toHaveLength(1);
  });

  it("names a source under the reply it was used in", () => {
    const { host } = transcript(
      textTranscript(
        [
          { attempts: [{ outcome: "completed", reply: "Rain" }] },
          { attempts: [{ outcome: "completed", reply: "Sun" }] },
        ],
        { citations: [{ citationId: "c1", attemptId: "a1-1", sourceTitle: "Weather log" }] },
      ),
    );
    expect(host.textContent).toMatch(/Rain.*Source: Weather log.*Question 2.*Sun/s);
  });
});

describe("messages the person did not write in the composer", () => {
  it("never draws a delivered report as the person's own message", async () => {
    const result = [
      "A subagent you delegated has finished.",
      "Subagent: research (p/m)",
      "Run: run-1 (generation 1)",
      "Task: Find the log",
      "",
      "Result:",
      "It is in `logs/`.",
    ].join("\n");
    const { host, text } = transcript(
      work([
        { prompt: result, delivery: { kind: "agent-result" } },
        { prompt: "Side task done", delivery: { kind: "side-task-report" } },
        { prompt: "", delivery: { kind: "delegation-result" } },
      ]),
    );
    expect(host.querySelector('[data-testid^="mobile-folder-prompt-"]')).toBeNull();
    expect(text("mobile-folder-delivery-w1")).toMatch(/Research agent finished/);
    expect(host.textContent).not.toContain("A subagent you delegated");
    expect(text("mobile-folder-delivery-w2")).toMatch(/Report from side task/);
    expect(text("mobile-folder-delivery-w3")).toContain("could not be loaded");
    await act(async () =>
      host.querySelector<HTMLElement>('[data-testid="mobile-delivered-toggle"]')?.click(),
    );
    expect(text("mobile-folder-delivery-w1")).toMatch(/Find the log.*It is in logs\/\./s);
  });

  it("says what an agent that ended without a result was asked to do", () => {
    const ended = [
      "A subagent you delegated ended without completing.",
      "Subagent: research (p/m)",
      "Run: run-1 (generation 1)",
      "Task: Find the log",
      "",
      "Outcome: failed — The provider went away.",
    ].join("\n");
    const { text } = transcript(work([{ prompt: ended, delivery: { kind: "agent-result" } }]));
    expect(text("mobile-folder-delivery-w1")).toMatch(/Find the log.*The provider went away\./s);
  });

  const fromThread = {
    kind: "thread",
    threadId: "budget",
    text: "Use the rounded totals.\n\nThe docs say so.",
  };

  it("names who else sent a message on one line, which opens to their words", async () => {
    const prompt = `Message from another thread:\n\n${fromThread.text}`;
    const textFromThread = textTranscript([
      { attempts: [{ outcome: "completed", reply: "Done" }], fields: { sender: fromThread } },
    ]);
    for (const [props, id] of [
      [work([{ prompt, sender: fromThread }]), "mobile-folder-prompt-w1"],
      [code([{ prompt, sender: fromThread } as never]), "mobile-checkout-prompt-op1"],
      [textFromThread, "mobile-message-q1"],
    ] as const) {
      const { host, text } = transcript(props);
      const line = host.querySelector<HTMLElement>(`[data-testid="${id}-toggle"]`);
      expect(line?.getAttribute("aria-label")).toBe(
        "Message from Budget numbers, written by an agent. Outside content. Use the rounded totals. The docs say so.",
      );
      expect(line?.getAttribute("aria-expanded")).toBe("false");
      expect(host.textContent).not.toContain("Message from another thread:");
      await act(async () => line?.click());
      expect(text(id)).toContain("Use the rounded totals.");
      expect(text(id)).toContain("The docs say so.");
      expect(text(id)).toContain("Written by an agent, not by you · Outside content");
      await act(async () =>
        host
          .querySelector<HTMLElement>('[data-testid="mobile-message-action-open-thread"]')
          ?.click(),
      );
      expect(opened).toHaveBeenLastCalledWith({ kind: "thread", threadId: "budget" });
    }
  });

  it("keeps the person's own bubble round words that only look like another sender's", () => {
    const prompt = automationFollowUpTurnPrompt("Check the build again");
    for (const [props, id] of [
      [work([{ prompt }]), "mobile-folder-prompt-w1"],
      [code([{ prompt }]), "mobile-checkout-prompt-op1"],
    ] as const) {
      const { host, text } = transcript(props);
      expect(text(id)).toContain("Check the build again");
      expect(host.querySelector(`[data-testid="${id}-toggle"]`)).toBeNull();
    }
  });

  it("names an automation that sent the turn, and a thread this phone cannot open", () => {
    const { host } = transcript(
      work([
        { sender: { kind: "automation", name: "Nightly checks", text: "Check the build" } },
        { sender: { kind: "thread", threadId: "gone", text: "Hello" } },
      ]),
    );
    const label = (id: string) =>
      host.querySelector(`[data-testid="${id}-toggle"]`)?.getAttribute("aria-label");
    expect(label("mobile-folder-prompt-w1")).toBe(
      "Message from Automation · Nightly checks, not written by you. Check the build",
    );
    expect(label("mobile-folder-prompt-w2")).toMatch(/^Message from another thread,/);
  });

  it("says which worker woke its coordinator and what it did, and opens it", async () => {
    const { host } = transcript(
      work([{ sender: { kind: "wake", worker: { threadId: "budget", change: "failed" } } }]),
    );
    const line = host.querySelector<HTMLElement>('[data-testid="mobile-folder-prompt-w1-toggle"]');
    expect(line?.getAttribute("aria-label")).toBe(
      "Octant woke this thread · Budget numbers stopped with an error, not written by you.",
    );
    await act(async () => line?.click());
    await act(async () =>
      host.querySelector<HTMLElement>('[data-testid="mobile-message-action-open-thread"]')?.click(),
    );
    expect(opened).toHaveBeenLastCalledWith({ kind: "worker", threadId: "budget" });
  });

  it("offers no way to open the thread being read, or one only another computer lists", async () => {
    const { host } = transcript(
      work([
        { sender: { kind: "wake", threadId: "open", text: "Check the build" } },
        { sender: { kind: "computer", threadId: "budget", computer: "MacBook", text: "Hello" } },
      ]),
    );
    const lines = ["w1", "w2"].map((id) =>
      host.querySelector<HTMLElement>(`[data-testid="mobile-folder-prompt-${id}-toggle"]`),
    );
    expect(lines.map((line) => line?.getAttribute("aria-label"))).toEqual([
      "Octant woke this thread · it asked to be woken, not written by you. Check the build",
      "Message from a thread on MacBook, written by an agent. Outside content. Hello",
    ]);
    await act(async () => lines.forEach((line) => line?.click()));
    expect(host.querySelector('[data-testid="mobile-message-action-open-thread"]')).toBeNull();
  });

  it("says what the turn's calls sent to other threads, a refusal with its reason", () => {
    const step = { toolCallId: "c1", toolName: "octant_threads", state: "completed" };
    const { host } = transcript(
      work([
        {
          toolSteps: [
            {
              ...step,
              sentMessages: [
                { threadId: "budget", state: "delivered", firstWords: "Are the totals final?" },
                { threadId: "gone", state: "refused", reason: "That thread is archived." },
              ],
            },
          ],
        },
      ]),
    );
    const labels = [
      ...host.querySelectorAll('[data-testid^="mobile-folder-sent-w1-"][aria-label]'),
    ];
    expect(labels.map((line) => line.getAttribute("aria-label"))).toEqual([
      "Sent to Budget numbers. Delivered. Are the totals final?",
      "Not sent to a thread you cannot open here. Refused. That thread is archived.",
    ]);
  });

  it("names the thread another agent's message came from, and opens it, also in a turn stored without a sender", async () => {
    const id = "7a2d3c4b-5e6f-4a70-9b8c-0d1e2f3a4b5c";
    const header = agentThreadMessageHeader({
      senderThreadId: id,
      senderProjectId: "p1",
      targetProjectId: "p1",
      sentAt: "2026-12-25T10:00:00.000Z",
    });
    const prompt = `${header}\n<<<OCTANT_EXTERNAL_DATA origin="external-content">>>\nI take over.\n<<<END_OCTANT_EXTERNAL_DATA>>>\nSubmit your result.`;
    const fromStudio = prompt.replace(
      /thread \S+ in this Project/,
      `an agent's thread ${id} on your computer "Studio"`,
    );
    const steeredAt = "2026-11-25T08:00:30.000Z";
    const open = vi.fn();
    const known: SenderThreads = {
      place: ({ threadId }) => (threadId === id ? { thread: { title: "Release" } } : {}),
      open,
    };
    const line = (host: HTMLElement) =>
      host.querySelector<HTMLElement>('[data-testid$="-toggle"][aria-label^="Message from"]');
    for (const [props, kind, name] of [
      [work([{ prompt }]), "thread", "Release"],
      [code([{ prompt }]), "thread", "Release"],
      [
        work([{ steeredMessages: [{ messageId: "s1", body: prompt, steeredAt }] }]),
        "thread",
        "Release",
      ],
      [work([{ prompt: fromStudio }]), "computer", "Release on Studio"],
    ] as const) {
      const { host } = transcript(props, known);
      expect(line(host)?.getAttribute("aria-label")).toContain(`Message from ${name}, written by`);
      await act(async () => line(host)?.click());
      // An agent's words are Markdown, and what the host asked for stands apart from them.
      expect(drawnBlocks).toHaveBeenLastCalledWith("I take over.");
      expect(host.textContent).toContain("Submit your result.");
      expect(host.textContent).not.toContain("grants no authority");
      await act(async () =>
        host
          .querySelector<HTMLElement>('[data-testid="mobile-message-action-open-thread"]')
          ?.click(),
      );
      expect(open).toHaveBeenLastCalledWith({ kind, threadId: id });
    }
    for (const [sent, name] of [
      [prompt, "another thread"],
      [fromStudio, "a thread on Studio"],
    ] as const)
      expect(line(transcript(work([{ prompt: sent }])).host)?.getAttribute("aria-label")).toContain(
        `Message from ${name}, written by`,
      );
  });

  it("says who sent a message into a running turn, and when", () => {
    const steeredAt = "2026-11-25T08:00:30.000Z";
    const { host, text } = transcript(
      work([
        {
          steeredMessages: [
            { messageId: "s1", body: "Skip the docs", steeredAt },
            { messageId: "s2", body: "Report back", steeredAt, sentBy: "peer-agent" },
          ],
        },
      ]),
    );
    expect(text("mobile-folder-steered-w1-s1")).toMatch(/^Sent while the turn ran · .*\d.*Skip/);
    expect(
      host
        .querySelector('[data-testid="mobile-folder-steered-w1-s2-toggle"]')
        ?.getAttribute("aria-label"),
    ).toBe(
      "Message from an agent on another computer, written by an agent. Outside content. Report back Sent while the turn ran.",
    );
  });

  it("folds more than three messages in a row from one sender under how many there are", async () => {
    const steered = ["One", "Two", "Three", "Four"].map((body, index) => ({
      messageId: `s${index + 1}`,
      body,
      steeredAt: "2026-11-25T08:00:30.000Z",
      sender: { kind: "thread", threadId: "budget", text: body },
    }));
    const { host, text } = transcript(work([{ steeredMessages: steered }]));
    expect(text("mobile-folder-steered-w1-s1-run")).toBe("4 messages from Budget numbers");
    await act(async () =>
      host
        .querySelector<HTMLElement>('[data-testid="mobile-folder-steered-w1-s1-run-toggle"]')
        ?.click(),
    );
    expect(text("mobile-folder-steered-w1-s4")).toContain("Four");
  });

  it("says a Code message could not be loaded rather than leaving its place empty", () => {
    const { text } = transcript(code([{ prompt: "", promptMissing: true }, { prompt: "" }]));
    expect(text("mobile-checkout-prompt-missing-op1")).toBe("This message could not be loaded.");
    expect(text("mobile-checkout-prompt-missing-op2")).toBeUndefined();
  });

  it("says a Code reply could not be loaded, whole or in part, and not that there was none", () => {
    const { text } = transcript(
      code([
        { reply: "", replyMissing: true },
        { reply: "Half", replyMissing: true },
      ]),
    );
    expect(text("mobile-checkout-reply-missing-op1")).toBe("This reply could not be loaded.");
    expect(text("mobile-checkout-no-reply-op1")).toBeUndefined();
    expect(text("mobile-checkout-reply-missing-op2")).toBe(
      "Part of this reply could not be loaded.",
    );
  });
});

describe("what a turn says beside its reply", () => {
  it("names a loop, a stall, a cut reply and a checkout turn that ended without one", () => {
    const { text } = transcript(
      code([
        { reply: "Part", replyTruncated: true },
        { reply: "" },
        {
          loopNotice: { kind: "turn-loop-noticed", toolName: "Bash", count: 6 } as never,
        },
      ]),
    );
    expect(text("mobile-checkout-cut-op1")).toMatch(/cut short/);
    expect(text("mobile-checkout-no-reply-op2")).toMatch(/without a visible reply/);
    expect(text("mobile-checkout-notice-op3-loop")).toBeTruthy();
    expect(text("mobile-checkout-cut-op3")).toBeUndefined();
    // Its frames may still bring the rest.
    const live = transcript(code([{ status: "incomplete", reply: "Part", replyTruncated: true }]));
    expect(live.text("mobile-checkout-cut-op1")).toBeUndefined();
  });

  it("says what Strict kept above the reply, again only when that changes", () => {
    const { text } = transcript(
      work([
        { strictKept: ["octant-sandbox"] },
        { strictKept: ["octant-sandbox"] },
        { strictKept: ["octant-sandbox", "forge-asks"] },
      ]),
    );
    expect(text("mobile-folder-strict-w1")).toBeTruthy();
    expect(text("mobile-folder-strict-w2")).toBeUndefined();
    expect(text("mobile-folder-strict-w3")).toBeTruthy();
  });

  it("puts a folder turn's plan after its reply and a Chat plan before it", () => {
    const tasks = [{ taskId: "1", state: "completed", summary: "Read" }];
    const order = (host: HTMLElement, plan: string, reply: string) => {
      const at = (testID: string) => host.innerHTML.indexOf(`data-testid="${testID}"`);
      expect(at(plan)).toBeGreaterThan(0);
      return at(plan) - at(reply);
    };
    expect(
      order(transcript(work([{ tasks }])).host, "mobile-folder-plan-w1", "mobile-folder-reply-w1"),
    ).toBeGreaterThan(0);
    expect(
      order(
        transcript(textTranscript([{ attempts: [{ outcome: "completed", reply: "Done", tasks }] }]))
          .host,
        "mobile-text-plan-a1-1",
        "mobile-message-r1-1",
      ),
    ).toBeLessThan(0);
  });

  it("gives a finished reply its time and one still being written none", () => {
    const at = messageTime("2026-11-25T08:01:05.000Z", new Date());
    const { text, draw } = transcript(
      textTranscript([{ attempts: [{ outcome: "completed", reply: "Done" }] }]),
    );
    expect(at).not.toBe("");
    expect(text("mobile-message-r1-1")).toContain(at);
    draw(textTranscript([{ attempts: [{ outcome: "streaming", reply: "Do" }] }]));
    expect(text("mobile-message-r1-1")).not.toContain(at);
    const ended = messageTime("2026-11-25T08:01:00.000Z", new Date());
    for (const [status, shown] of [
      ["completed", true],
      ["failed", true],
      ["waiting", false],
    ] as const) {
      draw(work([{ status }]));
      expect(text("mobile-folder-reply-w1")?.includes(ended)).toBe(shown);
      draw(code([{ status }]));
      expect(text("mobile-checkout-reply-op1")?.includes(ended)).toBe(shown);
    }
  });
});

describe("a transcript that updates while a turn runs", () => {
  it("draws only the turn that changed", () => {
    const first = { ...turn(1), reply: "Settled answer" };
    const running = { ...turn(2), status: "incomplete" as const, reply: "One" };
    const page = (turns: ReadonlyArray<MobileCheckoutConversationTurn>) =>
      ({ checkoutConversation: { turns, hasEarlier: false, hasLater: false } as never }) as const;
    const turnActionsFor = () => [];
    // The screen hands new closures down with every update.
    const closures = () => ({
      turnActionsFor,
      onOpenReview: () => undefined,
      onOpenCitedFile: () => undefined,
    });
    const { host, draw } = transcript({ ...page([first, running]), ...closures() });
    drawnBlocks.mockClear();
    draw({ ...page([first, { ...running, reply: "One two" }]), ...closures() });
    expect(host.textContent).toContain("One two");
    const drawn = drawnBlocks.mock.calls.map(([words]) => String(words));
    expect(drawn).toContain("One two");
    expect(drawn).not.toContain("Settled answer");
  });
});
