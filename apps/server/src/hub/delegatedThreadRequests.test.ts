import { describe, expect, it } from "vitest";
import {
  decodeEventActor,
  MAX_DELEGATION_PENDING_REQUEST_BYTES,
  type NativeHarnessSessionView,
} from "@octant/contracts";
import { createDelegatedThreadRequests } from "./delegatedThreadRequests";

const THREAD = "11111111-1111-4111-8111-111111111111";
const OWN_QUESTION = "22222222-2222-4222-8222-222222222222";
const HELPER_QUESTION = "33333333-3333-4333-8333-333333333333";
const SECRET_QUESTION = "44444444-4444-4444-8444-444444444444";
const APPROVAL = "55555555-5555-4555-8555-555555555555";
/** The turn the delegation started; a person's own later turn is another. */
const TURN = "99999999-9999-4999-8999-999999999999";
const PERSON_TURN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SENDER = decodeEventActor({
  kind: "peer-agent",
  actorId: "66666666-6666-4666-8666-666666666666",
  memberId: "77777777-7777-4777-8777-777777777777",
  threadId: "88888888-8888-4888-8888-888888888888",
});

/** A delegated thread waiting on the given requests, and the answers its store took. */
function thread(input: {
  readonly questions: ReadonlyArray<{
    readonly id: string;
    readonly askedAt: string;
    readonly secret?: true;
    readonly helper?: true;
    /** Options too many or too long for the wire. */
    readonly oversized?: true;
    /** Journaled as pending, but its live waiter is gone (the member restarted). */
    readonly orphaned?: true;
    readonly questionnaire?: unknown;
  }>;
  readonly approvals?: ReadonlyArray<{ readonly id: string; readonly askedAt: string }>;
  readonly newestTurn?: string;
  readonly mode?: "work" | "code";
}) {
  const answers: Array<{ readonly questionId: string; readonly answer: string }> = [];
  const view = {
    session: { mode: input.mode ?? "work" },
    questions: input.questions.map((question) => ({
      id: question.id,
      prompt: "Which quarter, in /Users/someone/notes?",
      options:
        question.oversized === true
          ? Array.from({ length: 21 }, (_, index) => `Option ${String(index + 1)}`)
          : ["Q1", "Q2"],
      status: "pending",
      askedAt: question.askedAt,
      ...(question.secret === true ? { secret: true } : {}),
      ...(question.helper === true ? { source: { runId: "run" } } : {}),
      ...(question.questionnaire === undefined ? {} : { questionnaire: question.questionnaire }),
    })),
    approvals: (input.approvals ?? []).map((approval) => ({
      id: approval.id,
      summary: "Run a command.",
      status: "pending",
      askedAt: approval.askedAt,
    })),
  } as unknown as NativeHarnessSessionView;
  const requests = createDelegatedThreadRequests({
    approvals: {
      waiting: () =>
        (input.approvals ?? []).map(({ id }) => ({ threadId: THREAD, approvalId: id })),
    },
    questions: {
      waiting: () =>
        input.questions
          .filter((question) => question.orphaned !== true)
          .map(({ id }) => ({ threadId: THREAD, questionId: id })),
      answer: (_threadId, questionId, answer) => {
        answers.push({ questionId, answer });
        return "answered";
      },
    },
    readSession: (threadId) => (threadId === THREAD ? view : undefined),
    newestTurn: (threadId) => (threadId === THREAD ? (input.newestTurn ?? TURN) : undefined),
  });
  return { requests, answers };
}

