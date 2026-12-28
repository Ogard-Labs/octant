import {
  decodeCanvasBlock,
  decodeCanvasId,
  decodeCanvasVersionId,
  type CanvasChoiceBlock,
} from "@octant/contracts/canvas";
import { decodeCanvasActor } from "@octant/contracts";
import { decodeCanvasChoiceAnswerEvent } from "@octant/contracts/canvas-choice-answer";
import { describe, expect, it } from "vitest";
import {
  EMPTY_CANVAS_CHOICE_ANSWER_STATE,
  admitCanvasChoiceAnswersRevision,
  applyCanvasChoiceAnswerEvent,
  canvasChoiceAnswerWithoutKeeps,
  canvasChoiceKeepsCarriedOver,
  canvasChoiceFormState,
  canvasChoiceQuestionFingerprint,
  canvasChoiceRecommendedSelection,
  type CanvasChoiceAnswerState,
} from "./canvasChoiceAnswerPolicy";

const canvasId = "11111111-1111-4111-8111-111111111111";
const person = decodeCanvasActor({
  kind: "local-user",
  actorId: "22222222-2222-4222-8222-222222222222",
});
const at = "2026-11-12T10:00:00.000Z" as never;

const block = decodeCanvasBlock({
  blockId: "decisions",
  schemaVersion: 29,
  kind: "choice",
  prompt: "Decisions",
  questions: [
    {
      id: "who",
      prompt: "Who may set it?",
      selection: "single",
      options: [
        { id: "any", label: "Any device", recommended: true },
        { id: "owner", label: "Owner devices" },
      ],
    },
    {
      id: "reach",
      prompt: "How far?",
      selection: "multiple",
      options: [
        { id: "a", label: "A", recommended: true },
        { id: "b", label: "B", recommended: true },
        { id: "c", label: "C" },
      ],
      allowNote: false,
    },
    {
      id: "optional",
      prompt: "Anything else?",
      selection: "single",
      minSelections: 0,
      options: [{ id: "x", label: "X" }],
    },
  ],
}) as CanvasChoiceBlock;
const head = { blocks: [block] };
const [who, reach] = block.questions;
if (who === undefined || reach === undefined) throw new Error("fixture");

const set = (overrides: Record<string, unknown> = {}) => ({
  kind: "set",
  blockId: "decisions",
  questionId: "who",
  questionFingerprint: canvasChoiceQuestionFingerprint(who, block),
  selectedOptionIds: ["any"],
  ...overrides,
});
const revise = (changes: ReadonlyArray<unknown>, expectedSequence = 0) => ({
  kind: "canvas-choice-answers-revise",
  canvasId,
  expectedSequence,
  changes,
});
const admit = (input: unknown, state = EMPTY_CANVAS_CHOICE_ANSWER_STATE) =>
  admitCanvasChoiceAnswersRevision(input, head, state, person, at);

