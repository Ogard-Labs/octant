import {
  decodeCanvasBlock,
  decodeCanvasId,
  type CanvasChoiceBlock,
} from "@octant/contracts/canvas";
import type { QuestionnaireResponse } from "@octant/contracts";
import {
  decodeCanvasChoiceAnswersOutcome,
  type CanvasChoiceAnswersOutcome,
} from "@octant/contracts/canvas-choice-answer";
import { canvasChoiceQuestionFingerprint } from "@octant/domain";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { canvasChoiceMessage } from "../canvasChoiceMessage";
import { CANVAS_CHOICE_DEFAULT_READ_ONLY_REASON, ChoiceBlock } from "./ChoiceBlock";
import { canvasChoiceKeeper } from "./choiceKeeper";
import { canvasChoiceKeepOffers, type CanvasChoiceKeepOffer } from "./ChoiceKeepOffers";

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
        'My answer to "Which rollout should we take?" in the artifact "Rollout plan" (canvasId canvas-1, choice block "pick-rollout"):',
        "- Rollout: Staged",
        "- Anything else: written answer: Start with staff.",
      ].join("\n"),
    );
  });
});

describe("a choice whose options stand for looks and templates", () => {
  const formId = decodeCanvasId("90000000-0000-4000-8000-0000000000f0");
  const calmId = "90000000-0000-4000-8000-0000000000c1";
  const boldId = "90000000-0000-4000-8000-0000000000b2";
  const calmVersion = "90000000-0000-4000-8000-0000000001c1";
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
  // The same block after the agent points Calm at the Bold specimen.
  const repointed = decodeCanvasBlock({
    ...looks,
    candidates: [{ questionId: "look", optionId: "calm", canvasId: boldId, keep: "look" }],
  }) as CanvasChoiceBlock;
  const [question] = looks.questions;
  if (question === undefined) throw new Error("No question.");
  const current = canvasChoiceQuestionFingerprint(question, looks);
  const calmPins = [
    { optionId: "calm", label: "Calm", canvasId: calmId, versionId: calmVersion, keep: "look" },
    {
      optionId: "calm",
      label: "Calm",
      canvasId: calmId,
      versionId: calmVersion,
      keep: "template",
    },
  ];
  const savedAnswers = (
    answers: ReadonlyArray<{
      readonly blockId?: string;
      readonly optionId: string;
      readonly fingerprint?: string;
      readonly keeps?: ReadonlyArray<unknown>;
    }>,
    sequence = 2,
  ): CanvasChoiceAnswersOutcome =>
    decodeCanvasChoiceAnswersOutcome({
      kind: "ready",
      canvasId: formId,
      sequence,
      answers: answers.map((answer) => ({
        blockId: answer.blockId ?? "pick-look",
        questionId: "look",
        questionFingerprint: answer.fingerprint ?? current,
        selectedOptionIds: [answer.optionId],
        ...(answer.keeps === undefined ? {} : { keeps: answer.keeps }),
        author: { kind: "local-user", actorId: "22222222-2222-4222-8222-222222222222" },
        answeredAt: "2026-12-20T10:00:00.000Z",
      })),
    });
  const calmOffer = (keep: "look" | "template"): CanvasChoiceKeepOffer => ({
    blockId: looks.blockId,
    questionId: "look",
    optionId: "calm",
    keep,
    label: "Calm",
  });

  it("offers what the host pinned on this block's answers, and nothing once an option points elsewhere", () => {
    const outcome = savedAnswers([
      { optionId: "calm", keeps: calmPins },
      { blockId: "other", optionId: "bold", keeps: [calmPins[0]] },
    ]);
    if (outcome.kind !== "ready") throw new Error("Not ready.");
    expect(canvasChoiceKeepOffers(looks, outcome.answers)).toEqual([
      calmOffer("look"),
      calmOffer("template"),
    ]);
    // Pointing Calm at another Canvas changes the question, so the answer is
    // asked again rather than offering what the person chose before.
    expect(canvasChoiceKeepOffers(repointed, outcome.answers)).toEqual([]);
    const unpinned = savedAnswers([{ optionId: "calm" }]);
    if (unpinned.kind !== "ready") throw new Error("Not ready.");
    expect(canvasChoiceKeepOffers(looks, unpinned.answers)).toEqual([]);
  });

  it("records the answer before it sends, offers what was recorded, and keeps only when asked", async () => {
    const user = userEvent.setup();
    const steps: string[] = [];
    const record = vi.fn(async () => {
      steps.push("record");
      return { status: "recorded" as const, offers: [calmOffer("look"), calmOffer("template")] };
    });
    const keep = vi.fn(async (offer: CanvasChoiceKeepOffer) => ({
      status: "kept" as const,
      message: `${offer.label} is in your looks now.`,
    }));
    render(
      <ChoiceBlock
        block={looks}
        runtime={{
          kind: "can-send",
          threadLabel: "the Chat thread",
          onSend: async () => {
            steps.push("send");
            return { status: "sent" };
          },
          keep: { keep, record },
        }}
      />,
    );
    expect(screen.queryByRole("list", { name: "Keep what you chose" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /Calm/ }));
    await user.click(screen.getByRole("button", { name: "Send to the Chat thread" }));
    const offers = await screen.findByRole("list", { name: "Keep what you chose" });
    expect(steps).toEqual(["record", "send"]);
    expect(offers).toHaveTextContent("Calm: a look");
    expect(offers).toHaveTextContent("Calm: a template");
    expect(keep).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Keep this look" }));
    expect(await screen.findByText("Calm is in your looks now.")).toBeInTheDocument();
    expect(keep).toHaveBeenCalledWith(calmOffer("look"));
    expect(screen.queryByRole("button", { name: "Keep this look" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep as a template" })).toBeEnabled();
  });

  it("keeps the recorded answer's option when the agent re-points it after the send", async () => {
    const user = userEvent.setup();
    const keep = vi.fn(async () => ({ status: "kept" as const, message: "Kept." }));
    const runtime = {
      kind: "can-send" as const,
      threadLabel: "the Chat thread",
      onSend: async () => ({ status: "sent" as const }),
      keep: {
        keep,
        record: async () => ({ status: "recorded" as const, offers: [calmOffer("look")] }),
      },
    };
    const { rerender } = render(<ChoiceBlock block={looks} runtime={runtime} />);
    await user.click(screen.getByRole("radio", { name: /Calm/ }));
    await user.click(screen.getByRole("button", { name: "Send to the Chat thread" }));
    await screen.findByRole("list", { name: "Keep what you chose" });
    rerender(<ChoiceBlock block={repointed} runtime={runtime} />);
    await user.click(screen.getByRole("button", { name: "Keep this look" }));
    // The keep names the answer's option; the host keeps what it pinned then.
    expect(keep).toHaveBeenCalledWith(calmOffer("look"));
  });

  it("sends a plain choice without recording it, and a failed record still sends and offers nothing", async () => {
    const user = userEvent.setup();
    const record = vi.fn(async () => {
      throw new Error("The host is away.");
    });
    const onSend = vi.fn(async () => ({ status: "sent" as const }));
    const { unmount } = render(
      <ChoiceBlock
        block={choice}
        runtime={{
          kind: "can-send",
          threadLabel: "the Chat thread",
          onSend,
          keep: { keep: vi.fn(), record },
        }}
      />,
    );
    await user.click(screen.getByRole("radio", { name: /Staged/ }));
    await user.click(screen.getByRole("button", { name: "Send to the Chat thread" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    expect(record).not.toHaveBeenCalled();
    unmount();

    render(
      <ChoiceBlock
        block={looks}
        runtime={{
          kind: "can-send",
          threadLabel: "the Chat thread",
          onSend,
          keep: { keep: vi.fn(), record },
        }}
      />,
    );
    await user.click(screen.getByRole("radio", { name: /Calm/ }));
    await user.click(screen.getByRole("button", { name: "Send to the Chat thread" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(2));
    expect(record).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("list", { name: "Keep what you chose" })).not.toBeInTheDocument();
  });

  it("offers it from the thread's quick reply too, and says why the library refused", async () => {
    const user = userEvent.setup();
    const keep = vi.fn(async () => ({
      status: "refused" as const,
      message: "That look does not pass its checks.",
    }));
    const bold: CanvasChoiceKeepOffer = { ...calmOffer("look"), optionId: "bold", label: "Bold" };
    render(
      <ChoiceBlock
        block={looks}
        placement="thread"
        runtime={{
          kind: "can-send",
          threadLabel: "the Chat thread",
          onSend: async () => ({ status: "sent" }),
          keep: { keep, record: async () => ({ status: "recorded" as const, offers: [bold] }) },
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

  it("sends, and says to choose again, when the options changed before the answer was recorded", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn(async () => ({ status: "sent" as const }));
    const runtime = {
      kind: "can-send" as const,
      threadLabel: "the Chat thread",
      onSend,
      keep: { keep: vi.fn(), record: async () => ({ status: "question-changed" as const }) },
    };
    const note =
      "The options changed before this was sent. Choose again to keep a look or template.";
    const { unmount } = render(<ChoiceBlock block={looks} runtime={runtime} />);
    await user.click(screen.getByRole("radio", { name: /Calm/ }));
    await user.click(screen.getByRole("button", { name: "Send to the Chat thread" }));
    expect(await screen.findByText(note)).toHaveAttribute("role", "status");
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("list", { name: "Keep what you chose" })).not.toBeInTheDocument();
    unmount();

    render(<ChoiceBlock block={looks} placement="thread" runtime={runtime} />);
    await user.click(screen.getByTestId("canvas-choice-option-calm"));
    await user.click(screen.getByTestId("canvas-choice-send"));
    expect(await screen.findByText(note)).toHaveAttribute("role", "status");
    expect(onSend).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("canvas-choice-sent")).toHaveTextContent("Sent to the Chat thread");
    expect(screen.queryByRole("list", { name: "Keep what you chose" })).not.toBeInTheDocument();
  });

  it("offers from the saved answers' pins after a remount, for questions as they read now", async () => {
    const keep = vi.fn(async () => ({ status: "kept" as const, message: "Kept." }));
    const answers = (outcome: CanvasChoiceAnswersOutcome) => ({
      canvasId: formId,
      load: async () => outcome,
    });
    const pinned = savedAnswers([
      { optionId: "calm", keeps: calmPins },
      { blockId: "other", optionId: "bold" },
    ]);
    const first = render(
      <ChoiceBlock
        block={looks}
        runtime={{
          kind: "read-only",
          reason: "Answer from a window on the host.",
          answers: answers(pinned),
          keep: { keep },
        }}
      />,
    );
    expect(await screen.findByRole("list", { name: "Keep what you chose" })).toHaveTextContent(
      "Calm: a look",
    );
    first.unmount();

    // Remounted, the offers come back from the saved answer's pins.
    const user = userEvent.setup();
    const second = render(
      <ChoiceBlock
        block={looks}
        runtime={{
          kind: "read-only",
          reason: "Answer from a window on the host.",
          answers: answers(pinned),
          keep: { keep },
        }}
      />,
    );
    const offers = await screen.findByRole("list", { name: "Keep what you chose" });
    expect(offers).toHaveTextContent("Calm: a look");
    expect(offers).toHaveTextContent("Calm: a template");
    expect(offers).not.toHaveTextContent("Bold");
    await user.click(screen.getByRole("button", { name: "Keep this look" }));
    expect(keep).toHaveBeenCalledWith(calmOffer("look"));
    second.unmount();

    // With Calm now pointing at the Bold specimen, the question reads as
    // changed and nothing is offered.
    render(
      <ChoiceBlock
        block={repointed}
        runtime={{
          kind: "read-only",
          reason: "Answer from a window on the host.",
          answers: answers(pinned),
          keep: { keep },
        }}
      />,
    );
    expect(await screen.findByText(/1 changed since you answered/)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Keep what you chose" })).not.toBeInTheDocument();
  });

  it("keeps by naming the answer, and names what the host kept and what stayed behind", async () => {
    const library = (newestLook: string) => ({
      looks: [
        { designSystem: { name: "Older" }, savedAt: "2026-12-01T10:00:00.000Z" },
        { designSystem: { name: newestLook }, savedAt: "2026-12-20T10:00:00.000Z" },
      ],
      templates: [{ title: "Calm brief", savedAt: "2026-12-20T10:00:00.000Z" }],
    });
    let newestLook = "Calm";
    const change = vi.fn(async (command: { readonly keep?: string }) =>
      command.keep === "look"
        ? { kind: "canvas-library", library: library(newestLook) }
        : { kind: "canvas-library", library: library(newestLook), omitted: [{}, {}] },
    );
    const keeper = canvasChoiceKeeper({ canvasId: formId, change: change as never });
    expect(keeper.record).toBeUndefined();
    expect(await keeper.keep(calmOffer("look"))).toEqual({
      status: "kept",
      message: "Calm is in your looks now.",
    });
    // The request names the answer's option, never a Canvas or a version.
    expect(change).toHaveBeenCalledWith({
      kind: "keep-chosen",
      canvasId: formId,
      blockId: looks.blockId,
      questionId: "look",
      optionId: "calm",
      keep: "look",
    });
    // Whatever the option is called, the message names what was really kept.
    newestLook = "Harbor";
    expect(await keeper.keep(calmOffer("look"))).toEqual({
      status: "kept",
      message: "Harbor is in your looks now.",
    });
    expect(await keeper.keep(calmOffer("template"))).toEqual({
      status: "kept",
      message:
        "Calm brief is in your templates now. 2 pictures, files, or sources stayed with its artifact, each marked by a note.",
    });
    const refused = canvasChoiceKeeper({
      canvasId: formId,
      change: (async () => ({ kind: "canvas-library-refused", message: "No." })) as never,
    });
    expect(await refused.keep(calmOffer("look"))).toEqual({ status: "refused", message: "No." });
  });

  it("records a sent answer as the person's saved answer, once more if another window saved first", async () => {
    const sequences = [3, 4];
    const load = vi.fn(async () =>
      sequences.length > 0
        ? savedAnswers([], sequences.shift())
        : savedAnswers([{ optionId: "calm", keeps: calmPins }], 5),
    );
    const revise = vi
      .fn()
      .mockResolvedValueOnce({ kind: "denied", denialCode: "stale-version", message: "Stale." })
      .mockResolvedValueOnce({ kind: "accepted", canvasId: formId, sequence: 5 });
    const keeper = canvasChoiceKeeper({
      canvasId: formId,
      change: vi.fn() as never,
      load,
      revise,
    });
    const response: QuestionnaireResponse = {
      version: 1,
      answers: [{ questionId: "look", selectedOptionIds: ["calm"] }],
    };
    expect(await keeper.record?.(looks, response)).toEqual({
      status: "recorded",
      offers: [calmOffer("look"), calmOffer("template")],
    });
    expect(revise).toHaveBeenCalledTimes(2);
    expect(revise).toHaveBeenLastCalledWith({
      kind: "canvas-choice-answers-revise",
      canvasId: formId,
      expectedSequence: 4,
      changes: [
        {
          kind: "set",
          blockId: looks.blockId,
          questionId: "look",
          questionFingerprint: current,
          selectedOptionIds: ["calm"],
        },
      ],
    });
    const refusing = canvasChoiceKeeper({
      canvasId: formId,
      change: vi.fn() as never,
      load: async () => savedAnswers([]),
      revise: async () => ({
        kind: "denied",
        denialCode: "question-changed",
        message: "This question changed.",
      }),
    });
    // The question changed after the person read it: nothing was pinned, so
    // they are asked to choose again.
    expect(await refusing.record?.(looks, response)).toEqual({ status: "question-changed" });
    const declining = canvasChoiceKeeper({
      canvasId: formId,
      change: vi.fn() as never,
      load: async () => savedAnswers([]),
      revise: async () => ({
        kind: "denied",
        denialCode: "invalid-answer",
        message: "Choose one option.",
      }),
    });
    // Any other refusal records nothing and offers nothing.
    expect(await declining.record?.(looks, response)).toBeUndefined();
  });
});
