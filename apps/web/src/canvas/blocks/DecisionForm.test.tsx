import { decodeCanvasBlock, type CanvasChoiceBlock } from "@octant/contracts/canvas";
import {
  decodeCanvasActor,
  type CanvasChoiceAnswersReviseCommand,
  type CanvasChoiceAnswersReviseResult,
} from "@octant/contracts";
import {
  EMPTY_CANVAS_CHOICE_ANSWER_STATE,
  canvasChoiceQuestionFingerprint,
  admitCanvasChoiceAnswersRevision,
  applyCanvasChoiceAnswerEvent,
} from "@octant/domain";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CanvasChoiceAnswersChangeRevisionContext } from "../CanvasChoiceAnswersChangeRevision";
import { canvasDecisionFormMessage } from "./../canvasChoiceMessage";
import { ChoiceBlock, type CanvasChoiceAnswersPort, type CanvasChoiceRuntime } from "./ChoiceBlock";

const canvasId = "11111111-1111-4111-8111-111111111111";
const person = decodeCanvasActor({
  kind: "local-user",
  actorId: "22222222-2222-4222-8222-222222222222",
});

const yesNo = (id: string, prompt: string, recommended = true) => ({
  id,
  prompt,
  selection: "single" as const,
  options: [
    { id: "yes", label: "Yes", ...(recommended ? { recommended: true } : {}) },
    { id: "no", label: "No" },
  ],
});
const form = decodeCanvasBlock({
  blockId: "decisions",
  schemaVersion: 29,
  kind: "choice",
  prompt: "Full access decisions",
  questions: [
    yesNo("who", "Who may set it?"),
    yesNo("reach", "How far does it reach?"),
    yesNo("agents", "May an agent hold it?", false),
    { ...yesNo("skip", "Anything else?", false), minSelections: 0 },
  ],
  sections: [
    { id: "access", title: "Access", intro: "Who and how far", questionIds: ["who", "reach"] },
    { id: "agents", title: "Agents", questionIds: ["agents", "skip"] },
  ],
}) as CanvasChoiceBlock;

/** A host that admits answers with the real policy, as the server does. */
function host(
  options: {
    readonly refuse?: string;
    readonly refuseQuestion?: string;
    readonly block?: CanvasChoiceBlock;
  } = {},
) {
  let state = EMPTY_CANVAS_CHOICE_ANSWER_STATE;
  const revise = vi.fn(
    async (command: CanvasChoiceAnswersReviseCommand): Promise<CanvasChoiceAnswersReviseResult> => {
      if (
        options.refuse !== undefined &&
        (options.refuseQuestion === undefined ||
          command.changes.some((change) => change.questionId === options.refuseQuestion))
      ) {
        return { kind: "denied", denialCode: "invalid-answer", message: options.refuse };
      }
      const admitted = admitCanvasChoiceAnswersRevision(
        command,
        { blocks: [options.block ?? form] },
        state,
        person,
        "2026-11-12T10:00:00.000Z" as never,
      );
      if (admitted.kind === "rejected") {
        return { kind: "denied", denialCode: admitted.code, message: admitted.message };
      }
      state = admitted.events.reduce(applyCanvasChoiceAnswerEvent, state);
      return { kind: "accepted", canvasId: command.canvasId, sequence: state.sequence };
    },
  );
  const port = {
    canvasId: canvasId as never,
    load: async () => ({
      kind: "ready" as const,
      canvasId: canvasId as never,
      sequence: state.sequence,
      answers: state.answers,
    }),
    revise,
  };
  return { port, revise };
}

const sendable = (port: CanvasChoiceAnswersPort, onSendForm = vi.fn()): CanvasChoiceRuntime => ({
  kind: "can-send",
  threadLabel: "the Work thread",
  answers: port,
  onSend: vi.fn(),
  onSendForm: onSendForm.mockResolvedValue({ status: "sent" }),
});

