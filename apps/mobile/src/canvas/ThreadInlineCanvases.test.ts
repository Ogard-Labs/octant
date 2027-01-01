// @vitest-environment jsdom
import { act, createElement, useImperativeHandle, useState, type Ref } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlockId,
  type CanvasChoiceAnswer,
  type CanvasChoiceBlock,
} from "@octant/contracts";
import { canvasChoiceQuestionFingerprint } from "@octant/domain";
import { ThemeProvider } from "../../design-system/theme";
import { formatMobileCanvasChoiceMessage, reconcileChoiceAnswersState } from "./canvasChoiceState";
import { InlineChoiceQuickReply } from "./InlineChoiceQuickReply";
import { ThreadCanvasSlot, ThreadInlineCanvases } from "./ThreadInlineCanvases";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const clientState = vi.hoisted(() => ({
  calls: 0,
  signals: [] as Array<AbortSignal | undefined>,
  releaseFirst: undefined as ((value: unknown) => void) | undefined,
  queuedMessages: [] as Array<unknown>,
  queueResult: { status: "queued", snapshot: {} } as unknown,
  canvasVersion: undefined as unknown,
  visualTurnId: undefined as string | null | undefined,
  revisedCommands: [] as Array<unknown>,
  reviseImpl: undefined as ((command: unknown) => Promise<unknown>) | undefined,
  loadAnswersImpl: undefined as (() => Promise<unknown>) | undefined,
}));