describe("a delegated thread's requests as its sender sees them", () => {
  it("describes only the thread's own oldest request, with a Work question's paths redacted", () => {
    const { requests } = thread({
      questions: [
        { id: HELPER_QUESTION, askedAt: "2026-12-08T10:00:00.000Z", helper: true },
        { id: OWN_QUESTION, askedAt: "2026-12-08T10:01:00.000Z" },
      ],
    });

    const pending = requests.pending(THREAD, TURN);

    expect(pending).toMatchObject({ kind: "question", requestId: OWN_QUESTION });
    expect(JSON.stringify(pending)).not.toContain("/Users/someone");
  });

  it("carries no words for an approval or a secret question", () => {
    const approval = thread({
      questions: [],
      approvals: [{ id: APPROVAL, askedAt: "2026-12-08T10:00:00.000Z" }],
    });
    const secret = thread({
      questions: [{ id: SECRET_QUESTION, askedAt: "2026-12-08T10:00:00.000Z", secret: true }],
    });

    expect(approval.requests.pending(THREAD, TURN)).toEqual({
      kind: "approval",
      requestId: APPROVAL,
    });
    expect(secret.requests.pending(THREAD, TURN)).toEqual({
      kind: "question",
      requestId: SECRET_QUESTION,
      secret: true,
    });
  });

  it("answers only the thread's own question that is not a secret", () => {
    const { requests, answers } = thread({
      questions: [
        { id: OWN_QUESTION, askedAt: "2026-12-08T10:00:00.000Z" },
        { id: HELPER_QUESTION, askedAt: "2026-12-08T10:00:00.000Z", helper: true },
        { id: SECRET_QUESTION, askedAt: "2026-12-08T10:00:00.000Z", secret: true },
      ],
      approvals: [{ id: APPROVAL, askedAt: "2026-12-08T10:00:00.000Z" }],
    });

    expect(requests.answer(THREAD, TURN, APPROVAL, "yes", SENDER)).toBe("request-not-found");
    expect(requests.answer(THREAD, TURN, HELPER_QUESTION, "Q1", SENDER)).toBe("request-not-found");
    expect(requests.answer(THREAD, TURN, SECRET_QUESTION, "hunter2", SENDER)).toBe(
      "secret-question-forbidden",
    );
    expect(answers).toEqual([]);

    expect(requests.answer(THREAD, TURN, OWN_QUESTION, "Q2", SENDER)).toBe("answered");
    expect(answers).toEqual([{ questionId: OWN_QUESTION, answer: "Q2" }]);
  });

  it("reports and answers nothing once a turn the member's person started is the thread's newest", () => {
    const { requests, answers } = thread({
      questions: [{ id: OWN_QUESTION, askedAt: "2026-12-08T10:00:00.000Z" }],
      newestTurn: PERSON_TURN,
    });

    expect(requests.pending(THREAD, TURN)).toBeUndefined();
    expect(requests.answer(THREAD, TURN, OWN_QUESTION, "Q1", SENDER)).toBe("request-not-found");
    expect(answers).toEqual([]);
  });

  it("refuses an answer to a question whose live waiter is gone", () => {
    const { requests, answers } = thread({
      questions: [{ id: OWN_QUESTION, askedAt: "2026-12-08T10:00:00.000Z", orphaned: true }],
    });

    expect(requests.answer(THREAD, TURN, OWN_QUESTION, "Q1", SENDER)).toBe("request-not-found");
    expect(answers).toEqual([]);
  });

  it("carries a question set as the thread's mode shows it, and says when it cannot", () => {
    const set = (id: string) => ({
      questions: [
        {
          id,
          prompt: "Which quarter?",
          selection: "single",
          options: [
            { id: "q1", label: "Q1" },
            { id: "q2", label: "Q2" },
          ],
        },
      ],
    });
    const asked = (mode: "work" | "code", id: string) =>
      thread({
        mode,
        questions: [
          { id: OWN_QUESTION, askedAt: "2026-12-08T10:00:00.000Z", questionnaire: set(id) },
        ],
      }).requests.pending(THREAD, TURN);

    expect(asked("code", "quarter")).toMatchObject({ questionnaire: set("quarter") });
    expect(asked("work", "quarter")).toMatchObject({ questionnaire: set("quarter") });
    // A Work set whose ids Work cannot show goes without it; only the person answers it.
    const withheld = asked("work", "/Users/someone/notes");
    expect(withheld).toMatchObject({ requestId: OWN_QUESTION, questionSetWithheld: true });
    expect(withheld).not.toHaveProperty("questionnaire");

    // A set the sender was never shown takes no answer from it, however it guessed the ids.
    const guessed = thread({
      mode: "work",
      questions: [
        {
          id: OWN_QUESTION,
          askedAt: "2026-12-08T10:00:00.000Z",
          questionnaire: set("/Users/someone/notes"),
        },
      ],
    });
    const answer = JSON.stringify({
      version: 1,
      answers: [{ questionId: "/Users/someone/notes", selectedOptionIds: ["q1"] }],
    });
    expect(guessed.requests.answer(THREAD, TURN, OWN_QUESTION, answer, SENDER)).toBe(
      "question-set-withheld",
    );
    expect(guessed.answers).toEqual([]);
  });

  it("takes no answer to a question set it sent as withheld because the wire could not carry it", () => {
    // Shown by Code, but not one the wire takes, so it went without its set.
    const unsendable = {
      questions: [{ id: "quarter", prompt: "", selection: "single", options: [] }],
    };
    const { requests, answers } = thread({
      mode: "code",
      questions: [
        { id: OWN_QUESTION, askedAt: "2026-12-08T10:00:00.000Z", questionnaire: unsendable },
      ],
    });
    expect(requests.pending(THREAD, TURN)).toMatchObject({
      requestId: OWN_QUESTION,
      questionSetWithheld: true,
    });

    const answer = JSON.stringify({
      version: 1,
      answers: [{ questionId: "quarter", selectedOptionIds: ["q1"] }],
    });
    expect(requests.answer(THREAD, TURN, OWN_QUESTION, answer, SENDER)).toBe(
      "question-set-withheld",
    );
    expect(answers).toEqual([]);
  });

  it("sends the largest valid question set withheld, within the read route's response bound, and takes no answer to it", () => {
    const wide = (length: number) => "\u8abf".repeat(length);
    const largest = {
      questions: Array.from({ length: 4 }, (_, question) => ({
        id: `q${String(question)}`,
        header: wide(64),
        prompt: wide(1_024),
        selection: "multiple",
        options: Array.from({ length: 20 }, (_, option) => ({
          id: `o${String(option)}`,
          label: wide(256),
          description: wide(512),
        })),
      })),
    };
    // Whole, it would not fit the read route's 131,072-byte response.
    expect(Buffer.byteLength(JSON.stringify(largest))).toBeGreaterThan(131_072);
    const { requests, answers } = thread({
      mode: "code",
      questions: [
        { id: OWN_QUESTION, askedAt: "2026-12-08T10:00:00.000Z", questionnaire: largest },
      ],
    });

    const sent = requests.pending(THREAD, TURN);

    expect(sent).toMatchObject({ requestId: OWN_QUESTION, questionSetWithheld: true });
    expect(Buffer.byteLength(JSON.stringify(sent))).toBeLessThanOrEqual(
      MAX_DELEGATION_PENDING_REQUEST_BYTES,
    );
    const answer = JSON.stringify({
      version: 1,
      answers: [{ questionId: "q0", selectedOptionIds: ["o0"] }],
    });
    expect(requests.answer(THREAD, TURN, OWN_QUESTION, answer, SENDER)).toBe(
      "question-set-withheld",
    );
    expect(answers).toEqual([]);
  });

  it("describes the next request when the oldest does not fit the wire", () => {
    const { requests } = thread({
      questions: [
        { id: HELPER_QUESTION, askedAt: "2026-12-08T10:00:00.000Z", oversized: true },
        { id: OWN_QUESTION, askedAt: "2026-12-08T10:01:00.000Z" },
      ],
    });

    expect(requests.pending(THREAD, TURN)).toMatchObject({
      kind: "question",
      requestId: OWN_QUESTION,
    });
  });

  it("says the thread waits on its person, with no words, when no request fits the wire", () => {
    const { requests } = thread({
      questions: [{ id: OWN_QUESTION, askedAt: "2026-12-08T10:00:00.000Z", oversized: true }],
    });

    expect(requests.pending(THREAD, TURN)).toBe("undescribed");
  });
});