describe("decision form", () => {
  it("groups questions under their sections and saves each pick as it is made", async () => {
    const user = userEvent.setup();
    const { port, revise } = host();
    render(<ChoiceBlock block={form} runtime={sendable(port)} />);
    expect(await screen.findByRole("heading", { name: "Access" })).toBeInTheDocument();
    expect(screen.getByText("Who and how far")).toBeInTheDocument();
    expect(screen.getByText("0 of 4 answered")).toBeInTheDocument();

    const who = screen.getByRole("radiogroup", { name: "Who may set it?" });
    await user.click(within(who).getByRole("radio", { name: /No/ }));
    await waitFor(() => expect(screen.getByText("1 of 4 answered")).toBeInTheDocument());
    expect(revise).toHaveBeenCalledTimes(1);
    expect(revise.mock.calls[0]?.[0].changes).toMatchObject([
      { kind: "set", questionId: "who", selectedOptionIds: ["no"] },
    ]);
    expect(
      within(screen.getByRole("radiogroup", { name: "Who may set it?" })).getByRole("radio", {
        name: /No/,
      }),
    ).toHaveAttribute("aria-checked", "true");
  });

  it("accepts every recommendation not yet answered, keeping an answer already given", async () => {
    const user = userEvent.setup();
    const { port, revise } = host();
    render(<ChoiceBlock block={form} runtime={sendable(port)} />);
    await user.click(
      within(await screen.findByRole("radiogroup", { name: "Who may set it?" })).getByRole(
        "radio",
        {
          name: /No/,
        },
      ),
    );
    await waitFor(() => expect(screen.getByText("1 of 4 answered")).toBeInTheDocument());
    await user.click(
      screen.getByRole("button", { name: "Accept every recommendation not yet answered" }),
    );
    await waitFor(() => expect(screen.getByText("2 of 4 answered")).toBeInTheDocument());
    // Only "reach" had a recommendation left to accept; "who" kept the person's own No.
    const batch = revise.mock.calls[1]?.[0].changes;
    expect(batch).toMatchObject([
      { questionId: "reach", selectedOptionIds: ["yes"], acceptedRecommendation: true },
    ]);
    expect(batch).toHaveLength(1);
    expect(await screen.findByText("Accepted the recommendation")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Accept every recommendation not yet answered" }),
    ).not.toBeInTheDocument();
  });

  it("sends the saved answers only once every question that is not optional is answered", async () => {
    const user = userEvent.setup();
    const { port } = host();
    const onSendForm = vi.fn();
    render(<ChoiceBlock block={form} runtime={sendable(port, onSendForm)} />);
    const send = await screen.findByRole("button", { name: "Send to the Work thread" });
    expect(send).toBeDisabled();
    for (const name of ["Who may set it?", "How far does it reach?", "May an agent hold it?"]) {
      await user.click(
        within(screen.getByRole("radiogroup", { name })).getByRole("radio", { name: /Yes/ }),
      );
    }
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() => expect(onSendForm).toHaveBeenCalledTimes(1));
    expect(
      onSendForm.mock.calls[0]?.[1].map((answer: { questionId: string }) => answer.questionId),
    ).toEqual(["who", "reach", "agents"]);
    expect(await screen.findByText(/Answers sent/)).toBeInTheDocument();
  });

  it("holds Send back while an edit is unsaved, then sends what the host now holds", async () => {
    const user = userEvent.setup();
    const { port } = host();
    const onSendForm = vi.fn();
    render(<ChoiceBlock block={form} runtime={sendable(port, onSendForm)} />);
    const send = await screen.findByRole("button", { name: "Send to the Work thread" });
    for (const name of ["Who may set it?", "How far does it reach?", "May an agent hold it?"]) {
      await user.click(
        within(screen.getByRole("radiogroup", { name })).getByRole("radio", { name: /Yes/ }),
      );
    }
    await waitFor(() => expect(send).toBeEnabled());
    // Typing a note is an edit the host does not hold yet: Send waits for it.
    await user.type(screen.getAllByLabelText(/^Note/)[0] as HTMLElement, "Matches a local window");
    expect(send).toBeDisabled();
    expect(screen.getByText(/Waiting for your latest answers to save/)).toBeInTheDocument();
    await waitFor(() => expect(send).toBeEnabled(), { timeout: 3_000 });
    await user.click(send);
    await waitFor(() => expect(onSendForm).toHaveBeenCalledTimes(1));
    expect(onSendForm.mock.calls[0]?.[1][0]).toMatchObject({ note: "Matches a local window" });
  });

  it("keeps what the person typed while an earlier save is still with the host", async () => {
    const user = userEvent.setup();
    const { port } = host();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = {
      ...port,
      revise: async (command: Parameters<typeof port.revise>[0]) => {
        // The first note save waits; the pick before it does not.
        if (command.changes.some((change) => change.kind === "set" && change.note === "one")) {
          await gate;
        }
        return port.revise(command);
      },
    };
    render(<ChoiceBlock block={form} runtime={sendable(slow)} />);
    await user.click(
      within(await screen.findByRole("radiogroup", { name: "Who may set it?" })).getByRole(
        "radio",
        {
          name: /Yes/,
        },
      ),
    );
    await waitFor(() => expect(screen.getByText("1 of 4 answered")).toBeInTheDocument());
    const note = screen.getAllByLabelText(/^Note/)[0] as HTMLTextAreaElement;
    await user.type(note, "one");
    await waitFor(() => expect(screen.getAllByText("Saving…").length).toBeGreaterThan(0), {
      timeout: 3_000,
    });
    // Typing continues while that first save is still with the host.
    await user.type(note, " two");
    release();
    await waitFor(() => expect(screen.queryByText("Saving…")).not.toBeInTheDocument());
    expect(note).toHaveValue("one two");
  });

  it("queues a clear when an option is taken back before its first save settles", async () => {
    const user = userEvent.setup();
    const multi = decodeCanvasBlock({
      blockId: "decisions",
      schemaVersion: 29,
      kind: "choice",
      prompt: "Pick any",
      questions: [
        {
          id: "reach",
          prompt: "How far?",
          selection: "multiple",
          options: [
            { id: "a", label: "A" },
            { id: "b", label: "B" },
          ],
        },
      ],
    }) as CanvasChoiceBlock;
    const { port, revise } = host({ block: multi });
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    const slow = {
      ...port,
      revise: async (command: Parameters<typeof port.revise>[0]) => {
        // The first write waits for the host; the clear behind it does not.
        if (first) {
          first = false;
          await gate;
        }
        return port.revise(command);
      },
    };
    render(<ChoiceBlock block={multi} runtime={sendable(slow)} />);
    const option = await screen.findByRole("checkbox", { name: /^A/ });
    await user.click(option);
    await user.click(option);
    release();
    await waitFor(() => expect(screen.queryByText("Saving…")).not.toBeInTheDocument());
    // The option taken back does not come back as a saved answer.
    expect(screen.getByText("0 of 1 answered")).toBeInTheDocument();
    expect(revise.mock.calls.map((call) => call[0].changes[0]?.kind)).toEqual(["set", "clear"]);
  });

  it("does not hold Send back for a draft on a question the agent has since removed", async () => {
    const user = userEvent.setup();
    const without = decodeCanvasBlock({
      ...form,
      sections: undefined,
      questions: form.questions.filter((question) => question.id !== "who"),
    }) as CanvasChoiceBlock;
    const { port } = host({ refuse: "The thread is archived.", refuseQuestion: "who" });
    const runtime = sendable(port);
    const view = render(<ChoiceBlock block={form} runtime={runtime} />);
    const send = await screen.findByRole("button", { name: "Send to the Work thread" });
    for (const name of ["How far does it reach?", "May an agent hold it?"]) {
      await user.click(
        within(screen.getByRole("radiogroup", { name })).getByRole("radio", { name: /Yes/ }),
      );
    }
    // "Who" is refused, so its draft is kept and Send waits on it.
    await user.click(
      within(screen.getByRole("radiogroup", { name: "Who may set it?" })).getByRole("radio", {
        name: /No/,
      }),
    );
    await screen.findByText("Not saved: The thread is archived.");
    expect(send).toBeDisabled();
    // The agent drops that question: its invisible draft no longer blocks Send.
    view.rerender(<ChoiceBlock block={without} runtime={runtime} />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Send to the Work thread" })).toBeEnabled(),
    );
  });

  it("keeps a note typed before any option is chosen and saves it with the first pick", async () => {
    const user = userEvent.setup();
    const { port, revise } = host();
    render(<ChoiceBlock block={form} runtime={sendable(port)} />);
    const note = (await screen.findAllByLabelText(/^Note/))[0] as HTMLTextAreaElement;
    await user.type(note, "Matches a local window");
    // Past the save wait, with no answer to attach it to, the note is still there.
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(note).toHaveValue("Matches a local window");
    expect(revise).not.toHaveBeenCalled();
    await user.click(
      within(screen.getByRole("radiogroup", { name: "Who may set it?" })).getByRole("radio", {
        name: /Yes/,
      }),
    );
    await waitFor(() => expect(screen.getByText("1 of 4 answered")).toBeInTheDocument());
    expect(revise.mock.calls[0]?.[0].changes[0]).toMatchObject({
      kind: "set",
      questionId: "who",
      note: "Matches a local window",
    });
  });

  it("saves a text edit when the field loses focus, before the wait is over", async () => {
    const user = userEvent.setup();
    const { port, revise } = host();
    render(<ChoiceBlock block={form} runtime={sendable(port)} />);
    await user.click(
      within(await screen.findByRole("radiogroup", { name: "Who may set it?" })).getByRole(
        "radio",
        {
          name: /Yes/,
        },
      ),
    );
    await waitFor(() => expect(revise).toHaveBeenCalledTimes(1));
    await user.type((await screen.findAllByLabelText(/^Note/))[0] as HTMLElement, "Quick note");
    await user.tab();
    // The 600 ms wait has not run out; leaving the field saves it now.
    await waitFor(() => expect(revise).toHaveBeenCalledTimes(2), { timeout: 400 });
    expect(revise.mock.calls[1]?.[0].changes[0]).toMatchObject({ note: "Quick note" });
  });

  it("saves the last text edit when the form closes inside the wait", async () => {
    const user = userEvent.setup();
    const { port, revise } = host();
    const view = render(<ChoiceBlock block={form} runtime={sendable(port)} />);
    await user.click(
      within(await screen.findByRole("radiogroup", { name: "Who may set it?" })).getByRole(
        "radio",
        {
          name: /Yes/,
        },
      ),
    );
    await waitFor(() => expect(revise).toHaveBeenCalledTimes(1));
    await user.type((await screen.findAllByLabelText(/^Note/))[0] as HTMLElement, "Last words");
    view.unmount();
    await waitFor(() => expect(revise).toHaveBeenCalledTimes(2));
    expect(revise.mock.calls[1]?.[0].changes[0]).toMatchObject({ note: "Last words" });
  });

  it("shows the earlier answer read-only when the agent has reworded the question, and counts it as unanswered", async () => {
    const user = userEvent.setup();
    const { port } = host();
    const view = render(<ChoiceBlock block={form} runtime={sendable(port)} />);
    await user.click(
      within(await screen.findByRole("radiogroup", { name: "Who may set it?" })).getByRole(
        "radio",
        {
          name: /Yes/,
        },
      ),
    );
    await waitFor(() => expect(screen.getByText("1 of 4 answered")).toBeInTheDocument());
    await user.type((await screen.findAllByLabelText(/^Note/))[0] as HTMLElement, "Local window");
    await user.tab();
    await waitFor(() => expect(screen.getByText("Saved")).toBeInTheDocument());
    const reworded = decodeCanvasBlock({
      ...form,
      questions: form.questions.map((question) =>
        question.id === "who" ? { ...question, prompt: "Who, now, may set it?" } : question,
      ),
    }) as CanvasChoiceBlock;
    view.rerender(<ChoiceBlock block={reworded} runtime={sendable(port)} />);
    expect(await screen.findByText("Earlier answer: Yes (note: Local window)")).toBeInTheDocument();
    expect(screen.getByText(/changed since you answered it/)).toBeInTheDocument();
    expect(screen.getByText(/0 of 4 answered/)).toBeInTheDocument();
  });

  it("shows an earlier answer in the words the person chose, not the option's new label", async () => {
    const user = userEvent.setup();
    const { port } = host();
    const view = render(<ChoiceBlock block={form} runtime={sendable(port)} />);
    await user.click(
      within(await screen.findByRole("radiogroup", { name: "Who may set it?" })).getByRole(
        "radio",
        {
          name: /Yes/,
        },
      ),
    );
    await waitFor(() => expect(screen.getByText("1 of 4 answered")).toBeInTheDocument());
    // The agent keeps the option id and changes what it says.
    const relabelled = decodeCanvasBlock({
      ...form,
      questions: form.questions.map((question) =>
        question.id === "who"
          ? {
              ...question,
              options: question.options.map((option) =>
                option.id === "yes" ? { ...option, label: "Publish publicly" } : option,
              ),
            }
          : question,
      ),
    }) as CanvasChoiceBlock;
    view.rerender(<ChoiceBlock block={relabelled} runtime={sendable(port)} />);
    expect(await screen.findByText("Earlier answer: Yes")).toBeInTheDocument();
    expect(screen.queryByText(/Earlier answer: Publish publicly/)).not.toBeInTheDocument();
  });

  it("shows saved answers where the window may read them and never write them", async () => {
    const { port } = host();
    const saved = await port.revise({
      kind: "canvas-choice-answers-revise",
      canvasId: port.canvasId,
      expectedSequence: 0,
      changes: [
        {
          kind: "set",
          blockId: form.blockId,
          questionId: "who",
          questionFingerprint: fingerprintOf("who"),
          selectedOptionIds: ["no"],
        },
      ],
    });
    expect(saved.kind).toBe("accepted");
    // A paired browser's port has the read and no write.
    const { revise: _write, ...readOnlyPort } = port;
    render(
      <ChoiceBlock
        block={form}
        runtime={{
          kind: "read-only",
          reason: "Answer from a window on the host.",
          answers: readOnlyPort,
        }}
      />,
    );
    expect(await screen.findByText("1 of 4 answered")).toBeInTheDocument();
    const who = screen.getByRole("radiogroup", { name: "Who may set it?" });
    expect(within(who).getByRole("radio", { name: /No/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByRole("button", { name: /Send to/ })).not.toBeInTheDocument();
  });

  it("draws a question whose id is a name objects inherit", async () => {
    const user = userEvent.setup();
    const odd = decodeCanvasBlock({
      blockId: "decisions",
      schemaVersion: 29,
      kind: "choice",
      prompt: "Odd ids",
      questions: [yesNo("constructor", "Constructor?"), yesNo("toString", "To string?")],
    }) as CanvasChoiceBlock;
    const { port } = host({ block: odd });
    render(<ChoiceBlock block={odd} runtime={sendable(port)} />);
    const group = await screen.findByRole("radiogroup", { name: "Constructor?" });
    await user.click(within(group).getByRole("radio", { name: /Yes/ }));
    await waitFor(() => expect(screen.getByText("1 of 2 answered")).toBeInTheDocument());
  });

  it("does not carry a draft over to a question the agent has since revised", async () => {
    const user = userEvent.setup();
    const { port } = host({ refuse: "The thread is archived.", refuseQuestion: "who" });
    const runtime = sendable(port);
    const view = render(<ChoiceBlock block={form} runtime={runtime} />);
    // The pick is refused, so the form keeps it as a draft.
    await user.click(
      within(await screen.findByRole("radiogroup", { name: "Who may set it?" })).getByRole(
        "radio",
        {
          name: /No/,
        },
      ),
    );
    await screen.findByText("Not saved: The thread is archived.");
    const reworded = decodeCanvasBlock({
      ...form,
      questions: form.questions.map((question) =>
        question.id === "who" ? { ...question, prompt: "Who, now, may set it?" } : question,
      ),
    }) as CanvasChoiceBlock;
    view.rerender(<ChoiceBlock block={reworded} runtime={runtime} />);
    // The revised question starts unanswered: the old pick is not its answer.
    const group = await screen.findByRole("radiogroup", { name: "Who, now, may set it?" });
    for (const radio of within(group).getAllByRole("radio")) {
      expect(radio).toHaveAttribute("aria-checked", "false");
    }
  });

  it("keeps the pick and shows the host's reason when an answer is not saved", async () => {
    const user = userEvent.setup();
    const { port } = host({ refuse: "The thread is archived." });
    render(<ChoiceBlock block={form} runtime={sendable(port)} />);
    await user.click(
      within(await screen.findByRole("radiogroup", { name: "Who may set it?" })).getByRole(
        "radio",
        {
          name: /No/,
        },
      ),
    );
    expect(await screen.findByText("Not saved: The thread is archived.")).toBeInTheDocument();
    expect(screen.getByText("0 of 4 answered")).toBeInTheDocument();
    expect(
      within(screen.getByRole("radiogroup", { name: "Who may set it?" })).getByRole("radio", {
        name: /No/,
      }),
    ).toHaveAttribute("aria-checked", "true");
  });

  it("shows saved answers without controls where the person cannot answer", async () => {
    const { port } = host();
    render(
      <ChoiceBlock
        block={form}
        runtime={{ kind: "read-only", reason: "Answer from a window on the host.", answers: port }}
      />,
    );
    expect(await screen.findByText("Answer from a window on the host.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Send to/ })).not.toBeInTheDocument();
    expect(screen.getByText("0 of 4 answered")).toBeInTheDocument();
    for (const radio of screen.getAllByRole("radio")) expect(radio).toBeDisabled();
  });

  it("reloads an already-mounted form when synced answers or clears arrive from the host", async () => {
    const user = userEvent.setup();
    const onSendForm = vi.fn().mockResolvedValue({ status: "sent" });
    let serverSequence = 0;
    let serverAnswers: ReadonlyArray<
      ReturnType<typeof applyCanvasChoiceAnswerEvent>["answers"][number]
    > = [];
    const port: CanvasChoiceAnswersPort = {
      canvasId: canvasId as never,
      load: async () => ({
        kind: "ready" as const,
        canvasId: canvasId as never,
        sequence: serverSequence,
        answers: serverAnswers,
      }),
      revise: vi.fn(),
    };
    const runtime = sendable(port, onSendForm);
    const { rerender } = render(
      <CanvasChoiceAnswersChangeRevisionContext.Provider value={0}>
        <ChoiceBlock block={form} runtime={runtime} />
      </CanvasChoiceAnswersChangeRevisionContext.Provider>,
    );
    expect(await screen.findByText("0 of 4 answered")).toBeInTheDocument();

    // Synced answers for all required questions arrive on the host while the form stays mounted.
    serverSequence = 3;
    serverAnswers = [
      {
        blockId: form.blockId,
        questionId: "who",
        questionFingerprint: fingerprintOf("who"),
        selectedOptionIds: ["yes"],
        selectedLabels: ["Yes"],
        note: "Synced from Studio Mac",
        author: person,
        answeredAt: "2026-11-12T10:01:00.000Z" as never,
      },
      {
        blockId: form.blockId,
        questionId: "reach",
        questionFingerprint: fingerprintOf("reach"),
        selectedOptionIds: ["no"],
        selectedLabels: ["No"],
        author: person,
        answeredAt: "2026-11-12T10:01:00.000Z" as never,
      },
      {
        blockId: form.blockId,
        questionId: "agents",
        questionFingerprint: fingerprintOf("agents"),
        selectedOptionIds: ["yes"],
        selectedLabels: ["Yes"],
        author: person,
        answeredAt: "2026-11-12T10:01:00.000Z" as never,
      },
    ];
    rerender(
      <CanvasChoiceAnswersChangeRevisionContext.Provider value={1}>
        <ChoiceBlock block={form} runtime={runtime} />
      </CanvasChoiceAnswersChangeRevisionContext.Provider>,
    );

    await waitFor(() => expect(screen.getByText("3 of 4 answered")).toBeInTheDocument());
    const who = screen.getByRole("radiogroup", { name: "Who may set it?" });
    expect(within(who).getByRole("radio", { name: /Yes/ })).toBeChecked();
    expect(screen.getByDisplayValue("Synced from Studio Mac")).toBeInTheDocument();

    // Send submits the freshly reloaded synced answers, not stale cached ones.
    await user.click(screen.getByRole("button", { name: /Send/ }));
    await waitFor(() => expect(onSendForm).toHaveBeenCalledTimes(1));
    expect(onSendForm.mock.calls[0]?.[1]).toEqual(serverAnswers);

    // A synced clear arrives on the host and clears the displayed answer without remounting.
    serverSequence = 4;
    serverAnswers = serverAnswers.filter((entry) => entry.questionId !== "who");
    rerender(
      <CanvasChoiceAnswersChangeRevisionContext.Provider value={2}>
        <ChoiceBlock block={form} runtime={runtime} />
      </CanvasChoiceAnswersChangeRevisionContext.Provider>,
    );

    await waitFor(() => expect(screen.getByText("2 of 4 answered")).toBeInTheDocument());
    expect(within(who).getByRole("radio", { name: /Yes/ })).not.toBeChecked();
  });
});

describe("decision form message", () => {
  const answers = [
    {
      blockId: form.blockId,
      questionId: "who",
      questionFingerprint: "",
      selectedOptionIds: ["yes"],
      acceptedRecommendation: true,
      note: "Matches a local window",
      author: person,
      answeredAt: "2026-11-12T10:00:00.000Z" as never,
    },
  ];

  it("lists answers under their sections with notes and accepted recommendations", () => {
    const message = canvasDecisionFormMessage({
      canvasTitle: "Full access",
      canvasId,
      block: form,
      answers: answers.map((answer) => ({ ...answer, questionFingerprint: fingerprintOf("who") })),
    });
    expect(message).toContain(
      '(canvasId 11111111-1111-4111-8111-111111111111, choice block "decisions"): 1 of 4 answered.',
    );
    expect(message).toContain(
      "Access:\n- Who may set it?: Yes (accepted your recommendation) (note: Matches a local window)",
    );
    expect(message).toContain("- Anything else?: skipped");
  });

  it("leaves a list too long for a message to be read from the Canvas", () => {
    const long = decodeCanvasBlock({
      ...form,
      sections: undefined,
      questions: Array.from({ length: 400 }, (_, n) =>
        yesNo(`q${String(n)}`, `Decision ${"x".repeat(80)} ${String(n)}`),
      ),
    }) as CanvasChoiceBlock;
    expect(
      canvasDecisionFormMessage({ canvasTitle: "Big", canvasId, block: long, answers: [] }),
    ).toMatch(/too long to send here\. Read the answers from the artifact/);
  });
});

function fingerprintOf(questionId: string): string {
  const question = form.questions.find((candidate) => candidate.id === questionId);
  if (question === undefined) throw new Error("fixture");
  return canvasChoiceQuestionFingerprint(question, form);
}
