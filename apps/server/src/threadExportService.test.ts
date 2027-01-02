import { decodeUtcTimestamp } from "@octant/contracts/events";
import {
  decodeFolderlessThreadView,
  type FolderlessThreadView,
} from "@octant/contracts/folderless-threads";
import { decodeHostId } from "@octant/contracts/host";
import { decodeProjectId } from "@octant/contracts/projects";
import { buildCanvasPublicShareDocument } from "@octant/domain/canvas-share-policy";
import {
  decodeWindowId,
  decodeThreadId,
  type ThreadWithFolderGrant,
  type FolderTurnState,
} from "@octant/contracts";
import { THREAD_EXPORT_FORMAT } from "@octant/contracts/thread-export";
import { describe, expect, it } from "vitest";
import { ThreadExportService, type ThreadExportCheckoutPort } from "./threadExportService";

const now = "2026-08-19T12:00:00.000Z";
const windowId = "70000000-0000-4000-8000-000000000001";
const threadId = "00000000-0000-4000-8000-000000000901";
const folderThreadId = "00000000-0000-4000-8000-000000000902";
const projectId = "20000000-0000-4000-8000-000000000001";
const ids = {
  turn: "00000000-0000-4000-8000-000000000911",
  attempt: "00000000-0000-4000-8000-000000000912",
  user: "00000000-0000-4000-8000-000000000913",
  assistant: "00000000-0000-4000-8000-000000000914",
  attachment: "00000000-0000-4000-8000-000000000915",
} as const;

function reference(contentId: string, digest: string) {
  return { contentId, digest: digest.repeat(64), byteLength: 12 };
}

function folderlessView() {
  return decodeFolderlessThreadView({
    thread: {
      id: threadId,
      title: "Launch plan",
      lifecycle: "active",
      projectId,
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      researchEnabled: false,
      researchRouting: "automatic",
      personalityInstructions: "Be calm.",
      version: 4,
      createdAt: now,
      updatedAt: now,
    },
    lastSequence: 9,
    turns: [
      {
        id: ids.turn,
        threadId,
        sequence: 1,
        userMessageRef: reference(ids.user, "a"),
        attachmentIds: [ids.attachment],
        attempts: [
          {
            id: ids.attempt,
            turnId: ids.turn,
            threadId,
            providerInstanceId: "10000000-0000-4000-8000-000000000001",
            providerSessionId: "20000000-0000-4000-8000-000000000001",
            modelId: "model-a",
            contextManifestId: "30000000-0000-4000-8000-000000000001",
            outcome: "completed",
            responseRefs: [reference(ids.assistant, "b")],
            citationIds: [],
            createdAt: now,
            updatedAt: now,
          },
        ],
        createdAt: now,
      },
    ],
    contents: [
      {
        contentId: ids.user,
        role: "user",
        body: "What should we ship first?",
        digest: "a".repeat(64),
        byteLength: 26,
      },
      {
        contentId: ids.assistant,
        role: "assistant",
        body: "Start with the transcript.",
        digest: "b".repeat(64),
        byteLength: 26,
      },
    ],
    attachments: [
      {
        id: ids.attachment,
        threadId,
        displayName: "brief.pdf",
        mediaType: "application/pdf",
        byteLength: 1200,
        digest: "c".repeat(64),
        status: "finalized",
        createdAt: now,
      },
    ],
    citations: [],
    workItems: [],
    workListVersion: 0,
    followUpVersion: 0,
  });
}

function service(
  options: {
    readonly chat?: FolderlessThreadView | undefined;
    readonly work?: {
      readonly thread: ThreadWithFolderGrant;
      readonly turns: ReadonlyArray<FolderTurnState>;
    };
    readonly generatedImages?: {
      readonly listByScope: (scopeId: string) => ReadonlyArray<unknown>;
    };
    readonly browserCaptures?: {
      readonly list: (threadId: string) => ReadonlyArray<unknown>;
    };
    readonly code?: ThreadExportCheckoutPort;
    readonly toolCalls?: {
      readonly list: (mode: "chat" | "work", threadId: string) => ReadonlyArray<unknown>;
      readonly read?: (
        mode: "chat" | "work",
        threadId: string,
        turnId: string,
      ) => ReadonlyArray<unknown>;
    };
  } = {},
) {
  return new ThreadExportService({
    hostId: decodeHostId("local"),
    clock: () => now,
    chat: { read: () => options.chat },
    work: { read: async () => options.work },
    code: options.code ?? {
      readThread: async () => undefined,
      conversation: async () => {
        throw new Error("Code conversation is unused in this test.");
      },
      readEvidence: async () => {
        throw new Error("Code evidence is unused in this test.");
      },
    },
    canvases: { byThread: () => [] },
    ...(options.generatedImages === undefined
      ? {}
      : { generatedImages: options.generatedImages as never }),
    ...(options.browserCaptures === undefined
      ? {}
      : { browserCaptures: options.browserCaptures as never }),
    ...(options.toolCalls === undefined ? {} : { toolCalls: options.toolCalls as never }),
  });
}

