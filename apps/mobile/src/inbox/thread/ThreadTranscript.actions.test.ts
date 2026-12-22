// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileCodeConversationTurn } from "@octant/client-runtime";
import { resolveChatMessageParts } from "@octant/domain/chat-message-parts";
import { ThemeProvider } from "../../../design-system/theme";
import { typography } from "../../../design-system/tokens";
import { ThreadTranscript, useThreadTranscriptRows, type TranscriptRow } from "./ThreadTranscript";
import { changedRows } from "./readingPositions";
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

const turn = (index: number): MobileCodeConversationTurn => ({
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
  turns: ReadonlyArray<MobileCodeConversationTurn>,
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
          chat: { view: undefined } as never,
          codeConversation: { turns, hasEarlier: false, hasLater: false } as never,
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
          workTurns: undefined,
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
                chat: { view: mode === "chat" ? view : undefined } as never,
                codeConversation:
                  mode === "code"
                    ? ({ turns: [{ ...turn(1), prompt, reply: response }] } as never)
                    : undefined,
                workTurns:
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
        parts: resolveChatMessageParts({ role: "assistant", body }),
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
              chat: { view } as never,
              workTurns: undefined,
              codeConversation: undefined,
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
    const chat = {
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
            chat,
            codeConversation: undefined,
            workTurns: undefined,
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
      const prompt = host.querySelector('[data-testid="mobile-code-prompt-op1"]');
      const reply = host.querySelector('[data-testid="mobile-code-reply-op1-prose"]');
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
      host.querySelectorAll('[data-testid^="mobile-code-reply-"][data-testid$="-prose"]'),
    ).toHaveLength(1);
    expect(host.textContent).toContain("Checked AGENTS.md and the guide.");
    expect(host.textContent).not.toMatch(/suggestions|octant-follow-ups/);
    expect(host.querySelector('[aria-label="Copy code"]')).toBeNull();
  });
  it("draws a call of the running Code turn as running, and one an older turn left as not", () => {
    const steps = [{ kind: "tool", toolCallId: "c", toolName: "Bash", state: "running" }] as never;
    const host = render([
      { ...turn(1), status: "incomplete", steps },
      { ...turn(2), status: "incomplete", reply: "", steps },
    ]);
    const activity = (id: string) =>
      host.querySelector(`[data-testid="mobile-code-activity-${id}"]`)?.outerHTML ?? "";
    expect(activity("op2")).toMatch(/running/i);
    expect(activity("op1")).not.toMatch(/running/i);
  });
  it("shows one action row, under the newest reply, for a thread of ten turns", () => {
    const host = render(Array.from({ length: 10 }, (_, index) => turn(index)));
    const rows = [...host.querySelectorAll('[data-testid$="-actions"]')].map((row) =>
      row.getAttribute("data-testid"),
    );
    expect(rows).toEqual(["mobile-code-reply-op9-actions"]);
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
    const chat = { view: undefined } as never;
    const codeConversation = { turns, hasEarlier: false, hasLater: false } as never;
    const turnActionsFor = () => [];
    function Rows() {
      // New on every render, as the screen builds them on each keystroke.
      const rows = useThreadTranscriptRows({
        allowProductMutations: true,
        chat,
        codeConversation,
        replyDetail: "low",
        turnActionsFor,
        workTurns: undefined,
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
        chat: { view: undefined } as never,
        codeConversation: undefined,
        replyDetail: "low",
        turnActionsFor: () => [],
        workTurns: undefined,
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

  it("keeps the reader on a Code turn, not on Load earlier, when earlier turns arrive", () => {
    const rows = rowsOf({
      codeConversation: {
        turns: Array.from({ length: 3 }, (_, index) => turn(index)),
        hasEarlier: true,
        hasLater: false,
      } as never,
    });
    expect(rows.map((row) => row.key)).toEqual(["earlier", "code:op0", "code:op1", "code:op2"]);
    expect(rowsTheListWillNotHold(rows)).toEqual(["earlier"]);
  });

  it("uses the reported file total and never infers a failed check from a failed tool", () => {
    const rows = rowsOf({
      codeConversation: {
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
      chat: {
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
    expect(rows.map((row) => row.key)).toContain("chat:m1");
    expect(rowsTheListWillNotHold(rows)).toEqual(["earlier", "chat-head"]);
    const replies = changedRows(rows, { key: "chat:m1", status: "streaming" });
    expect(replies.map((row) => [row.key, row.mark?.status])).toEqual([["chat:m2", "completed"]]);
  });
});
