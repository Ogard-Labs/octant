import {
  decodeProviderInstanceId,
  decodeProviderRuntimeEvent,
  decodeProviderSessionId,
  type ProviderRuntimeEvent,
} from "@octant/contracts";
import { SECRET_REDACTION } from "@octant/domain/secret-guard-policy";
import type { ProviderDriver } from "@octant/provider-sdk/driver";
import { Effect, Stream } from "effect";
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
});