function workFixture(): {
  readonly thread: ThreadWithFolderGrant;
  readonly turns: ReadonlyArray<FolderTurnState>;
} {
  const folderThread = {
    id: decodeThreadId(folderThreadId),
    projectId: decodeProjectId(projectId),
    title: "Brief",
    lifecycle: "active",
    completionEvidence: {
      deliveryTarget: "Brief",
      satisfactionEvidence: "The brief is on disk.",
    },
    providerInstanceId: "10000000-0000-4000-8000-000000000001",
    modelId: "model-a",
    version: 3,
    createdAt: now,
    updatedAt: now,
  } as unknown as ThreadWithFolderGrant;
  const turn = {
    requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    threadId: folderThreadId,
    turnId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    projectId,
    status: "completed",
    prompt: "Write the brief.",
    transcript: [
      { role: "user", text: "Write the brief." },
      { role: "assistant", text: "Here is the brief." },
    ],
    acceptedAt: now,
    updatedAt: now,
  } as unknown as FolderTurnState;
  return { thread: folderThread, turns: [turn] };
}

describe("ThreadExportService", () => {
  it("prepares only speaker text for a private Chat or Work document", async () => {
    const view = folderlessView();
    const fixture = service({
      chat: {
        ...view,
        contents: view.contents.map((c) => ({
          ...c,
          body: c.body + " sk-ant-api03-" + "a".repeat(80),
        })),
      },
      work: workFixture(),
      toolCalls: {
        list: () => {
          throw new Error("Tool records must not be read");
        },
      },
      browserCaptures: {
        list: () => {
          throw new Error("Browser captures must not be read");
        },
      },
    });
    for (const mode of ["chat", "work"] as const) {
      const snapshot = await fixture.shareSnapshot(decodeWindowId(windowId), {
        mode,
        threadId: mode === "chat" ? threadId : folderThreadId,
      });
      if (!snapshot) throw new Error("Expected a private snapshot");
      const document = buildCanvasPublicShareDocument({
        definition: snapshot,
        publishedAt: now,
        markupAcknowledged: false,
      });
      const publicText = JSON.stringify(document);
      expect(publicText).toContain(
        mode === "chat" ? "Start with the transcript." : "Here is the brief.",
      );
      expect(publicText.indexOf("You")).toBeLessThan(publicText.indexOf("Assistant"));
      for (const excluded of [
        threadId,
        projectId,
        "sk-ant-api03-",
        "brief.pdf",
        "The brief is on disk.",
        "model-a",
        "Be calm.",
        "providerInstanceId",
        "toolCalls",
        "attachments",
        "provenance",
      ])
        expect(publicText).not.toContain(excluded);
    }
    expect(
      await service().shareSnapshot(decodeWindowId(windowId), { mode: "chat", threadId }),
    ).toBeUndefined();
  });
  it("exports a thread the caller can already read, with transcript, evidence, and a cut time", async () => {
    const outcome = await service({ chat: folderlessView() }).exportThread(
      windowId as never,
      "local-window",
      { mode: "chat", threadId },
    );
    expect(outcome.kind).toBe("exported");
    if (outcome.kind !== "exported") return;
    expect(outcome.bundle.octant).toMatchObject({
      format: THREAD_EXPORT_FORMAT,
      threadId,
      mode: "chat",
      generatedAt: now,
      sequence: 9,
    });
    expect(outcome.bundle.transcript.entries.map((entry) => entry.text)).toEqual([
      "What should we ship first?",
      "Start with the transcript.",
    ]);
    expect(outcome.bundle.evidence.attachments[0]?.displayName).toBe("brief.pdf");
    expect(outcome.bundle.omissions.some((omission) => omission.kind === "attachment-bytes")).toBe(
      true,
    );
    expect(JSON.stringify(outcome.bundle)).not.toContain("credentials");
    expect(JSON.stringify(outcome.bundle)).not.toContain("resumeCursor");
  });

  it("exports a key printed in the transcript as the redaction mark", async () => {
    const fakeKey = `sk-ant-api03-${"g".repeat(24)}`;
    const view = folderlessView();
    const leaked = {
      ...view,
      contents: view.contents.map((content) =>
        content.role === "assistant" ? { ...content, body: `Found ${fakeKey} in .env` } : content,
      ),
    };
    const outcome = await service({ chat: leaked }).exportThread(
      windowId as never,
      "local-window",
      { mode: "chat", threadId },
    );
    expect(outcome.kind).toBe("exported");
    expect(JSON.stringify(outcome)).not.toContain(fakeKey);
    expect(JSON.stringify(outcome)).toContain("[redacted secret]");
  });

  it("includes generated images with provenance and omits their bytes", async () => {
    const jobId = "a1000000-0000-4000-8000-000000000021";
    const attachmentId = "a1000000-0000-4000-8000-000000000022";
    const outcome = await service({
      chat: folderlessView(),
      generatedImages: {
        listByScope: () => [
          {
            id: jobId,
            status: "completed",
            threadKind: "thread.text",
            scopeId: threadId,
            profileInstanceId: "10000000-0000-4000-8000-000000000001",
            modelId: "gpt-image-2",
            promptHash: "d".repeat(64),
            artifacts: [
              {
                attachmentId,
                hash: "e".repeat(64),
                size: 48,
                mime: "image/png",
                evidence: {
                  profileInstanceId: "10000000-0000-4000-8000-000000000001",
                  modelId: "gpt-image-2",
                  promptHash: "d".repeat(64),
                  jobId,
                },
              },
            ],
            version: 3,
            createdAt: now,
            updatedAt: now,
          },
        ],
      },
    }).exportThread(windowId as never, "local-window", { mode: "chat", threadId });
    expect(outcome.kind).toBe("exported");
    if (outcome.kind !== "exported") return;
    const generated = outcome.bundle.evidence.attachments.find(
      (attachment) => attachment.generation?.jobId === jobId,
    );
    expect(generated?.displayName).toBe(`generated-${jobId}-1.png`);
    expect(generated?.generation?.jobId).toBe(jobId);
    expect(generated?.generation?.modelId).toBe("gpt-image-2");
    expect(JSON.stringify(outcome.bundle)).not.toContain("iVBOR");
  });

  it("includes the thread's retained Browser captures with their page details and omits their bytes", async () => {
    const newer = "b1000000-0000-4000-8000-000000000002";
    const older = "b1000000-0000-4000-8000-000000000001";
    const listed: string[] = [];
    const record = (captureId: string, title: string | undefined, capturedAt: string) => ({
      captureId,
      threadId,
      origin: "https://example.com",
      url: `https://example.com/page/${captureId}`,
      ...(title === undefined ? {} : { title }),
      hash: "f".repeat(64),
      size: 2048,
      mime: "image/png",
      capturedAt,
    });
    const outcome = await service({
      chat: folderlessView(),
      browserCaptures: {
        list: (id) => {
          listed.push(id);
          return [
            record(newer, undefined, "2026-08-19T11:00:00.000Z"),
            record(older, "Pricing", "2026-08-19T10:00:00.000Z"),
          ];
        },
      },
    }).exportThread(windowId as never, "local-window", { mode: "chat", threadId });
    expect(outcome.kind).toBe("exported");
    if (outcome.kind !== "exported") return;
    expect(listed).toEqual([threadId]);
    const captured = outcome.bundle.evidence.attachments.filter(
      (attachment) => attachment.capture !== undefined,
    );
    expect(captured.map((attachment) => attachment.capture?.captureId)).toEqual([newer, older]);
    expect(captured[0]?.displayName).toBe(`browser-capture-${newer}.png`);
    expect(captured[1]?.capture).toEqual({
      captureId: older,
      origin: "https://example.com",
      url: `https://example.com/page/${older}`,
      title: "Pricing",
      capturedAt: "2026-08-19T10:00:00.000Z",
    });
    expect(outcome.bundle.evidence.attachments[0]?.displayName).toBe("brief.pdf");
    expect(outcome.bundle.omissions).toContainEqual({ kind: "attachment-bytes", count: 3 });
    expect(JSON.stringify(outcome.bundle)).not.toContain("data:image");
  });

  it("exports a Chat and a folder thread's kept tool-call records with the turn each belongs to", async () => {
    const record = {
      turnId: "b2000000-0000-4000-8000-000000000001",
      toolCallId: "call-1",
      toolName: "Bash",
      input: { text: "ls -la", truncated: false },
      output: { text: "README.md", truncated: true },
      recordedAt: now,
    };
    const listed: Array<readonly [string, string]> = [];
    const toolCalls = {
      list: (mode: "chat" | "work", id: string) => {
        listed.push([mode, id]);
        return [record];
      },
    };
    const chat = await service({ chat: folderlessView(), toolCalls }).exportThread(
      windowId as never,
      "local-window",
      { mode: "chat", threadId },
    );
    const work = await service({ work: workFixture(), toolCalls }).exportThread(
      windowId as never,
      "local-window",
      { mode: "work", threadId: folderThreadId },
    );
    expect(listed).toEqual([
      ["chat", threadId],
      ["work", folderThreadId],
    ]);
    for (const outcome of [chat, work]) {
      expect(outcome.kind).toBe("exported");
      if (outcome.kind !== "exported") return;
      expect(outcome.bundle.evidence.toolCalls).toEqual([record]);
    }
  });

  it("exports a key a tool call's record somehow held as the redaction mark", async () => {
    const outcome = await service({
      chat: folderlessView(),
      toolCalls: {
        list: () => [
          {
            turnId: "b2000000-0000-4000-8000-000000000001",
            toolCallId: "call-1",
            toolName: "Bash",
            output: { text: `KEY=sk-ant-api03-${"a".repeat(80)}`, truncated: false },
            recordedAt: now,
          },
        ],
      },
    }).exportThread(windowId as never, "local-window", { mode: "chat", threadId });
    expect(outcome.kind).toBe("exported");
    expect(JSON.stringify(outcome)).not.toContain("sk-ant-api03-");
  });

  it("leaves tool-call records out of an export a paired device asks for", async () => {
    const outcome = await service({
      chat: folderlessView(),
      toolCalls: {
        list: () => {
          throw new Error("a paired device must not reach the tool-call records");
        },
      },
    }).exportThread(windowId as never, "remote-device", { mode: "chat", threadId });
    expect(outcome.kind).toBe("exported");
    if (outcome.kind !== "exported") return;
    expect(outcome.bundle.evidence.toolCalls).toBeUndefined();
  });

  it("exports a thread that kept no tool-call record exactly as it would without the record store", async () => {
    const withStore = await service({
      chat: folderlessView(),
      toolCalls: { list: () => [] },
    }).exportThread(windowId as never, "local-window", { mode: "chat", threadId });
    const without = await service({ chat: folderlessView() }).exportThread(
      windowId as never,
      "local-window",
      { mode: "chat", threadId },
    );
    expect(withStore).toEqual(without);
  });

  it("answers a local window with one turn's tool-call records for a thread it can read", async () => {
    const turnId = "b2000000-0000-4000-8000-000000000001";
    const record = {
      toolCallId: "call-1",
      toolName: "Bash",
      input: { text: "ls -la", truncated: false },
      output: { text: "README.md", truncated: false },
      recordedAt: now,
    };
    const asked: Array<ReadonlyArray<string>> = [];
    const toolCalls = {
      list: () => [],
      read: (mode: string, id: string, turn: string) => {
        asked.push([mode, id, turn]);
        return [record];
      },
    };
    expect(
      await service({ chat: folderlessView(), toolCalls }).readToolCallRecords(
        windowId as never,
        "local-window",
        { mode: "chat", threadId, turnId },
      ),
    ).toEqual({ kind: "records", records: [record] });
    expect(
      await service({ work: workFixture(), toolCalls }).readToolCallRecords(
        windowId as never,
        "local-window",
        { mode: "work", threadId: folderThreadId, turnId },
      ),
    ).toEqual({ kind: "records", records: [record] });
    expect(asked).toEqual([
      ["chat", threadId, turnId],
      ["work", folderThreadId, turnId],
    ]);
  });

  it("refuses a paired device, an unreadable thread, and a malformed request a turn's tool-call records", async () => {
    const turnId = "b2000000-0000-4000-8000-000000000001";
    const toolCalls = {
      list: () => [],
      read: () => {
        throw new Error("a refused read must not reach the tool-call records");
      },
    };
    expect(
      await service({ chat: folderlessView(), toolCalls }).readToolCallRecords(
        windowId as never,
        "remote-device",
        { mode: "chat", threadId, turnId },
      ),
    ).toEqual({ kind: "refused", reason: "unauthorized" });
    expect(
      await service({ toolCalls }).readToolCallRecords(windowId as never, "local-window", {
        mode: "chat",
        threadId,
        turnId,
      }),
    ).toEqual({ kind: "refused", reason: "not-found" });
    expect(
      await service({ toolCalls }).readToolCallRecords(windowId as never, "local-window", {
        mode: "work",
        threadId: folderThreadId,
        turnId,
      }),
    ).toEqual({ kind: "refused", reason: "not-found" });
    expect(
      await service({ chat: folderlessView(), toolCalls }).readToolCallRecords(
        windowId as never,
        "local-window",
        { mode: "code", threadId, turnId },
      ),
    ).toEqual({ kind: "refused", reason: "not-found" });
  });

  it("leaves Browser captures out of an export a paired device asks for", async () => {
    const outcome = await service({
      chat: folderlessView(),
      browserCaptures: {
        list: () => {
          throw new Error("a paired device must not reach the captures");
        },
      },
    }).exportThread(windowId as never, "remote-device", { mode: "chat", threadId });
    expect(outcome.kind).toBe("exported");
    if (outcome.kind !== "exported") return;
    expect(outcome.bundle.evidence.attachments.map((attachment) => attachment.displayName)).toEqual(
      ["brief.pdf"],
    );
  });

  it("exports a folder thread's Browser captures too", async () => {
    const outcome = await service({
      work: workFixture(),
      browserCaptures: {
        list: () => [
          {
            captureId: "b1000000-0000-4000-8000-000000000001",
            threadId: folderThreadId,
            origin: "https://example.com",
            url: "https://example.com/",
            hash: "f".repeat(64),
            size: 10,
            mime: "image/jpeg",
            capturedAt: now,
          },
        ],
      },
    }).exportThread(windowId as never, "local-window", { mode: "work", threadId: folderThreadId });
    expect(outcome.kind).toBe("exported");
    if (outcome.kind !== "exported") return;
    expect(outcome.bundle.evidence.attachments.map((attachment) => attachment.displayName)).toEqual(
      ["browser-capture-b1000000-0000-4000-8000-000000000001.jpg"],
    );
    expect(outcome.bundle.omissions).toContainEqual({ kind: "attachment-bytes", count: 1 });
  });

  it("exports a thread without captures exactly as it would without the capture service", async () => {
    const without = await service({ chat: folderlessView() }).exportThread(
      windowId as never,
      "local-window",
      { mode: "chat", threadId },
    );
    const empty = await service({
      chat: folderlessView(),
      browserCaptures: { list: () => [] },
    }).exportThread(windowId as never, "local-window", { mode: "chat", threadId });
    expect(JSON.stringify(empty)).toBe(JSON.stringify(without));
  });

  it("still exports the thread when its captures cannot be listed", async () => {
    const outcome = await service({
      chat: folderlessView(),
      browserCaptures: {
        list: () => {
          throw new Error("journal unavailable");
        },
      },
    }).exportThread(windowId as never, "local-window", { mode: "chat", threadId });
    expect(outcome.kind).toBe("exported");
    if (outcome.kind !== "exported") return;
    expect(outcome.bundle.evidence.attachments.map((attachment) => attachment.displayName)).toEqual(
      ["brief.pdf"],
    );
  });

  it("lets a paired device export a thread it can already read", async () => {
    const outcome = await service({ chat: folderlessView() }).exportThread(
      windowId as never,
      "remote-device",
      { mode: "chat", threadId },
    );
    expect(outcome.kind).toBe("exported");
  });

  it("refuses a provider or a thread the caller cannot read", async () => {
    expect(
      await service({ chat: folderlessView() }).exportThread(windowId as never, "provider", {
        mode: "chat",
        threadId,
      }),
    ).toEqual({ kind: "refused", reason: "unauthorized" });
    expect(
      await service({ chat: undefined }).exportThread(windowId as never, "local-window", {
        mode: "chat",
        threadId,
      }),
    ).toEqual({ kind: "refused", reason: "not-found" });
  });

  it("a Chat export lists a steered message as the person's, after its turn's reply", async () => {
    const steeredAt = decodeUtcTimestamp("2026-10-03T18:00:05.000Z");
    const view = folderlessView();
    const chat = {
      ...view,
      turns: view.turns.map((turn) => ({
        ...turn,
        steeredMessages: [
          { messageId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", body: "Keep it short.", steeredAt },
        ],
      })),
    };
    const outcome = await service({ chat }).exportThread(windowId as never, "local-window", {
      mode: "chat",
      threadId,
    });
    expect(outcome.kind).toBe("exported");
    if (outcome.kind !== "exported") return;
    expect(
      outcome.bundle.transcript.entries.map((entry) => [entry.role, entry.text, entry.occurredAt]),
    ).toEqual([
      ["user", "What should we ship first?", now],
      ["assistant", "Start with the transcript.", now],
      ["user", "Keep it short.", steeredAt],
    ]);
  });

  it("an export never lists what another agent steered in as the person's, also from before senders were kept", async () => {
    const steeredAt = decodeUtcTimestamp("2026-10-03T18:00:05.000Z");
    const view = folderlessView();
    const chat = {
      ...view,
      turns: view.turns.map((turn) => ({
        ...turn,
        steeredMessages: [
          {
            messageId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            body: "Use the other branch.",
            steeredAt,
            sentBy: "peer-agent" as const,
          },
        ],
      })),
    };
    const outcome = await service({ chat }).exportThread(windowId as never, "local-window", {
      mode: "chat",
      threadId,
    });
    expect(outcome.kind).toBe("exported");
    if (outcome.kind !== "exported") return;
    expect(outcome.bundle.transcript.entries.map((entry) => entry.sender)).toEqual([
      undefined,
      undefined,
      "computer",
    ]);
  });

  it("an export gives a person the sender's own words, and a hand-off the prompt as the host stored it", async () => {
    const prompt = "Message from another thread. Its agent wrote it.\n\nUse the other branch.";
    const words = "Use the other branch.";
    const fixture = workFixture();
    const turns = fixture.turns.map((turn) => ({
      ...turn,
      prompt,
      transcript: [],
      sender: {
        kind: "thread",
        textAt: { start: prompt.indexOf(words), end: prompt.length },
      },
    })) as unknown as ReadonlyArray<FolderTurnState>;
    const exports = service({ work: { ...fixture, turns } });
    const request = { mode: "work", threadId: folderThreadId };
    const first = async (options?: { readonly storedPrompts: true }) => {
      const outcome = await exports.exportThread(
        windowId as never,
        "local-window",
        request,
        options,
      );
      if (outcome.kind !== "exported") throw new Error(outcome.reason);
      return outcome.bundle.transcript.entries[0];
    };
    expect(await first()).toMatchObject({ role: "user", text: words, sender: "thread" });
    const stored = await first({ storedPrompts: true });
    expect(stored).toMatchObject({ role: "user", text: prompt });
    expect(stored).not.toHaveProperty("sender");
  });

  it("a shared snapshot says of a turn Octant started only that it carried the thread on", async () => {
    const asked = "Octant started this turn because the usage limit on Client account was reached.";
    const left = "Octant started this turn because thread 8f2c left you a message.";
    const result = "A subagent has finished in Client account.";
    const fixture = workFixture();
    const turns = [
      { prompt: asked, sender: { kind: "wake" } },
      { prompt: left, sender: { kind: "wake", threadId: "8f2c", textNotKept: true } },
      { prompt: result, delivery: { kind: "agent-result" } },
    ].map((fields) => ({
      ...fixture.turns[0],
      ...fields,
      transcript: [],
    })) as unknown as ReadonlyArray<FolderTurnState>;
    const exports = service({ work: { ...fixture, turns } });
    const request = { mode: "work", threadId: folderThreadId };
    const snapshot = await exports.shareSnapshot(windowId as never, request);
    expect(JSON.stringify(snapshot)).not.toMatch(/Client account|8f2c/u);
    expect(JSON.stringify(snapshot).match(/Carried this thread on\./gu)).toHaveLength(3);
    // The person's own file keeps the sentence, but names no other thread.
    const outcome = await exports.exportThread(windowId as never, "local-window", request);
    if (outcome.kind !== "exported") throw new Error(outcome.reason);
    expect(outcome.bundle.transcript.entries.map((entry) => entry.text)).toEqual([
      asked,
      "Carried this thread on.",
      result,
    ]);
    expect(outcome.bundle.transcript.entries.map((entry) => entry.sender)).toEqual([
      "wake",
      "wake",
      "wake",
    ]);
  });

  it("a checkout thread that moves takes another sender's message as the host stored it", async () => {
    const checkoutThreadId = "00000000-0000-4000-8000-000000000904";
    const prompt = "Message from another thread. Its agent wrote it.\n\nUse the other branch.";
    const words = "Use the other branch.";
    const code = {
      readThread: async () => ({
        threadId: checkoutThreadId,
        title: "Branch",
        projectId: decodeProjectId(projectId),
        version: 1,
        lastSequence: 1,
        providerInstanceId: "50000000-0000-4000-8000-000000000001",
        modelId: "model",
        createdAt: now,
        updatedAt: now,
      }),
      conversation: async () => ({
        version: 3,
        threadId: checkoutThreadId,
        turns: [
          {
            operationId: "10000000-0000-4000-8000-000000000001",
            providerInstanceId: "50000000-0000-4000-8000-000000000001",
            modelId: "model",
            sessionId: "60000000-0000-4000-8000-000000000001",
            prompt: { contentId: "prompt", digest: "a".repeat(64), byteLength: prompt.length },
            assistant: [{ contentId: "reply", digest: "b".repeat(64), byteLength: 5 }],
            sender: {
              kind: "thread",
              textAt: { start: prompt.indexOf(words), end: prompt.length },
            },
            status: "completed",
            startedAt: now,
            updatedAt: now,
          },
        ],
        nextCursor: 1,
        hasMore: false,
      }),
      readEvidence: async (
        _windowId: unknown,
        _threadId: unknown,
        _operationId: unknown,
        contentId: string,
      ) => ({ bytes: new TextEncoder().encode(contentId === "prompt" ? prompt : "Done.") }),
    } as unknown as ThreadExportCheckoutPort;
    const exports = service({ code });

    const read = await exports.exportThread(windowId as never, "local-window", {
      mode: "code",
      threadId: checkoutThreadId,
    });
    const { exported } = await exports.codeForMove(windowId as never, checkoutThreadId as never);
    if (read.kind !== "exported" || exported.kind !== "exported") throw new Error("Not exported.");
    expect(read.bundle.transcript.entries[0]).toMatchObject({ text: words, sender: "thread" });
    expect(exported.bundle.transcript.entries[0]).toMatchObject({ role: "user", text: prompt });
    expect(exported.bundle.transcript.entries[0]).not.toHaveProperty("sender");
  });

  it("exports a folder thread's journaled transcript and completion evidence", async () => {
    const fixture = workFixture();
    const outcome = await service({
      work: fixture,
    }).exportThread(windowId as never, "local-window", { mode: "work", threadId: folderThreadId });
    expect(outcome.kind).toBe("exported");
    if (outcome.kind !== "exported") return;
    expect(outcome.bundle.transcript.entries.map((entry) => entry.text)).toEqual([
      "Write the brief.",
      "Here is the brief.",
    ]);
    expect(outcome.bundle.evidence.completion?.satisfactionEvidence).toBe("The brief is on disk.");
  });

  it("does not count a folder turn a usage limit stopped as in progress, and counts one that waits on the person", async () => {
    const fixture = workFixture();
    const omissions = async (stop: Pick<FolderTurnState, "failure">) => {
      const turns = fixture.turns.map((turn) => ({
        ...turn,
        status: "waiting" as const,
        ...stop,
      }));
      const outcome = await service({ work: { ...fixture, turns } }).exportThread(
        windowId as never,
        "local-window",
        { mode: "work", threadId: folderThreadId },
      );
      if (outcome.kind !== "exported") throw new Error("Not exported.");
      return outcome.bundle.omissions;
    };

    expect(
      await omissions({
        failure: {
          category: "rate-limited",
          message: "Usage limit reached.",
          usageLimit: { kind: "exhausted" },
        },
      }),
    ).toEqual([]);
    expect(await omissions({})).toEqual([{ kind: "in-progress", count: 1 }]);
  });

  it("exports a message the person steered into a running turn after that turn's prompt, at the time it was sent", async () => {
    const fixture = workFixture();
    const steeredAt = "2026-10-03T18:00:05.000Z";
    const turns = fixture.turns.map((turn) => ({
      ...turn,
      steeredMessages: [
        {
          messageId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          body: "Keep it to one page.",
          steeredAt,
        },
      ],
    })) as unknown as ReadonlyArray<FolderTurnState>;
    const outcome = await service({
      work: { ...fixture, turns },
    }).exportThread(windowId as never, "local-window", { mode: "work", threadId: folderThreadId });
    expect(outcome.kind).toBe("exported");
    if (outcome.kind !== "exported") return;
    expect(
      outcome.bundle.transcript.entries.map((entry) => [entry.role, entry.text, entry.occurredAt]),
    ).toEqual([
      ["user", "Write the brief.", now],
      ["user", "Keep it to one page.", steeredAt],
      ["assistant", "Here is the brief.", now],
    ]);
  });

  it("exports every turn of a checkout thread longer than one conversation page", async () => {
    const checkoutThreadId = "00000000-0000-4000-8000-000000000903";
    const uuid = (kind: string, index: number) =>
      `${kind}0000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
    const turns = Array.from({ length: 130 }, (_, index) => ({
      operationId: uuid("1", index),
      providerInstanceId: "50000000-0000-4000-8000-000000000001",
      modelId: "model",
      sessionId: "60000000-0000-4000-8000-000000000001",
      ...(index === 129
        ? {
            reviewPreview: {
              capture: {
                final: true,
                changedFiles: { total: 1, truncated: false, files: [{ path: "src/entry.ts" }] },
                diff: { contentId: "captured-diff" },
              },
            },
          }
        : {}),
      prompt: { contentId: uuid("2", index), digest: "a".repeat(64), byteLength: 1 },
      assistant: [{ contentId: uuid("3", index), digest: "b".repeat(64), byteLength: 1 }],
      status: "completed",
      startedAt: now,
      updatedAt: now,
    }));
    const pages: Array<number> = [];
    const code = {
      readThread: async () => ({
        threadId: checkoutThreadId,
        title: "Long Code thread",
        projectId: decodeProjectId(projectId),
        version: 1,
        lastSequence: 1,
        providerInstanceId: "50000000-0000-4000-8000-000000000001",
        modelId: "model",
        createdAt: now,
        updatedAt: now,
      }),
      // The forward read, a page at a time from the oldest turn.
      conversation: async (
        _windowId: unknown,
        _threadId: unknown,
        afterCursor: number,
        limit: number,
      ) => {
        pages.push(afterCursor);
        const page = turns.slice(afterCursor, afterCursor + limit);
        return {
          version: 3,
          threadId: checkoutThreadId,
          turns: page,
          nextCursor: afterCursor + page.length,
          hasMore: afterCursor + page.length < turns.length,
        };
      },
      readEvidence: async (
        _windowId: unknown,
        _threadId: unknown,
        _operationId: unknown,
        contentId: string,
      ) => {
        if (contentId === "captured-diff")
          return {
            bytes: new TextEncoder().encode("+captured change sk-ant-api03-" + "a".repeat(80)),
          };
        const index = Number(contentId.slice(-12));
        return {
          bytes: new TextEncoder().encode(
            `${contentId.startsWith("2") ? "Prompt" : "Reply"} ${index}`,
          ),
        };
      },
    } as unknown as ThreadExportCheckoutPort;

    const outcome = await service({ code }).exportThread(windowId as never, "local-window", {
      mode: "code",
      threadId: checkoutThreadId,
    });

    expect(outcome.kind).toBe("exported");
    if (outcome.kind !== "exported") return;
    expect(pages).toEqual([0, 100]);
    expect(outcome.bundle.transcript.entries).toHaveLength(260);
    expect(outcome.bundle.transcript.entries.at(0)?.text).toBe("Prompt 1");
    expect(outcome.bundle.transcript.entries.at(-1)?.text).toBe("Reply 130");
    const snapshot = await service({ code }).shareSnapshot(decodeWindowId(windowId), {
      mode: "code",
      threadId: checkoutThreadId,
    });
    const text = JSON.stringify(snapshot?.blocks);
    expect(text).toContain("60 earlier messages omitted");
    expect(text).toContain("Reply 130");
    expect(text).toContain("src/entry.ts");
    expect(text).toContain("+captured change");
    expect(text).toMatch(/Changes from \d+ turns are not in this copy\./);
    expect(text).not.toContain("sk-ant-api03-");
    expect(text).not.toContain("captured-diff");
  });

  it("exports a folder thread a person marked Done without an evidence note", async () => {
    const fixture = workFixture();
    const { completionEvidence: _note, ...withoutNote } = fixture.thread;
    const outcome = await service({
      work: { ...fixture, thread: { ...withoutNote, completionConfirmed: true } },
    }).exportThread(windowId as never, "local-window", { mode: "work", threadId: folderThreadId });
    expect(outcome.kind).toBe("exported");
    if (outcome.kind !== "exported") return;
    expect(outcome.bundle.evidence).not.toHaveProperty("completion");
  });

  it("exports every turn of a folder thread longer than one transcript answer carries", async () => {
    const fixture = workFixture();
    const turns = Array.from({ length: 65 }, (_, index) => ({
      ...fixture.turns[0]!,
      requestId: `aaaaaaaa-aaaa-4aaa-8aaa-${String(index + 1).padStart(12, "0")}`,
      prompt: `Prompt ${index + 1}`,
      transcript: [{ role: "user", text: `Prompt ${index + 1}` }],
    })) as unknown as ReadonlyArray<FolderTurnState>;

    const outcome = await service({ work: { thread: fixture.thread, turns } }).exportThread(
      windowId as never,
      "local-window",
      { mode: "work", threadId: folderThreadId },
    );

    expect(outcome.kind).toBe("exported");
    if (outcome.kind !== "exported") return;
    expect(outcome.bundle.transcript.entries).toHaveLength(65);
    expect(outcome.bundle.transcript.entries.at(0)?.text).toBe("Prompt 1");
    expect(outcome.bundle.transcript.entries.at(-1)?.text).toBe("Prompt 65");
  });
});
