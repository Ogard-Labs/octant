import type { ThreadRoute } from "@octant/contracts/thread-route";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EventActor,
  NativeHarnessSessionView,
  decodeHostAnswer,
  decodeNativeHarnessApproval,
  decodeNativeHarnessSlotCandidate,
  decodeNativeHarnessSlotId,
  decodeWindowId,
} from "@octant/contracts";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite } from "../persistence/sqlitePort";
import type { HubGrant } from "@octant/contracts";
import { hubActScopeFromSpokeLink, type HubActScopePort } from "../hub/hubActScope";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { registerNativeHarnessEvents } from "./nativeHarnessEvents";
import { NativeHarnessApprovalStore } from "./nativeHarnessApprovals";
import { NativeHarnessQuestionStore } from "./nativeHarnessQuestions";
import { createNativeHarnessSessionRouteHandler } from "./nativeHarnessSessionRoutes";
import { NativeHarnessSessionStore } from "./nativeHarnessSessionStore";

const threadId = "00000000-0000-4000-8000-000000000020";
const sessionId = "00000000-0000-4000-8000-000000000021";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000611");

function resumeFrom(status: "recovery-required" | "paused-by-user") {
  const lifted = vi.fn();
  const handler = createNativeHarnessSessionRouteHandler({
    windowAuthorityStore: new WindowAuthorityStore(),
    store: {
      read: () => ({ session: { id: sessionId, version: 3, status, mode: "code" } }),
      pause: () => false,
      resume: () => true,
      turnInFlight: () => false,
    } as never,
    followUps: {} as never,
    authorizeThread: () => true,
    settleInterruptedTurns: lifted,
  });
  const request = new Request(`http://127.0.0.1/api/native-harness/sessions/${threadId}/commands`, {
    method: "POST",
    body: JSON.stringify({
      kind: "resume-native-harness-session",
      sessionId,
      expectedVersion: 3,
    }),
  });
  bindPrincipalRouteContext(request, {
    principal: { kind: "local-window" } as never,
    scopeId: windowId,
  });
  return { lifted, response: handler(request) };
}

