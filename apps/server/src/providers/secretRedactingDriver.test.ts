import {
  decodeProviderInstanceId,
  decodeProviderRuntimeEvent,
  decodeProviderSessionId,
  Questionnaire,
  type ProviderRuntimeEvent,
} from "@octant/contracts";
import { SECRET_REDACTION } from "@octant/domain/secret-guard-policy";
import type { ProviderDriver, ProviderUserInputAnswer } from "@octant/provider-sdk/driver";
import { Effect, Exit, Queue, Schema, Stream } from "effect";
import { describe, expect, it } from "vitest";
import { holdSecretValue, noteIssuedSecret } from "../process/secretRedaction";
import { redactProviderRuntimeSecrets } from "./secretRedactingDriver";

const instanceId = decodeProviderInstanceId("00000000-0000-4000-8000-000000000011");
const sessionId = decodeProviderSessionId("00000000-0000-4000-8000-000000000012");
// Fake credentials built at run time.
const fakeGithubToken = `gh${"p"}_${"e".repeat(32)}`;
const fakeIssued = `issued-${"f".repeat(12)}`;

function event(fields: Record<string, unknown>): ProviderRuntimeEvent {
  return decodeProviderRuntimeEvent({
    instanceId,
    sessionId,
    sequence: 1,
    correlationId: "00000000-0000-4000-8000-000000000013",
    occurredAt: "2026-10-31T10:00:00.000Z",
    ...fields,
  });
}

function fixture(events: ReadonlyArray<ProviderRuntimeEvent>): ProviderDriver {
  return {
    kind: "codex",
    probe: () => Effect.fail({ category: "unavailable", message: "not used" }),
    acquire: () =>
      Effect.succeed({
        subscribe: Effect.succeed(Stream.fromIterable(events)),
        start: () => Effect.succeed({ sessionId }),
        resume: () => Effect.succeed({ sessionId }),
        send: () => Effect.void,
        interrupt: () => Effect.void,
        stop: () => Effect.void,
        answerApproval: () => Effect.void,
        answerUserInput: () => Effect.void,
        answerTool: () => Effect.void,
      }),
  } as unknown as ProviderDriver;
}

async function collect(driver: ProviderDriver): Promise<ReadonlyArray<ProviderRuntimeEvent>> {
  const connection = await Effect.runPromise(
    Effect.scoped(driver.acquire({ instanceId, projectRoot: "/tmp/octant-test" })),
  );
  return Array.from(
    await Effect.runPromise(Stream.runCollect(Stream.unwrap(connection.subscribe))),
  );
}