describe("Canvas choice answers", () => {
  it("admits a batch of picks in order as the host's own, replacing an earlier answer", () => {
    const admitted = admit(
      revise([
        set(),
        set({
          questionId: "reach",
          questionFingerprint: canvasChoiceQuestionFingerprint(reach, block),
          selectedOptionIds: ["a", "b"],
          acceptedRecommendation: true,
        }),
      ]),
    );
    if (admitted.kind !== "accepted") throw new Error(admitted.message);
    expect(admitted.events.map((event) => event.event.sequence)).toEqual([1, 2]);
    const state = admitted.events.reduce(
      applyCanvasChoiceAnswerEvent,
      EMPTY_CANVAS_CHOICE_ANSWER_STATE,
    );
    expect(state.sequence).toBe(2);
    expect(state.answers.map((answer) => answer.author)).toEqual([person, person]);
    // The host records the labels the person saw, in the question's order.
    expect(state.answers.map((answer) => answer.selectedLabels)).toEqual([
      ["Any device"],
      ["A", "B"],
    ]);

    const changed = admit(revise([set({ selectedOptionIds: ["owner"] })], 2), state);
    if (changed.kind !== "accepted") throw new Error(changed.message);
    const next = changed.events.reduce(applyCanvasChoiceAnswerEvent, state);
    expect(next.answers.filter((answer) => answer.questionId === "who")).toHaveLength(1);
    expect(next.answers.find((answer) => answer.questionId === "who")?.selectedOptionIds).toEqual([
      "owner",
    ]);
  });

  it("refuses a write against an old sequence, so two windows never both win", () => {
    expect(admit(revise([set()], 3))).toMatchObject({ kind: "rejected", code: "stale-version" });
  });

  it("refuses an answer to a question the agent has since changed", () => {
    expect(admit(revise([set({ questionFingerprint: "old" })]))).toMatchObject({
      kind: "rejected",
      code: "question-changed",
    });
  });

  it("refuses a question that is not in the Canvas, an option it never offered, and a note it withholds", () => {
    expect(admit(revise([set({ questionId: "gone" })]))).toMatchObject({
      code: "unknown-question",
    });
    expect(admit(revise([set({ selectedOptionIds: ["nope"] })]))).toMatchObject({
      code: "invalid-answer",
    });
    expect(
      admit(
        revise([
          set({
            questionId: "reach",
            questionFingerprint: canvasChoiceQuestionFingerprint(reach, block),
            selectedOptionIds: ["a"],
            note: "why",
          }),
        ]),
      ),
    ).toMatchObject({ code: "invalid-answer" });
  });

  it("applies none of a batch when one change is refused", () => {
    expect(
      admit(
        revise([
          set(),
          set({
            questionId: "reach",
            questionFingerprint: canvasChoiceQuestionFingerprint(reach, block),
            selectedOptionIds: ["nope"],
          }),
        ]),
      ),
    ).toMatchObject({ kind: "rejected", code: "invalid-answer" });
  });

  it("refuses a command that changes one question twice, since each change reads the answers before it", () => {
    for (const changes of [
      [set(), set({ selectedOptionIds: ["owner"] })],
      [
        {
          kind: "clear",
          blockId: "decisions",
          questionId: "who",
          questionFingerprint: canvasChoiceQuestionFingerprint(who, block),
        },
        set({ selectedOptionIds: ["owner"] }),
      ],
    ]) {
      expect(admit(revise(changes))).toEqual({
        kind: "rejected",
        code: "malformed-request",
        message: "Artifact answers change names a question more than once.",
      });
    }
  });

  it("clears an answer", () => {
    const first = admit(revise([set()]));
    if (first.kind !== "accepted") throw new Error(first.message);
    const state = first.events.reduce(
      applyCanvasChoiceAnswerEvent,
      EMPTY_CANVAS_CHOICE_ANSWER_STATE,
    );
    const cleared = admit(
      revise(
        [
          {
            kind: "clear",
            blockId: "decisions",
            questionId: "who",
            questionFingerprint: canvasChoiceQuestionFingerprint(who, block),
          },
        ],
        1,
      ),
      state,
    );
    if (cleared.kind !== "accepted") throw new Error(cleared.message);
    expect(cleared.events.reduce(applyCanvasChoiceAnswerEvent, state).answers).toEqual([]);
  });

  it("refuses to clear an answer from a window that still shows the question before it was revised", () => {
    const first = admit(revise([set()]));
    if (first.kind !== "accepted") throw new Error(first.message);
    const state = first.events.reduce(
      applyCanvasChoiceAnswerEvent,
      EMPTY_CANVAS_CHOICE_ANSWER_STATE,
    );
    expect(
      admit(
        revise(
          [{ kind: "clear", blockId: "decisions", questionId: "who", questionFingerprint: "old" }],
          1,
        ),
        state,
      ),
    ).toMatchObject({ kind: "rejected", code: "question-changed" });
  });

  it("recommends only where the recommendation is unambiguous and allowed", () => {
    expect(canvasChoiceRecommendedSelection(who)).toEqual(["any"]);
    expect(canvasChoiceRecommendedSelection(reach)).toEqual(["a", "b"]);
    expect(
      canvasChoiceRecommendedSelection({
        ...who,
        options: who.options.map((option) => ({ ...option, recommended: true })),
      }),
    ).toBeUndefined();
    expect(
      canvasChoiceRecommendedSelection({ ...who, options: [{ id: "a", label: "A" }] }),
    ).toBeUndefined();
  });

  it("counts an answer made against a question that has since changed as stale and unanswered", () => {
    const first = admit(revise([set()]));
    if (first.kind !== "accepted") throw new Error(first.message);
    const state = first.events.reduce(
      applyCanvasChoiceAnswerEvent,
      EMPTY_CANVAS_CHOICE_ANSWER_STATE,
    );
    expect(canvasChoiceFormState(block, state.answers)).toMatchObject({
      answered: 1,
      total: 3,
      canSend: false,
    });
    const revised = {
      ...block,
      questions: [{ ...who, prompt: "Who, now?" }, ...block.questions.slice(1)],
    };
    const form = canvasChoiceFormState(revised, state.answers);
    expect(form.answered).toBe(0);
    expect(form.questions[0]?.stale?.questionId).toBe("who");
    expect(form.questions[2]?.skipped).toBe(true);
  });
});