describe("native harness session routes", () => {
  function continuationFixture(
    options: {
      readonly authorized?: boolean;
      readonly blockers?: () => Promise<ReadonlyArray<string>>;
      readonly continuation?: () => Promise<
        { readonly kind: "queued" } | { readonly kind: "refused"; readonly message: string }
      >;
    } = {},
  ) {
    let status = "recovery-required";
    const resume = vi.fn(() => {
      status = "idle";
      return true;
    });
    const continuation = vi.fn(options.continuation ?? (async () => ({ kind: "queued" as const })));
    const handler = createNativeHarnessSessionRouteHandler({
      windowAuthorityStore: new WindowAuthorityStore(),
      store: {
        read: () => ({ session: { id: sessionId, version: 3, status, mode: "code" } }),
        resume,
        pause: () => false,
        turnInFlight: () => false,
      } as never,
      followUps: {} as never,
      authorizeThread: () => options.authorized ?? true,
      recoveryBlockers: options.blockers ?? (async () => []),
      continueRecovery: continuation,
    });
    const send = () => {
      const request = new Request(
        `http://127.0.0.1/api/native-harness/sessions/${threadId}/commands`,
        {
          method: "POST",
          body: JSON.stringify({
            kind: "resume-native-harness-session",
            sessionId,
            expectedVersion: 3,
            continueInterrupted: true,
          }),
        },
      );
      bindPrincipalRouteContext(request, {
        principal: { kind: "local-window" } as never,
        scopeId: windowId,
      });
      return handler(request);
    };
    return { send, resume, continuation };
  }

  it("queues exactly one continuation before lifting recovery even when two windows resume together", async () => {
    let release: () => void = () => undefined;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fixture = continuationFixture({
      continuation: async () => {
        await waiting;
        return { kind: "queued" };
      },
    });
    const first = fixture.send();
    await vi.waitFor(() => expect(fixture.continuation).toHaveBeenCalledTimes(1));
    expect(fixture.resume).not.toHaveBeenCalled();
    expect((await fixture.send())?.status).toBe(409);
    release();
    expect((await first)?.status).toBe(200);
    expect(fixture.resume).toHaveBeenCalledTimes(1);
    expect((await fixture.send())?.status).toBe(409);
    expect(fixture.continuation).toHaveBeenCalledTimes(1);
  });

  it("keeps recovery actionable when queueing is refused", async () => {
    const fixture = continuationFixture({
      continuation: async () => ({ kind: "refused", message: "Review the existing queue." }),
    });
    const response = await fixture.send();
    expect(response?.status).toBe(409);
    expect(await response?.json()).toMatchObject({
      kind: "native-harness-session-refused",
      message: "Review the existing queue.",
    });
    expect(fixture.resume).not.toHaveBeenCalled();
  });

  it("does not queue or lift recovery without thread authority or a usable checkout", async () => {
    const unauthorized = continuationFixture({ authorized: false });
    expect((await unauthorized.send())?.status).toBe(403);
    expect(unauthorized.continuation).not.toHaveBeenCalled();
    const blocked = continuationFixture({
      blockers: async () => ["Open this thread to confirm its checkout."],
    });
    expect((await blocked.send())?.status).toBe(409);
    expect(blocked.continuation).not.toHaveBeenCalled();
    expect(blocked.resume).not.toHaveBeenCalled();
  });

  it("tells the thread's other records the cut-off turn is settled once a resume clears a restart recovery", async () => {
    const { lifted, response } = resumeFrom("recovery-required");
    expect((await response)?.status).toBe(200);
    expect(lifted).toHaveBeenCalledExactlyOnceWith({ threadId, mode: "code" });
  });

  it("settles nothing elsewhere when a resume only lifts a pause", async () => {
    const { lifted, response } = resumeFrom("paused-by-user");
    expect((await response)?.status).toBe(200);
    expect(lifted).not.toHaveBeenCalled();
  });

  it("tells a person a withdrawn approval was withdrawn, not already decided", async () => {
    const handler = createNativeHarnessSessionRouteHandler({
      windowAuthorityStore: new WindowAuthorityStore(),
      store: { read: () => undefined } as never,
      followUps: {} as never,
      authorizeThread: () => true,
      decideApproval: () => "withdrawn",
    });
    const request = new Request(
      `http://127.0.0.1/api/native-harness/sessions/${threadId}/approvals`,
      {
        method: "POST",
        body: JSON.stringify({
          approvalId: "00000000-0000-4000-8000-000000000031",
          decision: "approve",
        }),
      },
    );
    bindPrincipalRouteContext(request, {
      principal: { kind: "local-window" } as never,
      scopeId: windowId,
    });
    const response = await handler(request);
    expect(response?.status).toBe(409);
    const body = (await response?.json()) as { reason?: string; message?: string };
    expect(body.reason).toBe("withdrawn");
    expect(body.message).toContain("withdrawn");
    expect(body.message).not.toContain("already decided");
  });

  it("refuses an answer to the lead's question from a window that may not open the thread", async () => {
    // The thread's inline question card and the Agents tab both post here; the
    // window's reach is checked on the host, never only by the card.
    const questionId = "00000000-0000-4000-8000-000000000022";
    let mayOpen = false;
    const answerQuestion = vi.fn(() => "answered" as const);
    const handler = createNativeHarnessSessionRouteHandler({
      windowAuthorityStore: new WindowAuthorityStore(),
      store: {
        read: () => ({
          session: { id: sessionId, version: 3, status: "running", mode: "work" },
          questions: [
            {
              id: questionId,
              prompt: "Which quarter?",
              options: [],
              status: "answered",
              answer: "Q3",
              askedAt: "2026-10-06T08:00:00.000Z",
            },
          ],
        }),
      } as never,
      followUps: {} as never,
      authorizeThread: () => mayOpen,
      answerQuestion,
    });
    const answer = () => {
      const request = new Request(
        `http://127.0.0.1/api/native-harness/sessions/${threadId}/questions`,
        { method: "POST", body: JSON.stringify({ questionId, answer: "Q3" }) },
      );
      bindPrincipalRouteContext(request, {
        principal: { kind: "local-window" } as never,
        scopeId: windowId,
      });
      return handler(request);
    };
    expect((await answer())?.status).toBe(403);
    expect(answerQuestion).not.toHaveBeenCalled();
    mayOpen = true;
    expect((await answer())?.status).toBe(200);
    expect(answerQuestion).toHaveBeenCalledExactlyOnceWith({
      threadId,
      questionId,
      answer: "Q3",
      actor: expect.objectContaining({ kind: "local-user" }),
    });
  });
});

