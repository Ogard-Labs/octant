// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { reconcileLoadedInlineCanvases, ThreadInlineCanvases } from "./ThreadInlineCanvases";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const clientState = vi.hoisted(() => ({
  calls: 0,
  signals: [] as Array<AbortSignal | undefined>,
  releaseFirst: undefined as ((value: unknown) => void) | undefined,
  revisedCommands: [] as Array<unknown>,
}));

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

const CANVAS_ID = "00000000-0000-4000-8000-000000000801";
const VERSION_ID = "00000000-0000-4000-8000-000000000802";
const THREAD_ID = "00000000-0000-4000-8000-000000000803";
const PROJECT_ID = "00000000-0000-4000-8000-000000000804";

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
      if (clientState.calls === 1) {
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
            presentation: "inline",
          },
        ],
      };
    },
    loadMobileCanvas: async () => ({
      kind: "ready",
      version: {
        versionId: VERSION_ID,
        canvasId: CANVAS_ID,
        sequence: 1,
        definition: {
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
    reviseMobileCanvasChoiceAnswers: async (_transport: unknown, command: unknown) => {
      clientState.revisedCommands.push(command);
      return { kind: "accepted", sequence: 3 };
    },
    loadMobileCanvasChoiceAnswers: async () => ({
      kind: "ready",
      answers: [],
      sequence: 3,
    }),
  };
});

describe("ThreadInlineCanvases refresh lifecycle", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    clientState.calls = 0;
    clientState.signals = [];
    clientState.releaseFirst = undefined;
    clientState.revisedCommands = [];
  });

  it("reloads inline canvases when refreshKey advances, aborts superseded requests, and ignores stale responses", async () => {
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async () => Response.json({}),
    };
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

    // Resolving the superseded first call with an empty list must not wipe the newer state.
    await act(async () => {
      clientState.releaseFirst?.({ kind: "ready", cards: [] });
    });
    expect(container.textContent).toContain("Second turn visual");

    await act(async () => {
      root.unmount();
    });
  });

  it("resyncs InlineChoiceQuickReply selections when expectedSequence advances for the same blockId", async () => {
    const { InlineChoiceQuickReply } = await import("./InlineChoiceQuickReply");
    const blockId = "00000000-0000-4000-8000-000000000810";
    const block = {
      kind: "choice" as const,
      blockId,
      prompt: "Pick target",
      questions: [
        {
          id: "q1",
          prompt: "Target?",
          selection: "single" as const,
          options: [
            { id: "ios", label: "iOS" },
            { id: "android", label: "Android" },
          ],
        },
      ],
    };
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async () => Response.json({}),
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    const renderChoice = async (selectedId: string, noteText: string, expectedSequence: number) => {
      await act(async () => {
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(InlineChoiceQuickReply, {
              transport,
              canvasId: CANVAS_ID,
              block: block as never,
              existingAnswers: [
                {
                  blockId: blockId as never,
                  questionId: "q1",
                  questionFingerprint: "fp",
                  selectedOptionIds: [selectedId],
                  note: noteText,
                  author: {
                    kind: "local-user" as const,
                    actorId: "00000000-0000-4000-8000-000000000000" as never,
                  },
                  answeredAt: "2026-12-12T10:00:00.000Z" as never,
                },
              ],
              expectedSequence,
              canMutate: true,
              inline: false,
            }),
          }),
        );
      });
    };

    const submit = async () => {
      const saveBtn = container.querySelector<HTMLElement>(
        `[data-testid="mobile-canvas-choice-submit-${blockId}"]`,
      );
      expect(saveBtn).not.toBeNull();
      await act(async () => {
        saveBtn?.click();
      });
    };

    await renderChoice("ios", "First note", 1);
    const noteInput1 = container.querySelector<HTMLInputElement>(
      '[aria-label="Comment (optional)"]',
    );
    expect(noteInput1?.value).toBe("First note");
    await submit();
    expect(clientState.revisedCommands[0]).toMatchObject({
      expectedSequence: 1,
      changes: [{ questionId: "q1", selectedOptionIds: ["ios"], note: "First note" }],
    });

    // Advance sequence with refreshed server answers while retaining the same blockId.
    await renderChoice("android", "Updated note", 2);
    const noteInput2 = container.querySelector<HTMLInputElement>(
      '[aria-label="Comment (optional)"]',
    );
    expect(noteInput2?.value).toBe("Updated note");
    await submit();
    expect(clientState.revisedCommands[1]).toMatchObject({
      expectedSequence: 2,
      changes: [{ questionId: "q1", selectedOptionIds: ["android"], note: "Updated note" }],
    });

    await act(async () => {
      root.unmount();
    });
  });

  it("preserves newer saved choice answers when an older refresh finishes later or an answer read fails", () => {
    const savedAnswer = {
      blockId: "00000000-0000-4000-8000-000000000810" as never,
      questionId: "q1",
      questionFingerprint: "fp",
      selectedOptionIds: ["android"],
      note: "Saved choice",
      author: {
        kind: "local-user" as const,
        actorId: "00000000-0000-4000-8000-000000000000" as never,
      },
      answeredAt: "2026-12-12T10:02:00.000Z" as never,
    };
    const olderAnswer = {
      ...savedAnswer,
      selectedOptionIds: ["ios"],
      note: "Stale choice",
    };
    const version = {
      versionId: VERSION_ID,
      canvasId: CANVAS_ID,
      sequence: 1,
      definition: { blocks: [] },
    } as never;

    const current = [
      {
        canvasId: CANVAS_ID,
        title: "Inline choice",
        version,
        answers: [savedAnswer],
        sequence: 3,
      },
    ];

    // An older refresh (sequence 1) finishing after a local save (sequence 3) must not regress answers.
    const afterStaleRefresh = reconcileLoadedInlineCanvases(current, [
      {
        canvasId: CANVAS_ID,
        title: "Inline choice",
        version,
        answers: [olderAnswer],
        sequence: 1,
        answersLoaded: true,
      },
    ]);
    expect(afterStaleRefresh[0]?.sequence).toBe(3);
    expect(afterStaleRefresh[0]?.answers).toEqual([savedAnswer]);

    // A failed choice-answer read (answersLoaded: false, sequence: 0) must keep sequence 3 and answers.
    const afterFailedAnswerRead = reconcileLoadedInlineCanvases(current, [
      {
        canvasId: CANVAS_ID,
        title: "Inline choice",
        version,
        answers: [],
        sequence: 0,
        answersLoaded: false,
      },
    ]);
    expect(afterFailedAnswerRead[0]?.sequence).toBe(3);
    expect(afterFailedAnswerRead[0]?.answers).toEqual([savedAnswer]);

    // A genuinely newer server sequence (4) replaces the older state.
    const newerAnswer = { ...savedAnswer, note: "Server v4" };
    const afterNewerRefresh = reconcileLoadedInlineCanvases(current, [
      {
        canvasId: CANVAS_ID,
        title: "Inline choice",
        version,
        answers: [newerAnswer],
        sequence: 4,
        answersLoaded: true,
      },
    ]);
    expect(afterNewerRefresh[0]?.sequence).toBe(4);
    expect(afterNewerRefresh[0]?.answers).toEqual([newerAnswer]);
  });
});