vi.mock("react-native", async () => {
  const native = await vi.importActual<typeof import("react-native")>("react-native-web");
  return { ...native, Platform: { ...native.Platform, OS: "ios" } };
});
vi.mock("./InlineCanvasPage", () => import("./InlineCanvasPage.native"));
let failPage: (() => void) | undefined;
const postToShell = vi.fn<(message: string) => void>();
let liveSource: unknown;
let pageLoaded: (() => void) | undefined;
vi.mock("react-native-webview", () => ({
  WebView: (props: {
    readonly testID: string;
    readonly onError: () => void;
    readonly ref: Ref<{ readonly postMessage: typeof postToShell }>;
    readonly source: unknown;
    readonly onLoad: () => void;
  }) => {
    useImperativeHandle(props.ref, () => ({ postMessage: postToShell }));
    liveSource = props.source;
    pageLoaded = props.onLoad;
    failPage = props.onError;
    return createElement("div", { "data-testid": props.testID });
  },
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

const CANVAS_ID = "00000000-0000-4000-8000-000000000801";
const VERSION_ID = "00000000-0000-4000-8000-000000000802";
const THREAD_ID = "00000000-0000-4000-8000-000000000803";
const OTHER_THREAD_ID = "00000000-0000-4000-8000-000000000899";
const PROJECT_ID = "00000000-0000-4000-8000-000000000804";
const BLOCK_ID = "00000000-0000-4000-8000-000000000810";

vi.mock("@octant/client-runtime", async () => {
  const actual =
    await vi.importActual<typeof import("@octant/client-runtime")>("@octant/client-runtime");
  return {
    ...actual,
    listMobileThreadCanvases: async (
      _transport: unknown,
      _input: unknown,
      signal?: AbortSignal,
    ) => {
      clientState.calls += 1;
      clientState.signals.push(signal);
      if (clientState.calls === 1 && clientState.canvasVersion === undefined) {
        return await new Promise((resolve) => {
          clientState.releaseFirst = resolve;
        });
      }
      return {
        kind: "ready",
        cards: [
          {
            canvasId: CANVAS_ID,
            title: "Second turn visual",
            canvasCreatedAt: "2026-12-12T10:12:00.000Z",
            visualTurnId: clientState.visualTurnId,
            presentation: "inline",
          },
        ],
      };
    },
    loadMobileCanvas: async () => ({
      kind: "ready",
      version: clientState.canvasVersion ?? {
        versionId: VERSION_ID,
        canvasId: CANVAS_ID,
        sequence: 1,
        definition: {
          title: "Second turn visual",
          provenance: { mode: "code", threadId: THREAD_ID },
          blocks: [
            {
              kind: "markdown",
              blockId: "00000000-0000-4000-8000-000000000805",
              body: "Updated body",
            },
          ],
        },
      },
    }),
    queueMobileMessage: async (input: unknown) => {
      clientState.queuedMessages.push(input);
      return clientState.queueResult;
    },
    reviseMobileCanvasChoiceAnswers: async (_transport: unknown, command: unknown) => {
      clientState.revisedCommands.push(command);
      if (clientState.reviseImpl !== undefined) return await clientState.reviseImpl(command);
      return { kind: "accepted", canvasId: CANVAS_ID, sequence: 3 };
    },
    loadMobileCanvasChoiceAnswers: async () => {
      if (clientState.loadAnswersImpl !== undefined) return await clientState.loadAnswersImpl();
      return {
        kind: "ready",
        canvasId: CANVAS_ID,
        answers: [],
        sequence: 3,
      };
    },
  };
});

function makeChoiceBlock(): CanvasChoiceBlock {
  return {
    kind: "choice",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: decodeCanvasBlockId(BLOCK_ID),
    prompt: "Pick target",
    questions: [
      {
        id: "q1",
        prompt: "Target?",
        selection: "single",
        options: [
          { id: "ios", label: "iOS" },
          { id: "android", label: "Android" },
        ],
      },
    ],
  };
}

function makeAnswer(block: CanvasChoiceBlock, optionId: string, note?: string): CanvasChoiceAnswer {
  const question = block.questions[0];
  if (question === undefined) throw new Error("missing question");
  return {
    blockId: block.blockId,
    questionId: question.id,
    questionFingerprint: canvasChoiceQuestionFingerprint(question, block),
    selectedOptionIds: [optionId],
    selectedLabels: question.options.filter((o) => o.id === optionId).map((o) => o.label),
    ...(note === undefined ? {} : { note }),
    author: {
      kind: "local-user",
      actorId: "00000000-0000-4000-8000-000000000000" as never,
    },
    answeredAt: "2026-12-12T10:00:00.000Z" as never,
  };
}

describe("ThreadInlineCanvases and Decision Form choice lifecycle", () => {
  const transport: MobileRemoteTransport = {
    hostId: "host-1",
    authenticatedFetch: async () => Response.json({}),
  };

  afterEach(() => {
    document.body.innerHTML = "";
    failPage = undefined;
    clientState.calls = 0;
    clientState.signals = [];
    clientState.releaseFirst = undefined;
    clientState.queuedMessages = [];
    clientState.queueResult = { status: "queued", snapshot: {} };
    clientState.canvasVersion = undefined;
    clientState.visualTurnId = undefined;
    clientState.revisedCommands = [];
    clientState.reviseImpl = undefined;
    clientState.loadAnswersImpl = undefined;
  });

  it("reloads inline canvases when refreshKey advances, aborts superseded requests, and ignores stale responses", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    const renderWithKey = async (refreshKey: string) => {
      await act(async () => {
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(ThreadInlineCanvases, {
              transport,
              origin: "https://mac.tail1.ts.net",
              mode: "code",
              threadId: THREAD_ID,
              projectId: PROJECT_ID,
              canMutate: true,
              refreshKey,
              onOpenCanvases: () => undefined,
            }),
          }),
        );
      });
    };

    await renderWithKey("turn-1");
    expect(clientState.calls).toBe(1);
    expect(clientState.signals[0]?.aborted).toBe(false);

    await renderWithKey("turn-2");
    expect(clientState.calls).toBe(2);
    expect(clientState.signals[0]?.aborted).toBe(true);
    expect(container.textContent).toContain("Second turn visual");

    await act(async () => {
      clientState.releaseFirst?.({ kind: "ready", cards: [] });
    });
    expect(container.textContent).toContain("Second turn visual");

    await act(async () => {
      root.unmount();
    });
  });

  it("places a visual above its reply and outlines its exact search match", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    clientState.calls = 1;
    const draw = async (selected?: string) =>
      act(async () => {
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(
              ThreadInlineCanvases,
              {
                transport,
                origin: "https://computer.test",
                mode: "code",
                threadId: THREAD_ID,
                projectId: PROJECT_ID,
                canMutate: true,
                onOpenCanvases: () => undefined,
                turns: [
                  { id: "a", startedAt: "2026-12-12T10:00:00.000Z" },
                  { id: "b", startedAt: "2026-12-12T10:10:00.000Z" },
                ],
                focusTurnId: selected,
                focusVisualId: selected ? CANVAS_ID : undefined,
              },
              createElement(
                "section",
                { id: "a" },
                createElement(ThreadCanvasSlot, { turnId: "a" }),
                "First reply",
              ),
              createElement(
                "section",
                { id: "b" },
                createElement(ThreadCanvasSlot, { turnId: "b" }),
                "Second reply",
              ),
              createElement("aside", null, createElement(ThreadCanvasSlot)),
            ),
          }),
        );
      });
    await draw();
    expect(container.querySelector("#a")?.textContent).toBe("First reply");
    expect(container.querySelector("#b")?.textContent).toBe("Second turn visualSecond reply");
    expect(container.querySelector("aside")?.textContent).toBe("");
    await draw("a");
    expect(container.querySelector('#a [data-testid="mobile-focused-visual"]')?.textContent).toBe(
      "Second turn visual",
    );
    expect(container.querySelector("#b")?.textContent).toBe("Second reply");
    expect(clientState.calls).toBe(2);
    await act(async () => root.unmount());
  });

  it("keeps a saved visual at its actual turn and off earlier turns after rewind", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    clientState.calls = 1;
    clientState.visualTurnId = "b";
    const draw = (ids: string[]) =>
      act(async () => {
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(
              ThreadInlineCanvases,
              {
                transport,
                origin: "https://computer.test",
                mode: "code",
                threadId: THREAD_ID,
                projectId: PROJECT_ID,
                canMutate: true,
                onOpenCanvases: () => undefined,
                turns: ids.map((id) => ({ id, startedAt: "2026-12-12T10:00:00.000Z" })),
              },
              ...ids.map((id) =>
                createElement(
                  "section",
                  { key: id, id },
                  createElement(ThreadCanvasSlot, { turnId: id }),
                ),
              ),
              createElement("aside", null, createElement(ThreadCanvasSlot)),
            ),
          }),
        );
      });
    await draw(["a", "b", "c"]);
    expect(container.querySelector("#b")?.textContent).toBe("Second turn visual");
    expect(container.querySelector("#c")?.textContent).toBe("");
    await draw(["a"]);
    expect(container.textContent).toBe("");
    await act(async () => root.unmount());
  });

  function visualReply() {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let tickets = 0;
    const fetchPage = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(
      async () => new Response("<p>Comparison</p>", { headers: { "content-type": "text/html" } }),
    );
    const computer: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async (input) => {
        if (input.path !== "/api/canvas/design-run") return fetchPage(input);
        tickets += 1;
        const request = JSON.parse(String(input.body)) as { readonly versionId: string };
        return Response.json({
          kind: "ready",
          canvasId: CANVAS_ID,
          versionId: request.versionId,
          blockId: "inline-visual",
          page: `/api/canvas/design-page?ticket=${String(tickets).padStart(43, "T")}`,
        });
      },
    };
    const draw = async (preference: "light" | "dark", visible = true, versionId = VERSION_ID) => {
      clientState.canvasVersion = {
        versionId,
        canvasId: CANVAS_ID,
        definition: {
          title: "Comparison",
          provenance: { mode: "code", threadId: THREAD_ID },
          blocks: [
            {
              kind: "design",
              blockId: "inline-visual",
              size: "document",
              title: "Comparison",
              theme: "workspace",
              runsScript: true,
            },
          ],
        },
      };
      await act(async () => {
        root.render(
          createElement(ThemeProvider, {
            preference,
            children: createElement(ThreadInlineCanvases, {
              transport: computer,
              origin: "https://computer.test",
              mode: "code",
              threadId: THREAD_ID,
              projectId: PROJECT_ID,
              canMutate: false,
              refreshKey: versionId,
              onOpenCanvases: () => undefined,
              children: visible ? createElement(ThreadCanvasSlot) : false,
            }),
          }),
        );
      });
    };
    const find = (part: "frame" | "stop" | "run") =>
      container.querySelector<HTMLElement>(
        `[data-testid="mobile-canvas-visual-${part}-inline-visual"]`,
      );
    const press = async (part: "stop" | "run") => {
      const button = find(part);
      if (!button) throw new Error(`Missing visual ${part} control`);
      await act(async () => button.click());
    };
    return { container, draw, find, press, fetchPage, tickets: () => tickets, root };
  }

  it("updates a running reply in place and catches a theme change during WebView startup", async () => {
    const visual = visualReply();
    await visual.draw("light");
    const frame = visual.find("frame");
    const source = liveSource;
    expect(frame).not.toBeNull();
    postToShell.mockClear();
    await visual.draw("dark");
    expect(postToShell).toHaveBeenCalledWith(expect.stringContaining('"scheme":"dark"'));
    postToShell.mockClear();
    pageLoaded?.();
    expect(postToShell).toHaveBeenCalledWith(expect.stringContaining('"scheme":"dark"'));
    expect(visual.find("frame")).toBe(frame);
    expect(liveSource).toBe(source);
    expect(visual.tickets()).toBe(1);
    expect(visual.fetchPage).toHaveBeenCalledOnce();
    await act(async () => visual.root.unmount());
  });

  it("starts a chromeless reply once and keeps it stopped through theme changes and recycled rows until Run", async () => {
    const visual = visualReply();
    await visual.draw("light");
    expect(visual.tickets()).toBe(1);
    expect(visual.container.textContent).toContain("Running");
    expect(visual.container.textContent).not.toContain("Comparison");
    expect(visual.find("stop")?.getAttribute("aria-label")).toBe("Stop Comparison");
    expect(visual.find("frame")?.contains(visual.find("stop"))).toBe(false);
    const lateFailure = failPage;
    await visual.press("stop");
    expect(visual.find("frame")).toBeNull();
    expect(visual.find("run")?.textContent).toBe("Run");
    await visual.draw("dark");
    await visual.draw("dark", false);
    await visual.draw("dark");
    expect(visual.tickets()).toBe(1);
    await visual.press("run");
    expect(visual.tickets()).toBe(2);
    await act(async () => lateFailure?.());
    expect(visual.find("frame")).not.toBeNull();
    await visual.press("stop");
    await visual.draw("dark", true, "00000000-0000-4000-8000-000000000898");
    expect(visual.tickets()).toBe(3);
    expect(visual.find("frame")).not.toBeNull();
    await act(async () => visual.root.unmount());
  });

  it("cancels a pending visual and ignores a late response after a fresh Run", async () => {
    const visual = visualReply();
    const pending = Promise.withResolvers<Response>();
    visual.fetchPage.mockReturnValueOnce(pending.promise);
    await visual.draw("light");
    await visual.press("stop");
    expect(visual.fetchPage.mock.calls[0]?.[0].signal?.aborted).toBe(true);
    await visual.press("run");
    await act(async () => pending.resolve(new Response("", { status: 403 })));
    expect(visual.find("frame")).not.toBeNull();
    expect(visual.tickets()).toBe(2);
    await act(async () => visual.root.unmount());
  });

  it("shows page and WebView failures outside the visual and retries with a fresh ticket only on request", async () => {
    const visual = visualReply();
    visual.fetchPage.mockResolvedValueOnce(new Response("", { status: 403 }));
    await visual.draw("light");
    expect(visual.container.textContent).toContain("The computer refused this visual preview.");
    expect(visual.find("run")?.textContent).toBe("Run again");
    await visual.draw("dark");
    expect(visual.tickets()).toBe(1);
    await visual.press("run");
    expect(visual.find("frame")).not.toBeNull();
    const failure = failPage;
    await act(async () => failure?.());
    expect(visual.find("frame")).toBeNull();
    expect(visual.container.textContent).toContain("Could not load this visual");
    await visual.press("run");
    await act(async () => failure?.());
    expect(visual.find("frame")).not.toBeNull();
    expect(visual.tickets()).toBe(3);
    await act(async () => visual.root.unmount());
  });

  it("enqueues inline choice answers onto the owning thread only on Send and locks choices whose provenance mismatches", async () => {
    const block = makeChoiceBlock();
    const onChoiceSent = vi.fn();
    clientState.canvasVersion = {
      versionId: VERSION_ID,
      canvasId: CANVAS_ID,
      sequence: 2,
      definition: {
        title: "Rollout plan",
        provenance: { mode: "code", threadId: THREAD_ID },
        blocks: [block],
      },
    };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(ThreadInlineCanvases, {
            transport,
            origin: "https://mac.tail1.ts.net",
            mode: "code",
            threadId: THREAD_ID,
            projectId: PROJECT_ID,
            canMutate: true,
            onChoiceSent,
            onOpenCanvases: () => undefined,
          }),
        }),
      );
    });

    const optionBtn = container.querySelector<HTMLElement>(
      `[data-testid="mobile-inline-choice-option-${BLOCK_ID}-q1-android"]`,
    );
    const sendBtn = container.querySelector<HTMLElement>(
      `[data-testid="mobile-inline-choice-send-${BLOCK_ID}"]`,
    );
    expect(optionBtn).not.toBeNull();
    expect(sendBtn).not.toBeNull();

    // Tapping an option must not enqueue or write choice answers.
    await act(async () => {
      optionBtn?.click();
    });
    expect(clientState.queuedMessages).toHaveLength(0);
    expect(clientState.revisedCommands).toHaveLength(0);

    // Pressing Send enqueues the formatted message on the owning thread and never calls revise.
    await act(async () => {
      sendBtn?.click();
    });
    expect(clientState.revisedCommands).toHaveLength(0);
    expect(clientState.queuedMessages).toHaveLength(1);
    expect(clientState.queuedMessages[0]).toMatchObject({
      scope: { mode: "code", threadId: THREAD_ID },
      prompt: formatMobileCanvasChoiceMessage({
        canvasTitle: "Rollout plan",
        canvasId: CANVAS_ID,
        block,
        response: { version: 1, answers: [{ questionId: "q1", selectedOptionIds: ["android"] }] },
      }),
    });
    expect(onChoiceSent).toHaveBeenCalledTimes(1);

    // Mismatched provenance renders read-only with no Send button.
    clientState.canvasVersion = {
      versionId: VERSION_ID,
      canvasId: CANVAS_ID,
      sequence: 2,
      definition: {
        title: "Other thread artifact",
        provenance: { mode: "code", threadId: OTHER_THREAD_ID },
        blocks: [block],
      },
    };
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(ThreadInlineCanvases, {
            transport,
            origin: "https://mac.tail1.ts.net",
            mode: "code",
            threadId: THREAD_ID,
            projectId: PROJECT_ID,
            canMutate: true,
            refreshKey: "mismatch",
            onOpenCanvases: () => undefined,
          }),
        }),
      );
    });
    expect(
      container.querySelector(`[data-testid="mobile-inline-choice-send-${BLOCK_ID}"]`),
    ).toBeNull();
    expect(container.textContent).toContain("owning thread");

    await act(async () => {
      root.unmount();
    });
  });

  it("reuses the exact messageId and canvasSelection id when retrying an unconfirmed inline choice send", async () => {
    const block = makeChoiceBlock();
    clientState.canvasVersion = {
      versionId: VERSION_ID,
      canvasId: CANVAS_ID,
      sequence: 2,
      definition: {
        title: "Rollout / phones",
        provenance: { mode: "code", threadId: THREAD_ID },
        blocks: [block],
      },
    };
    clientState.queueResult = { status: "unreachable" };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(ThreadInlineCanvases, {
            transport,
            origin: "https://mac.tail1.ts.net",
            mode: "code",
            threadId: THREAD_ID,
            projectId: PROJECT_ID,
            canMutate: true,
            onOpenCanvases: () => undefined,
          }),
        }),
      );
    });

    await act(async () => {
      container
        .querySelector<HTMLElement>(
          `[data-testid="mobile-inline-choice-option-${BLOCK_ID}-q1-ios"]`,
        )
        ?.click();
    });
    await act(async () => {
      container
        .querySelector<HTMLElement>(`[data-testid="mobile-inline-choice-send-${BLOCK_ID}"]`)
        ?.click();
    });
    expect(clientState.queuedMessages).toHaveLength(1);
    expect(container.textContent).toContain("did not confirm");

    // Manual retry after lost response must send identical payload identity so host recognizes duplicate.
    clientState.queueResult = { status: "queued", snapshot: {} };
    await act(async () => {
      container
        .querySelector<HTMLElement>(`[data-testid="mobile-inline-choice-send-${BLOCK_ID}"]`)
        ?.click();
    });
    expect(clientState.queuedMessages).toHaveLength(2);
    const first = clientState.queuedMessages[0] as {
      readonly messageId: string;
      readonly prompt: string;
      readonly canvasSelections: ReadonlyArray<{
        readonly id: string;
        readonly displayName: string;
      }>;
    };
    const second = clientState.queuedMessages[1] as {
      readonly messageId: string;
      readonly prompt: string;
      readonly canvasSelections: ReadonlyArray<{ readonly id: string }>;
    };
    expect(second.messageId).toBe(first.messageId);
    expect(second.prompt).toBe(first.prompt);
    expect(second.canvasSelections[0]?.id).toBe(first.canvasSelections[0]?.id);
    expect(first.canvasSelections[0]?.displayName).toBe("Rollout - phones");

    await act(async () => {
      root.unmount();
    });
  });

  it("ignores a delayed post-save read when a newer refresh already advanced the sequence", async () => {
    const block = makeChoiceBlock();
    let resolveDelayedRead: ((value: unknown) => void) | undefined;
    clientState.reviseImpl = async () => ({ kind: "accepted", canvasId: CANVAS_ID, sequence: 3 });
    clientState.loadAnswersImpl = () =>
      new Promise((resolve) => {
        resolveDelayedRead = resolve;
      });

    let pushExternalRefresh:
      | ((answers: ReadonlyArray<CanvasChoiceAnswer>, seq: number) => void)
      | undefined;
    function Harness() {
      const [state, setState] = useState<{
        readonly answers: ReadonlyArray<CanvasChoiceAnswer>;
        readonly sequence: number;
      }>({ answers: [makeAnswer(block, "ios", "Initial")], sequence: 2 });
      pushExternalRefresh = (answers, sequence) =>
        setState((prev) => reconcileChoiceAnswersState(prev, { answers, sequence }));
      return createElement(InlineChoiceQuickReply, {
        transport,
        canvasId: CANVAS_ID,
        block,
        existingAnswers: state.answers,
        expectedSequence: state.sequence,
        canMutate: true,
        inline: false,
        onAnswersSaved: (answers, sequence) =>
          setState((prev) => reconcileChoiceAnswersState(prev, { answers, sequence })),
      });
    }

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, { preference: "light", children: createElement(Harness) }),
      );
    });

    // Trigger save (accepted at sequence 3), while follow-up read stays pending.
    await act(async () => {
      container
        .querySelector<HTMLElement>('[data-testid="mobile-canvas-choice-opt-q1-android"]')
        ?.click();
    });
    await act(async () => {
      container
        .querySelector<HTMLElement>(`[data-testid="mobile-canvas-choice-submit-${BLOCK_ID}"]`)
        ?.click();
    });
    expect(clientState.revisedCommands[0]).toMatchObject({ expectedSequence: 2 });

    // An external refresh installs sequence 4 BEFORE the delayed save read settles at sequence 3.
    await act(async () => {
      pushExternalRefresh?.([makeAnswer(block, "ios", "Server v4")], 4);
    });
    await act(async () => {
      resolveDelayedRead?.({
        kind: "ready",
        canvasId: CANVAS_ID,
        sequence: 3,
        answers: [makeAnswer(block, "android", "Old v3")],
      });
    });

    // Next edit must submit against sequence 4, NOT regressed sequence 3.
    clientState.reviseImpl = async () => ({ kind: "accepted", canvasId: CANVAS_ID, sequence: 5 });
    clientState.loadAnswersImpl = async () => ({
      kind: "ready",
      canvasId: CANVAS_ID,
      sequence: 5,
      answers: [makeAnswer(block, "android")],
    });
    await act(async () => {
      container
        .querySelector<HTMLElement>('[data-testid="mobile-canvas-choice-opt-q1-android"]')
        ?.click();
    });
    await act(async () => {
      container
        .querySelector<HTMLElement>(`[data-testid="mobile-canvas-choice-submit-${BLOCK_ID}"]`)
        ?.click();
    });
    expect(clientState.revisedCommands[1]).toMatchObject({ expectedSequence: 4 });

    await act(async () => {
      root.unmount();
    });
  });

  it("retains the accepted sequence when the follow-up answer read fails and recovers once on stale-version", async () => {
    const block = makeChoiceBlock();
    const observedSequences: Array<number> = [];
    let call = 0;
    clientState.reviseImpl = async () => {
      call += 1;
      if (call === 1) {
        return { kind: "accepted", canvasId: CANVAS_ID, sequence: 3 };
      }
      if (call === 2) {
        return {
          kind: "denied",
          denialCode: "stale-version",
          message: "The answers changed on the host; reload and try again.",
        };
      }
      return { kind: "accepted", canvasId: CANVAS_ID, sequence: 6 };
    };
    let loadCalls = 0;
    clientState.loadAnswersImpl = async () => {
      loadCalls += 1;
      if (loadCalls === 1) {
        throw new Error("temporary network drop");
      }
      if (loadCalls === 2) {
        return {
          kind: "ready",
          canvasId: CANVAS_ID,
          sequence: 5,
          answers: [makeAnswer(block, "android")],
        };
      }
      return {
        kind: "ready",
        canvasId: CANVAS_ID,
        sequence: 6,
        answers: [makeAnswer(block, "ios")],
      };
    };

    function Harness() {
      const [state, setState] = useState<{
        readonly answers: ReadonlyArray<CanvasChoiceAnswer>;
        readonly sequence: number;
      }>({ answers: [makeAnswer(block, "ios")], sequence: 2 });
      return createElement(InlineChoiceQuickReply, {
        transport,
        canvasId: CANVAS_ID,
        block,
        existingAnswers: state.answers,
        expectedSequence: state.sequence,
        canMutate: true,
        inline: false,
        onAnswersSaved: (answers, sequence) => {
          observedSequences.push(sequence);
          setState((prev) => reconcileChoiceAnswersState(prev, { answers, sequence }));
        },
      });
    }

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, { preference: "light", children: createElement(Harness) }),
      );
    });

    // Save 1: accepted at sequence 3, follow-up read fails.
    await act(async () => {
      container
        .querySelector<HTMLElement>('[data-testid="mobile-canvas-choice-opt-q1-android"]')
        ?.click();
    });
    await act(async () => {
      container
        .querySelector<HTMLElement>(`[data-testid="mobile-canvas-choice-submit-${BLOCK_ID}"]`)
        ?.click();
    });
    expect(observedSequences).toContain(3);

    // Save 2: starts at sequence 3 (NOT 2!), receives stale-version, reloads sequence 5, and retries at 5.
    await act(async () => {
      container
        .querySelector<HTMLElement>('[data-testid="mobile-canvas-choice-opt-q1-ios"]')
        ?.click();
    });
    await act(async () => {
      container
        .querySelector<HTMLElement>(`[data-testid="mobile-canvas-choice-submit-${BLOCK_ID}"]`)
        ?.click();
    });
    expect(
      clientState.revisedCommands.map(
        (cmd) => (cmd as { expectedSequence: number }).expectedSequence,
      ),
    ).toEqual([2, 3, 5]);
    expect(observedSequences).toContain(6);

    await act(async () => {
      root.unmount();
    });
  });
});