describe("one harness session on every surface", () => {
  const directories: string[] = [];
  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  function journaledStore(): NativeHarnessSessionStore {
    return journaledSession().store;
  }

  function journaledSession(): {
    readonly store: NativeHarnessSessionStore;
    readonly journal: Journal;
  } {
    const now = "2026-10-06T12:00:00.000Z";
    const directory = mkdtempSync(join(tmpdir(), "octant-harness-surfaces-"));
    directories.push(directory);
    const connection = openSqlite(join(directory, "events.sqlite3"));
    applyMigrations(connection, MIGRATIONS, () => now);
    let counter = 0;
    const journal = new Journal({
      connection,
      registry: registerNativeHarnessEvents(new EventRegistry()),
      projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
      clock: () => now,
    });
    const store = new NativeHarnessSessionStore({
      journal,
      uuid: () => `cccccccc-cccc-4ccc-8ccc-${(++counter).toString(16).padStart(12, "0")}`,
      actor: Schema.decodeUnknownSync(EventActor)({
        kind: "local-user",
        actorId: "77777777-7777-4777-8777-777777777777",
      }),
      clock: () => now,
    });
    return { store, journal };
  }

  it("accepts only scoped files on written lead answers and replays receipts without their contents", async () => {
    const { store, journal } = journaledSession();
    let next = 0;
    const uuid = () => `dddddddd-dddd-4ddd-8ddd-${(++next).toString(16).padStart(12, "0")}`;
    const clock = () => "2026-10-06T12:00:00.000Z";
    const questions = new NativeHarnessQuestionStore({ sessions: store, uuid, clock });
    const handler = createNativeHarnessSessionRouteHandler({
      windowAuthorityStore: new WindowAuthorityStore(),
      store,
      followUps: {} as never,
      authorizeThread: () => true,
      answerQuestion: ({ threadId, questionId, answer, actor, secret, attachments }) =>
        questions.answer(threadId, questionId, answer, actor, secret, attachments),
    });
    const input = {
      threadId,
      mode: "code" as const,
      lead: decodeNativeHarnessSlotCandidate({
        hostId: "00000000-0000-4000-8000-0000000000aa",
        providerInstanceId: "00000000-0000-4000-8000-000000000001",
        modelId: "frontier-large",
      }),
      prompt: "How should this look?",
      options: [],
      questionnaire: {
        questions: ["layout", "color"].map((id) => ({
          id,
          prompt: id,
          selection: "single" as const,
          options: [{ id: "default", label: "Default" }],
        })),
      },
    };
    let readsImages = true;
    let current = true;
    const asked = questions.ask({
      ...input,
      readsImages: () => readsImages,
      filesCurrent: () => current,
      imageMediaTypes: ["image/png", "image/jpeg"],
    });
    const question = store.read(threadId)?.questions[0];
    expect(question?.attachmentKinds).toEqual(["text", "image"]);
    const sessionRead = async (accept: string) => {
      const request = new Request(`http://127.0.0.1/api/native-harness/sessions/${threadId}`, {
        headers: { accept },
      });
      bindPrincipalRouteContext(request, {
        principal: { kind: "local-window" } as never,
        scopeId: windowId,
      });
      const response = await handler(request);
      return (await response?.text()) ?? "";
    };
    const fileType = "application/vnd.octant.question-files+json";
    expect(await sessionRead("application/json")).not.toContain("attachmentKinds");
    expect(await sessionRead(fileType)).toContain("attachmentKinds");
    expect(await sessionRead(fileType)).toContain("imageMediaTypes");
    expect(await sessionRead("application/json")).not.toContain("imageMediaTypes");
    const questionId = String(question?.id);
    const answer = JSON.stringify({
      version: 1,
      answers: [
        { questionId: "layout", selectedOptionIds: [], customAnswer: "See the sketch" },
        { questionId: "color", selectedOptionIds: ["default"] },
      ],
    });
    const send = async (attachments: unknown[], paired = true) => {
      const request = new Request(
        `http://127.0.0.1/api/native-harness/sessions/${threadId}/questions`,
        { method: "POST", body: JSON.stringify({ questionId, answer, attachments }) },
      );
      bindPrincipalRouteContext(request, {
        principal: {
          kind: "remote-device",
          deviceId: "55000000-0000-4000-8000-0000000000d1",
          ...(paired ? { admittedBy: "host-person" } : {}),
        } as never,
        scopeId: windowId,
      });
      return (await handler(request))?.status;
    };
    const text = "private layout notes";
    const file = {
      threadId,
      requestId: questionId,
      questionId: "layout",
      displayName: "notes.md",
      mediaType: "text/markdown",
      data: Buffer.from(text).toString("base64"),
    };
    const image = {
      ...file,
      displayName: "sketch.png",
      mediaType: "image/png",
      data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    };
    expect(await send([file], false)).toBe(403);
    expect(await send([{ ...file, attachmentId: uuid() }])).toBe(400);
    expect(await send(Array(5).fill(file))).toBe(400);
    for (const invalid of [
      { ...file, threadId: sessionId },
      { ...file, requestId: sessionId },
      { ...file, questionId: "color" },
      { ...file, questionId: "missing" },
      { ...file, displayName: "../notes.md" },
      { ...file, data: "////" },
      { ...file, data: "not base64" },
      { ...file, data: Buffer.alloc(32_769, 65).toString("base64") },
      { ...image, data: file.data },
      {
        ...image,
        displayName: "test.gif",
        mediaType: "image/gif",
        data: "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
      },
      // A damaged IDAT still has all its chunk markers but the runtime omits the picture.
      { ...image, data: image.data.replace("mNk+A8", "mNk+A9") },
    ]) {
      expect(await send([file, invalid])).toBe(409);
    }
    current = false;
    expect(await send([file])).toBe(409);
    current = true;
    readsImages = false;
    expect(await send([image])).toBe(409);
    expect(store.read(threadId)?.questions[0]?.status).toBe("pending");
    readsImages = true;
    expect(await send([file, image])).toBe(200);
    expect(await sessionRead("application/json")).not.toContain("answerAttachments");
    expect(await sessionRead(fileType)).toContain("answerAttachments");
    expect(await send([file])).toBe(409);
    await expect(asked).resolves.toMatchObject({
      status: "answered",
      answer,
      files: {
        texts: [{ attachmentId: expect.any(String), text }],
        images: [{ mimeType: image.mediaType, data: image.data }],
      },
    });
    const replayed = new NativeHarnessSessionStore({
      journal,
      uuid,
      clock,
      actor: Schema.decodeUnknownSync(EventActor)({
        kind: "local-user",
        actorId: "77777777-7777-4777-8777-777777777777",
      }),
    }).read(threadId)?.questions[0];
    expect(replayed?.answerAttachments).toMatchObject([
      { questionId: "layout", displayName: "notes.md", attachmentId: expect.any(String) },
      { questionId: "layout", displayName: "sketch.png", attachmentId: expect.any(String) },
    ]);
    const events = JSON.stringify(
      journal.replay({ afterSequence: 0 as never, limit: 100 } as never),
    );
    for (const value of [text, file.data, image.data]) expect(events).not.toContain(value);

    const plain = questions.ask(input);
    const plainId = String(store.read(threadId)?.questions.at(-1)?.id);
    expect(
      questions.answer(threadId, plainId, answer, undefined, undefined, [
        { ...file, requestId: plainId },
      ]),
    ).toBe("invalid-answer");
    expect(questions.answer(threadId, plainId, answer)).toBe("answered");
    await expect(plain).resolves.toMatchObject({ status: "answered", answer });
  });

  it("journals an approval and a question a paired device settles with the device as actor, and a local window's as the local person", async () => {
    const deviceId = "55000000-0000-4000-8000-0000000000d1";
    const lead = decodeNativeHarnessSlotCandidate({
      hostId: "00000000-0000-4000-8000-0000000000aa",
      providerInstanceId: "00000000-0000-4000-8000-000000000001",
      modelId: "frontier-large",
    });
    const settledBy = async (principal: unknown) => {
      const { store, journal } = journaledSession();
      let counter = 0;
      const uuid = () => `dddddddd-dddd-4ddd-8ddd-${(++counter).toString(16).padStart(12, "0")}`;
      const clock = () => "2026-10-06T12:00:00.000Z";
      const approvals = new NativeHarnessApprovalStore({ sessions: store, uuid, clock });
      const questions = new NativeHarnessQuestionStore({ sessions: store, uuid, clock });
      const handler = createNativeHarnessSessionRouteHandler({
        windowAuthorityStore: new WindowAuthorityStore(),
        store,
        followUps: {} as never,
        authorizeThread: () => true,
        decideApproval: ({ threadId, approvalId, decision, answer }) =>
          approvals.decide(threadId, approvalId, decision, answer),
        answerQuestion: ({ threadId, questionId, answer, actor }) =>
          questions.answer(threadId, questionId, answer, actor),
      });
      const send = (action: string, body: unknown) => {
        const request = new Request(
          `http://127.0.0.1/api/native-harness/sessions/${threadId}/${action}`,
          { method: "POST", body: JSON.stringify(body) },
        );
        bindPrincipalRouteContext(request, { principal: principal as never, scopeId: windowId });
        return handler(request);
      };
      const approved = approvals.ask({
        threadId,
        mode: "work",
        lead,
        toolName: "write",
        summary: "write: summary.md",
        approvalClass: "file-writes",
      });
      const asked = questions.ask({ threadId, mode: "work", lead, prompt: "Which?", options: [] });
      const view = store.read(threadId);
      expect(
        (await send("approvals", { approvalId: view?.approvals?.[0]?.id, decision: "approve" }))
          ?.status,
      ).toBe(200);
      expect(
        (await send("questions", { questionId: view?.questions[0]?.id, answer: "This one" }))
          ?.status,
      ).toBe(200);
      expect(await approved).toBe("approved");
      expect((await asked).status).toBe("answered");
      return journal
        .replay({ afterSequence: 0 as never, limit: 100 } as never)
        .filter((event) => event.eventName.includes("-settled"))
        .map((event) => [event.eventName.split(".").at(-1)?.split("@")[0], event.actor]);
    };

    const device = { kind: "remote-device", actorId: deviceId, deviceId };
    expect(await settledBy({ kind: "remote-device", deviceId, admittedBy: "host-person" })).toEqual(
      [
        ["native-harness-approval-settled", device],
        ["native-harness-question-settled", device],
      ],
    );
    expect(await settledBy({ kind: "local-window" })).toEqual([
      ["native-harness-approval-settled", expect.objectContaining({ kind: "local-user" })],
      ["native-harness-question-settled", expect.objectContaining({ kind: "local-user" })],
    ]);
  });

  it("hands a subagent's secret question's answer back to it from the person alone and never journals it", async () => {
    const { store } = journaledSession();
    const directory = directories.at(-1) ?? "";
    let counter = 0;
    const questions = new NativeHarnessQuestionStore({
      sessions: store,
      uuid: () => `dddddddd-dddd-4ddd-8ddd-${(++counter).toString(16).padStart(12, "0")}`,
      clock: () => "2026-10-06T12:00:00.000Z",
    });
    const handler = createNativeHarnessSessionRouteHandler({
      windowAuthorityStore: new WindowAuthorityStore(),
      store,
      followUps: {} as never,
      authorizeThread: () => true,
      answerQuestion: ({ threadId, questionId, answer, secret, actor }) =>
        questions.answer(threadId, questionId, answer, actor, secret),
    });
    const send = (body: unknown, principal: unknown = { kind: "local-window" }) => {
      const request = new Request(
        `http://127.0.0.1/api/native-harness/sessions/${threadId}/questions`,
        { method: "POST", body: JSON.stringify(body) },
      );
      bindPrincipalRouteContext(request, { principal: principal as never, scopeId: windowId });
      return handler(request);
    };
    const lead = decodeNativeHarnessSlotCandidate({
      hostId: "00000000-0000-4000-8000-0000000000aa",
      providerInstanceId: "00000000-0000-4000-8000-000000000001",
      modelId: "frontier-large",
    });
    const secret = questions.ask({
      threadId,
      mode: "work",
      lead,
      prompt: "Database credential?",
      options: [],
      secret: true,
    });
    const plain = questions.ask({
      threadId,
      mode: "work",
      lead,
      prompt: "Which host?",
      options: [],
    });
    const [secretQuestion, plainQuestion] = store.read(threadId)?.questions ?? [];
    expect(secretQuestion).toMatchObject({ prompt: "Database credential?", secret: true });
    const sentinel = "hunter2-secret-sentinel";

    // Only the person answers it: a device they did not pair is refused, and
    // neither answer stands in for the other.
    expect(
      (
        await send(
          { questionId: secretQuestion?.id, secretAnswer: sentinel },
          { kind: "remote-device", deviceId: "55000000-0000-4000-8000-0000000000d2" },
        )
      )?.status,
    ).toBe(403);
    expect((await send({ questionId: secretQuestion?.id, answer: sentinel }))?.status).toBe(409);
    expect((await send({ questionId: plainQuestion?.id, secretAnswer: sentinel }))?.status).toBe(
      409,
    );
    expect(store.read(threadId)?.questions.map((question) => question.status)).toEqual([
      "pending",
      "pending",
    ]);

    const answered = await send({ questionId: secretQuestion?.id, secretAnswer: sentinel });
    expect(answered?.status).toBe(200);
    expect(await secret).toMatchObject({ status: "answered", answer: sentinel });
    expect(store.read(threadId)?.questions[0]).toMatchObject({ status: "answered", secret: true });
    expect(store.read(threadId)?.questions[0]).not.toHaveProperty("answer");
    expect(JSON.stringify(await answered?.json())).not.toContain(sentinel);
    expect((await send({ questionId: plainQuestion?.id, answer: "db.internal" }))?.status).toBe(
      200,
    );
    expect(await plain).toMatchObject({ answer: "db.internal" });
    expect(JSON.stringify(store.read(threadId))).not.toContain(sentinel);
    for (const file of readdirSync(directory))
      expect(readFileSync(join(directory, file)).includes(sentinel)).toBe(false);
  });

  it("journals a pause, a resume and the steering notes a paired device sends with the device as actor, and a local window's as the local person", async () => {
    const deviceId = "55000000-0000-4000-8000-0000000000d2";
    const controlledBy = async (principal: unknown) => {
      const { store, journal } = journaledSession();
      store.ensure({
        threadId,
        mode: "work",
        leadSlotId: decodeNativeHarnessSlotId("default"),
        lead: decodeNativeHarnessSlotCandidate({
          hostId: "00000000-0000-4000-8000-0000000000aa",
          providerInstanceId: "00000000-0000-4000-8000-000000000001",
          modelId: "frontier-large",
        }),
      });
      store.markRunning(threadId);
      const handler = createNativeHarnessSessionRouteHandler({
        windowAuthorityStore: new WindowAuthorityStore(),
        store,
        followUps: {} as never,
        authorizeThread: () => true,
        steer: ({ threadId, command, actor }) => {
          if (command.kind === "clear") {
            store.clearSteering(threadId, "all", actor);
            return "cleared";
          }
          if (command.kind === "take") return { taken: store.takeSteering(threadId, actor) };
          return store.queueSteering(
            threadId,
            {
              id: command.noteId ?? "55000000-0000-4000-8000-0000000000e0",
              text: command.text,
              status: "queued",
              at: "2026-10-06T12:00:00.000Z" as never,
            },
            actor,
          );
        },
      });
      const send = async (action: string, body: unknown) => {
        const request = new Request(
          `http://127.0.0.1/api/native-harness/sessions/${threadId}/${action}`,
          { method: "POST", body: JSON.stringify(body) },
        );
        bindPrincipalRouteContext(request, { principal: principal as never, scopeId: windowId });
        expect((await handler(request))?.status).toBe(200);
      };
      const command = (kind: string) => {
        const session = store.read(threadId)?.session;
        return send("commands", {
          kind,
          sessionId: session?.id,
          expectedVersion: session?.version,
        });
      };
      await command("pause-native-harness-session");
      await command("resume-native-harness-session");
      await send("steering", {
        kind: "queue",
        text: "Use the smaller fixture.",
        noteId: "55000000-0000-4000-8000-0000000000e1",
      });
      await send("steering", { kind: "take" });
      await send("steering", {
        kind: "queue",
        text: "Skip the migration.",
        noteId: "55000000-0000-4000-8000-0000000000e2",
      });
      await send("steering", { kind: "clear" });
      return journal
        .replay({ afterSequence: 0 as never, limit: 100 } as never)
        .filter((event) => /paused|resumed|steering/.test(event.eventName))
        .map((event) => event.actor);
    };

    const device = { kind: "remote-device", actorId: deviceId, deviceId };
    expect(
      await controlledBy({ kind: "remote-device", deviceId, admittedBy: "host-person" }),
    ).toEqual([device, device, device, device, device, device]);
    const local = await controlledBy({ kind: "local-window" });
    expect(local).toHaveLength(6);
    expect(new Set(local.map((actor) => actor.kind))).toEqual(new Set(["local-user"]));
  });

  it("tells the host that the person wrote only when a steering note of theirs is queued", async () => {
    const store = journaledStore();
    let outcome: "queued" | "full" | "cleared" | "no-session" = "queued";
    const onPersonWrote = vi.fn();
    const handler = createNativeHarnessSessionRouteHandler({
      windowAuthorityStore: new WindowAuthorityStore(),
      store,
      followUps: {} as never,
      authorizeThread: () => true,
      steer: ({ command }) => (command.kind === "take" ? { taken: [] } : outcome),
      onPersonWrote,
    });
    const device = {
      kind: "remote-device",
      deviceId: "55000000-0000-4000-8000-0000000000d2",
      admittedBy: "host-person",
    };
    const steer = async (principal: unknown, body: unknown) => {
      const request = new Request(
        `http://127.0.0.1/api/native-harness/sessions/${threadId}/steering`,
        { method: "POST", body: JSON.stringify(body) },
      );
      bindPrincipalRouteContext(request, { principal: principal as never, scopeId: windowId });
      return (await handler(request))?.status;
    };
    const note = { kind: "queue", text: "Use the smaller fixture." };

    expect(await steer({ kind: "local-window" }, note)).toBe(200);
    expect(await steer(device, note)).toBe(200);
    expect(onPersonWrote.mock.calls).toEqual([[threadId], [threadId]]);

    expect(await steer({ ...device, origin: "octant-agent-access" }, note)).toBe(200);
    expect(await steer({ kind: "local-window" }, { kind: "take" })).toBe(200);
    outcome = "cleared";
    expect(await steer({ kind: "local-window" }, { kind: "clear" })).toBe(200);
    outcome = "full";
    expect(await steer({ kind: "local-window" }, note)).toBe(409);
    outcome = "no-session";
    expect(await steer({ kind: "local-window" }, note)).toBe(409);
    expect(onPersonWrote).toHaveBeenCalledTimes(2);
  });

  it("shares the session with a Full phone and keeps its prompts and controls from narrower devices", async () => {
    const store = journaledStore();
    store.ensure({
      threadId,
      mode: "work",
      leadSlotId: decodeNativeHarnessSlotId("default"),
      lead: decodeNativeHarnessSlotCandidate({
        hostId: "00000000-0000-4000-8000-0000000000aa",
        providerInstanceId: "00000000-0000-4000-8000-000000000001",
        modelId: "frontier-large",
      }),
    });
    store.markRunning(threadId);
    store.askApproval(
      threadId,
      decodeNativeHarnessApproval({
        id: "00000000-0000-4000-8000-000000000061",
        toolName: "write",
        summary: "write: summary.md",
        approvalClass: "file-writes",
        status: "pending",
        askedAt: "2026-10-06T12:00:00.000Z",
      }),
    );

    const windows = new WindowAuthorityStore();
    const handler = createNativeHarnessSessionRouteHandler({
      windowAuthorityStore: windows,
      store,
      followUps: {} as never,
      authorizeThread: () => true,
    });
    const route = `http://127.0.0.1/api/native-harness/sessions/${threadId}`;
    // A local window is whatever registered a capability: the desktop and web
    // windows run one renderer, and `octant agent` registers its own window
    // and sends every request under it. Neither keeps a session of its own.
    const localWindow = (id: string) => {
      const capability = randomBytes(32).toString("base64url");
      windows.register({ windowId: decodeWindowId(id), capability, now: Date.now() });
      return (path: string, init: RequestInit = {}) =>
        handler(
          new Request(`${route}${path}`, {
            ...init,
            headers: {
              "content-type": "application/json",
              "x-octant-window-capability": capability,
            },
          }),
        );
    };
    // A paired phone reaches the same route through the remote gateway, which
    // has already authenticated it as a device.
    const pairedDeviceId = "55000000-0000-4000-8000-000000000001";
    const phone = (
      path: string,
      init: RequestInit = {},
      accessLevel?: "read-only" | "approve-and-steer",
    ) => {
      const request = new Request(`${route}${path}`, init);
      bindPrincipalRouteContext(request, {
        principal: {
          kind: "remote-device",
          hostId: "local",
          deviceId: pairedDeviceId,
          admittedBy: "host-person",
          ...(accessLevel === undefined ? {} : { accessLevel }),
          credentialGeneration: 1,
          origin: "https://remote.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "55000000-0000-4000-8000-000000000002",
        } as never,
        scopeId: pairedDeviceId as never,
      });
      return handler(request);
    };
    const surfaces = {
      app: localWindow("00000000-0000-4000-8000-000000000612"),
      terminal: localWindow("00000000-0000-4000-8000-000000000613"),
      phone,
    };
    const read = async (surface: keyof typeof surfaces) => {
      const response = await surfaces[surface]("");
      expect(response?.status).toBe(200);
      const body = (await response?.json()) as { readonly view: unknown };
      return decodeHostAnswer(NativeHarnessSessionView)(body.view);
    };
    const command = (
      surface: keyof typeof surfaces,
      kind: "pause-native-harness-session" | "resume-native-harness-session",
      session: NativeHarnessSessionView["session"],
    ) =>
      surfaces[surface]("/commands", {
        method: "POST",
        body: JSON.stringify({ kind, sessionId: session.id, expectedVersion: session.version }),
      });

    const inApp = await read("app");
    expect(inApp.session.status).toBe("running");
    expect(inApp.approvals?.map((entry) => entry.summary)).toEqual(["write: summary.md"]);
    expect(await read("terminal")).toEqual(inApp);
    expect(await read("phone")).toEqual(inApp);
    for (const level of ["read-only", "approve-and-steer"] as const) {
      expect(await (await phone("", {}, level))?.json()).toEqual({ view: null });
      expect((await phone("/commands", { method: "POST", body: "{}" }, level))?.status).toBe(403);
    }

    // A pause from the terminal is the session every other surface reads next.
    expect((await command("terminal", "pause-native-harness-session", inApp.session))?.status).toBe(
      200,
    );
    const paused = await read("app");
    expect(paused.session.status).toBe("paused-by-user");
    expect(paused.session.version).toBeGreaterThan(inApp.session.version);
    expect(await read("phone")).toEqual(paused);
    expect(await read("terminal")).toEqual(paused);

    // No surface acts on a copy of its own: the phone's resume against the
    // version it read before the pause is refused, and nothing changes.
    const stale = await command("phone", "resume-native-harness-session", inApp.session);
    expect(stale?.status).toBe(409);
    expect(await stale?.json()).toMatchObject({ reason: "stale-version" });
    expect(await read("app")).toEqual(paused);
  });
});

