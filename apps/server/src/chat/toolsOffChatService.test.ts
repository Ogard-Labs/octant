import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeChatAttachmentId,
  decodeMentionableThreadId,
  decodeProviderCatalogSnapshot,
  decodeProviderInstance,
  decodeWindowId,
  type ChatThread,
  type ProviderCatalogSnapshot,
  type ProviderInstance,
} from "@octant/contracts";
import { ManagedRuntime } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { ContextHarnessService } from "../context/contextHarnessService";
import { makeProviderCapacityScheduler } from "../context/contextRuntime";
import { ChatProjection } from "../persistence/chatProjection";
import { makePersistenceLive, Persistence } from "../persistence/persistenceService";
import { rebuildProjection } from "../persistence/projection";
import type { OllamaFetch } from "../providers/ollamaEndpoint";
import type { SpendCeilingService } from "../spendCeilingService";
import { ChatService } from "./chatService";
import { ResearchRouter } from "./research/researchRouter";
import { createChatThreadMentionDirectory } from "./threadMentionService";
import { ThreadWorkService } from "./threadWorkService";
import { ToolsOffChatService } from "./toolsOffChatService";

const now = "2026-12-18T08:00:00.000Z";
const clock = () => now;
const baseUrl = "http://127.0.0.1:11434";
const creation = {
  toolsOff: true,
  title: "Plain conversation",
  providerInstanceId: "84000000-0000-4000-8000-000000000003",
  modelId: "local:latest",
};
const instance = decodeProviderInstance({
  id: creation.providerInstanceId,
  displayName: "Local",
  driverKind: "ollama",
  configuration: { kind: "ollama-native-http", baseUrl },
  enabled: true,
  environmentPolicy: "inherit-host",
  version: 1,
  createdAt: now,
  updatedAt: now,
});
const model = {
  id: creation.modelId,
  displayName: "Local text",
  source: "discovered",
  verification: "verified",
  contextLimit: 8_192,
  reasoning: "unsupported",
  inputModalities: ["text"],
  options: [],
};
const catalog = decodeProviderCatalogSnapshot({
  instanceId: creation.providerInstanceId,
  models: [model],
  // Proving that another turn can use tools must never put them on this one.
  verifiedToolModelIds: [creation.modelId],
  manualModelOrder: [],
  invalidated: false,
  version: 1,
  updatedAt: now,
});
const signal = new AbortController().signal;

function message(thread: ChatThread, prompt = "Hello") {
  return {
    threadId: thread.id,
    submissionId: randomUUID(),
    expectedVersion: thread.version,
    prompt,
  };
}

function reply(extra: Record<string, unknown> = {}, doneReason = "stop") {
  return new Response(
    JSON.stringify({
      model: creation.modelId,
      message: { role: "assistant", content: "Text reply", ...extra },
      done: true,
      done_reason: doneReason,
      prompt_eval_count: 4,
      eval_count: 2,
    }) + "\n",
  );
}