describe("what a chosen option stands for", () => {
  const calm = decodeCanvasId("90000000-0000-4000-8000-0000000000c1");
  const bold = decodeCanvasId("90000000-0000-4000-8000-0000000000b2");
  const calmVersion = decodeCanvasVersionId("90000000-0000-4000-8000-0000000001c1");
  const looks = decodeCanvasBlock({
    blockId: "pick-look",
    schemaVersion: 36,
    kind: "choice",
    prompt: "Which look?",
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
      { questionId: "look", optionId: "calm", canvasId: calm, keep: "look" },
      { questionId: "look", optionId: "calm", canvasId: calm, keep: "template" },
      { questionId: "look", optionId: "bold", canvasId: bold, keep: "look" },
    ],
  }) as CanvasChoiceBlock;
  const [look] = looks.questions;
  if (look === undefined) throw new Error("fixture");
  const lookFingerprint = canvasChoiceQuestionFingerprint(look, looks);
  // The same block after the agent points Calm at the Bold specimen.
  const repointed = decodeCanvasBlock({
    ...looks,
    candidates: [{ questionId: "look", optionId: "calm", canvasId: bold, keep: "look" }],
  }) as CanvasChoiceBlock;
  const choose = (
    optionId: string,
    pinned: (id: string) => string | undefined,
    state: CanvasChoiceAnswerState = EMPTY_CANVAS_CHOICE_ANSWER_STATE,
  ) =>
    admitCanvasChoiceAnswersRevision(
      revise(
        [
          {
            kind: "set",
            blockId: "pick-look",
            questionId: "look",
            questionFingerprint: lookFingerprint,
            selectedOptionIds: [optionId],
          },
        ],
        state.sequence,
      ),
      { blocks: [looks] },
      state,
      person,
      at,
      (id) => {
        const versionId = pinned(String(id));
        return versionId === undefined ? undefined : decodeCanvasVersionId(versionId);
      },
    );
  const after = (
    admission: ReturnType<typeof admitCanvasChoiceAnswersRevision>,
    state: CanvasChoiceAnswerState = EMPTY_CANVAS_CHOICE_ANSWER_STATE,
  ) => {
    if (admission.kind !== "accepted") throw new Error(admission.message);
    return admission.events.reduce(applyCanvasChoiceAnswerEvent, state);
  };

  it("pins each chosen option's Canvas at the version it stands at as the answer is admitted", () => {
    const admitted = choose("calm", (id) => (id === String(calm) ? calmVersion : undefined));
    if (admitted.kind !== "accepted") throw new Error(admitted.message);
    const [event] = admitted.events;
    if (event?.kind !== "set") throw new Error("Not a set.");
    expect(event.event.answer.keeps).toEqual([
      { optionId: "calm", label: "Calm", canvasId: calm, versionId: calmVersion, keep: "look" },
      { optionId: "calm", label: "Calm", canvasId: calm, versionId: calmVersion, keep: "template" },
    ]);
  });

  it("pins nothing for an option whose Canvas has no version to pin, or with no lookup at all", () => {
    const admitted = choose("bold", () => undefined);
    if (admitted.kind !== "accepted") throw new Error(admitted.message);
    expect(
      admitted.events[0]?.kind === "set" && admitted.events[0].event.answer,
    ).not.toHaveProperty("keeps");
    const unpinned = admitCanvasChoiceAnswersRevision(
      revise([
        {
          kind: "set",
          blockId: "pick-look",
          questionId: "look",
          questionFingerprint: lookFingerprint,
          selectedOptionIds: ["calm"],
        },
      ]),
      { blocks: [looks] },
      EMPTY_CANVAS_CHOICE_ANSWER_STATE,
      person,
      at,
    );
    expect(unpinned.kind === "accepted" && unpinned.events[0]).not.toHaveProperty(
      "event.answer.keeps",
    );
  });

  it("refuses a request that names its own pin", () => {
    expect(
      admitCanvasChoiceAnswersRevision(
        revise([
          {
            kind: "set",
            blockId: "pick-look",
            questionId: "look",
            questionFingerprint: lookFingerprint,
            selectedOptionIds: ["calm"],
            keeps: [
              {
                optionId: "calm",
                label: "Calm",
                canvasId: bold,
                versionId: calmVersion,
                keep: "look",
              },
            ],
          },
        ]),
        { blocks: [looks] },
        EMPTY_CANVAS_CHOICE_ANSWER_STATE,
        person,
        at,
      ),
    ).toMatchObject({ kind: "rejected", code: "malformed-request" });
  });

  it("keeps the pin when the same choice arrives again, and pins anew only an option chosen anew", () => {
    const reworked = "90000000-0000-4000-8000-0000000002c1";
    const first = after(choose("calm", () => calmVersion));
    // The agent reworks the specimen, then the same answer arrives again: a
    // retried send, or the form saved a second time.
    const again = after(
      choose("calm", () => reworked, first),
      first,
    );
    expect(again.sequence).toBe(2);
    expect(again.answers[0]?.keeps?.map((entry) => String(entry.versionId))).toEqual([
      calmVersion,
      calmVersion,
    ]);
    // Bold, then Calm again: Calm is chosen anew, so it is pinned anew.
    const bolder = after(
      choose("bold", () => reworked, again),
      again,
    );
    const anew = after(
      choose("calm", () => reworked, bolder),
      bolder,
    );
    expect(anew.answers).toHaveLength(1);
    expect(anew.answers[0]?.keeps?.map((entry) => String(entry.versionId))).toEqual([
      reworked,
      reworked,
    ]);
  });

  it("reads a question with the candidates that name it, and every other question as it always read", () => {
    // Fixed values from before candidates: an answer saved to a question no
    // candidate names stays current.
    expect(canvasChoiceQuestionFingerprint(who, {})).toBe("16kdxtjii6d");
    expect(canvasChoiceQuestionFingerprint(who, block)).toBe("16kdxtjii6d");
    expect(canvasChoiceQuestionFingerprint(who, looks)).toBe("16kdxtjii6d");
    expect(canvasChoiceQuestionFingerprint(look, {})).toBe("1hmiz0sx670");
    expect(canvasChoiceQuestionFingerprint(look, { candidates: [] })).toBe("1hmiz0sx670");
    expect(lookFingerprint).not.toBe("1hmiz0sx670");
    expect(canvasChoiceQuestionFingerprint(look, repointed)).not.toBe(lookFingerprint);
    // An agent that only lists the candidates in another order changes nothing.
    expect(
      canvasChoiceQuestionFingerprint(look, {
        candidates: [...(looks.candidates ?? [])].reverse(),
      }),
    ).toBe(lookFingerprint);
  });

  it("carries a pin over only for an option still chosen under the same reading of the question", () => {
    const saved = after(choose("calm", () => calmVersion)).answers[0];
    if (saved === undefined) throw new Error("Not saved.");
    expect(canvasChoiceKeepsCarriedOver(saved, saved)).toEqual(saved.keeps);
    expect(canvasChoiceKeepsCarriedOver(saved, { ...saved, selectedOptionIds: ["bold"] })).toEqual(
      [],
    );
    expect(
      canvasChoiceKeepsCarriedOver(saved, { ...saved, questionFingerprint: "another reading" }),
    ).toEqual([]);
    expect(canvasChoiceKeepsCarriedOver(undefined, saved)).toEqual([]);
  });

  it("refuses an answer drawn before an option was pointed at another Canvas, and reads a saved one as stale", () => {
    const stale = admitCanvasChoiceAnswersRevision(
      revise([
        {
          kind: "set",
          blockId: "pick-look",
          questionId: "look",
          questionFingerprint: lookFingerprint,
          selectedOptionIds: ["calm"],
        },
      ]),
      { blocks: [repointed] },
      EMPTY_CANVAS_CHOICE_ANSWER_STATE,
      person,
      at,
      () => calmVersion,
    );
    expect(stale).toMatchObject({ kind: "rejected", code: "question-changed" });
    const saved = after(choose("calm", () => calmVersion));
    const form = canvasChoiceFormState(repointed, saved.answers);
    expect(form.questions[0]?.answer).toBeUndefined();
    expect(form.questions[0]?.stale?.questionId).toBe("look");
    expect(canvasChoiceFormState(looks, saved.answers).questions[0]?.answer?.questionId).toBe(
      "look",
    );
  });

  it("carries an answer to another computer without what this host pinned", () => {
    const event = decodeCanvasChoiceAnswerEvent({
      kind: "set",
      event: {
        canvasId,
        sequence: 1,
        answer: {
          blockId: "pick-look",
          questionId: "look",
          questionFingerprint: lookFingerprint,
          selectedOptionIds: ["calm"],
          keeps: [
            {
              optionId: "calm",
              label: "Calm",
              canvasId: calm,
              versionId: calmVersion,
              keep: "look",
            },
          ],
          author: person,
          answeredAt: at,
        },
      },
    });
    if (event.kind !== "set") throw new Error("Not a set.");
    const carried = canvasChoiceAnswerWithoutKeeps(event.event.answer);
    expect(carried).not.toHaveProperty("keeps");
    expect(carried).toMatchObject({ questionId: "look", selectedOptionIds: ["calm"] });
  });
});