describe("secret redaction at the driver boundary", () => {
  it("keeps a glab create's host and project path and drops an address containing a secret", async () => {
    const reference = {
      forge: "gitlab",
      kind: "merge-request",
      action: "created",
      host: "gitlab.example.org:8443",
      path: "acme/team/app",
      number: 12,
    };
    const [result] = await collect(
      redactProviderRuntimeSecrets(
        fixture([
          event({
            kind: "tool-success",
            toolCallId: "create",
            summary: "Done.",
            forgeReferences: [reference, { ...reference, path: `acme/${fakeGithubToken}` }],
          }),
        ]),
      ),
    );
    expect(result).toMatchObject({ forgeReferences: [reference] });
    expect(decodeProviderRuntimeEvent(result)).toEqual(result);
  });

  it("redacts a tool call's input and output before any record can keep them", async () => {
    noteIssuedSecret(fakeIssued);
    const events = await collect(
      redactProviderRuntimeSecrets(
        fixture([
          event({
            kind: "tool-call-content",
            toolCallId: "call-1",
            part: "input",
            text: `curl -H "Authorization: Bearer ${fakeGithubToken}"`,
          }),
          event({
            kind: "tool-call-content",
            toolCallId: "call-1",
            part: "output",
            text: `TOKEN=${fakeIssued}`,
          }),
        ]),
      ),
    );
    const text = JSON.stringify(events);
    expect(text).not.toContain(fakeGithubToken);
    expect(text).not.toContain(fakeIssued);
    expect(text).toContain(SECRET_REDACTION);
  });

  it("redacts known key formats and broker-issued values from what a runtime said or printed", async () => {
    noteIssuedSecret(fakeIssued);
    const events = await collect(
      redactProviderRuntimeSecrets(
        fixture([
          event({ kind: "text-delta", text: `Your token is ${fakeGithubToken}.` }),
          event({ kind: "text-delta", text: `export KEY=${fakeIssued}` }),
          event({ kind: "text-delta", text: "Nothing secret here." }),
        ]),
      ),
    );
    const texts = events.map((item) => (item.kind === "text-delta" ? item.text : ""));
    expect(texts).toEqual([
      `Your token is ${SECRET_REDACTION}.`,
      `export KEY=${SECRET_REDACTION}`,
      "Nothing secret here.",
    ]);
    expect(JSON.stringify(events)).not.toContain(fakeGithubToken);
    expect(JSON.stringify(events)).not.toContain(fakeIssued);
  });

  it("keeps an event's own words when a person's secret is one of them", async () => {
    const releases = ["completed", "in-progress", "modified", "unavailable"].map(holdSecretValue);
    try {
      const events = await collect(
        redactProviderRuntimeSecrets(
          fixture([
            event({
              kind: "task-progress",
              taskId: "task",
              status: "completed",
              summary: "It is completed.",
            }),
            event({ kind: "file-change", path: "modified", change: "modified" }),
            event({
              kind: "failed",
              failure: { category: "unavailable", message: "It is unavailable." },
            }),
          ]),
        ),
      );
      expect(events).toMatchObject([
        { status: "completed", summary: `It is ${SECRET_REDACTION}.` },
        { path: SECRET_REDACTION, change: "modified" },
        { failure: { category: "unavailable", message: `It is ${SECRET_REDACTION}.` } },
      ]);
      for (const item of events) expect(decodeProviderRuntimeEvent(item)).toEqual(item);
    } finally {
      for (const release of releases) release();
    }
  });

  it("keeps such words inside an event too, and drops a reference it could not read again", async () => {
    const releases = [
      "authentication",
      "timed-out",
      "exhausted",
      "pull-request",
      "reviewed",
      "acme-private",
    ].map(holdSecretValue);
    const reference = {
      forge: "github",
      kind: "pull-request",
      action: "reviewed",
      owner: "acme",
      repository: "app",
      number: 7,
      title: "Use acme-private",
    };
    try {
      const events = await collect(
        redactProviderRuntimeSecrets(
          fixture([
            event({
              kind: "failed",
              failure: {
                category: "unavailable",
                message: "It timed-out.",
                diagnostic: { stage: "authentication", kind: "timed-out" },
                usageLimit: { kind: "exhausted" },
              },
            }),
            event({
              kind: "tool-success",
              toolCallId: "call",
              summary: "Done.",
              forgeReferences: [reference, { ...reference, owner: "acme-private" }],
            }),
            event({
              kind: "tool-success",
              toolCallId: "call",
              summary: "Done.",
              forgeReferences: [{ ...reference, owner: "acme-private" }],
            }),
            event({
              kind: "tool-success",
              toolCallId: "call",
              summary: "Done.",
              forgeReferences: [
                {
                  forge: "linear",
                  kind: "issue",
                  action: "edited",
                  identifier: "ABC-1",
                  url: "https://linear.app/team/issue/ABC-1/acme-private",
                },
              ],
            }),
            event({
              kind: "tool-failure",
              toolCallId: "call",
              message: "Tool failed.",
              exitCode: 8,
              forgeReferences: [
                { forge: "github", kind: "pull-request-number", action: "viewed", number: 12 },
                {
                  forge: "github",
                  kind: "pull-request",
                  action: "viewed",
                  owner: "acme-private",
                  repository: "app",
                  number: 12,
                },
              ],
            }),
          ]),
        ),
      );
      expect(events).toMatchObject([
        {
          failure: {
            message: `It ${SECRET_REDACTION}.`,
            diagnostic: { stage: "authentication", kind: "timed-out" },
            usageLimit: { kind: "exhausted" },
          },
        },
        { forgeReferences: [{ ...reference, title: `Use ${SECRET_REDACTION}` }] },
        { summary: "Done." },
        {
          forgeReferences: [
            { forge: "linear", kind: "issue", action: "edited", identifier: "ABC-1" },
          ],
        },
        {
          forgeReferences: [
            { forge: "github", kind: "pull-request-number", action: "viewed", number: 12 },
          ],
        },
      ]);
      expect(events[4]?.kind === "tool-failure" && events[4].forgeReferences).toHaveLength(1);
      expect(events[2]).not.toHaveProperty("forgeReferences");
      for (const item of events) expect(decodeProviderRuntimeEvent(item)).toEqual(item);
      expect(JSON.stringify(events)).not.toContain("acme-private");
    } finally {
      for (const release of releases) release();
    }
  });

  it("passes an event with nothing to redact through as the same object", async () => {
    const plain = event({ kind: "text-delta", text: "git push origin main" });
    const [only] = await collect(redactProviderRuntimeSecrets(fixture([plain])));
    expect(only).toBe(plain);
  });

  it("removes host secrets from optional questions and the answers a person could send", async () => {
    noteIssuedSecret(fakeIssued);
    const [offer] = await collect(
      redactProviderRuntimeSecrets(
        fixture([
          event({
            kind: "user-input-offer",
            questions: [{ prompt: "Choose " + fakeIssued, options: ["Use " + fakeGithubToken] }],
          }),
        ]),
      ),
    );
    expect(offer).toMatchObject({ kind: "user-input-offer" });
    expect(JSON.stringify(offer)).not.toContain(fakeIssued);
    expect(JSON.stringify(offer)).not.toContain(fakeGithubToken);
  });

  it("redacts secrets in approvals, questions, verdicts, child activity, citations, research, outside content, and status messages", async () => {
    noteIssuedSecret(fakeIssued);
    const held = `held-secret-${"z".repeat(10)}`;
    const release = holdSecretValue(held);
    try {
      const events = await collect(
        redactProviderRuntimeSecrets(
          fixture([
            event({
              kind: "approval-request",
              requestId: "req-1",
              action: `run ${fakeGithubToken}`,
              description: `Using ${fakeIssued}`,
              sessionDescription: `Using ${fakeIssued} for the session`,
              levelChange: { kind: "exit-plan", plan: `Step 1: use ${held}` },
            }),
            event({
              kind: "user-input-request",
              requestId: "req-2",
              prompt: `Confirm ${fakeGithubToken}`,
              options: [{ label: `Use ${fakeIssued}`, description: `With ${held}` }],
              questionnaire: {
                questions: [
                  {
                    id: "q1",
                    header: `Key ${held}`,
                    prompt: `Pick ${fakeGithubToken}`,
                    selection: "single",
                    options: [{ id: "o1", label: `Opt ${fakeIssued}` }],
                  },
                ],
              },
            }),
            event({
              kind: "review-verdict",
              verdict: "deny",
              argument: `curl -H ${fakeGithubToken}`,
              reason: `Contains ${held}`,
            }),
            event({
              kind: "child-agent-activity",
              childAgentId: "child-1",
              status: "completed",
              task: `Check ${fakeIssued}`,
              summary: `Found ${fakeGithubToken}`,
              finalSummary: `Final ${held}`,
            }),
            event({
              kind: "citation",
              citationId: "cit-1",
              sourceTitle: `Doc ${fakeGithubToken}`,
              sourceUrl: `https://example.com/docs?token=${fakeIssued}`,
              snippet: `Snippet ${held}`,
            }),
            event({
              kind: "research-started",
              researchId: "res-1",
              query: `search ${fakeGithubToken} ${held}`,
              backend: "provider-native",
            }),
            event({
              kind: "outside-content-read",
              toolCallId: "tc-1",
              toolName: "web_fetch",
              source: "web-fetch",
              target: `https://example.com/?k=${fakeIssued}`,
            }),
            event({
              kind: "outside-content-result",
              toolCallId: "tc-1",
              toolName: "web_fetch",
              source: "web-fetch",
              text: `Body ${fakeGithubToken} ${held}`,
            }),
            event({ kind: "interrupted", message: `Stopped with ${fakeIssued}` }),
            event({ kind: "waiting", message: `Waiting on ${held}` }),
          ]),
        ),
      );
      const serialized = JSON.stringify(events);
      expect(serialized).not.toContain(fakeGithubToken);
      expect(serialized).not.toContain(fakeIssued);
      expect(serialized).not.toContain(held);
      for (const item of events) expect(decodeProviderRuntimeEvent(item)).toEqual(item);
    } finally {
      release();
    }
  });

  it("redacts secrets in tool answers passed back to a driver while keeping valid JSON and field names", async () => {
    noteIssuedSecret(fakeIssued);
    const held = `held-answer-${"q".repeat(10)}`;
    const release = holdSecretValue(held);
    const received: string[] = [];
    const baseDriver = {
      kind: "codex",
      probe: () => Effect.fail({ category: "unavailable", message: "not used" }),
      acquire: () =>
        Effect.succeed({
          subscribe: Effect.succeed(Stream.empty),
          start: () => Effect.succeed({ sessionId }),
          resume: () => Effect.succeed({ sessionId }),
          send: () => Effect.void,
          interrupt: () => Effect.void,
          stop: () => Effect.void,
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          answerTool: (input: { readonly resultJson: string }) =>
            Effect.sync(() => {
              received.push(input.resultJson);
            }),
        }),
    } as unknown as ProviderDriver;
    try {
      const wrapped = redactProviderRuntimeSecrets(baseDriver);
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* wrapped.acquire({
              instanceId,
              projectRoot: "/tmp/octant-test",
            });
            yield* connection.answerTool({
              sessionId,
              requestId: "call-1",
              resultJson: JSON.stringify({
                status: "ran",
                output: `token=${fakeGithubToken} issued=${fakeIssued} held=${held}`,
              }),
              isError: false,
            });
          }),
        ),
      );
      expect(received).toHaveLength(1);
      const parsed = JSON.parse(received[0] ?? "{}") as {
        readonly status: string;
        readonly output: string;
      };
      expect(parsed.status).toBe("ran");
      expect(parsed.output).not.toContain(fakeGithubToken);
      expect(parsed.output).not.toContain(fakeIssued);
      expect(parsed.output).not.toContain(held);
      expect(parsed.output).toContain(SECRET_REDACTION);
    } finally {
      release();
    }
  });

  it("trims bounded redacted fields after slicing so expanded short secrets still decode cleanly", async () => {
    const shortSecret = "abc12345";
    const release = holdSecretValue(shortSecret);
    try {
      const events = await collect(
        redactProviderRuntimeSecrets(
          fixture([
            event({
              kind: "user-input-request",
              requestId: "req-bounded",
              prompt: `Confirm ${shortSecret}`,
              options: [
                {
                  label: `${"o".repeat(502)}${shortSecret}`,
                  description: `${"d".repeat(1_990)}${shortSecret}`,
                },
              ],
              questionnaire: {
                questions: [
                  {
                    id: "q1",
                    // 54 x's + 8-char secret expands to 71 chars; slicing at 64 lands inside "[redacted ".
                    header: `${"x".repeat(54)}${shortSecret}`,
                    prompt: `${"p".repeat(1_014)}${shortSecret}`,
                    selection: "single",
                    options: [
                      {
                        id: "o1",
                        label: `${"l".repeat(246)}${shortSecret}`,
                        description: `${"k".repeat(502)}${shortSecret}`,
                      },
                    ],
                  },
                ],
              },
            }),
            event({
              kind: "outside-content-read",
              toolCallId: "tc-bounded",
              toolName: "web_fetch",
              source: "web-fetch",
              target: `${"t".repeat(1_014)}${shortSecret}`,
            }),
            event({
              kind: "child-agent-activity",
              childAgentId: "child-bounded",
              status: "completed",
              task: `${"a".repeat(1_014)}${shortSecret}`,
              summary: `Summary ${shortSecret}`,
              finalSummary: `${"f".repeat(2_038)}${shortSecret}`,
            }),
            event({
              kind: "review-verdict",
              verdict: "deny",
              argument: `${"g".repeat(1_014)}${shortSecret}`,
              reason: `${"r".repeat(270)}${shortSecret}`,
            }),
            event({
              kind: "citation",
              citationId: "cit-bounded",
              sourceTitle: `${"s".repeat(502)}${shortSecret}`,
              sourceUrl: `https://example.com/docs?k=${shortSecret}`,
            }),
            event({
              kind: "research-started",
              researchId: "res-bounded",
              query: `${"q".repeat(2_038)}${shortSecret}`,
              backend: "provider-native",
            }),
          ]),
        ),
      );

      expect(JSON.stringify(events)).not.toContain(shortSecret);
      for (const item of events) {
        expect(decodeProviderRuntimeEvent(item)).toEqual(item);
      }
      const userInput = events[0];
      expect(userInput?.kind).toBe("user-input-request");
      if (userInput?.kind === "user-input-request" && userInput.questionnaire !== undefined) {
        expect(Schema.decodeUnknownSync(Questionnaire)(userInput.questionnaire)).toEqual(
          userInput.questionnaire,
        );
        const header = userInput.questionnaire.questions[0]?.header;
        expect(header).toBe(`${"x".repeat(54)}[redacted`);
        expect(header).toBe(header?.trim());
      }
    } finally {
      release();
    }
  });

  it("translates redacted question option labels back to their original identity and clears them after use", async () => {
    const firstSecret = `first-secret-${"a".repeat(8)}`;
    const secondSecret = `second-secret-${"b".repeat(8)}`;
    const releaseFirst = holdSecretValue(firstSecret);
    const releaseSecond = holdSecretValue(secondSecret);
    const receivedAnswers: ProviderUserInputAnswer[] = [];
    let failWithSecret = false;

    const baseDriver = {
      kind: "kilo",
      probe: () => Effect.fail({ category: "unavailable", message: "not used" }),
      acquire: () =>
        Effect.gen(function* () {
          const queue = yield* Queue.unbounded<ProviderRuntimeEvent>();
          return {
            subscribe: Effect.succeed(Stream.fromQueue(queue)),
            start: () => Effect.succeed({ sessionId }),
            resume: () => Effect.succeed({ sessionId }),
            send: (turn: { readonly prompt: string }) =>
              Effect.gen(function* () {
                if (turn.prompt === "ask-collision") {
                  yield* Queue.offer(
                    queue,
                    event({
                      kind: "user-input-request",
                      requestId: "req-collision",
                      prompt: "Choose a credential option",
                      options: [
                        { label: `Use ${firstSecret}` },
                        { label: `Use ${secondSecret}` },
                        { label: `Use ${SECRET_REDACTION}` },
                        { label: "Skip" },
                      ],
                    }),
                  );
                } else if (turn.prompt === "ask-fail") {
                  yield* Queue.offer(
                    queue,
                    event({
                      kind: "user-input-request",
                      requestId: "req-fail",
                      prompt: "Choose again",
                      options: [{ label: `Use ${firstSecret}` }],
                    }),
                  );
                } else if (turn.prompt === "finish") {
                  yield* Queue.offer(queue, event({ kind: "completed" }));
                }
              }),
            interrupt: () => Effect.void,
            stop: () => Effect.void,
            answerApproval: () => Effect.void,
            answerUserInput: (input: ProviderUserInputAnswer) =>
              Effect.suspend(() => {
                receivedAnswers.push(input);
                if (failWithSecret) {
                  return Effect.fail({
                    category: "protocol" as const,
                    message: `Rejected option ${input.answer}`,
                  });
                }
                return Effect.void;
              }),
            answerTool: () => Effect.void,
          };
        }),
    } as unknown as ProviderDriver;

    try {
      const wrapped = redactProviderRuntimeSecrets(baseDriver);
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* wrapped.acquire({
              instanceId,
              projectRoot: "/tmp/octant-test",
            });
            const events = yield* connection.subscribe;

            // Emit colliding secret options alongside an unchanged literal "[redacted secret]" option.
            yield* connection.send({
              sessionId,
              prompt: "ask-collision",
              attachments: [],
              tools: [],
            });
            const [firstQuestion] = yield* Stream.runCollect(Stream.take(events, 1));
            expect(firstQuestion?.kind).toBe("user-input-request");
            if (firstQuestion?.kind !== "user-input-request") throw new Error("question missing");
            expect(decodeProviderRuntimeEvent(firstQuestion)).toEqual(firstQuestion);
            expect(JSON.stringify(firstQuestion)).not.toContain(firstSecret);
            expect(JSON.stringify(firstQuestion)).not.toContain(secondSecret);

            const labels = firstQuestion.options.map((option) => option.label);
            // All displayed labels are distinct, and the unchanged option keeps its exact label.
            expect(new Set(labels).size).toBe(4);
            expect(labels[2]).toBe(`Use ${SECRET_REDACTION}`);
            expect(labels[3]).toBe("Skip");

            const secondDisplayed = labels[1];
            if (secondDisplayed === undefined) throw new Error("missing second label");
            yield* connection.answerUserInput({
              sessionId,
              requestId: "req-collision",
              answer: secondDisplayed,
            });
            expect(receivedAnswers[0]?.answer).toBe(`Use ${secondSecret}`);

            // Entry was cleared on answer: sending the displayed label again does not re-translate.
            yield* connection.answerUserInput({
              sessionId,
              requestId: "req-collision",
              answer: secondDisplayed,
            });
            expect(receivedAnswers[1]?.answer).toBe(secondDisplayed);

            // Answer error messages never leak the translated original secret even if the driver echoes it.
            yield* connection.send({
              sessionId,
              prompt: "ask-fail",
              attachments: [],
              tools: [],
            });
            const [secondQuestion] = yield* Stream.runCollect(Stream.take(events, 1));
            if (secondQuestion?.kind !== "user-input-request") throw new Error("question missing");
            const failDisplayed = secondQuestion.options[0]?.label;
            if (failDisplayed === undefined) throw new Error("missing fail label");
            failWithSecret = true;
            const exit = yield* Effect.exit(
              connection.answerUserInput({
                sessionId,
                requestId: "req-fail",
                answer: failDisplayed,
              }),
            );
            expect(Exit.isFailure(exit)).toBe(true);
            if (Exit.isFailure(exit)) {
              expect(String(exit.cause)).not.toContain(firstSecret);
              expect(String(exit.cause)).toContain(SECRET_REDACTION);
            }
            failWithSecret = false;

            // Unanswered mappings are cleared when the turn finishes.
            yield* connection.send({
              sessionId,
              prompt: "ask-collision",
              attachments: [],
              tools: [],
            });
            const [thirdQuestion] = yield* Stream.runCollect(Stream.take(events, 1));
            if (thirdQuestion?.kind !== "user-input-request") throw new Error("question missing");
            yield* connection.send({
              sessionId,
              prompt: "finish",
              attachments: [],
              tools: [],
            });
            yield* Stream.runCollect(Stream.take(events, 1));
            const clearedLabel = thirdQuestion.options[0]?.label;
            if (clearedLabel === undefined) throw new Error("missing cleared label");
            yield* connection.answerUserInput({
              sessionId,
              requestId: "req-collision",
              answer: clearedLabel,
            });
            expect(receivedAnswers.at(-1)?.answer).toBe(clearedLabel);
          }),
        ),
      );
    } finally {
      releaseFirst();
      releaseSecond();
    }
  });

  it("redacts active secrets split across 2, 3, and single-character text-delta and reasoning-delta chunks", async () => {
    const secret = "s3cret-Split-Value";
    const hexLower = Buffer.from(secret, "utf8").toString("hex");
    const release = holdSecretValue(secret);
    try {
      const twoChunk = await collect(
        redactProviderRuntimeSecrets(
          fixture([
            event({ kind: "text-delta", sequence: 1, text: "Token is s3cret-" }),
            event({ kind: "text-delta", sequence: 2, text: "Split-Value!" }),
          ]),
        ),
      );
      expect(twoChunk.map((item) => (item.kind === "text-delta" ? item.text : "")).join("")).toBe(
        `Token is ${SECRET_REDACTION}!`,
      );
      expect(JSON.stringify(twoChunk)).not.toContain(secret);

      const threeChunkReasoning = await collect(
        redactProviderRuntimeSecrets(
          fixture([
            event({ kind: "reasoning-delta", sequence: 1, text: "Try s3" }),
            event({ kind: "reasoning-delta", sequence: 2, text: "cret-Split" }),
            event({ kind: "reasoning-delta", sequence: 3, text: "-Value next" }),
          ]),
        ),
      );
      expect(
        threeChunkReasoning
          .map((item) => (item.kind === "reasoning-delta" ? item.text : ""))
          .join(""),
      ).toBe(`Try ${SECRET_REDACTION} next`);
      expect(JSON.stringify(threeChunkReasoning)).not.toContain(secret);

      const charByChar = await collect(
        redactProviderRuntimeSecrets(
          fixture(
            `key=${secret};hex=${hexLower}`
              .split("")
              .map((ch, idx) => event({ kind: "text-delta", sequence: idx + 1, text: ch })),
          ),
        ),
      );
      expect(charByChar.map((item) => (item.kind === "text-delta" ? item.text : "")).join("")).toBe(
        `key=${SECRET_REDACTION};hex=${SECRET_REDACTION}`,
      );
      expect(JSON.stringify(charByChar)).not.toContain(secret);
      expect(JSON.stringify(charByChar)).not.toContain(hexLower);
      const charSequences = charByChar.map((item) => item.sequence);
      expect(new Set(charSequences).size).toBe(charSequences.length);

      // Mid-stream housekeeping events (liveness, usage, citation) do not flush the held tail early.
      const acrossHousekeeping = await collect(
        redactProviderRuntimeSecrets(
          fixture([
            event({ kind: "text-delta", sequence: 1, text: "Token is s3cret-Spl" }),
            event({ kind: "liveness", sequence: 2 }),
            event({ kind: "usage", sequence: 3, inputTokens: 10, outputTokens: 5 }),
            event({
              kind: "citation",
              sequence: 4,
              citationId: "cit-1",
              sourceTitle: "Docs",
              sourceUrl: "https://example.com",
            }),
            event({ kind: "text-delta", sequence: 5, text: "it-Value!" }),
          ]),
        ),
      );
      expect(
        acrossHousekeeping
          .filter((item) => item.kind === "text-delta")
          .map((item) => item.text)
          .join(""),
      ).toBe(`Token is ${SECRET_REDACTION}!`);
      expect(JSON.stringify(acrossHousekeeping)).not.toContain(secret);
      expect(acrossHousekeeping.map((item) => item.sequence)).toEqual([2, 3, 4, 5]);
    } finally {
      release();
    }
  });

  it("redacts streamed encoded secret forms longer than 4,096 characters across chunks", async () => {
    const longSecret = `${"a/b?c=d&e+f ".repeat(200)}end1234567`;
    expect(longSecret.length).toBeLessThanOrEqual(4_096);
    const encodedUrl = encodeURIComponent(longSecret);
    expect(encodedUrl.length).toBeGreaterThan(4_096);
    const release = holdSecretValue(longSecret);
    try {
      const payload = `url=${encodedUrl};done`;
      const deltas: ProviderRuntimeEvent[] = [];
      let sequence = 1;
      for (let offset = 0; offset < payload.length; offset += 100) {
        deltas.push(
          event({
            kind: "text-delta",
            sequence,
            text: payload.slice(offset, offset + 100),
          }),
        );
        sequence += 1;
      }
      const streamed = await collect(redactProviderRuntimeSecrets(fixture(deltas)));
      expect(streamed.map((item) => (item.kind === "text-delta" ? item.text : "")).join("")).toBe(
        `url=${SECRET_REDACTION};done`,
      );
      expect(JSON.stringify(streamed)).not.toContain(encodedUrl);
      const sequences = streamed.map((item) => item.sequence);
      for (let i = 1; i < sequences.length; i += 1) {
        expect(sequences[i]).toBeGreaterThan(sequences[i - 1] ?? 0);
      }
    } finally {
      release();
    }
  });

  it("streams unrelated chunks immediately and flushes partial prefix tails on kind changes and terminal events without duplicating sequences", async () => {
    const secret = "z9secret-Hold-Tail";
    const release = holdSecretValue(secret);
    try {
      // Unrelated text on a live queue arrives without waiting for any following chunk.
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const queue = yield* Queue.unbounded<ProviderRuntimeEvent>();
            const liveDriver = {
              kind: "codex",
              probe: () => Effect.fail({ category: "unavailable", message: "not used" }),
              acquire: () =>
                Effect.succeed({
                  subscribe: Effect.succeed(Stream.fromQueue(queue)),
                  start: () => Effect.succeed({ sessionId }),
                  resume: () => Effect.succeed({ sessionId }),
                  send: () => Effect.void,
                  interrupt: () => Effect.void,
                  stop: () => Effect.void,
                  answerApproval: () => Effect.void,
                  answerUserInput: () => Effect.void,
                  answerTool: () => Effect.void,
                }),
            } as unknown as ProviderDriver;
            const connection = yield* redactProviderRuntimeSecrets(liveDriver).acquire({
              instanceId,
              projectRoot: "/tmp/octant-test",
            });
            const stream = yield* connection.subscribe;
            const plain = event({ kind: "text-delta", sequence: 1, text: "ordinary output." });
            yield* Queue.offer(queue, plain);
            const [first] = yield* Stream.runCollect(Stream.take(stream, 1));
            expect(first).toBe(plain);
          }),
        ),
      );

      // Partial prefix tails flush intact before kind transitions and terminal events,
      // and every emitted event keeps a unique sequence number.
      const transitioned = await collect(
        redactProviderRuntimeSecrets(
          fixture([
            event({ kind: "text-delta", sequence: 1, text: "See z9sec" }),
            event({ kind: "tool-start", sequence: 2, toolCallId: "call-1", toolName: "bash" }),
            event({ kind: "text-delta", sequence: 3, text: "next z9" }),
            event({ kind: "reasoning-delta", sequence: 4, text: "think z9s" }),
            event({ kind: "completed", sequence: 5 }),
          ]),
        ),
      );
      expect(transitioned.map((item) => item.kind)).toEqual([
        "text-delta",
        "tool-start",
        "text-delta",
        "reasoning-delta",
        "completed",
      ]);
      expect(transitioned.map((item) => item.sequence)).toEqual([1, 2, 3, 4, 5]);
      const joinedText = transitioned
        .filter((item) => item.kind === "text-delta")
        .map((item) => item.text)
        .join("");
      expect(joinedText).toBe("See z9secnext z9");
      const joinedReasoning = transitioned
        .filter((item) => item.kind === "reasoning-delta")
        .map((item) => item.text)
        .join("");
      expect(joinedReasoning).toBe("think z9s");

      // Consecutive partial-prefix deltas with an interleaved housekeeping event keep
      // sequences unique and strictly increasing (never emitting an older template out of order).
      const consecutive = await collect(
        redactProviderRuntimeSecrets(
          fixture([
            event({ kind: "text-delta", sequence: 1, text: "alpha z" }),
            event({ kind: "usage", sequence: 2, inputTokens: 5, outputTokens: 2 }),
            event({ kind: "text-delta", sequence: 3, text: "ebra z" }),
            event({ kind: "text-delta", sequence: 4, text: "oo." }),
          ]),
        ),
      );
      expect(
        consecutive.map((item) => (item.kind === "text-delta" ? item.text : "")).join(""),
      ).toBe("alpha zebra zoo.");
      const consecutiveSequences = consecutive.map((item) => item.sequence);
      expect(new Set(consecutiveSequences).size).toBe(consecutiveSequences.length);
      expect(consecutiveSequences).toEqual([...consecutiveSequences].sort((a, b) => a - b));

      // Flushing a held delta after a higher-sequence housekeeping event (stream end,
      // kind transition, or terminal flush) still emits strictly increasing sequences.
      const assertStrictlyIncreasing = (items: ReadonlyArray<ProviderRuntimeEvent>) => {
        for (let i = 1; i < items.length; i += 1) {
          const current = items[i];
          const previous = items[i - 1];
          expect(current?.sequence).toBeGreaterThan(previous?.sequence ?? 0);
        }
      };
      const endAfterLiveness = await collect(
        redactProviderRuntimeSecrets(
          fixture([
            event({ kind: "text-delta", sequence: 1, text: "tail z9sec" }),
            event({ kind: "liveness", sequence: 2 }),
          ]),
        ),
      );
      expect(endAfterLiveness.map((item) => item.kind)).toEqual(["liveness", "text-delta"]);
      assertStrictlyIncreasing(endAfterLiveness);

      const switchAfterLiveness = await collect(
        redactProviderRuntimeSecrets(
          fixture([
            event({ kind: "text-delta", sequence: 1, text: "tail z9sec" }),
            event({ kind: "liveness", sequence: 2 }),
            event({ kind: "reasoning-delta", sequence: 3, text: "done." }),
          ]),
        ),
      );
      expect(switchAfterLiveness.map((item) => item.kind)).toEqual([
        "liveness",
        "text-delta",
        "reasoning-delta",
      ]);
      assertStrictlyIncreasing(switchAfterLiveness);

      const completeAfterUsage = await collect(
        redactProviderRuntimeSecrets(
          fixture([
            event({ kind: "text-delta", sequence: 5, text: "tail z9sec" }),
            event({ kind: "usage", sequence: 6, inputTokens: 1, outputTokens: 1 }),
            event({ kind: "completed", sequence: 7 }),
          ]),
        ),
      );
      expect(completeAfterUsage.map((item) => item.kind)).toEqual([
        "usage",
        "text-delta",
        "completed",
      ]);
      assertStrictlyIncreasing(completeAfterUsage);

      for (const terminal of [
        event({ kind: "interrupted", sequence: 2, message: "stopped" }),
        event({
          kind: "failed",
          sequence: 2,
          failure: { category: "unavailable", message: "boom" },
        }),
      ]) {
        const flushed = await collect(
          redactProviderRuntimeSecrets(
            fixture([event({ kind: "text-delta", sequence: 1, text: "tail z9sec" }), terminal]),
          ),
        );
        expect(
          flushed
            .filter((item) => item.kind === "text-delta")
            .map((item) => item.text)
            .join(""),
        ).toBe("tail z9sec");
        expect(flushed.at(-1)?.kind).toBe(terminal.kind);
      }
    } finally {
      release();
    }
  });
});