async function fixture(directory?: string) {
  const dataDirectory = directory ?? mkdtempSync(join(tmpdir(), "octant-tools-off-"));
  const runtime = ManagedRuntime.make(makePersistenceLive({ dataDirectory, clock }));
  let closed = false;
  async function close() {
    if (!closed) await runtime.dispose();
    closed = true;
  }
  onTestFinished(async () => {
    await close();
    if (directory === undefined) rmSync(dataDirectory, { recursive: true, force: true });
  });
  const store = await runtime.runPromise(Persistence);
  const readProviderInstance = vi.fn((): ProviderInstance | undefined => instance);
  const readProviderCatalog = vi.fn((): ProviderCatalogSnapshot | undefined => catalog);
  const readChatThreadView = vi.fn(store.readChatThreadView);
  const persistence = { ...store, readProviderInstance, readProviderCatalog, readChatThreadView };
  const capacityScheduler = makeProviderCapacityScheduler({
    now: () => Date.parse(now),
    random: () => 0.5,
    maxRetryJitterMs: 0,
    ambiguousReservationTtlMs: 60_000,
  });
  const options = { persistence, clock, uuid: randomUUID, capacityScheduler };
  const forbidden = vi.fn((): never => {
    throw new Error("Ordinary Chat execution entered a restricted thread.");
  });
  const ordinary = new ChatService({
    ...options,
    dataDirectory,
    threadWork: new ThreadWorkService(options),
    contextHarness: new ContextHarnessService(options),
    researchRouter: new ResearchRouter({ webSearch: { search: forbidden } }),
    driver: forbidden,
    verifyModelToolsOnFirstUse: forbidden,
    newThreadOfferIds: forbidden,
    resolveAppManagedTools: forbidden,
    resolveComputerUseTools: forbidden,
    resolveExtensionSelectionContext: forbidden,
    resolveHostRunTools: forbidden,
    resolveThreadMentionContext: forbidden,
    resolveSideChatSourceContext: forbidden,
    describeImages: forbidden,
    personMemoryBlock: forbidden,
    octantInstructionBlocks: forbidden,
  });
  const fetch = vi.fn<OllamaFetch>(async () => reply());
  const spendCeiling = {
    admit: vi.fn<SpendCeilingService["admit"]>(() => ({
      status: "admitted",
      reservedTokens: 0,
      reservations: [],
    })),
    settle: vi.fn(),
    abandon: vi.fn(),
  };
  const recordUsage = vi.fn();
  const localPersonAuthorized = vi.fn(() => true);
  const service = new ToolsOffChatService({
    ...options,
    fetch,
    spendCeiling,
    recordUsage,
    localPersonAuthorized,
  });
  return {
    service,
    capacityScheduler,
    ordinary,
    persistence,
    fetch,
    forbidden,
    spendCeiling,
    recordUsage,
    localPersonAuthorized,
    dataDirectory,
    close,
  };
}