describe("a child's request whose agent only offers Always allow", () => {
  const approvalId = "00000000-0000-4000-8000-000000000645";
  const fixture = () => {
    const view = {
      session: { id: sessionId, version: 3, status: "running", mode: "code" },
      approvals: [{ id: approvalId, status: "pending", source: { runId: "child" } }],
      approvalAnswers: [{ approvalId, session: "only" }],
      questions: [],
    };
    const handler = createNativeHarnessSessionRouteHandler({
      windowAuthorityStore: new WindowAuthorityStore(),
      store: { read: () => view } as never,
      followUps: {} as never,
      authorizeThread: () => true,
      decideApproval: () => "session-answer-only",
    });
    return async (decision?: "approve" | "approve-always") => {
      const request = new Request(
        `http://127.0.0.1/api/native-harness/sessions/${threadId}${decision === undefined ? "" : "/approvals"}`,
        decision === undefined
          ? {}
          : { method: "POST", body: JSON.stringify({ approvalId, decision }) },
      );
      bindPrincipalRouteContext(request, {
        principal: { kind: "local-window" } as never,
        scopeId: windowId,
      });
      return handler(request);
    };
  };

  it("tells the window which longer answer the request can take", async () => {
    expect(await (await fixture()())?.json()).toMatchObject({
      view: { approvalAnswers: [{ approvalId, session: "only" }] },
    });
  });

  it.each([
    [
      "approve",
      "This agent can only be allowed for its whole session. Choose Allow for this session on a card that offers it, or deny it.",
    ],
    [
      "approve-always",
      "This agent can only be allowed for its whole session, and answers here now cover one action. Deny it, or have Strict off and How long approvals last at Up to the whole session.",
    ],
  ] as const)("refuses %s in words a person can act on", async (decision, message) => {
    const response = await fixture()(decision);
    expect(response?.status).toBe(409);
    expect(await response?.json()).toEqual({
      kind: "approval-refused",
      approvalId,
      reason: "not-authorized",
      message,
    });
  });
});

