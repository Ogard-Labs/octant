import {
  decodeCanvasActor,
  decodeCanvasBlock,
  type CanvasChoiceBlock,
} from "@octant/contracts/canvas";
import type { CanvasChoiceAnswer, CanvasId, QuestionnaireResponse } from "@octant/contracts";
import { canvasChoiceQuestionFingerprint } from "@octant/domain";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { canvasChoiceMessage } from "../canvasChoiceMessage";
import { CANVAS_CHOICE_DEFAULT_READ_ONLY_REASON, ChoiceBlock } from "./ChoiceBlock";
import { canvasChoiceChosenCandidates, canvasChoiceKeeper } from "./ChoiceKeepOffers";

const choice = decodeCanvasBlock({
  blockId: "pick-rollout",
  schemaVersion: 27,
  kind: "choice",
  prompt: "Which rollout should we take?",
  questions: [
    {
      id: "rollout",
      prompt: "Rollout",
      selection: "single",
      options: [
        { id: "staged", label: "Staged", description: "Ten percent a day" },
        { id: "all", label: "All at once" },
      ],
    },
  ],
}) as CanvasChoiceBlock;

describe("ChoiceBlock", () => {
  it("sends the answers to a long decision list whole, past the inline questionnaire's four", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn(async (_block: CanvasChoiceBlock, _response: QuestionnaireResponse) => ({
      status: "sent" as const,
    }));
    const [first] = choice.questions;
    const long = decodeCanvasBlock({
      ...choice,
      questions: Array.from({ length: 24 }, (_, n) => ({
        ...first,
        id: `q${String(n)}`,
        prompt: `Decision ${String(n + 1)}`,
      })),
    }) as CanvasChoiceBlock;
    render(
      <ChoiceBlock
        block={long}
        runtime={{ kind: "can-send", threadLabel: "the Work thread", onSend }}
      />,
    );
    for (const radio of screen.getAllByRole("radio", { name: /Staged/ })) await user.click(radio);
    await user.click(screen.getByRole("button", { name: "Send to the Work thread" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    expect(onSend.mock.calls[0]?.[1].answers).toHaveLength(24);
  });

  it("keeps a choice as a draft until the person sends it, then sends it once", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn(async () => ({ status: "sent" as const }));
    render(
      <ChoiceBlock
        block={choice}
        runtime={{ kind: "can-send", threadLabel: "the Work thread", onSend }}
      />,
    );
    const send = screen.getByRole("button", { name: "Send to the Work thread" });
    expect(send).toBeDisabled();

    await user.click(screen.getByRole("radio", { name: /Staged/ }));
    expect(screen.getByRole("radio", { name: /Staged/ })).toHaveAttribute("aria-checked", "true");
    expect(onSend).not.toHaveBeenCalled();

    await user.click(send);
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    expect(onSend).toHaveBeenCalledWith(choice, {
      version: 1,
      answers: [{ questionId: "rollout", selectedOptionIds: ["staged"] }],
    });
    expect(await screen.findByText(/Answers sent/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Send to/ })).not.toBeInTheDocument();
  });

  it("keeps the draft and shows the host's reason when the thread refuses the message", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn(async () => ({
      status: "refused" as const,
      message: "The host refused the message: thread unavailable.",
    }));
    render(
      <ChoiceBlock
        block={choice}
        runtime={{ kind: "can-send", threadLabel: "the Work thread", onSend }}
      />,
    );
    await user.click(screen.getByRole("radio", { name: /All at once/ }));
    await user.click(screen.getByRole("button", { name: "Send to the Work thread" }));
    expect(
      await screen.findByText("The host refused the message: thread unavailable."),
    ).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /All at once/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("reads only, with its reason, where no thread can take the answer", () => {
    const { rerender } = render(<ChoiceBlock block={choice} />);
    expect(screen.getByText("Staged")).toBeInTheDocument();
    expect(screen.getByText(CANVAS_CHOICE_DEFAULT_READ_ONLY_REASON)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();

    rerender(
      <ChoiceBlock
        block={choice}
        runtime={{ kind: "read-only", reason: "This is a shared copy." }}
      />,
    );
    expect(screen.getByText("This is a shared copy.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders a single-question compact inline choice as a quick-reply bar that sends only on explicit Send", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn(async () => ({ status: "sent" as const }));
    const quickChoice = decodeCanvasBlock({
      blockId: "next-step",
      schemaVersion: 27,
      kind: "choice",
      prompt: "Adjust the route?",
      questions: [
        {
          id: "adjust",
          prompt: "Adjust the route?",
          selection: "single",
          options: [
            { id: "tea", label: "Add a tea ceremony", recommended: true },
            { id: "nara", label: "Swap Kinkaku-ji for Nara" },
          ],
        },
      ],
    }) as CanvasChoiceBlock;

    render(
      <ChoiceBlock
        block={quickChoice}
        placement="thread"
        runtime={{ kind: "can-send", threadLabel: "the Chat thread", onSend }}
      />,
    );

    expect(screen.getByTestId("canvas-choice-quick-reply")).toHaveAttribute(
      "data-layout",
      "quick-reply",
    );
    const send = screen.getByTestId("canvas-choice-send");
    expect(send).toBeDisabled();

    // Toggling an option pill updates local draft without sending.
    const teaPill = screen.getByTestId("canvas-choice-option-tea");
    await user.click(teaPill);
    expect(teaPill).toHaveAttribute("aria-pressed", "true");
    expect(onSend).not.toHaveBeenCalled();
    expect(send).toBeEnabled();

    // Switching to Other… reveals the written-answer input and requires non-empty text.
    await user.click(screen.getByTestId("canvas-choice-other"));
    expect(send).toBeDisabled();
    await user.type(screen.getByTestId("canvas-choice-custom-input"), "Add Uji tea house");
    expect(send).toBeEnabled();

    await user.click(send);
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    expect(onSend).toHaveBeenCalledWith(quickChoice, {
      version: 1,
      answers: [{ questionId: "adjust", selectedOptionIds: [], customAnswer: "Add Uji tea house" }],
    });
    expect(await screen.findByTestId("canvas-choice-sent")).toHaveTextContent("Add Uji tea house");
  });

  it("keeps a sectioned decision form read-only if viewed inside a thread placement", () => {
    const onSend = vi.fn(async () => ({ status: "sent" as const }));
    const sectioned = decodeCanvasBlock({
      blockId: "long-form",
      schemaVersion: 29,
      kind: "choice",
      prompt: "Architecture decisions",
      questions: [
        {
          id: "q1",
          prompt: "Storage engine",
          selection: "single",
          options: [{ id: "sqlite", label: "SQLite" }],
        },
      ],
      sections: [{ id: "sec-1", title: "Data", questionIds: ["q1"] }],
    }) as CanvasChoiceBlock;

    render(
      <ChoiceBlock
        block={sectioned}
        placement="thread"
        runtime={{ kind: "can-send", threadLabel: "the Code thread", onSend }}
      />,
    );

    expect(screen.getByText(CANVAS_CHOICE_DEFAULT_READ_ONLY_REASON)).toBeInTheDocument();
    expect(screen.queryByTestId("canvas-choice-send")).not.toBeInTheDocument();
  });
});

describe("canvasChoiceMessage", () => {
  it("names the Canvas and block and lists the chosen labels and a written answer", () => {
    const twoQuestions = {
      ...choice,
      questions: [
        ...choice.questions,
        {
          id: "note",
          prompt: "Anything else",
          selection: "single" as const,
          options: [{ id: "none", label: "No" }],
        },
      ],
    };
    expect(
      canvasChoiceMessage({
        canvasTitle: "Rollout plan",
        canvasId: "canvas-1",
        block: twoQuestions,
        response: {
          version: 1,
          answers: [
            { questionId: "rollout", selectedOptionIds: ["staged"] },
            { questionId: "note", selectedOptionIds: [], customAnswer: "Start with staff." },
          ],
        },
      }),
    ).toBe(
      [
        'My answer to "Which rollout should we take?" in the Canvas "Rollout plan" (canvasId canvas-1, choice block "pick-rollout"):',
        "- Rollout: Staged",
        "- Anything else: written answer: Start with staff.",
      ].join("\n"),
    );
  });
});

describe("a choice whose options stand for looks and templates", () => {
  const calmId = "90000000-0000-4000-8000-0000000000c1";
  const boldId = "90000000-0000-4000-8000-0000000000b2";
  const looks = decodeCanvasBlock({
    blockId: "pick-look",
    schemaVersion: 36,
    kind: "choice",
    prompt: "Which look should the reports wear?",
    questions: [
      {
        id: "look",
        prompt: "Which look?",
        selection: "single",
        options: [
          { id: "calm", label: "Calm" },
          { id: "bold", label: "Bold" },
        ],
      },
    ],
    candidates: [
      { questionId: "look", optionId: "calm", canvasId: calmId, keep: "look" },
      { questionId: "look", optionId: "calm", canvasId: calmId, keep: "template" },
      { questionId: "look", optionId: "bold", canvasId: boldId, keep: "look" },
    ],
  }) as CanvasChoiceBlock;

  it("names only the chosen options, in the block's order", () => {
    expect(
      canvasChoiceChosenCandidates(looks, [{ questionId: "look", selectedOptionIds: ["calm"] }]),
    ).toEqual([
      { candidate: looks.candidates?.[0], label: "Calm" },
      { candidate: looks.candidates?.[1], label: "Calm" },
    ]);
    expect(canvasChoiceChosenCandidates(looks, [])).toEqual([]);
    expect(
      canvasChoiceChosenCandidates({ questions: looks.questions }, [
        { questionId: "look", selectedOptionIds: ["bold"] },
      ]),
    ).toEqual([]);
  });

  it("offers to keep what the person chose once they send it, and keeps it only when they ask", async () => {
    const user = userEvent.setup();
    const keep = vi.fn(async (_candidate: unknown, label: string) => ({
      status: "kept" as const,
      message: `${label} is in your looks now.`,
    }));
    render(
      <ChoiceBlock
        block={looks}
        runtime={{
          kind: "can-send",
          threadLabel: "the Chat thread",
          onSend: async () => ({ status: "sent" }),
          keep,
        }}
      />,
    );
    expect(screen.queryByRole("list", { name: "Keep what you chose" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /Calm/ }));
    await user.click(screen.getByRole("button", { name: "Send to the Chat thread" }));
    const offers = await screen.findByRole("list", { name: "Keep what you chose" });
    expect(offers).toHaveTextContent("Calm: a look");
    expect(offers).toHaveTextContent("Calm: a template");
    expect(offers).not.toHaveTextContent("Bold");
    expect(keep).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Keep this look" }));
    expect(await screen.findByText("Calm is in your looks now.")).toBeInTheDocument();
    expect(keep).toHaveBeenCalledWith(looks.candidates?.[0], "Calm");
    expect(screen.queryByRole("button", { name: "Keep this look" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep as a template" })).toBeEnabled();
  });

  it("keeps the Canvas an option stood for when the person sent it, whatever a revision names later", async () => {
    const user = userEvent.setup();
    const keep = vi.fn(async () => ({ status: "kept" as const, message: "Kept." }));
    const runtime = {
      kind: "can-send" as const,
      threadLabel: "the Chat thread",
      onSend: async () => ({ status: "sent" as const }),
      keep,
    };
    const { rerender } = render(<ChoiceBlock block={looks} runtime={runtime} />);
    await user.click(screen.getByRole("radio", { name: /Calm/ }));
    await user.click(screen.getByRole("button", { name: "Send to the Chat thread" }));
    await screen.findByRole("list", { name: "Keep what you chose" });
    const revised = decodeCanvasBlock({
      ...looks,
      candidates: [{ questionId: "look", optionId: "calm", canvasId: boldId, keep: "look" }],
    }) as CanvasChoiceBlock;
    rerender(<ChoiceBlock block={revised} runtime={runtime} />);
    await user.click(screen.getByRole("button", { name: "Keep this look" }));
    expect(keep).toHaveBeenCalledWith(looks.candidates?.[0], "Calm");
  });

  it("offers it from the thread's quick reply too, and says why the library refused", async () => {
    const user = userEvent.setup();
    const keep = vi.fn(async () => ({
      status: "refused" as const,
      message: "That look does not pass its checks.",
    }));
    render(
      <ChoiceBlock
        block={looks}
        placement="thread"
        runtime={{
          kind: "can-send",
          threadLabel: "the Chat thread",
          onSend: async () => ({ status: "sent" }),
          keep,
        }}
      />,
    );
    await user.click(screen.getByTestId("canvas-choice-option-bold"));
    await user.click(screen.getByTestId("canvas-choice-send"));
    const offers = await screen.findByRole("list", { name: "Keep what you chose" });
    expect(offers).toHaveTextContent("Bold: a look");
    await user.click(screen.getByRole("button", { name: "Keep this look" }));
    expect(await screen.findByText("That look does not pass its checks.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep this look" })).toBeEnabled();
  });

  it("offers to keep from the saved answers, only for this block's questions as they read now", async () => {
    const [question] = looks.questions;
    if (question === undefined) throw new Error("No question.");
    const author = decodeCanvasActor({
      kind: "local-user",
      actorId: "22222222-2222-4222-8222-222222222222",
    });
    const answer = (blockId: string, optionId: string, fingerprint: string) =>
      ({
        blockId,
        questionId: "look",
        questionFingerprint: fingerprint,
        selectedOptionIds: [optionId],
        author,
        answeredAt: "2026-12-20T10:00:00.000Z",
      }) as unknown as CanvasChoiceAnswer;
    const current = canvasChoiceQuestionFingerprint(question);
    const load = async (answers: ReadonlyArray<CanvasChoiceAnswer>) => ({
      kind: "ready" as const,
      canvasId: calmId as unknown as CanvasId,
      sequence: 2 as never,
      answers,
    });
    const keep = vi.fn();
    const { unmount } = render(
      <ChoiceBlock
        block={looks}
        runtime={{
          kind: "read-only",
          reason: "Answer from a window on the host.",
          answers: {
            canvasId: calmId as unknown as CanvasId,
            load: () =>
              load([answer("pick-look", "calm", current), answer("other", "bold", current)]),
          },
          keep,
        }}
      />,
    );
    const offers = await screen.findByRole("list", { name: "Keep what you chose" });
    expect(offers).toHaveTextContent("Calm: a look");
    expect(offers).not.toHaveTextContent("Bold");
    unmount();

    render(
      <ChoiceBlock
        block={looks}
        runtime={{
          kind: "read-only",
          reason: "Answer from a window on the host.",
          answers: {
            canvasId: calmId as unknown as CanvasId,
            load: () => load([answer("pick-look", "calm", "an older question")]),
          },
          keep,
        }}
      />,
    );
    expect(await screen.findByText(/1 changed since you answered/)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Keep what you chose" })).not.toBeInTheDocument();
  });

  it("keeps through the person's library and names what it kept, and what stayed behind", async () => {
    const library = (newestLook: string) => ({
      looks: [
        { designSystem: { name: "Older" }, savedAt: "2026-12-01T10:00:00.000Z" },
        { designSystem: { name: newestLook }, savedAt: "2026-12-20T10:00:00.000Z" },
      ],
      templates: [{ title: "Calm brief", savedAt: "2026-12-20T10:00:00.000Z" }],
    });
    let newestLook = "Calm";
    const change = vi.fn(async (command: { readonly kind: string }) =>
      command.kind === "save-look"
        ? { kind: "canvas-library", library: library(newestLook) }
        : { kind: "canvas-library", library: library(newestLook), omitted: [{}, {}] },
    );
    const keep = canvasChoiceKeeper(change as never);
    const [look, template] = looks.candidates ?? [];
    if (look === undefined || template === undefined) throw new Error("No candidates.");
    expect(await keep(look, "Calm")).toEqual({
      status: "kept",
      message: "Calm is in your looks now.",
    });
    expect(change).toHaveBeenCalledWith({ kind: "save-look", canvasId: calmId });
    // An option that now stands for another Canvas says what was really kept.
    newestLook = "Harbor";
    expect(await keep(look, "Calm")).toEqual({
      status: "kept",
      message: "Harbor is in your looks now.",
    });
    expect(await keep(template, "Calm")).toEqual({
      status: "kept",
      message:
        "Calm brief is in your templates now. 2 pictures, files, or sources stayed with its Canvas, each marked by a note.",
    });
    expect(change).toHaveBeenCalledWith({ kind: "save-template", canvasId: calmId });
    const refused = canvasChoiceKeeper((async () => ({
      kind: "canvas-library-refused",
      message: "No.",
    })) as never);
    expect(await refused(look, "Calm")).toEqual({ status: "refused", message: "No." });
  });
});