describe("Tools off Chat", () => {
  it("sends only this thread's completed text across restart and projection rebuild", async () => {
    const first = await fixture();
    const thread = first.service.create(creation);
    expect(thread).toMatchObject({
      toolsOff: true,
      restartContinuationOff: true,
      researchEnabled: false,
    });
    expect(thread.projectId).toBeUndefined();
    expect(thread.offeredExtensionIds).toBeUndefined();
    const input = message(thread);
    const turn = await first.service.send(input, signal);
    expect(turn.attempts[0]).toMatchObject({
      outcome: "completed",
      usage: { inputTokens: 4, outputTokens: 2 },
    });
    expect(turn.attempts[0]).not.toHaveProperty("resumeCursor");
    expect(await first.service.send(input, signal)).toEqual(turn);
    await expect(
      first.service.send({ ...input, prompt: "Different" }, signal),
    ).rejects.toMatchObject({
      failure: { category: "invalid" },
    });
    expect(first.fetch).toHaveBeenCalledTimes(1);
    expect(first.fetch).toHaveBeenCalledWith(
      baseUrl + "/api/chat",
      expect.objectContaining({
        redirect: "manual",
        method: "POST",
      }),
    );
    expect(first.spendCeiling.settle).toHaveBeenCalledWith(
      expect.objectContaining({ observedTokens: 6 }),
    );
    expect(first.recordUsage).toHaveBeenCalledOnce();
    expect(first.forbidden).not.toHaveBeenCalled();
    await first.close();

    const second = await fixture(first.dataDirectory);
    rebuildProjection({
      connection: second.persistence.connection,
      journal: second.persistence.journal,
      projection: new ChatProjection(),
      clock,
    });
    const restored = second.ordinary.read(thread.id).thread;
    expect(restored.toolsOff).toBe(true);
    await expect(
      second.ordinary.execute({ kind: "send-chat-turn", ...message(restored) }),
    ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
    const next = await second.service.send(message(restored, "Again"), signal);
    expect(next.attempts[0]?.providerSessionId).not.toBe(turn.attempts[0]?.providerSessionId);
    expect(next.attempts[0]?.outcome).toBe("completed");
    expect(second.fetch).toHaveBeenCalledOnce();
    expect(JSON.parse(String(second.fetch.mock.calls[0]?.[1]?.body))).toEqual({
      model: creation.modelId,
      messages: [
        { role: "user", content: "Hello" },
        { role: "assistant", content: "Text reply" },
        { role: "user", content: "Again" },
      ],
      options: { num_ctx: 8_192, num_predict: 1_024 },
      stream: true,
    });
    expect(second.forbidden).not.toHaveBeenCalled();
    expect(existsSync(join(first.dataDirectory, "scratch", thread.id))).toBe(false);
  });

  it("refuses incompatible accounts and unverified catalogues before context or spend", async () => {
    const { service, persistence, fetch, spendCeiling } = await fixture();
    const thread = service.create(creation);
    const input = message(thread);
    for (const unavailable of [
      undefined,
      decodeProviderInstance({ ...instance, enabled: false }),
      decodeProviderInstance({
        ...instance,
        driverKind: "pi",
        configuration: { kind: "pi-rpc", binaryPath: "/opt/bin/pi" },
      }),
      decodeProviderInstance({
        ...instance,
        configuration: { kind: "ollama-native-http", baseUrl: "https://example.test" },
      }),
    ]) {
      persistence.readProviderInstance.mockReturnValue(unavailable);
      expect(() => service.create(creation)).toThrow(/verified local text/);
      await expect(service.send(input, signal)).rejects.toMatchObject({
        failure: { category: "unsupported" },
      });
    }
    persistence.readProviderInstance.mockReturnValue(instance);
    for (const unavailable of [
      undefined,
      { ...catalog, invalidated: true },
      { ...catalog, models: [] },
      decodeProviderCatalogSnapshot({
        ...catalog,
        models: [{ ...model, source: "manual", verification: "unverified" }],
      }),
    ]) {
      persistence.readProviderCatalog.mockReturnValue(unavailable);
      expect(() => service.create(creation)).toThrow(/verified local text/);
      await expect(service.send(input, signal)).rejects.toMatchObject({
        failure: { category: "unsupported" },
      });
    }
    expect(persistence.readChatThreadView).not.toHaveBeenCalled();
    expect(spendCeiling.admit).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(persistence.readChatThreads()).toEqual([thread]);
  });

  it("keeps legacy commands, mentions, delegation, files and recovery outside the text path", async () => {
    const { service, ordinary, forbidden, fetch, dataDirectory } = await fixture();
    const thread = service.create(creation);
    const target = { threadId: thread.id, expectedVersion: thread.version };
    const attempt = { ...target, turnId: randomUUID(), attemptId: randomUUID() };
    const attachmentId = decodeChatAttachmentId(randomUUID());
    for (const command of [
      { kind: "send-chat-turn", ...target, prompt: "Plain" },
      { kind: "send-chat-turn", ...target, prompt: "File", attachmentIds: [attachmentId] },
      { kind: "retry-chat-turn", ...attempt },
      { kind: "resume-chat-turn", ...attempt },
      { kind: "deliver-chat-agent-result", ...target, runId: randomUUID() },
      { kind: "branch-chat-thread", ...target, turnId: attempt.turnId, title: "Branch" },
      {
        kind: "change-chat-provider",
        ...target,
        providerInstanceId: randomUUID(),
        modelId: "native",
      },
      { kind: "move-chat-thread-account", ...target, providerInstanceId: randomUUID() },
      { kind: "set-chat-thread-usage-limit-handoff", ...target, providerInstanceId: randomUUID() },
      { kind: "select-chat-multi-model-pool", ...target },
      { kind: "set-chat-thread-restart-continuation", ...target, continueAfterRestart: true },
      {
        kind: "change-chat-research",
        ...target,
        researchEnabled: true,
        researchRouting: "automatic",
      },
      {
        kind: "open-chat-follow-up",
        ...target,
        reason: "More",
        origin: "manual",
        triggerSequence: 1,
      },
      { kind: "move-chat-thread", ...target, projectId: randomUUID() },
    ]) {
      await expect(ordinary.execute(command)).rejects.toMatchObject({
        failure: { category: "unauthorized" },
      });
    }
    await expect(
      ordinary.uploadAttachment({
        threadId: thread.id,
        attachmentId,
        displayName: "note.txt",
        mediaType: "text/plain",
        bytes: new Uint8Array([1]),
      }),
    ).rejects.toThrow(/Tools off/);
    await expect(ordinary.readAttachment(thread.id, attachmentId)).rejects.toThrow(/Tools off/);
    await expect(ordinary.discardAttachment(thread.id, attachmentId)).rejects.toThrow(/Tools off/);
    await expect(ordinary.scratchRoot(thread.id)).rejects.toThrow(/Tools off/);
    expect(() => ordinary.sessionCompactionConversation(thread.id)).toThrow(/Tools off/);
    expect(ordinary.idleForMove(thread.id)).toBe(false);
    const directory = createChatThreadMentionDirectory({
      bootstrap: async () => ({ threads: [thread] }),
      read: (id) => ordinary.read(id),
    });
    const windowId = decodeWindowId(randomUUID());
    expect(await directory.listOpenable(windowId)).toEqual([]);
    expect(
      await directory.readTranscript(windowId, decodeMentionableThreadId(thread.id)),
    ).toBeUndefined();
    expect(ordinary.read(thread.id).turns).toEqual([]);
    expect(existsSync(join(dataDirectory, "scratch", thread.id))).toBe(false);
    expect(forbidden).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects extra inputs and revoked authority before the text request", async () => {
    const { service, fetch, localPersonAuthorized, spendCeiling, persistence } = await fixture();
    const thread = service.create(creation);
    const input = message(thread);
    for (const extra of [
      { extensionSelections: [] },
      { attachmentIds: [randomUUID()] },
      { freshContext: true },
      { threadMentionIds: [randomUUID()] },
      { toolsOff: false },
      { hostRun: true },
      { toolCatalogHandoff: true },
    ]) {
      await expect(service.send({ ...input, ...extra }, signal)).rejects.toMatchObject({
        failure: { category: "invalid" },
      });
    }
    localPersonAuthorized.mockReturnValue(false);
    expect(() => service.create(creation)).toThrow(/unavailable/);
    await expect(service.send(input, signal)).rejects.toMatchObject({
      failure: { category: "unauthorized" },
    });
    expect(persistence.readChatThreadView).not.toHaveBeenCalled();
    expect(spendCeiling.admit).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("honours spend refusal and abandons an admitted request if authority is withdrawn", async () => {
    const {
      service,
      ordinary,
      fetch,
      spendCeiling,
      recordUsage,
      localPersonAuthorized,
      capacityScheduler,
    } = await fixture();
    const released = vi.spyOn(capacityScheduler, "releaseUnstarted");
    const started = vi.spyOn(capacityScheduler, "markRunning");
    const thread = service.create(creation);
    const input = message(thread);
    spendCeiling.admit.mockReturnValueOnce({
      status: "refused",
      refusal: {
        kind: "exhausted",
        scopeKind: "thread",
        scopeId: thread.id,
        dimension: "turns",
        recovery: ["raise-ceiling"],
        message: "No more turns.",
      },
    });
    await expect(service.send(input, signal)).rejects.toThrow("No more turns.");
    expect(ordinary.read(thread.id).turns).toEqual([]);
    localPersonAuthorized.mockReturnValueOnce(true).mockReturnValueOnce(false);
    const refused = await service.send(input, signal);
    expect(refused.attempts[0]).toMatchObject({ outcome: "failed", responseRefs: [] });
    expect(spendCeiling.abandon).toHaveBeenCalledOnce();
    expect(spendCeiling.settle).not.toHaveBeenCalled();
    expect(started).not.toHaveBeenCalled();
    expect(released).toHaveBeenCalledTimes(2);
    expect(recordUsage).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("revalidates the provider immediately before transport dispatch", async () => {
    const { service, fetch, persistence, spendCeiling } = await fixture();
    const thread = service.create(creation);
    const sending = service.send(message(thread), signal);
    persistence.readProviderCatalog.mockReturnValue({ ...catalog, invalidated: true });
    const refused = await sending;
    expect(refused.attempts[0]).toMatchObject({ outcome: "failed", responseRefs: [] });
    expect(fetch).not.toHaveBeenCalled();
    expect(spendCeiling.abandon).toHaveBeenCalledOnce();
  });

  it("never resumes an interrupted request or accepts a late completion after recovery", async () => {
    const { service, ordinary, fetch, forbidden } = await fixture();
    const thread = service.create(creation);
    const input = message(thread);
    const pending = Promise.withResolvers<Response>();
    fetch.mockReturnValueOnce(pending.promise);
    const sending = service.send(input, signal);
    await Promise.resolve();
    expect(fetch).toHaveBeenCalledOnce();
    const [turn] = ordinary.read(thread.id).turns;
    const attempt = turn?.attempts[0];
    if (turn === undefined || attempt === undefined) throw new Error("Missing in-flight attempt.");
    expect(
      ordinary.restartContinuationReadiness({
        threadId: thread.id,
        turnId: turn.id,
        attemptId: attempt.id,
      }),
    ).toEqual({ kind: "settled" });
    expect(await ordinary.reapStaleProviderSessions({ staleAfterMs: 0 })).toEqual({
      reaped: 1,
      resumable: 0,
      cutOff: [],
    });
    pending.resolve(reply());
    await expect(sending).rejects.toThrow();
    const recovered = await service.send(input, signal);
    expect(recovered.attempts[0]).toMatchObject({ outcome: "interrupted", responseRefs: [] });
    expect(fetch).toHaveBeenCalledOnce();
    expect(forbidden).not.toHaveBeenCalled();
  });

  it("settles reported token usage even when a truncated response cannot be published", async () => {
    const { service, fetch, recordUsage, spendCeiling } = await fixture();
    const thread = service.create(creation);
    fetch.mockResolvedValueOnce(reply({}, "length"));
    const turn = await service.send(message(thread), signal);
    const usage = { inputTokens: 4, outputTokens: 2 };
    expect(turn.attempts[0]).toMatchObject({ outcome: "failed", responseRefs: [], usage });
    expect(recordUsage).toHaveBeenCalledWith(expect.anything(), expect.objectContaining(usage));
    expect(spendCeiling.settle).toHaveBeenCalledWith(
      expect.objectContaining({ observedTokens: 6 }),
    );
  });

  it("discards an entire reply containing a tool request and never resubmits it", async () => {
    const { service, ordinary, fetch, recordUsage, forbidden } = await fixture();
    const thread = service.create(creation);
    const input = message(thread);
    fetch.mockResolvedValueOnce(
      reply({ tool_calls: [{ function: { name: "shell", arguments: {} } }] }),
    );
    const turn = await service.send(input, signal);
    expect(turn.attempts[0]).toMatchObject({ outcome: "failed", responseRefs: [] });
    expect(await service.send(input, signal)).toEqual(turn);
    expect(fetch).toHaveBeenCalledOnce();
    expect(recordUsage).toHaveBeenCalledWith(expect.anything(), undefined);
    const view = ordinary.read(thread.id);
    expect(view.contents.map((item) => item.body)).toEqual(["Hello"]);
    await service.send(message(view.thread, "Next"), signal);
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body)).messages).toEqual([
      { role: "user", content: "Next" },
    ]);
    expect(forbidden).not.toHaveBeenCalled();
  });
});