describe("a paired device answering its own managed child's request", () => {
  const deviceId = "00000000-0000-4000-8000-000000000622";
  const runId = "00000000-0000-4000-8000-000000000633";
  const approvalId = "00000000-0000-4000-8000-000000000644";
  const questionId = "00000000-0000-4000-8000-000000000655";
  function fixture(
    extra: {
      readonly mode?: ThreadRoute;
      readonly hubActScope?: () => HubActScopePort | undefined;
      readonly threadProjectId?: (threadId: string) => string | undefined;
      readonly approvalAnswers?: ReadonlyArray<unknown>;
    } = {},
  ) {
    let current = true;
    const approval = { id: approvalId, status: "pending", source: { runId } };
    const question = { id: questionId, status: "pending", source: { runId } };
    const decideApproval = vi.fn(() => {
      approval.status = "approved";
      return "decided" as const;
    });
    const answerQuestion = vi.fn(() => {
      question.status = "answered";
      return "answered" as const;
    });
    const handler = createNativeHarnessSessionRouteHandler({
      windowAuthorityStore: new WindowAuthorityStore(),
      store: {
        read: () => ({
          session: {
            status: "running",
            detail: "private-parent-state",
            ...(extra.mode === undefined ? {} : { mode: extra.mode }),
          },
          turns: [{ result: "private-tool-result" }],
          tasks: [{ title: "private-parent-task" }],
          steering: [{ text: "private-steering" }],
          activeTools: [{ result: "private-live-result" }],
          followUps: { prompt: "private-follow-up" },
          approvals: [approval, { id: "lead", status: "pending" }],
          approvalAnswers: extra.approvalAnswers ?? [
            { approvalId, session: "only" },
            { approvalId: "lead", session: "only" },
          ],
          questions: [question],
        }),
      } as never,
      followUps: {} as never,
      authorizeThread: () => false,
      mayAnswerChildFromDevice: (input) =>
        current &&
        input.runId === runId &&
        input.parentThreadId === threadId &&
        input.deviceId === deviceId,
      decideApproval,
      answerQuestion,
      ...(extra.hubActScope === undefined ? {} : { hubActScope: extra.hubActScope }),
      ...(extra.threadProjectId === undefined ? {} : { threadProjectId: extra.threadProjectId }),
    });
    const send = (action = "", body?: unknown, device = deviceId) => {
      const request = new Request(
        `http://127.0.0.1/api/native-harness/sessions/${threadId}${action === "" ? "" : `/${action}`}`,
        {
          method: body === undefined ? "GET" : "POST",
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
      );
      bindPrincipalRouteContext(request, {
        principal: { kind: "remote-device", deviceId: device } as never,
        scopeId: decodeWindowId(device),
      });
      return handler(request);
    };
    return {
      send,
      decideApproval,
      answerQuestion,
      revoke: () => {
        current = false;
      },
    };
  }
  it("lists only its own child requests and sends one-use responses to their existing routes", async () => {
    const { send, decideApproval, answerQuestion } = fixture();
    expect(await (await send())?.json()).toMatchObject({
      view: { approvals: [{ id: approvalId }], questions: [{ id: questionId }] },
    });
    const payload = await (await send())?.json();
    expect(Object.keys(payload.view).sort()).toEqual([
      "approvalAnswers",
      "approvals",
      "kind",
      "questions",
    ]);
    // It keeps no answer for a session, so an ask that could only be kept is
    // one it can deny, and an ask with a one-call allow is not marked at all.
    expect(payload.view.approvalAnswers).toEqual([{ approvalId, session: "host-only" }]);
    const offered = fixture({ approvalAnswers: [{ approvalId, session: "offered" }] });
    expect((await (await offered.send())?.json()).view).not.toHaveProperty("approvalAnswers");
    expect(JSON.stringify(payload)).not.toContain("private-");
    expect((await send("approvals", { approvalId, decision: "approve" }))?.status).toBe(200);
    expect(decideApproval).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId,
        approvalId,
        decision: "approve",
        answer: {
          principal: { kind: "remote-device", deviceId },
          actor: { kind: "remote-device", actorId: deviceId, deviceId },
        },
      }),
    );
    expect((await send("questions", { questionId, answer: "Strict" }))?.status).toBe(200);
    expect(answerQuestion).toHaveBeenCalledExactlyOnceWith({
      threadId,
      questionId,
      answer: "Strict",
      actor: { kind: "remote-device", actorId: deviceId, deviceId },
    });
  });
  it("a hub-introduced device answers its child's approval and question only in a Project the member's Act item names", async () => {
    const namedProject = "00000000-0000-4000-8000-000000000666";
    const grant: { current: HubGrant } = {
      current: { items: ["roster", "introduce", "act"], actProjects: [] },
    };
    const scope = hubActScopeFromSpokeLink({
      status: () => ({ membership: "member", grant: grant.current }) as never,
    });
    const { send, decideApproval, answerQuestion } = fixture({
      mode: "code",
      hubActScope: () => scope,
      threadProjectId: () => namedProject,
    });

    const unnamed = await send("approvals", { approvalId, decision: "approve" });
    expect(unnamed?.status).toBe(403);
    expect(await unnamed?.json()).toEqual({
      error:
        "This computer's Act item for its hub does not name this Project, so a device the hub introduced cannot answer approvals or questions in it here.",
    });
    expect((await send("questions", { questionId, answer: "Strict" }))?.status).toBe(403);
    expect(decideApproval).not.toHaveBeenCalled();
    expect(answerQuestion).not.toHaveBeenCalled();

    grant.current = { items: ["roster", "introduce", "act"], actProjects: [namedProject as never] };
    expect((await send("approvals", { approvalId, decision: "approve" }))?.status).toBe(200);
    expect((await send("questions", { questionId, answer: "Strict" }))?.status).toBe(200);
    expect(decideApproval).toHaveBeenCalledOnce();
    expect(answerQuestion).toHaveBeenCalledOnce();
  });
  it("refuses another device, remembered answers, revoked authority and session commands", async () => {
    const { send, decideApproval } = fixture();
    expect(
      (
        await send(
          "approvals",
          { approvalId, decision: "approve" },
          "00000000-0000-4000-8000-000000000699",
        )
      )?.status,
    ).toBe(403);
    expect((await send("approvals", { approvalId, decision: "approve-always" }))?.status).toBe(403);
    expect((await send("commands", {}))?.status).toBe(403);
    expect(decideApproval).not.toHaveBeenCalled();
    const revoked = fixture();
    revoked.revoke();
    expect((await revoked.send("approvals", { approvalId, decision: "approve" }))?.status).toBe(
      403,
    );
    expect(revoked.decideApproval).not.toHaveBeenCalled();
  });
});
