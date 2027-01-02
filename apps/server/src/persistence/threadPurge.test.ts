import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { createHash, randomUUID } from "node:crypto";
import { connectorAppKeeper, connectorAppPageDigest } from "./threadConnectorAppStore";
import { writeThreadConnectorAppNote } from "./threadConnectorAppNoteStore";
import { PROJECT_INSTRUCTIONS_AGGREGATE_TYPE } from "@octant/contracts/octant-instructions";
import { OctantInstructionsStore } from "../octantInstructions/octantInstructionsStore";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeBrowserThreadId,
  decodeThreadWithoutFolder,
  decodeThreadId,
  decodeCodeCheckoutId,
  decodeEventActor,
  decodeImageGenerationScopeId,
  decodeProjectId,
  ReplayCursor,
} from "@octant/contracts";
import { decodeHostExportUsageRow } from "@octant/contracts";
import {
  CODE_LANGUAGE_SERVER_APPROVAL_AGGREGATE,
  CODE_LANGUAGE_SERVER_EGRESS_AGGREGATE,
  CODE_LANGUAGE_SERVER_EVENT_NAMES,
} from "@octant/contracts/code-language";
import {
  THREAD_READ_POSITION_AGGREGATE_TYPE,
  THREAD_READ_POSITION_EVENT_NAMES,
} from "@octant/contracts/thread-read-positions";
import { decodeThreadRetentionThreadId } from "@octant/contracts/thread-retention";
import {
  THREAD_SECRET_AGGREGATE_TYPE,
  THREAD_SECRET_EVENT_NAME,
} from "@octant/contracts/thread-secrets";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AgentMessageProjection,
  hydrateAgentMessageProjectionFromJournal,
} from "../agentMessage/agentMessageProjection";
import { BrowserCaptureStore } from "../browser/browserCaptureStore";
import { FolderlessAttachmentStore } from "../folderless/folderlessAttachmentStore";
import { ExternalContentIngestionStore } from "../context/externalContentIngestionStore";
import { readThreadExternalContentTaint } from "../context/externalContentTaintProjection";
import { CheckoutAttachmentStore } from "../checkout/checkoutAttachmentStore";
import { CodeEvidenceStore } from "../checkout/codeEvidenceStore";
import { CODE_OPERATION_EVENT_RECORDED } from "../checkout/codeOperationEventStore";
import { LanguageServerApprovalStore } from "../checkout/languageServerApprovals";
import { DebugConfigurationApprovalStore } from "../checkout/debugConfigurationApprovals";
import { DebugSessionRecords } from "../checkout/debugSessionRecords";
import {
  CODE_DEBUG_CONFIGURATION_AGGREGATE,
  CODE_DEBUG_EGRESS_AGGREGATE,
  CODE_DEBUG_EVENT_NAMES,
  CODE_DEBUG_SESSION_AGGREGATE,
  decodeCodeDebugConfiguration,
  decodeCodeDebugConfigurationDigest,
  decodeCodeDebugSessionId,
} from "@octant/contracts/code-debug";
import { GeneratedImageStore } from "../image/generatedImageStore";
import { FolderAttachmentStore } from "../folder/folderAttachmentStore";
import { purgeThreadContent, writeFolderlessContent } from "./folderlessThreadProjection";
import { readThreadToolCallRecords, writeThreadToolCallPart } from "./threadToolCallRecordStore";
import { flushDerivedViews, Journal } from "./journal";
import { applyMigrations, MIGRATIONS } from "./migrations";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import { recordAgentRunTurnUsage } from "../agentRun/agentRunUsageLedger";
import { rebuildProjection } from "./projection";
import { verifyDatabase } from "./recovery";
import { readProjectMemory } from "./projectProjection";
import { toSafeExportRow } from "./usageExport";
import { queryUsageRecords, readAllUsageRecords } from "./usageProjection";
import { openSqlite, type SqliteConnection } from "./sqlitePort";
import { purgeThreadArtifacts } from "./threadArtifactPurge";
import { THREAD_STREAM_BY_ROUTE } from "./threadIdentity";
import { erasePurgedProjectData, erasePurgedThread } from "./threadPurge";
import { recognizedManagedWorktreeRoots } from "../checkout/managedWorktreeService";
import { ThreadCheckpointProjection } from "./threadCheckpointProjection";
import { ThreadRetentionService } from "../threadRetentionService";

const directories: Array<string> = [];
const now = "2026-08-19T12:00:00.000Z";
const projectId = "c3630000-0000-4000-8000-000000000010";
const actorId = "c3630000-0000-4000-8000-0000000000a1";
const providerId = "c3630000-0000-4000-8000-0000000000a2";

const threads = {
  chat: {
    id: "c3630000-0000-4000-8000-000000000001",
    mode: "chat" as const,
    marker: "marker-chat-violet-ledger",
  },
  work: {
    id: "c3630000-0000-4000-8000-000000000002",
    mode: "work" as const,
    marker: "marker-work-amber-ledger",
  },
  code: {
    id: "c3630000-0000-4000-8000-000000000003",
    mode: "code" as const,
    marker: "marker-code-indigo-ledger",
  },
} as const;

const controlThreadId = "c3630000-0000-4000-8000-000000000004";
const controlMarker = "marker-control-kept-ledger";

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("thread purge sweep", () => {
  it("erases child Browser permission history with its parent thread and preserves another run's history", async () => {
    const harness = openHarness();
    seedCheckoutThreadProjection(harness, threads.code.id);
    seedControlThread(harness);
    const purgedRun = uuidFor("code", "browser-child");
    const keptRun = uuidFor("chat", "browser-control");
    for (const [runId, threadId] of [
      [purgedRun, threads.code.id],
      [keptRun, controlThreadId],
    ] as const) {
      insertEvent(harness.connection, "agent-run", runId, {
        run: { id: runId, parentThreadId: threadId },
      });
      const grantId = uuidFor(runId, "permission");
      insertEvent(
        harness.connection,
        "browser-session-permission",
        grantId,
        {
          kind: "granted",
          grant: {
            grantId,
            target: { grantee: { kind: "child", runId }, label: `Private child task ${runId}` },
          },
        },
        "browser.session-granted@1",
      );
      insertEvent(
        harness.connection,
        "browser-session-permission",
        grantId,
        {
          kind: "revoked",
          grant: { grantId },
        },
        "browser.session-revoked@1",
        2,
      );
    }

    await purgeThread(harness, "code", threads.code.id);

    const remaining = harness.connection
      .prepare(
        "SELECT aggregate_id, aggregate_version FROM event_journal WHERE stream = 'browser-session-permission' ORDER BY aggregate_version",
      )
      .all();
    expect(remaining).toEqual([
      { aggregate_id: uuidFor(keptRun, "permission"), aggregate_version: 1 },
      { aggregate_id: uuidFor(keptRun, "permission"), aggregate_version: 2 },
    ]);
  });

  it("purges check waits, repository selections and saved file metadata only for their owning thread", async () => {
    const harness = openHarness();
    seedCheckoutThreadProjection(harness, threads.code.id);
    seedControlThread(harness);
    for (const threadId of [threads.code.id, controlThreadId]) {
      insertEvent(
        harness.connection,
        "code-check-wait",
        uuidFor(threadId, "wait"),
        { threadId, generation: uuidFor(threadId, "wait"), outcome: "waiting" },
        "thread.checkout.check-wait-recorded@1",
      );
      insertEvent(
        harness.connection,
        "checkout-repositories",
        threadId,
        { threadId, repositories: [] },
        "thread.repositories-selected@1",
      );
      insertEvent(
        harness.connection,
        "code-file",
        uuidFor(threadId, "file"),
        { kind: "file-reference-updated", file: { threadId } },
        "thread.checkout.file-reference-updated@1",
      );
    }
    await purgeThread(harness, "code", threads.code.id);
    expect(
      harness.connection
        .prepare(
          "SELECT aggregate_id FROM event_journal WHERE stream IN ('code-check-wait','checkout-repositories','code-file') ORDER BY stream",
        )
        .all(),
    ).toEqual([
      { aggregate_id: controlThreadId },
      { aggregate_id: uuidFor(controlThreadId, "wait") },
      { aggregate_id: uuidFor(controlThreadId, "file") },
    ]);
  });

  it("erases a helper result steered into a purged thread's running turn and keeps another thread's", async () => {
    const harness = openHarness();
    seedCheckoutThreadProjection(harness, threads.code.id);
    seedControlThread(harness);
    for (const threadId of [threads.code.id, controlThreadId]) {
      insertEvent(
        harness.connection,
        "agent-result-steering",
        uuidFor(threadId, "steered"),
        { kind: "agent-result-steered", threadId, turnKey: "turn", body: `steered ${threadId}` },
        "agent.result-steered@1",
      );
    }

    await purgeThread(harness, "code", threads.code.id);

    const remaining = harness.connection
      .prepare(
        "SELECT json_extract(payload_json, '$.threadId') AS threadId FROM event_journal WHERE stream = 'agent-result-steering'",
      )
      .all();
    expect(remaining).toEqual([{ threadId: controlThreadId }]);
  });

  it("refuses a remote principal and a purge that was not confirmed", async () => {
    const harness = openHarness();
    const scope = {
      kind: "thread" as const,
      mode: "chat" as const,
      threadId: decodeThreadRetentionThreadId(threads.chat.id),
    };
    expect(await harness.service.purge({ scope, confirm: true }, "remote-device")).toMatchObject({
      kind: "refused",
      reason: "unauthorized",
    });
    expect(await harness.service.purge({ scope, confirm: false }, "local-window")).toMatchObject({
      kind: "refused",
      reason: "confirmation-required",
    });
  });

  it("leaves no trace of a purged thread except the scopes the outcome says it kept", async () => {
    const harness = openHarness();
    seedControlThread(harness);
    for (const thread of Object.values(threads)) seedThreadTraces(harness, thread);
    seedProjectMemory(harness.connection);

    const retained = new Set<string>();
    for (const thread of Object.values(threads)) {
      const outcome = await harness.service.purge(
        {
          scope: {
            kind: "thread",
            mode: thread.mode,
            threadId: decodeThreadRetentionThreadId(thread.id),
          },
          confirm: true,
        },
        "local-window",
      );
      expect(outcome).toMatchObject({ operation: "purge-threads" });
      if (!("retained" in outcome)) throw new Error("purge did not report retained scopes");
      for (const scope of outcome.retained) retained.add(scope);
      expect(existsSync(join(harness.directory, "runtime-scratch", thread.id))).toBe(false);
    }

    const hits = scanHost(
      harness.connection,
      harness.directory,
      Object.values(threads).flatMap((thread) => [thread.id, thread.marker]),
    );
    const unexplained = hits.filter((hit) => {
      const scope = classifyHit(hit);
      return scope === undefined || !retained.has(scope);
    });
    expect(unexplained.map(formatHit)).toEqual([]);
    expect(readControl(harness.connection)).toBe(controlMarker);
    // Another thread's tool-call records are not the purged threads' to take.
    expect(
      readThreadToolCallRecords(harness.connection, {
        mode: "chat",
        threadId: controlThreadId,
        turnId: toolCallTurnId,
      }).map((record) => record.output?.text),
    ).toEqual([controlMarker]);
    expect(sharedWorktreeRemains(harness.directory)).toBe(true);
    // De-linked usage rows keep their aggregates but carry no thread identity.
    expect(usageRowsByThread(harness.connection)).toBe(0);
    expect(usageRowsDeLinked(harness.connection)).toBe(3);
    // Retained spend stays readable everywhere the host reads usage: the full
    // ledger, the unfiled read, and the host export, which must not drop a
    // de-linked row as unrepresentable.
    const ledger = readAllUsageRecords(harness.connection);
    expect(ledger.map((record) => record.subject)).toEqual([
      expect.objectContaining({ deLinked: true }),
      expect.objectContaining({ deLinked: true }),
      expect.objectContaining({ deLinked: true }),
    ]);
    expect(ledger.reduce((total, record) => total + record.inputTokens, 0)).toBe(9);
    expect(
      queryUsageRecords(harness.connection, {}, 100, 0, { kind: "unfiled" }).records,
    ).toHaveLength(3);
    expect(
      queryUsageRecords(harness.connection, {}, 100, 0, {
        kind: "projects",
        projectIds: [projectId],
      }).records,
    ).toHaveLength(0);
    expect(
      ledger.map((record) => decodeHostExportUsageRow(toSafeExportRow(record)).subjectId),
    ).toEqual([null, null, null]);
    // Project memory is Project data: the entry survives a thread purge, but
    // its provenance no longer names the purged thread.
    expect(projectMemoryEntriesRemain(harness.connection)).toBeGreaterThan(0);
    expect(projectMemoryNamesThread(harness.connection, threads.code.id)).toBe(false);
  });

  it("keeps Code text another thread also uses until that thread is purged too", async () => {
    const harness = openHarness();
    const evidence = new CodeEvidenceStore({ connection: harness.connection });
    const shared = evidence.put("bun run test");
    const own = evidence.put("a reply only the first thread has");
    for (const threadId of [threads.code.id, controlThreadId]) {
      seedCheckoutThreadProjection(harness, threadId);
      insertOperationEvent(harness.connection, threadId, { prompt: shared });
    }
    insertOperationEvent(harness.connection, threads.code.id, { content: own });

    await purgeThread(harness, "code", threads.code.id);

    expect(evidence.read(own)).toBeUndefined();
    expect(evidence.read(shared)).toBe("bun run test");

    await purgeThread(harness, "code", controlThreadId);
    expect(evidence.read(shared)).toBeUndefined();
  });

  it("keeps the same words just sent to another thread, whose turn names them only once it starts", async () => {
    const harness = openHarness();
    const evidence = new CodeEvidenceStore({ connection: harness.connection });
    for (const threadId of [threads.code.id, controlThreadId])
      seedCheckoutThreadProjection(harness, threadId);
    insertOperationEvent(harness.connection, threads.code.id, {
      prompt: evidence.put("run the tests", { sentFor: decodeThreadId(threads.code.id) }),
    });
    const sent = evidence.put("run the tests", { sentFor: decodeThreadId(controlThreadId) });

    await purgeThread(harness, "code", threads.code.id);
    expect(evidence.read(sent)).toBe("run the tests");

    await purgeThread(harness, "code", controlThreadId);
    expect(evidence.read(sent)).toBeUndefined();
  });

  it("counts the room of purged Code text as free", async () => {
    const harness = openHarness();
    const evidence = new CodeEvidenceStore({ connection: harness.connection, maxEntries: 1 });
    seedCheckoutThreadProjection(harness, threads.code.id);
    insertOperationEvent(harness.connection, threads.code.id, {
      prompt: evidence.put("the purged prompt"),
    });
    expect(() => evidence.put("the next prompt")).toThrow();

    await purgeThread(harness, "code", threads.code.id);
    evidence.reconcileCapacity();

    expect(evidence.read(evidence.put("the next prompt"))).toBe("the next prompt");
  });

  // The ledger outlives a purge and can mention a stored text's id inside a
  // longer name. That mention is no use of the text and must not keep it.
  it("does not keep a purged thread's Code text because the context ledger mentions its id", async () => {
    const harness = openHarness();
    const evidence = new CodeEvidenceStore({ connection: harness.connection });
    const prompt = evidence.put("the purged prompt");
    seedCheckoutThreadProjection(harness, threads.code.id);
    insertOperationEvent(harness.connection, threads.code.id, { prompt });
    insertEvent(harness.connection, "context-ledger", randomUUID(), {
      sources: [{ referenceId: `operation:user:${prompt.contentId}` }],
    });

    await purgeThread(harness, "code", threads.code.id);

    expect(evidence.read(prompt)).toBeUndefined();
    expect(
      harness.connection
        .prepare("SELECT COUNT(*) AS count FROM event_journal WHERE stream = 'context-ledger'")
        .get(),
    ).toEqual({ count: 1 });
  });

  it("leaves a thread's Code text and events together when the erase fails", async () => {
    const harness = openHarness();
    const evidence = new CodeEvidenceStore({ connection: harness.connection });
    const prompt = evidence.put("still whole");
    seedCheckoutThreadProjection(harness, threads.code.id);
    insertOperationEvent(harness.connection, threads.code.id, { prompt });
    harness.connection.exec(
      `CREATE TRIGGER refuse_text_erase BEFORE DELETE ON checkout_evidence_content_store
       BEGIN SELECT RAISE(ABORT, 'refused'); END`,
    );

    expect(() =>
      erasePurgedThread({
        connection: harness.connection,
        mode: "code",
        threadId: decodeThreadRetentionThreadId(threads.code.id),
      }),
    ).toThrow("refused");

    expect(evidence.read(prompt)).toBe("still whole");
    expect(
      harness.connection
        .prepare(
          "SELECT COUNT(*) AS count FROM event_journal WHERE json_extract(payload_json, '$.threadId') = ?",
        )
        .get(threads.code.id),
    ).toEqual({ count: 1 });
  });

  // Receipts journaled before mirror folders were stored by their real path
  // can name a folder through a link. Purge must not delete through it, and
  // it used to leave those files without a word in its report.
  it("names the mirrored files it leaves in a folder that now opens through a link, and deletes none of them", async () => {
    const harness = openHarness();
    const thread = threads.chat;
    seedFolderlessThreadProjection(harness, thread.id, thread.marker);
    const base = realpathSync(harness.directory);
    const realFolder = join(base, "mirrors-real");
    const linkedFolder = join(base, "mirrors-link");
    mkdirSync(join(realFolder, "launch"), { recursive: true });
    symlinkSync(realFolder, linkedFolder);
    const paths = ["launch/plan.md", "launch/plan.svg"];
    for (const path of paths) writeFileSync(join(realFolder, path), thread.marker);
    // An earlier receipt names a file a later write already removed as
    // stale, and a second Canvas mirrored into the same folder. Neither may
    // name a file twice or one that is not there.
    seedMirroredCanvas(harness, thread, linkedFolder, [...paths, "launch/old-name.md"]);
    seedMirroredCanvas(harness, thread, linkedFolder, paths, "second-mirrored-canvas");
    const scope = {
      kind: "thread" as const,
      mode: thread.mode,
      threadId: decodeThreadRetentionThreadId(thread.id),
    };

    const outcome = await harness.service.purge({ scope, confirm: true }, "local-window");

    expect(outcome).toMatchObject({
      operation: "purge-threads",
      keptFiles: paths.map((path) => ({
        folder: linkedFolder,
        path,
        reason: "mirror-folder-through-link",
      })),
    });
    expect(outcome).toMatchObject({ keptFileCount: paths.length });
    for (const path of paths)
      expect(readFileSync(join(realFolder, path), "utf8")).toBe(thread.marker);
  });

  // An older receipt can name the folder through a link while a newer one
  // names its real path. The older row is read first; a check made then
  // named a file the newer row went on to delete.
  it("names only what is still on disk once every removal of the purge has run", async () => {
    const harness = openHarness();
    const thread = threads.chat;
    seedFolderlessThreadProjection(harness, thread.id, thread.marker);
    const base = realpathSync(harness.directory);
    const realFolder = join(base, "mirrors-real");
    const linkedFolder = join(base, "mirrors-link");
    mkdirSync(realFolder);
    symlinkSync(realFolder, linkedFolder);
    writeFileSync(join(realFolder, "plan.md"), thread.marker);
    const canvasId = seedMirroredCanvas(harness, thread, linkedFolder, ["plan.md"]);
    seedMirrorReceipt(harness, canvasId, realFolder, ["plan.md"], 2);

    const outcome = await purgeReporting(harness, thread, "local-window");

    expect(existsSync(join(realFolder, "plan.md"))).toBe(false);
    expect(outcome).not.toHaveProperty("keptFiles");
    expect(outcome).not.toHaveProperty("keptFileCount");
  });

  // Removal refuses a path with `..`, `.` or an empty name; a check that
  // joined it would read, and the panel would name, a file outside the folder.
  it("names no file a receipt spells outside its folder", async () => {
    const harness = openHarness();
    const thread = threads.chat;
    seedFolderlessThreadProjection(harness, thread.id, thread.marker);
    const base = realpathSync(harness.directory);
    const realFolder = join(base, "mirrors-real");
    const linkedFolder = join(base, "mirrors-link");
    mkdirSync(realFolder);
    symlinkSync(realFolder, linkedFolder);
    writeFileSync(join(base, "outside.md"), "the person's own file");
    writeFileSync(join(realFolder, "plan.md"), thread.marker);
    seedMirroredCanvas(harness, thread, linkedFolder, ["../outside.md", "./plan.md", "plan.md"]);

    const outcome = await purgeReporting(harness, thread, "local-window");

    expect(outcome).toMatchObject({
      keptFiles: [{ folder: linkedFolder, path: "plan.md" }],
      keptFileCount: 1,
    });
  });

  it("counts a file once when receipts reach its folder through different links", async () => {
    const harness = openHarness();
    const thread = threads.chat;
    seedFolderlessThreadProjection(harness, thread.id, thread.marker);
    const base = realpathSync(harness.directory);
    const realFolder = join(base, "mirrors-real");
    mkdirSync(realFolder);
    symlinkSync(realFolder, join(base, "link-a"));
    symlinkSync(realFolder, join(base, "link-b"));
    writeFileSync(join(realFolder, "plan.md"), thread.marker);
    seedMirroredCanvas(harness, thread, join(base, "link-a"), ["plan.md"]);
    seedMirroredCanvas(
      harness,
      thread,
      join(base, "link-b"),
      ["plan.md"],
      "second-mirrored-canvas",
    );

    const outcome = await purgeReporting(harness, thread, "local-window");

    expect(outcome).toMatchObject({
      // Named by whichever receipt was read first.
      keptFiles: [{ folder: expect.stringMatching(/\/link-[ab]$/), path: "plan.md" }],
      keptFileCount: 1,
    });
  });

  it("counts every file a purge leaves, names no more than the limit, and names none to a paired device", async () => {
    const harness = openHarness();
    const base = realpathSync(harness.directory);
    const realFolder = join(base, "mirrors-real");
    const linkedFolder = join(base, "mirrors-link");
    mkdirSync(realFolder);
    symlinkSync(realFolder, linkedFolder);
    const paths = Array.from({ length: 60 }, (_, index) => `file-${index}.md`);
    for (const path of paths) writeFileSync(join(realFolder, path), "mirrored");
    for (const thread of [threads.chat, threads.code]) {
      if (thread.mode === "chat") seedFolderlessThreadProjection(harness, thread.id, thread.marker);
      else seedCheckoutThreadProjection(harness, thread.id);
      seedMirroredCanvas(harness, thread, linkedFolder, paths);
    }
    const purge = (thread: SeededThread, principal: "local-window" | "person-paired-device") =>
      harness.service.purge(
        {
          scope: {
            kind: "thread",
            mode: thread.mode,
            threadId: decodeThreadRetentionThreadId(thread.id),
          },
          confirm: true,
        },
        principal,
      );

    const local = await purge(threads.chat, "local-window");
    expect(local).toMatchObject({ keptFileCount: 60 });
    expect("keptFiles" in local ? local.keptFiles : undefined).toHaveLength(50);

    const paired = await purge(threads.code, "person-paired-device");
    expect(paired).toMatchObject({ keptFileCount: 60 });
    expect(paired).not.toHaveProperty("keptFiles");
  });

  it.each([
    { purged: "sender", threadId: threads.code.id },
    { purged: "recipient", threadId: threads.chat.id },
  ] as const)(
    "does not bring a message or refusal back after a restart when its $purged was purged",
    async ({ threadId }) => {
      const harness = openHarness();
      seedControlThread(harness);
      seedCheckoutThreadProjection(harness, threads.code.id);
      seedFolderlessThreadProjection(harness, threads.chat.id, threads.chat.marker);
      const message = (n: number) => ({
        messageId: `c3630000-0000-4000-8000-0000000000b${n}`,
        correlationId: `c3630000-0000-4000-8000-0000000000c${n}`,
      });
      const endpoints = { senderThreadId: threads.code.id, recipientThreadId: threads.chat.id };
      const bodyReference = { contentReference: "am-fixture", byteLength: 4 };
      // A message that waits, one that was refused before admission, and one
      // refused after it: each is its own aggregate. A fourth between two
      // threads nobody purged must survive.
      insertEvent(
        harness.connection,
        "agent-message",
        message(1).messageId,
        { kind: "message-sent", ...message(1), ...endpoints, bodyReference, occurredAt: now },
        "agent.message-sent@1",
      );
      insertEvent(
        harness.connection,
        "agent-message",
        message(2).messageId,
        {
          kind: "message-refused",
          ...message(2),
          ...endpoints,
          refuseReason: "unauthorized",
          occurredAt: now,
        },
        "agent.message-refused@1",
      );
      insertEvent(
        harness.connection,
        "agent-message",
        message(3).messageId,
        { kind: "message-sent", ...message(3), ...endpoints, bodyReference, occurredAt: now },
        "agent.message-sent@1",
      );
      insertEvent(
        harness.connection,
        "agent-message",
        message(3).messageId,
        {
          kind: "message-refused",
          ...message(3),
          ...endpoints,
          refuseReason: "recipient-terminal",
          occurredAt: now,
        },
        "agent.message-refused@1",
        2,
      );
      insertEvent(
        harness.connection,
        "agent-message",
        message(4).messageId,
        {
          kind: "message-refused",
          ...message(4),
          senderThreadId: controlThreadId,
          recipientThreadId: "c3630000-0000-4000-8000-0000000000ff",
          refuseReason: "unauthorized",
          occurredAt: now,
        },
        "agent.message-refused@1",
      );
      const mode = threadId === threads.code.id ? "code" : "chat";

      await harness.service.purge(
        {
          scope: { kind: "thread", mode, threadId: decodeThreadRetentionThreadId(threadId) },
          confirm: true,
        },
        "local-window",
      );

      // A restart replays the journal into a fresh projection.
      const projection = new AgentMessageProjection();
      expect(
        hydrateAgentMessageProjectionFromJournal({
          replay: (cursor) =>
            harness.journal.replayAggregateType({
              ...Schema.decodeUnknownSync(ReplayCursor)({
                afterSequence: cursor.afterSequence,
                limit: cursor.limit,
              }),
              aggregateType: cursor.aggregateType ?? "agent-message",
            }),
          projection,
        }),
      ).toBe("ok");
      expect(projection.senderThreadIds()).toEqual(new Set([controlThreadId]));
      expect(projection.messagingFacts(8)).toMatchObject({ refused: 1, openInFlight: 0 });
      expect(
        scanHost(harness.connection, harness.directory, [threadId]).filter((hit) =>
          hit.where.startsWith("aggregate:agent-message"),
        ),
      ).toEqual([]);
    },
  );

  it("erases the Claude resume identity of a purged thread's session and keeps another thread's", async () => {
    const harness = openHarness();
    seedControlThread(harness);
    seedCheckoutThreadProjection(harness, threads.code.id);
    const purgedSession = "c3630000-0000-4000-8000-0000000000d1";
    const keptSession = "c3630000-0000-4000-8000-0000000000d2";
    const neverReadySession = "c3630000-0000-4000-8000-0000000000d3";
    recordProviderSession(harness.connection, "code", threads.code.id, purgedSession);
    // Claude records the identity as its session starts; a turn whose session
    // record could not be journaled afterwards names the session only in the
    // turn's start.
    insertEvent(harness.connection, "code-operation", randomUUID(), {
      threadId: threads.code.id,
      cursor: 1,
      event: { kind: "conversation-turn-started", sessionId: neverReadySession },
    });
    for (const sessionId of [purgedSession, keptSession, neverReadySession]) {
      recordClaudeResumeIdentity(harness.connection, sessionId);
    }

    await purgeThread(harness, "code", threads.code.id);

    expect(claudeResumeIdentitySessions(harness.connection)).toEqual([keptSession]);
  });

  it("erases the replies a purged side task reported back and keeps another thread's", async () => {
    const harness = openHarness();
    seedControlThread(harness);
    seedCheckoutThreadProjection(harness, threads.code.id);
    const offeringThread = "c3630000-0000-4000-8000-0000000000e3";
    for (const [childThreadId, text] of [
      [threads.code.id, threads.code.marker],
      [controlThreadId, "kept reply"],
    ] as const) {
      // The report names its parent; the child is only the aggregate's id.
      insertEvent(
        harness.connection,
        "thread-side-task-reports",
        childThreadId,
        { parentThreadId: offeringThread, title: "Fix stale install docs", text },
        "side-task-report-owed@1",
      );
    }

    await purgeThread(harness, "code", threads.code.id);

    const remaining = harness.connection
      .prepare(`SELECT aggregate_id FROM event_journal WHERE stream = 'thread-side-task-reports'`)
      .all() as ReadonlyArray<{ readonly aggregate_id: string }>;
    expect(remaining.map((row) => row.aggregate_id)).toEqual([controlThreadId]);
  });

  it("erases a purged thread's wake-ups and keeps another thread's", async () => {
    const harness = openHarness();
    seedControlThread(harness);
    seedCheckoutThreadProjection(harness, threads.code.id);
    const purgedWakeup = "c3630000-0000-4000-8000-0000000000e1";
    const keptWakeup = "c3630000-0000-4000-8000-0000000000e2";
    for (const [wakeupId, threadId] of [
      [purgedWakeup, threads.code.id],
      [keptWakeup, controlThreadId],
    ] as const) {
      insertEvent(
        harness.connection,
        "thread-wakeup",
        wakeupId,
        { wakeup: { id: wakeupId, mode: "code", threadId, prompt: threads.code.marker } },
        "thread-wakeup.changed@1",
      );
    }

    await purgeThread(harness, "code", threads.code.id);

    const remaining = harness.connection
      .prepare(`SELECT aggregate_id FROM event_journal WHERE stream = 'thread-wakeup'`)
      .all() as ReadonlyArray<{ readonly aggregate_id: string }>;
    expect(remaining.map((row) => row.aggregate_id)).toEqual([keptWakeup]);
  });

  it("erases what a purged worker asked and keeps another worker's request", async () => {
    const harness = openHarness();
    seedControlThread(harness);
    seedCheckoutThreadProjection(harness, threads.code.id);
    for (const [workerThreadId, summary] of [
      [threads.code.id, threads.code.marker],
      [controlThreadId, "kept request"],
    ] as const) {
      insertEvent(
        harness.connection,
        "coordinator-escalation",
        workerThreadId,
        { escalationId: randomUUID(), summary },
        "coordinator.escalation-raised@1",
      );
    }

    await purgeThread(harness, "code", threads.code.id);

    const remaining = harness.connection
      .prepare(`SELECT aggregate_id FROM event_journal WHERE stream = 'coordinator-escalation'`)
      .all() as ReadonlyArray<{ readonly aggregate_id: string }>;
    expect(remaining.map((row) => row.aggregate_id)).toEqual([controlThreadId]);
  });

  it("erases where a purged thread's work came from and keeps another thread's", async () => {
    const harness = openHarness();
    seedControlThread(harness);
    seedCheckoutThreadProjection(harness, threads.code.id);
    for (const threadId of [threads.code.id, controlThreadId])
      insertEvent(
        harness.connection,
        "coordinator-scope-origin",
        threadId,
        { subject: "settled", id: threads.code.marker },
        "coordinator.scope-origin-recorded@1",
      );

    await purgeThread(harness, "code", threads.code.id);

    const remaining = harness.connection
      .prepare(`SELECT aggregate_id FROM event_journal WHERE stream = 'coordinator-scope-origin'`)
      .all() as ReadonlyArray<{ readonly aggregate_id: string }>;
    expect(remaining.map((row) => row.aggregate_id)).toEqual([controlThreadId]);
  });

  it("deleting or purging a thread removes its apps and their notes", async () => {
    const harness = openHarness();
    seedControlThread(harness);
    seedCheckoutThreadProjection(harness, threads.code.id);
    const keep = connectorAppKeeper({
      connection: harness.connection,
      enabled: () => true,
      clock: () => now,
      redact: (text) => text,
      namesProtectedPath: () => false,
    });
    const app = {
      pageDigest: connectorAppPageDigest(threads.code.marker),
      html: threads.code.marker,
      extensionId: "extension-1",
      componentId: "weather",
      packageVersion: "1.0.0",
      serverName: "weather",
      toolName: "forecast",
      resourceUri: "ui://weather/forecast",
      domains: { connect: [], resource: [], frame: [] },
      permissions: [],
      inputJson: "{}",
      resultJson: "{}",
    };
    const note = (mode: "chat" | "code", threadId: string) =>
      writeThreadConnectorAppNote(harness.connection, {
        mode,
        threadId,
        turnId: "op-1",
        toolCallId: "a",
        serverName: "weather",
        extensionId: app.extensionId,
        componentId: app.componentId,
        text: threads.code.marker,
        recordedAt: now,
      });
    keep({ mode: "code", threadId: threads.code.id, turnId: "op-1", toolCallId: "a", app });
    keep({ mode: "code", threadId: controlThreadId, turnId: "op-1", toolCallId: "a", app });
    note("code", threads.code.id);
    note("code", controlThreadId);

    await purgeThread(harness, "code", threads.code.id);

    for (const table of [
      "thread_connector_app_store",
      "thread_connector_app_page_store",
      "thread_connector_app_note_store",
    ]) {
      const remaining = harness.connection
        .prepare(`SELECT thread_id FROM ${table}`)
        .all() as ReadonlyArray<{ readonly thread_id: string }>;
      expect(remaining.map((row) => row.thread_id)).toEqual([controlThreadId]);
    }

    keep({ mode: "chat", threadId: threads.chat.id, turnId: "turn-1", toolCallId: "a", app });
    note("chat", threads.chat.id);
    purgeThreadContent(harness.connection, threads.chat.id);
    expect(
      harness.connection
        .prepare(
          "SELECT count(*) AS notes FROM thread_connector_app_note_store WHERE mode = 'chat'",
        )
        .get(),
    ).toEqual({ notes: 0 });
    expect(
      harness.connection
        .prepare("SELECT count(*) AS apps FROM thread_connector_app_store WHERE mode = 'chat'")
        .get(),
    ).toEqual({ apps: 0 });
  });

  it("erases a purged thread's secret records and keeps another thread's", async () => {
    const harness = openHarness();
    seedControlThread(harness);
    seedCheckoutThreadProjection(harness, threads.code.id);
    for (const threadId of [threads.code.id, controlThreadId]) {
      insertEvent(
        harness.connection,
        THREAD_SECRET_AGGREGATE_TYPE,
        threadId,
        {
          name: "thread-secret.granted",
          secretId: "c3630000-0000-4000-8000-0000000000e3",
          threadId,
          mode: "code",
          secretName: "DEPLOY_TOKEN",
          kind: "token",
          source: "pasted",
          lifetime: "24-hours",
          delivery: "handle",
        },
        THREAD_SECRET_EVENT_NAME,
      );
    }

    await purgeThread(harness, "code", threads.code.id);

    const remaining = harness.connection
      .prepare(`SELECT aggregate_id FROM event_journal WHERE stream = ?`)
      .all(THREAD_SECRET_AGGREGATE_TYPE) as ReadonlyArray<{ readonly aggregate_id: string }>;
    expect(remaining.map((row) => row.aggregate_id)).toEqual([controlThreadId]);
  });

  it("erases a purged thread's read position and keeps another thread's", async () => {
    const harness = openHarness();
    seedControlThread(harness);
    seedCheckoutThreadProjection(harness, threads.code.id);
    for (const threadId of [threads.code.id, controlThreadId]) {
      insertEvent(
        harness.connection,
        THREAD_READ_POSITION_AGGREGATE_TYPE,
        threadId,
        { mode: "code", threadId, sequence: 12 },
        THREAD_READ_POSITION_EVENT_NAMES.readThrough,
      );
      harness.connection
        .prepare(
          `INSERT INTO thread_read_position_projection
             (thread_id, mode, read_through, marked_unread, aggregate_version)
           VALUES (?, 'code', 12, 0, 1)`,
        )
        .run(threadId);
    }

    await purgeThread(harness, "code", threads.code.id);

    const journaled = harness.connection
      .prepare(`SELECT aggregate_id FROM event_journal WHERE stream = ?`)
      .all(THREAD_READ_POSITION_AGGREGATE_TYPE) as ReadonlyArray<{
      readonly aggregate_id: string;
    }>;
    expect(journaled.map((row) => row.aggregate_id)).toEqual([controlThreadId]);
    const projected = harness.connection
      .prepare(`SELECT thread_id FROM thread_read_position_projection`)
      .all() as ReadonlyArray<{ readonly thread_id: string }>;
    expect(projected.map((row) => row.thread_id)).toEqual([controlThreadId]);
  });

  it("keeps a Chat source's Claude resume identity when its branch is purged and erases it with the source", async () => {
    const harness = openHarness();
    const sourceId = threads.chat.id;
    const branchId = controlThreadId;
    seedFolderlessThreadProjection(harness, sourceId, threads.chat.marker);
    seedFolderlessThreadProjection(harness, branchId, controlMarker);
    const sourceSession = uuidFor("chat", "source-session");
    const branchSession = uuidFor("chat", "branch-session");
    recordProviderSession(harness.connection, "chat", sourceId, sourceSession);
    // A branch copies its source's completed attempts with their real session
    // ids before it runs a session of its own.
    recordProviderSession(harness.connection, "chat", branchId, sourceSession);
    recordProviderSession(harness.connection, "chat", branchId, branchSession);
    for (const sessionId of [sourceSession, branchSession]) {
      recordClaudeResumeIdentity(harness.connection, sessionId);
    }

    await purgeThread(harness, "chat", branchId);
    expect(claudeResumeIdentitySessions(harness.connection)).toEqual([sourceSession]);

    await purgeThread(harness, "chat", sourceId);
    expect(claudeResumeIdentitySessions(harness.connection)).toEqual([]);
  });

  it.each(Object.values(threads))(
    "erases every conversation a purged $mode thread's provider sessions and child runs journaled and keeps another thread's",
    async (thread) => {
      const harness = openHarness();
      if (thread.mode === "chat") seedFolderlessThreadProjection(harness, thread.id, thread.marker);
      if (thread.mode === "code") seedCheckoutThreadProjection(harness, thread.id);
      seedHarnessSession(harness, thread);
      const ownSecond = uuidFor(thread.mode, "provider-session-second");
      recordProviderSession(harness.connection, thread.mode, thread.id, ownSecond);
      seedTranscript(harness.connection, ownSecond, thread.marker);
      seedOllamaHistory(harness.connection, ownSecond, thread.marker);
      // A child run's session is named only by its private session record.
      const childSession = uuidFor(thread.mode, "child-run-session");
      seedChildRunSession(harness, thread, childSession);
      seedTranscript(harness.connection, childSession, thread.marker);
      seedOllamaHistory(harness.connection, childSession, thread.marker);
      const other = { id: controlThreadId, mode: thread.mode, marker: controlMarker };
      if (thread.mode === "chat") seedFolderlessThreadProjection(harness, other.id, other.marker);
      const otherSession = uuidFor(thread.mode, "provider-session-other");
      recordProviderSession(harness.connection, other.mode, other.id, otherSession);
      seedTranscript(harness.connection, otherSession, other.marker);
      seedOllamaHistory(harness.connection, otherSession, other.marker);
      // A Chat branch copies its source's completed attempts with their real
      // session ids; the branch never ran that session, so purging the branch
      // must leave the source's transcript.
      if (thread.mode === "chat") {
        recordProviderSession(harness.connection, "chat", thread.id, otherSession);
      }

      await harness.service.purge(
        {
          scope: {
            kind: "thread",
            mode: thread.mode,
            threadId: decodeThreadRetentionThreadId(thread.id),
          },
          confirm: true,
        },
        "local-window",
      );

      expect(transcriptSessions(harness.connection)).toEqual([otherSession]);
      expect(
        harness.connection
          .prepare(
            `SELECT DISTINCT aggregate_id FROM event_journal
             WHERE stream = 'ollama-session-history'`,
          )
          .all(),
      ).toEqual([{ aggregate_id: otherSession }]);
      expect(
        harness.connection
          .prepare(
            `SELECT count(*) AS events FROM event_journal
             WHERE stream = 'native-harness-transcript' AND aggregate_id = ?`,
          )
          .get(otherSession),
      ).toEqual({ events: 2 });
    },
  );

  it("never erases another mode's thread that shares the purged thread's id", async () => {
    const harness = openHarness();
    const sharedId = threads.code.id;
    // History from before the journal refused a second mode's thread under a
    // held id: a text thread and a marked checkout thread answer to one id.
    seedFolderlessThreadProjection(harness, sharedId, "marker-shared-chat-ledger");
    insertEvent(
      harness.connection,
      "thread.checkout",
      sharedId,
      { kind: "thread-created", thread: { id: sharedId } },
      "thread.created@1",
    );
    seedThreadTraces(harness, threads.code);
    const marked = new ExternalContentIngestionStore({
      journal: harness.journal,
      connection: harness.connection,
      uuid: randomUUID,
      clock: () => now,
      actor: decodeEventActor({ kind: "system", actorId }),
    }).record({
      threadId: sharedId,
      provenance: { origin: "external-content", sourceLabel: "web" },
      contentReference: "page-1",
      correlationId: randomUUID(),
      authorized: true,
    });
    expect(marked.kind).toBe("recorded");
    seedControlThread(harness);
    const needles = [sharedId, threads.code.marker, "marker-shared-chat-ledger"];
    // The rows themselves are scanned table by table. Which of the store's
    // own files holds a page depends on when SQLite checkpoints its WAL,
    // which a purge of an unrelated thread may trigger, so those files are
    // not compared.
    const rowsAndFiles = () =>
      scanHost(harness.connection, harness.directory, needles)
        .filter((hit) => !isSqliteStoreFile(hit.where))
        .map(formatHit);
    // The search views first, so the scan sees the rows they will hold.
    flushDerivedViews(harness.connection);
    const before = rowsAndFiles();

    for (const mode of ["chat", "code"] as const) {
      expect(
        await harness.service.purge(
          {
            scope: { kind: "thread", mode, threadId: decodeThreadRetentionThreadId(sharedId) },
            confirm: true,
          },
          "local-window",
        ),
      ).toMatchObject({ kind: "refused", reason: "invalid" });
    }

    // A host purge takes every thread past its window except the two that
    // share an id.
    harness.connection
      .prepare("UPDATE thread_projection SET updated_at = ? WHERE thread_id IN (?, ?)")
      .run("2026-01-01T00:00:00.000Z", sharedId, controlThreadId);
    expect(
      harness.service.setWindow(
        { scope: { kind: "host" }, window: { kind: "duration-days", days: 1 } },
        "local-window",
      ),
    ).not.toMatchObject({ kind: "refused" });
    const outcome = await harness.service.purge(
      { scope: { kind: "host" }, confirm: true },
      "local-window",
    );
    expect(outcome).toMatchObject({
      operation: "purge-threads",
      purged: [{ mode: "chat", threadId: controlThreadId }],
    });

    expect(readControl(harness.connection)).toBeUndefined();
    expect(rowsAndFiles()).toEqual(before);
    expect(
      readThreadExternalContentTaint(harness.connection, sharedId).externalContentIngested,
    ).toBe(true);

    // A sweep that passes over every candidate reports nothing as changed.
    expect(
      await harness.service.purge({ scope: { kind: "host" }, confirm: true }, "local-window"),
    ).toMatchObject({ purged: [], delinked: [], deleted: [] });
  });

  it("keeps an agent-written memory entry but not its purged thread, even after the memory view is rebuilt from the journal", async () => {
    const harness = openHarness();
    const thread = threads.code;
    seedCheckoutThreadProjection(harness, thread.id);
    const entryId = "c3630000-0000-4000-8000-0000000000e1";
    const successorId = "c3630000-0000-4000-8000-0000000000e2";
    const otherEntryId = "c3630000-0000-4000-8000-0000000000e3";
    const retractedEntryId = "c3630000-0000-4000-8000-0000000000e4";
    const author = { kind: "local-user", actorId };
    const entry = (id: string, content: string, provenance: unknown, version: number) => ({
      id,
      projectId,
      kind: "decision",
      content,
      provenance,
      author,
      version,
      createdAt: now,
      updatedAt: now,
    });
    const fromPurged = { kind: "agent-authored", mode: "code", threadId: thread.id };
    const fromKept = { kind: "agent-authored", mode: "chat", threadId: controlThreadId };
    insertEvent(
      harness.connection,
      "project-memory",
      projectId,
      { entry: { ...entry(entryId, "Ship from main.", fromPurged, 1), status: "active" } },
      "memory.entry-created@1",
      1,
    );
    insertEvent(
      harness.connection,
      "project-memory",
      projectId,
      {
        previousEntry: {
          ...entry(entryId, "Ship from main.", fromPurged, 2),
          status: "superseded",
          supersededBy: successorId,
        },
        entry: { ...entry(successorId, "Ship from main only.", fromPurged, 2), status: "active" },
      },
      "memory.entry-superseded@1",
      2,
    );
    insertEvent(
      harness.connection,
      "project-memory",
      projectId,
      { entry: { ...entry(otherEntryId, "Kept thread.", fromKept, 3), status: "active" } },
      "memory.entry-created@1",
      3,
    );
    // The person's own entry, retracted by the purged thread's agent with
    // nobody asked: the retraction names the thread beside the provenance.
    insertEvent(
      harness.connection,
      "project-memory",
      projectId,
      {
        entry: {
          ...entry(retractedEntryId, "Tabs.", { kind: "user-authored" }, 4),
          status: "active",
        },
      },
      "memory.entry-created@1",
      4,
    );
    insertEvent(
      harness.connection,
      "project-memory",
      projectId,
      {
        entry: {
          ...entry(retractedEntryId, "Tabs.", { kind: "user-authored" }, 5),
          status: "retracted",
          retractionReason: "No longer true.",
          retractedBy: author,
          retractedAt: now,
          retractionOrigin: { ...fromPurged, unconfirmed: true },
        },
      },
      "memory.entry-retracted@1",
      5,
    );
    const projects = createPhase1RuntimeRegistries().projections.get("projects");
    if (projects === undefined) throw new Error("project projection is not registered");
    const rebuild = () =>
      rebuildProjection({
        connection: harness.connection,
        journal: harness.journal,
        projection: projects,
        clock: () => now,
      });
    rebuild();
    expect(JSON.stringify(readProjectMemory(harness.connection, projectId as never))).toContain(
      thread.id,
    );

    await harness.service.purge(
      {
        scope: {
          kind: "thread",
          mode: thread.mode,
          threadId: decodeThreadRetentionThreadId(thread.id),
        },
        confirm: true,
      },
      "local-window",
    );
    rebuild();

    const memory = readProjectMemory(harness.connection, projectId as never);
    expect(memory.active.map((active) => active.provenance)).toEqual([
      { kind: "agent-authored", mode: "code" },
      fromKept,
    ]);
    expect(memory.history.filter((old) => old.status === "superseded")).toMatchObject([
      { provenance: { kind: "agent-authored", mode: "code" } },
    ]);
    expect(
      memory.history.flatMap((old) => (old.status === "retracted" ? [old.retractionOrigin] : [])),
    ).toEqual([{ kind: "agent-authored", mode: "code", unconfirmed: true }]);
    const journaled = harness.connection
      .prepare(
        `SELECT COUNT(*) AS count FROM event_journal
         WHERE stream = 'project-memory' AND instr(payload_json, ?) > 0`,
      )
      .get(thread.id) as { readonly count: number };
    expect(journaled.count).toBe(0);
  });

  it("de-links a purged thread's child-run usage and keeps it de-linked through a usage rebuild", async () => {
    const harness = openHarness();
    const thread = threads.chat;
    const runId = uuidFor(thread.mode, "run");
    seedFolderlessThreadProjection(harness, thread.id, thread.marker);
    insertEvent(
      harness.connection,
      "agent-run",
      runId,
      { run: { id: runId, parentThreadId: thread.id, routingReceipt: { mode: thread.mode } } },
      "agent.run-requested@1",
    );
    recordAgentRunTurnUsage(
      {
        connection: harness.connection,
        journal: harness.journal,
        clock: () => now,
        uuid: randomUUID,
      },
      {
        runId: runId as never,
        providerInstanceId: providerId as never,
        modelId: "model-a" as never,
        usage: { inputTokens: 3, outputTokens: 1 },
      },
    );
    const childRows = () =>
      harness.connection
        .prepare(
          `SELECT subject_id, input_tokens FROM usage_record_projection
           WHERE subject_type = 'agent-run'`,
        )
        .all();
    expect(childRows()).toEqual([{ subject_id: runId, input_tokens: 3 }]);

    await harness.service.purge(
      {
        scope: {
          kind: "thread",
          mode: thread.mode,
          threadId: decodeThreadRetentionThreadId(thread.id),
        },
        confirm: true,
      },
      "local-window",
    );
    expect(childRows()).toEqual([{ subject_id: null, input_tokens: 3 }]);

    // The usage event is retained accounting; replaying it must not re-link the
    // run its purged thread delegated.
    const usage = createPhase1RuntimeRegistries().projections.get("usage");
    if (usage === undefined) throw new Error("usage projection is not registered");
    rebuildProjection({
      connection: harness.connection,
      journal: harness.journal,
      projection: usage,
      clock: () => now,
    });
    expect(childRows()).toEqual([{ subject_id: null, input_tokens: 3 }]);
  });

  it("erases a Canvas's record of outside content with the rest of the Canvas when its Project is erased", () => {
    const harness = openHarness();
    const thread = threads.work;
    seedCanvasFamily(harness, thread);

    erasePurgedProjectData({
      connection: harness.connection,
      projectId,
      canvasIds: [uuidFor(thread.mode, "canvas")],
    });

    const remaining = harness.connection
      .prepare(`SELECT stream FROM event_journal WHERE payload_json LIKE ?`)
      .all(`%${thread.marker}%`);
    expect(remaining).toEqual([]);
  });

  it("erases a Canvas's network switch with the Canvas, with its Project and with its thread", async () => {
    const switched = (harness: Harness) =>
      harness.connection
        .prepare("SELECT aggregate_id FROM event_journal WHERE stream = 'canvas-network-access'")
        .all();

    const byProject = openHarness();
    seedCanvasFamily(byProject, threads.work);
    expect(switched(byProject)).toEqual([{ aggregate_id: uuidFor("work", "canvas") }]);
    erasePurgedProjectData({
      connection: byProject.connection,
      projectId,
      canvasIds: [uuidFor("work", "canvas")],
    });
    expect(switched(byProject)).toEqual([]);

    const byThread = openHarness();
    seedThreadTraces(byThread, threads.code);
    expect(switched(byThread)).toEqual([{ aggregate_id: uuidFor("code", "canvas") }]);
    await purgeThread(byThread, "code", threads.code.id);
    expect(switched(byThread)).toEqual([]);
  });

  it("erases a Project's instructions with the Project, and only that Project's", () => {
    const harness = openHarness();
    const otherProjectId = "c3630000-0000-4000-8000-000000000021";
    const person = {
      actor: decodeEventActor({
        kind: "local-user",
        actorId: "c3630000-0000-4000-8000-000000000022",
      }),
      actsAsHostPerson: true,
    };
    const store = new OctantInstructionsStore({
      journal: harness.journal,
      uuid: randomUUID,
      clock: () => now,
    });
    for (const project of [projectId, otherProjectId]) {
      store.change(
        {
          kind: "change-project-instructions",
          projectId: decodeProjectId(project),
          expectedVersion: 0,
          instructions: `Rules for ${project}.`,
        },
        person,
      );
    }

    erasePurgedProjectData({ connection: harness.connection, projectId, canvasIds: [] });
    store.forgetProject(projectId);

    expect(
      harness.connection
        .prepare(`SELECT aggregate_id FROM event_journal WHERE stream = ?`)
        .all(PROJECT_INSTRUCTIONS_AGGREGATE_TYPE),
    ).toEqual([{ aggregate_id: otherProjectId }]);
    expect(store.contextBlocks({ projectId })).toEqual([]);
    const rebuilt = new OctantInstructionsStore({
      journal: harness.journal,
      uuid: randomUUID,
      clock: () => now,
    });
    expect(rebuilt.contextBlocks({ projectId })).toEqual([]);
    expect(rebuilt.contextBlocks({ projectId: otherProjectId })).toHaveLength(1);
  });

  it("clamps projection checkpoints and keeps verifyDatabase valid when erasing a Project whose event was the journal head", () => {
    const harness = openHarness();
    const runtime = createPhase1RuntimeRegistries();
    const entryId = "c3630000-0000-4000-8000-000000000091";
    const actor = { kind: "local-user" as const, actorId };
    harness.journal.append({
      aggregate: { aggregateType: "project", aggregateId: projectId },
      expectedVersion: 0,
      events: [
        {
          eventId: randomUUID(),
          eventName: "project.created@1",
          eventVersion: 1,
          correlationId: randomUUID(),
          actor,
          occurredAt: now,
          payload: {
            project: {
              id: projectId,
              type: "chat",
              name: "Purged Project",
              lifecycle: "active",
              pinned: false,
              rank: "0/1",
              version: 1,
              createdAt: now,
              updatedAt: now,
            },
          },
        },
      ],
    });
    harness.journal.append({
      aggregate: { aggregateType: "project-memory", aggregateId: projectId },
      expectedVersion: 0,
      events: [
        {
          eventId: randomUUID(),
          eventName: "memory.entry-created@1",
          eventVersion: 1,
          correlationId: randomUUID(),
          actor,
          occurredAt: now,
          payload: {
            entry: {
              id: entryId,
              projectId,
              kind: "fact",
              content: "Remember to clamp checkpoints on Project purge.",
              provenance: { kind: "user-authored" },
              author: actor,
              status: "active",
              version: 1,
              createdAt: now,
              updatedAt: now,
            },
          },
        },
      ],
    });
    expect(
      verifyDatabase({
        connection: harness.connection,
        journal: harness.journal,
        projections: runtime.projections,
      }),
    ).toMatchObject({ valid: true, state: "current", issues: [] });

    erasePurgedProjectData({ connection: harness.connection, projectId, canvasIds: [] });

    const headRow = harness.connection
      .prepare("SELECT coalesce(max(global_sequence), 0) AS head FROM event_journal")
      .get() as { readonly head: number };
    const ahead = harness.connection
      .prepare(
        "SELECT projection_name, last_sequence FROM projection_checkpoints WHERE last_sequence > ?",
      )
      .all(headRow.head);
    expect(ahead).toEqual([]);
    expect(
      verifyDatabase({
        connection: harness.connection,
        journal: harness.journal,
        projections: runtime.projections,
      }),
    ).toMatchObject({ valid: true, state: "current", issues: [] });
  });

  it("erases a Project's language server approvals and egress records with the Project, and only that Project's", () => {
    const harness = openHarness();
    const otherProjectId = "c3630000-0000-4000-8000-000000000011";
    const approvals = new LanguageServerApprovalStore({
      journal: harness.journal,
      personActor: decodeEventActor({
        kind: "local-user",
        actorId: "c3630000-0000-4000-8000-000000000012",
      }),
      uuid: randomUUID,
      clock: () => now,
    });
    const launches = new Map<string, string>();
    for (const project of [projectId, otherProjectId]) {
      expect(
        approvals.record({
          projectId: decodeProjectId(project),
          checkoutId: decodeCodeCheckoutId("c3630000-0000-4000-8000-000000000013"),
          component: "extension:language-server:sha256:abc@1",
          scope: "project",
        }),
      ).toBe("recorded");
      const launchId = randomUUID();
      launches.set(project, launchId);
      harness.journal.append({
        aggregate: {
          aggregateType: CODE_LANGUAGE_SERVER_EGRESS_AGGREGATE,
          aggregateId: launchId,
        },
        expectedVersion: 0,
        events: [
          {
            eventId: randomUUID(),
            eventName: CODE_LANGUAGE_SERVER_EVENT_NAMES.egressLaunchStarted,
            eventVersion: 1,
            correlationId: randomUUID(),
            actor: { kind: "system", actorId: "c3630000-0000-4000-8000-000000000014" },
            occurredAt: now,
            payload: {
              launch: { launchId, threadId: threads.code.id, projectId: project },
              startedAt: now,
              threadTainted: false,
            },
          },
        ],
      } as never);
    }
    const remaining = () =>
      harness.connection
        .prepare(
          `SELECT stream, aggregate_id FROM event_journal
           WHERE stream IN (?, ?) ORDER BY stream, aggregate_id`,
        )
        .all(CODE_LANGUAGE_SERVER_APPROVAL_AGGREGATE, CODE_LANGUAGE_SERVER_EGRESS_AGGREGATE);

    erasePurgedProjectData({ connection: harness.connection, projectId, canvasIds: [] });

    expect(remaining()).toEqual([
      { stream: CODE_LANGUAGE_SERVER_APPROVAL_AGGREGATE, aggregate_id: otherProjectId },
      {
        stream: CODE_LANGUAGE_SERVER_EGRESS_AGGREGATE,
        aggregate_id: launches.get(otherProjectId),
      },
    ]);
    const erased = {
      projectId: decodeProjectId(projectId),
      checkoutId: decodeCodeCheckoutId("c3630000-0000-4000-8000-000000000013"),
      component: "extension:language-server:sha256:abc@1",
    };
    // The host forgets them as it erases them, so they stop being in force
    // at once and the Project's next approval is recorded afresh.
    approvals.forgetProject(erased.projectId);
    expect(approvals.holds(erased)).toBe(false);
    expect(approvals.record({ ...erased, scope: "checkout" })).toBe("recorded");
  });

  it("erases a debug session's records with its thread, and a Project's confirmations, sessions, and egress records with the Project, and only that Project's", () => {
    const harness = openHarness();
    const otherProjectId = "c3630000-0000-4000-8000-000000000021";
    const actor = decodeEventActor({
      kind: "local-user",
      actorId: "c3630000-0000-4000-8000-000000000022",
    });
    const approvals = new DebugConfigurationApprovalStore({
      journal: harness.journal,
      personActor: actor,
      uuid: randomUUID,
      clock: () => now,
    });
    const records = new DebugSessionRecords({
      journal: harness.journal,
      personActor: actor,
      hostActor: actor,
      uuid: randomUUID,
      clock: () => now,
    });
    const configurationDigest = decodeCodeDebugConfigurationDigest(`sha256:${"d".repeat(64)}`);
    const sessions = new Map<string, string>();
    for (const project of [projectId, otherProjectId]) {
      expect(
        approvals.record({
          projectId: decodeProjectId(project),
          checkoutId: decodeCodeCheckoutId("c3630000-0000-4000-8000-000000000023"),
          configuration: decodeCodeDebugConfiguration({
            name: "Run",
            adapter: "c3630000-0000-4000-8000-000000000024/adapter",
            program: "src/main.py",
            args: ["--secret-argument"],
            env: [],
            stopOnEntry: false,
          }),
          configurationDigest,
          adapter: {
            extensionId: "c3630000-0000-4000-8000-000000000024" as never,
            componentId: "adapter" as never,
            packageDigest: `sha256:${"e".repeat(64)}` as never,
            lifecycleVersion: 3,
          },
          scope: "project",
        }),
      ).toBe("recorded");
      const sessionId = randomUUID();
      sessions.set(project, sessionId);
      const threadId =
        project === projectId ? threads.code.id : "c3630000-0000-4000-8000-000000000025";
      expect(
        records.started({
          sessionId: decodeCodeDebugSessionId(sessionId),
          projectId: decodeProjectId(project),
          threadId: threadId as never,
          checkoutId: decodeCodeCheckoutId("c3630000-0000-4000-8000-000000000023"),
          configurationDigest,
          network: "proxied",
        }),
      ).toBe("recorded");
      harness.journal.append({
        aggregate: { aggregateType: CODE_DEBUG_EGRESS_AGGREGATE, aggregateId: sessionId },
        expectedVersion: 0,
        events: [
          {
            eventId: randomUUID(),
            eventName: CODE_DEBUG_EVENT_NAMES.egressLaunchStarted,
            eventVersion: 1,
            correlationId: randomUUID(),
            actor: { kind: "system", actorId: "c3630000-0000-4000-8000-000000000026" },
            occurredAt: now,
            payload: {
              launch: { launchId: sessionId, threadId, projectId: project },
              startedAt: now,
              threadTainted: false,
            },
          },
        ],
      } as never);
    }
    // A session on another thread of the Project outlives the thread purge
    // and goes with the Project.
    const kept = randomUUID();
    expect(
      records.started({
        sessionId: decodeCodeDebugSessionId(kept),
        projectId: decodeProjectId(projectId),
        threadId: "c3630000-0000-4000-8000-000000000027" as never,
        checkoutId: decodeCodeCheckoutId("c3630000-0000-4000-8000-000000000023"),
        configurationDigest,
        network: "allow",
      }),
    ).toBe("recorded");
    const remaining = () =>
      harness.connection
        .prepare(
          `SELECT stream, aggregate_id FROM event_journal
           WHERE stream IN (?, ?, ?) ORDER BY stream, aggregate_id`,
        )
        .all(
          CODE_DEBUG_CONFIGURATION_AGGREGATE,
          CODE_DEBUG_EGRESS_AGGREGATE,
          CODE_DEBUG_SESSION_AGGREGATE,
        );
    const other = [
      { stream: CODE_DEBUG_CONFIGURATION_AGGREGATE, aggregate_id: otherProjectId },
      { stream: CODE_DEBUG_EGRESS_AGGREGATE, aggregate_id: sessions.get(otherProjectId) },
      { stream: CODE_DEBUG_SESSION_AGGREGATE, aggregate_id: sessions.get(otherProjectId) },
    ];

    // A thread purge takes the session records that name the thread and
    // leaves the Project's confirmation and egress records.
    erasePurgedThread({
      connection: harness.connection,
      mode: "code",
      threadId: threads.code.id as never,
    });
    expect(remaining()).toEqual(
      [
        { stream: CODE_DEBUG_CONFIGURATION_AGGREGATE, aggregate_id: projectId },
        { stream: CODE_DEBUG_EGRESS_AGGREGATE, aggregate_id: sessions.get(projectId) },
        { stream: CODE_DEBUG_SESSION_AGGREGATE, aggregate_id: kept },
        ...other,
      ].sort((left, right) =>
        `${left.stream}\0${String(left.aggregate_id)}`.localeCompare(
          `${right.stream}\0${String(right.aggregate_id)}`,
        ),
      ),
    );

    erasePurgedProjectData({ connection: harness.connection, projectId, canvasIds: [] });
    expect(remaining()).toEqual(other);
    approvals.forgetProject(decodeProjectId(projectId));
    expect(approvals.approvals(decodeProjectId(projectId))).toEqual([]);
  });

  it("erases a purged Project's extension offer overrides while keeping other Projects' overrides", () => {
    const harness = openHarness();
    const otherProjectId = "c3630000-0000-4000-8000-000000000099";
    const extA = "71000000-0000-4000-8000-000000000011";
    const extB = "71000000-0000-4000-8000-000000000012";
    insertEvent(harness.connection, "extension-project-pin", projectId, {
      projectId,
      extensionId: extA,
      mode: "suppress",
    });
    insertEvent(harness.connection, "extension-project-pin", otherProjectId, {
      projectId: otherProjectId,
      extensionId: extB,
      mode: "pin",
    });
    harness.connection
      .prepare(
        `INSERT INTO extension_project_pin_projection (
           project_id, extension_id, pinned, mode, aggregate_version, last_sequence
         ) VALUES (?, ?, 0, 'suppress', 1, 1), (?, ?, 1, 'pin', 1, 2)`,
      )
      .run(projectId, extA, otherProjectId, extB);

    const { erased } = erasePurgedProjectData({
      connection: harness.connection,
      projectId,
      canvasIds: [],
    });

    expect(erased).toContainEqual({
      aggregateType: "extension-project-pin",
      aggregateId: projectId,
    });
    const remainingJournal = harness.connection
      .prepare(`SELECT aggregate_id FROM event_journal WHERE stream = 'extension-project-pin'`)
      .all() as ReadonlyArray<{ readonly aggregate_id: string }>;
    expect(remainingJournal).toEqual([{ aggregate_id: otherProjectId }]);
    const remainingProjection = harness.connection
      .prepare(`SELECT project_id, extension_id, mode FROM extension_project_pin_projection`)
      .all();
    expect(remainingProjection).toEqual([
      { project_id: otherProjectId, extension_id: extB, mode: "pin" },
    ]);
  });

  it("takes a receipt's turn before deleting its file and folder, so a restore in flight cannot outlive the purge", async () => {
    const turns: Array<{ receiptId: string; fileWhenTaken: boolean; folderWhenTaken: boolean }> =
      [];
    const harness = openHarness(async (receiptId, run) => {
      turns.push({
        receiptId,
        fileWhenTaken: existsSync(
          join(harness.directory, "managed-worktree-receipts", `${receiptId}.json`),
        ),
        folderWhenTaken: existsSync(worktreeLayout(harness.directory).worktreeFor(threads.code.id)),
      });
      await run();
    });
    seedControlThread(harness);
    const thread = threads.code;
    seedThreadTraces(harness, thread);

    await harness.service.purge(
      {
        scope: {
          kind: "thread",
          mode: thread.mode,
          threadId: decodeThreadRetentionThreadId(thread.id),
        },
        confirm: true,
      },
      "local-window",
    );

    // Only this thread's receipt took a turn, and it still had its file and
    // folder when it did: the deletion happens inside the turn.
    expect(turns).toEqual([
      { receiptId: uuidFor("code", "worktree"), fileWhenTaken: true, folderWhenTaken: true },
    ]);
    expect(
      existsSync(
        join(harness.directory, "managed-worktree-receipts", `${uuidFor("code", "worktree")}.json`),
      ),
    ).toBe(false);
    expect(existsSync(worktreeLayout(harness.directory).worktreeFor(thread.id))).toBe(false);
  });

  it("takes the receipt before it deletes anything, so a wait that gives up leaves the thread whole", async () => {
    const harness = openHarness(async () => {
      throw new Error("A worktree cleanup or restore is still running; try the purge again.");
    });
    seedControlThread(harness);
    const thread = threads.code;
    seedThreadTraces(harness, thread);
    const attachment = join(
      harness.directory,
      "code-threads",
      thread.id,
      uuidFor("code", "attachment"),
      "finalized.bin",
    );
    const image = join(
      harness.directory,
      "generated-images",
      thread.id,
      uuidFor("code", "image"),
      "finalized.bin",
    );
    expect(existsSync(attachment)).toBe(true);

    await expect(
      harness.service.purge(
        {
          scope: {
            kind: "thread",
            mode: thread.mode,
            threadId: decodeThreadRetentionThreadId(thread.id),
          },
          confirm: true,
        },
        "local-window",
      ),
    ).rejects.toThrow("still running");

    expect(existsSync(attachment)).toBe(true);
    expect(existsSync(image)).toBe(true);
    expect(existsSync(worktreeLayout(harness.directory).worktreeFor(thread.id))).toBe(true);
    expect(
      existsSync(
        join(harness.directory, "managed-worktree-receipts", `${uuidFor("code", "worktree")}.json`),
      ),
    ).toBe(true);
  });

  it("deletes an imported worktree's receipt with its thread but leaves Octant's checkout folder in place", async () => {
    const harness = openHarness();
    seedControlThread(harness);
    const thread = threads.code;
    seedThreadTraces(harness, thread);
    const receipt = join(
      harness.directory,
      "managed-worktree-receipts",
      `${uuidFor("code", "worktree")}.json`,
    );
    writeFileSync(
      receipt,
      JSON.stringify({ ...JSON.parse(readFileSync(receipt, "utf8")), importedFrom: "octant" }),
    );

    await harness.service.purge(
      {
        scope: {
          kind: "thread",
          mode: thread.mode,
          threadId: decodeThreadRetentionThreadId(thread.id),
        },
        confirm: true,
      },
      "local-window",
    );

    expect(existsSync(receipt)).toBe(false);
    expect(existsSync(worktreeLayout(harness.directory).worktreeFor(thread.id))).toBe(true);
  });

  it("erases the thread's entries in the worktree receipt indexes and keeps another thread's", async () => {
    const harness = openHarness();
    seedControlThread(harness);
    const thread = threads.code;
    seedThreadTraces(harness, thread);
    const indexFolders = (threadId: string) =>
      ["managed-worktree-receipts", "managed-worktree-set-receipts"].map((store) =>
        join(harness.directory, store, "by-thread", threadId),
      );
    for (const folder of [...indexFolders(thread.id), ...indexFolders(controlThreadId)]) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, `${uuidFor("code", "worktree")}.json`), "{}\n");
    }

    await harness.service.purge(
      {
        scope: {
          kind: "thread",
          mode: thread.mode,
          threadId: decodeThreadRetentionThreadId(thread.id),
        },
        confirm: true,
      },
      "local-window",
    );

    expect(indexFolders(thread.id).map((folder) => existsSync(folder))).toEqual([false, false]);
    expect(indexFolders(controlThreadId).map((folder) => existsSync(folder))).toEqual([true, true]);
  });

  it("on Nightly's own host, removes a worktree it made in the folder it used before with its thread", async () => {
    const harness = openHarness();
    seedControlThread(harness);
    const thread = threads.code;
    seedThreadTraces(harness, thread);
    vi.stubEnv("OCTANT_KEYCHAIN_SERVICE_FAMILY", "octant-nightly-test-data");
    try {
      await harness.service.purge(
        {
          scope: {
            kind: "thread",
            mode: thread.mode,
            threadId: decodeThreadRetentionThreadId(thread.id),
          },
          confirm: true,
        },
        "local-window",
      );
    } finally {
      vi.unstubAllEnvs();
    }
    expect(existsSync(worktreeLayout(harness.directory).worktreeFor(thread.id))).toBe(false);
  });

  it("leaves a managed worktree in place whose receipt names a path outside the managed worktree directory", async () => {
    const harness = openHarness();
    seedControlThread(harness);
    const thread = threads.code;
    seedThreadTraces(harness, thread);
    const layout = worktreeLayout(harness.directory);
    const escaped = join(harness.directory, "escaped-worktree");
    mkdirSync(escaped, { recursive: true });
    writeFileSync(join(escaped, "note.txt"), thread.marker);
    const receipts = join(harness.directory, "managed-worktree-receipts");
    writeFileSync(
      join(receipts, "escaped.json"),
      JSON.stringify({
        ...worktreeReceipt(thread.id, escaped, layout),
        note: thread.marker,
      }),
    );

    const outcome = await harness.service.purge(
      {
        scope: {
          kind: "thread",
          mode: thread.mode,
          threadId: decodeThreadRetentionThreadId(thread.id),
        },
        confirm: true,
      },
      "local-window",
    );
    expect(outcome).toMatchObject({ operation: "purge-threads" });

    // A receipt the sweep cannot trust blocks it: nothing it names is deleted,
    // and every other owned worktree stays in place rather than half-removed.
    expect(readFileSync(join(escaped, "note.txt"), "utf8")).toBe(thread.marker);
    expect(
      readdirSync(
        join(harness.directory, "repository", ".octant-worktrees", layout.repositoryId),
      ).some((entry) => entry === thread.id),
    ).toBe(true);
    expect(readFileSync(join(receipts, "escaped.json"), "utf8")).toContain(thread.marker);
  });
});

interface Harness {
  readonly connection: SqliteConnection;
  readonly journal: Journal;
  readonly service: ThreadRetentionService;
  readonly directory: string;
}

function openHarness(
  whileReceiptIdle?: (receiptId: string, run: () => Promise<void>) => Promise<void>,
): Harness {
  const directory = mkdtempSync(join(tmpdir(), "octant-thread-purge-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  const folderlessAttachments = new FolderlessAttachmentStore(directory);
  const folderAttachments = new FolderAttachmentStore(directory);
  const checkoutAttachments = new CheckoutAttachmentStore(directory);
  const images = new GeneratedImageStore(directory);
  const browserCaptures = new BrowserCaptureStore(directory);
  connection
    .prepare(`
      INSERT INTO thread_projection (
        stream, thread_id, project_id, lifecycle, schema_version, thread_json,
        aggregate_version, updated_at, last_sequence
      ) VALUES ('thread.folder', ?, ?, 'active', 1, '{}', 1, ?, 1)
    `)
    .run(threads.work.id, projectId, now);
  const service = new ThreadRetentionService({
    connection,
    journal,
    clock: () => now,
    uuid: randomUUID,
    purgeThreadArtifacts: ({ mode, threadId }) =>
      purgeThreadArtifacts({
        connection,
        dataDirectory: directory,
        mode,
        threadId: String(threadId),
        managedWorktreeRootPaths: recognizedManagedWorktreeRoots,
        ...(whileReceiptIdle === undefined ? {} : { whileReceiptIdle }),
        purgeFolderlessAttachments: (id) => folderlessAttachments.purgeThread(decodeThreadId(id)),
        purgeFolderAttachments: (id) => folderAttachments.purgeThread(decodeThreadId(id)),
        purgeCheckoutAttachments: (id) => checkoutAttachments.purgeThread(decodeThreadId(id)),
        purgeGeneratedImages: async (id) => {
          try {
            await images.purgeScope(decodeImageGenerationScopeId(id));
          } catch {
            // A thread id that is not an image scope is not an image basin.
          }
        },
        purgeBrowserCaptures: (id) => browserCaptures.purgeThread(decodeBrowserThreadId(id)),
        purgeAgentMessages: async () => undefined,
      }),
  });
  return { connection, journal, service, directory };
}

interface SeededThread {
  readonly id: string;
  readonly mode: ThreadRoute;
  readonly marker: string;
}

function seedThreadTraces(harness: Harness, thread: SeededThread): void {
  if (thread.mode === "chat") seedFolderlessThreadProjection(harness, thread.id, thread.marker);
  if (thread.mode === "code") {
    seedCheckoutThreadProjection(harness, thread.id);
    seedCodeText(harness, thread);
  }
  seedThreadNotes(harness, thread);
  seedCanvasFamily(harness, thread);
  seedAttachments(harness.directory, thread);
  seedGeneratedImage(harness.directory, thread);
  seedBrowserCapture(harness, thread);
  seedAgentRun(harness, thread);
  seedRuntimeScratch(harness.directory, thread);
  if (thread.mode !== "code") seedToolCallRecord(harness, thread.mode, thread.id, thread.marker);
  seedCheckpoint(harness, thread);
  seedFollowUp(harness, thread);
  seedHarnessSession(harness, thread);
  seedTerminalBrowserGrant(harness, thread);
  seedWorktree(harness.directory, thread);
  seedUsage(harness.connection, thread);
  seedBackgroundTasks(harness.connection, thread);
}

/** One Code operation event of a thread, as the journal stores it. */
function insertOperationEvent(
  connection: SqliteConnection,
  threadId: string,
  event: Record<string, unknown>,
): void {
  const operationId = randomUUID();
  insertEvent(
    connection,
    THREAD_PROTOCOL.checkoutOperation,
    operationId,
    { kind: "operation-event-recorded", operationId, threadId, event },
    CODE_OPERATION_EVENT_RECORDED,
  );
}

/** Code keeps its text outside the journal; each place an event can name one. */
function seedCodeText(harness: Harness, thread: SeededThread): void {
  const evidence = new CodeEvidenceStore({ connection: harness.connection });
  // No event names a typed answer, or a message reworded before its turn.
  evidence.put(`${thread.marker} typed answer`, { sentFor: decodeThreadId(thread.id) });
  const text = (place: string) => evidence.put(`${thread.marker} ${place}`);
  for (const event of [
    { prompt: text("prompt") },
    { describedImages: [{ description: text("described image") }] },
    { kind: "reply", content: text("reply") },
    { kind: "reasoning", content: text("reasoning") },
    { kind: "diff", content: text("diff") },
    { kind: "terminal", content: text("terminal output") },
    { kind: "handoff", content: text("handoff") },
    { levelChange: { plan: text("plan hand-over") } },
    { preview: { capture: { diff: text("review preview") } } },
    { result: { diff: text("git diff") } },
    { result: { outcome: { diff: text("run review") } } },
    { result: { description: text("request text"), diff: text("request diff") } },
    { result: { transcript: text("terminal transcript") } },
    { result: { evidence: text("test output") } },
  ]) {
    insertOperationEvent(harness.connection, thread.id, event);
  }
}

/** Records that hold a thread's text and name the thread only inside themselves. */
function seedThreadNotes(harness: Harness, thread: SeededThread): void {
  const evidence = new CodeEvidenceStore({ connection: harness.connection });
  const text = (place: string) => evidence.put(`${thread.marker} ${place}`);
  const own = { threadId: thread.id, text: thread.marker };
  for (const [stream, payload] of [
    ["code-review-finding", { finding: { ...own, anchor: { diff: text("reviewed diff") } } }],
    ["product-feedback-note", { note: { ...own, crop: text("feedback crop") } }],
    [
      "checkout-runtime-work",
      { work: { ...own, evidenceContentId: text("runtime work").contentId } },
    ],
    ["thread-goal", { goal: own }],
    ["goal-loop", { loop: own }],
    ["thread-plan", { plan: own }],
    ["work-request", { request: own }],
    ["thread-work-list", { workItem: own }],
  ] as const) {
    insertEvent(harness.connection, stream, randomUUID(), payload);
  }
}

function seedTerminalBrowserGrant(harness: Harness, thread: SeededThread): void {
  if (thread.mode !== "code") return;
  // A grant still on record and one that ended: both name the thread, and
  // neither may outlive it.
  for (const [kind, event] of [
    ["issued", { kind: "terminal-browser-grant-issued", issuedAt: now }],
    [
      "revoked",
      { kind: "terminal-browser-grant-revoked", reason: "thread-archived", revokedAt: now },
    ],
  ] as const) {
    const grantId = uuidFor(thread.mode, `terminal-browser-grant-${kind}`);
    insertEvent(
      harness.connection,
      "terminal-browser-grant",
      grantId,
      { ...event, grantId, threadId: thread.id, terminalId: uuidFor(thread.mode, "terminal") },
      `code.terminal-browser-grant-${kind}@1`,
    );
  }
}

function seedFolderlessThreadProjection(harness: Harness, threadId: string, marker: string): void {
  harness.journal.append({
    aggregate: { aggregateType: "thread.text", aggregateId: threadId },
    expectedVersion: 0,
    events: [
      {
        eventId: randomUUID(),
        eventName: "thread.created@1",
        eventVersion: 1,
        correlationId: randomUUID(),
        actor: { kind: "system", actorId },
        occurredAt: now,
        payload: {
          kind: "thread-created",
          thread: decodeThreadWithoutFolder({
            id: threadId,
            title: "Chat thread",
            lifecycle: "active",
            providerInstanceId: providerId,
            modelId: "model-a",
            researchEnabled: false,
            researchRouting: "automatic",
            personalityInstructions: "Be useful.",
            version: 1,
            createdAt: now,
            updatedAt: now,
          }),
        },
      },
    ],
  });
  writeFolderlessContent(harness.connection, {
    contentId: randomUUID(),
    threadId,
    role: "user",
    body: marker,
    digest: createHash("sha256").update(marker).digest("hex"),
    byteLength: marker.length,
  });
}

function seedCheckoutThreadProjection(harness: Harness, threadId: string): void {
  harness.connection
    .prepare(
      `INSERT INTO thread_projection (
        stream, thread_id, project_id, checkout_id, lifecycle, schema_version, thread_json,
        aggregate_version, updated_at, last_sequence
      ) VALUES ('thread.checkout', ?, ?, ?, 'active', 1, '{}', 1, ?, 1)`,
    )
    .run(threadId, projectId, `checkout-${threadId}`, now);
}

function seedCanvasFamily(harness: Harness, thread: SeededThread): void {
  const canvasId = uuidFor(thread.mode, "canvas");
  insertEvent(harness.connection, "canvas", canvasId, {
    canvasId,
    version: {
      definition: {
        title: thread.marker,
        provenance: { threadId: thread.id, mode: thread.mode },
      },
    },
  });
  insertEvent(harness.connection, "canvas-comments", canvasId, {
    canvasId,
    body: thread.marker,
  });
  // A suggestion holds the Canvas as the agent would leave it.
  insertEvent(harness.connection, "canvas-suggestions", canvasId, {
    canvasId,
    suggestion: { definition: { title: thread.marker } },
  });
  insertEvent(harness.connection, "canvas-choice-answers", canvasId, {
    canvasId,
    answer: { note: thread.marker },
  });
  insertEvent(harness.connection, "canvas-outside-content", canvasId, {
    canvasId,
    versionId: uuidFor(thread.mode, "version"),
    writerId: thread.marker,
  });
  insertEvent(harness.connection, "canvas-version-images", canvasId, {
    canvasId,
    versionId: uuidFor(thread.mode, "version"),
    images: [{ blockId: "design", assetId: "shot", status: "unavailable" }],
    marker: thread.marker,
  });
  // A person's "Allow network" choice for the Canvas names it and nothing else.
  insertEvent(harness.connection, "canvas-network-access", canvasId, { canvasId, allowed: true });
  const shareId = uuidFor(thread.mode, "share");
  insertEvent(harness.connection, "canvas-share", shareId, {
    record: {
      canvasId,
      note: thread.marker,
      provenance: { threadId: thread.id },
      document: {
        canvasId,
        note: thread.marker,
        provenance: { threadId: thread.id },
      },
    },
  });
  insertEvent(harness.connection, "canvas-share-access", uuidFor(thread.mode, "share-access"), {
    event: { canvasId, snapshotId: shareId, note: thread.marker },
  });
  insertEvent(harness.connection, "canvas-refresh", uuidFor(thread.mode, "refresh"), {
    receipt: { canvasId, detail: thread.marker },
  });
  insertEvent(harness.connection, "canvas-action", uuidFor(thread.mode, "action"), {
    receipt: { canvasId, detail: thread.marker },
  });
  const mirrorRoot = join(harness.directory, "artifact-mirrors");
  const relativePath = `${canvasId}/bundle.md`;
  mkdirSync(join(mirrorRoot, canvasId), { recursive: true });
  writeFileSync(join(mirrorRoot, relativePath), thread.marker);
  insertEvent(harness.connection, "artifact-mirror", canvasId, {
    receipt: {
      canvasId,
      // The mirror stores a folder by its real path, and purge deletes only
      // under a folder still at that path. macOS's temp folder sits behind
      // the `/var` link, so the path as built here is not one a receipt holds.
      destination: { kind: "global-folder", canonicalRoot: realpathSync(mirrorRoot) },
      paths: [relativePath],
      detail: thread.marker,
    },
  });
}

/** A Canvas of the thread, mirrored into `folder` as its receipt stored it. */
function seedMirroredCanvas(
  harness: Harness,
  thread: SeededThread,
  folder: string,
  paths: ReadonlyArray<string>,
  canvas = "mirrored-canvas",
): string {
  const canvasId = uuidFor(thread.mode, canvas);
  insertEvent(harness.connection, "canvas", canvasId, {
    canvasId,
    version: {
      definition: { title: thread.marker, provenance: { threadId: thread.id, mode: thread.mode } },
    },
  });
  seedMirrorReceipt(harness, canvasId, folder, paths, 1);
  return canvasId;
}

function seedMirrorReceipt(
  harness: Harness,
  canvasId: string,
  folder: string,
  paths: ReadonlyArray<string>,
  version: number,
): void {
  insertEvent(
    harness.connection,
    "artifact-mirror",
    canvasId,
    { receipt: { canvasId, destination: { kind: "global-folder", canonicalRoot: folder }, paths } },
    "fixture.planted@1",
    version,
  );
}

/** Purges one thread as `principal` and returns the report. */
function purgeReporting(
  harness: Harness,
  thread: SeededThread,
  principal: "local-window" | "person-paired-device",
) {
  return harness.service.purge(
    {
      scope: {
        kind: "thread",
        mode: thread.mode,
        threadId: decodeThreadRetentionThreadId(thread.id),
      },
      confirm: true,
    },
    principal,
  );
}

function seedAttachments(directory: string, thread: SeededThread): void {
  const root =
    thread.mode === "chat" ? "threads" : thread.mode === "work" ? "work-threads" : "code-threads";
  const path = join(
    directory,
    root,
    thread.id,
    uuidFor(thread.mode, "attachment"),
    "finalized.bin",
  );
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, thread.marker);
}

function seedGeneratedImage(directory: string, thread: SeededThread): void {
  const path = join(
    directory,
    "generated-images",
    thread.id,
    uuidFor(thread.mode, "image"),
    "finalized.bin",
  );
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, thread.marker);
}

function seedBrowserCapture(harness: Harness, thread: SeededThread): void {
  const captureId = uuidFor(thread.mode, "capture");
  const path = join(harness.directory, "browser-captures", thread.id, captureId, "finalized.bin");
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, thread.marker);
  insertEvent(
    harness.connection,
    "browser-capture",
    thread.id,
    {
      captureId,
      threadId: thread.id,
      origin: "https://example.com",
      url: "https://example.com/",
      title: thread.marker,
    },
    "browser.capture-kept@1",
  );
}

function seedAgentRun(harness: Harness, thread: SeededThread): void {
  const runId = uuidFor(thread.mode, "run");
  const childId = uuidFor(thread.mode, "child");
  const subjectType =
    thread.mode === "chat"
      ? "thread.text"
      : thread.mode === "code"
        ? "thread.checkout"
        : "thread.folder";
  insertEvent(harness.connection, "agent-run", runId, {
    run: { id: runId, parentThreadId: thread.id, task: thread.marker },
  });
  insertEvent(harness.connection, "agent-run", childId, {
    run: { id: childId, parentThreadId: thread.id, parentRunId: runId, task: thread.marker },
  });
  harness.connection
    .prepare(
      `INSERT INTO agent_run_content_store (
        content_id, run_id, subject_type, subject_id, content_kind, body_text, created_at
      ) VALUES (?, ?, ?, ?, 'result', ?, ?)`,
    )
    .run(uuidFor(thread.mode, "content"), childId, subjectType, thread.id, thread.marker, now);
  const receiptDir = join(harness.directory, "agent-run-workspace-receipts");
  mkdirSync(receiptDir, { recursive: true });
  writeFileSync(
    join(receiptDir, `${uuidFor(thread.mode, "receipt")}.json`),
    JSON.stringify({ parentThreadId: thread.id, note: thread.marker }),
  );
  const scratch = join(harness.directory, "agent-run-scratch", runId);
  mkdirSync(scratch, { recursive: true });
  writeFileSync(join(scratch, "session.txt"), thread.marker);
}

function seedRuntimeScratch(directory: string, thread: SeededThread): void {
  const session = join(directory, "runtime-scratch", thread.id, "claude-501", "session");
  mkdirSync(session, { recursive: true });
  writeFileSync(join(session, "output.txt"), thread.marker);
}

function seedCheckpoint(harness: Harness, thread: SeededThread): void {
  new ThreadCheckpointProjection().createTable(harness.connection);
  const checkpointId = uuidFor(thread.mode, "checkpoint");
  insertEvent(harness.connection, "thread-checkpoint", checkpointId, {
    checkpoint: {
      id: checkpointId,
      anchor: { mode: thread.mode, threadId: thread.id },
      label: thread.marker,
    },
  });
  if (thread.mode === "work") return;
  harness.connection
    .prepare(
      `INSERT INTO thread_checkpoint_projection (
        checkpoint_id, thread_id, mode, lifecycle, checkpoint_json, aggregate_version, last_sequence
      ) VALUES (?, ?, ?, 'marked', ?, 1, 1)`,
    )
    .run(checkpointId, thread.id, thread.mode, JSON.stringify({ label: thread.marker }));
}

function seedFollowUp(harness: Harness, thread: SeededThread): void {
  insertEvent(harness.connection, "thread-follow-up-suggestions", thread.id, {
    threadId: thread.id,
    followUps: [{ title: thread.marker }],
  });
  // An imported terminal session is the person's own conversation text.
  insertEvent(harness.connection, "thread-terminal-session", thread.id, {
    threadId: thread.id,
    imported: { title: thread.marker, entries: [{ role: "user", text: thread.marker }] },
  });
  insertEvent(harness.connection, "thread-follow-up", thread.id, {
    kind: "follow-up-updated",
    followUp: { threadId: thread.id, reason: thread.marker },
  });
  insertEvent(harness.connection, "thread-turn-metrics", thread.id, {
    threadId: thread.id,
    modelId: thread.marker,
  });
  // A turn's record of its tool calls is keyed by the turn, not the thread,
  // so only the thread id its frames carry ties it to the thread.
  const turnId = uuidFor(thread.mode, "tool-effects-turn");
  insertEvent(harness.connection, "turn-tool-effects", turnId, {
    threadId: thread.id,
    turnId,
    toolCallId: "call-1",
    toolName: thread.marker,
    effect: "side-effecting",
    origin: "host",
  });
}

/**
 * A native-harness session record has an id of its own; the transcript is
 * keyed by the provider session the thread's attempt, turn, or operation ran,
 * so the two ids differ as they do in a real store.
 */
function seedHarnessSession(harness: Harness, thread: SeededThread): void {
  insertEvent(harness.connection, "native-harness-session", thread.id, {
    id: uuidFor(thread.mode, "harness-session"),
    threadId: thread.id,
    note: thread.marker,
  });
  const providerSessionId = uuidFor(thread.mode, "provider-session");
  recordProviderSession(harness.connection, thread.mode, thread.id, providerSessionId);
  seedTranscript(harness.connection, providerSessionId, thread.marker);
}

/** Journals the thread's own record of a provider session, the way its mode does. */
function recordProviderSession(
  connection: SqliteConnection,
  mode: SeededThread["mode"],
  threadId: string,
  providerSessionId: string,
): void {
  if (mode === "chat") {
    const head = connection
      .prepare(
        `SELECT coalesce(max(aggregate_version), 0) AS version FROM event_journal
         WHERE stream = 'thread.text' AND aggregate_id = ?`,
      )
      .get(threadId) as { readonly version: number };
    insertEvent(
      connection,
      "thread.text",
      threadId,
      { kind: "turn-created", turn: { threadId, attempts: [{ threadId, providerSessionId }] } },
      "fixture.planted@1",
      head.version + 1,
    );
    return;
  }
  if (mode === "work") {
    insertEvent(connection, "work-turn", randomUUID(), {
      kind: "turn-accepted",
      threadId,
      providerSessionId,
    });
    return;
  }
  insertEvent(connection, "code-operation", randomUUID(), {
    threadId,
    cursor: 1,
    event: { kind: "provider-session-ready", sessionId: providerSessionId },
  });
}

async function purgeThread(
  harness: Harness,
  mode: SeededThread["mode"],
  threadId: string,
): Promise<void> {
  await harness.service.purge(
    {
      scope: { kind: "thread", mode, threadId: decodeThreadRetentionThreadId(threadId) },
      confirm: true,
    },
    "local-window",
  );
}

function recordClaudeResumeIdentity(connection: SqliteConnection, sessionId: string): void {
  insertEvent(
    connection,
    "claude-resume-identity",
    sessionId,
    {
      providerInstanceId: "c3630000-0000-4000-8000-0000000000a1",
      octantSessionId: sessionId,
      sdkSessionId: `sdk-${sessionId}`,
      identity: { projectRoot: "/tmp/resume-fixture" },
    },
    "claude.resume-identity-recorded@1",
  );
}

function claudeResumeIdentitySessions(connection: SqliteConnection): ReadonlyArray<string> {
  const rows = connection
    .prepare(
      `SELECT DISTINCT aggregate_id FROM event_journal
       WHERE stream = 'claude-resume-identity' ORDER BY aggregate_id`,
    )
    .all() as ReadonlyArray<{ readonly aggregate_id: string }>;
  return rows.map((row) => row.aggregate_id);
}

function seedTranscript(connection: SqliteConnection, sessionId: string, marker: string): void {
  insertEvent(
    connection,
    "native-harness-transcript",
    sessionId,
    { sessionId, message: { role: "user", text: marker } },
    "native-harness-transcript-message-appended@1",
  );
  insertEvent(
    connection,
    "native-harness-transcript",
    sessionId,
    { sessionId, summary: marker, turns: 1, afterTurns: 2 },
    "native-harness-transcript-compacted@1",
    2,
  );
}

function seedOllamaHistory(connection: SqliteConnection, sessionId: string, marker: string): void {
  insertEvent(
    connection,
    "ollama-session-history",
    sessionId,
    { snapshot: { sessionId, history: [{ role: "user", content: marker }] } },
    "ollama.history-recorded@1",
  );
}

/** The private session record a child run keeps under its parent thread. */
function seedChildRunSession(harness: Harness, thread: SeededThread, sessionId: string): void {
  const runId = uuidFor(thread.mode, "child-run");
  insertEvent(harness.connection, "agent-run", runId, {
    run: { id: runId, parentThreadId: thread.id },
  });
  harness.connection
    .prepare(
      `INSERT INTO agent_run_content_store (
        content_id, run_id, subject_type, subject_id, content_kind, body_text, created_at
      ) VALUES (?, ?, ?, ?, 'managed-session', ?, ?)`,
    )
    .run(
      `managed-session:${runId}`,
      runId,
      THREAD_STREAM_BY_ROUTE[thread.mode],
      thread.id,
      JSON.stringify({ binding: "fixture-binding", sessionId }),
      now,
    );
}

function transcriptSessions(connection: SqliteConnection): ReadonlyArray<string> {
  const rows = connection
    .prepare(
      `SELECT DISTINCT aggregate_id FROM event_journal
       WHERE stream = 'native-harness-transcript' ORDER BY aggregate_id`,
    )
    .all() as ReadonlyArray<{ readonly aggregate_id: string }>;
  return rows.map((row) => row.aggregate_id);
}

function seedWorktree(directory: string, thread: SeededThread): void {
  const layout = worktreeLayout(directory);
  const owned = layout.worktreeFor(thread.id);
  mkdirSync(owned, { recursive: true });
  writeFileSync(join(owned, "note.txt"), thread.marker);
  const shared = layout.worktreeFor(controlThreadId);
  mkdirSync(shared, { recursive: true });
  writeFileSync(join(shared, "note.txt"), controlMarker);
  const receipts = join(directory, "managed-worktree-receipts");
  mkdirSync(receipts, { recursive: true });
  const receipt = (threadId: string, path: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ ...worktreeReceipt(threadId, path, layout), ...extra });
  writeFileSync(
    join(receipts, uuidFor(thread.mode, "worktree") + ".json"),
    receipt(thread.id, owned, { note: thread.marker }),
  );
  if (thread.mode === "chat") {
    writeFileSync(join(receipts, "shared.json"), receipt(controlThreadId, shared));
    writeFileSync(
      join(receipts, "shared-purged.json"),
      JSON.stringify({
        ...worktreeReceipt(thread.id, shared, layout),
        note: thread.marker,
      }),
    );
  }
}

function seedUsage(connection: SqliteConnection, thread: SeededThread): void {
  const subjectType =
    thread.mode === "chat"
      ? "thread.text"
      : thread.mode === "code"
        ? "thread.checkout"
        : "thread.folder";
  connection
    .prepare(
      `INSERT INTO usage_record_projection (
        reconciliation_id, subject_type, subject_id, provider_instance_id, model_id,
        request_shape, quality, input_tokens, output_tokens, planned_input_tokens,
        variance_tokens, schema_version, attribution_json, observed_at, last_sequence, host_id
      ) VALUES (?, ?, ?, ?, 'model-a', 'turn', 'exact', 3, 1, 3, 0, 2, '[]', ?, 1, 'local')`,
    )
    .run(uuidFor(thread.mode, "usage"), subjectType, thread.id, providerId, now);
}

/** The live tasks a restart cut off, kept for the thread's next turn under their own labels. */
function seedBackgroundTasks(connection: SqliteConnection, thread: SeededThread): void {
  if (thread.mode === "chat") return;
  connection
    .prepare(
      `INSERT INTO thread_background_task_store (mode, thread_id, tasks_json, recorded_at, cut_off)
       VALUES (?, ?, ?, ?, 1)`,
    )
    .run(thread.mode, thread.id, JSON.stringify([{ taskId: "task-1", label: thread.marker }]), now);
}

function seedControlThread(harness: Harness): void {
  seedFolderlessThreadProjection(harness, controlThreadId, controlMarker);
  seedToolCallRecord(harness, "chat", controlThreadId, controlMarker);
}

const toolCallTurnId = "c3630000-0000-4000-8000-0000000000d1";

/** What a tool call was given and returned is thread content held outside the journal. */
function seedToolCallRecord(
  harness: Harness,
  mode: "chat" | "work",
  threadId: string,
  marker: string,
): void {
  for (const part of ["input", "output"] as const) {
    const outcome = writeThreadToolCallPart(harness.connection, {
      mode,
      threadId,
      turnId: toolCallTurnId,
      callsPerTurn: 64,
      toolCallId: "call-1",
      toolName: "Bash",
      part,
      text: marker,
      recordedAt: now,
      redact: (text) => text,
    });
    if (outcome.status !== "kept") throw new Error("the tool-call record was not seeded");
  }
}

function insertEvent(
  connection: SqliteConnection,
  aggregateType: string,
  aggregateId: string,
  payload: unknown,
  eventName = "fixture.planted@1",
  aggregateVersion = 1,
): void {
  connection
    .prepare(
      `INSERT INTO event_journal (
        event_id, stream, aggregate_id, aggregate_version, event_name, event_version,
        correlation_id, actor_kind, actor_id, occurred_at, payload_json, host_id
      ) VALUES (?, ?, ?, ?, ?, 1, ?, 'system', ?, ?, ?, 'local')`,
    )
    .run(
      randomUUID(),
      aggregateType,
      aggregateId,
      aggregateVersion,
      eventName,
      randomUUID(),
      actorId,
      now,
      JSON.stringify(payload),
    );
}

interface TraceHit {
  readonly where: string;
  readonly needle: string;
}

function scanHost(
  connection: SqliteConnection,
  directory: string,
  needles: ReadonlyArray<string>,
): ReadonlyArray<TraceHit> {
  const hits: TraceHit[] = [];
  const tables = connection
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as ReadonlyArray<{ readonly name: string }>;
  for (const table of tables) {
    const quoted = `"${table.name.replaceAll('"', '""')}"`;
    const rows = connection.prepare(`SELECT * FROM ${quoted}`).all() as ReadonlyArray<
      Record<string, unknown>
    >;
    for (const row of rows) {
      const where =
        table.name === "event_journal" && typeof row.stream === "string"
          ? `aggregate:${row.stream}`
          : `table:${table.name}`;
      const text = JSON.stringify(row);
      for (const needle of needles) {
        if (text.includes(needle)) hits.push({ where, needle });
      }
    }
  }
  walkFiles(directory, (path, text) => {
    for (const needle of needles) {
      if (text.includes(needle) || path.includes(needle))
        hits.push({ where: `file:${path}`, needle });
    }
  });
  return hits;
}

function walkFiles(directory: string, visit: (path: string, text: string) => void): void {
  let entries: ReadonlyArray<string> = [];
  try {
    entries = readdirSync(directory);
  } catch {
    return;
  }
  for (const entry of entries) {
    const path = join(directory, entry);
    const stat = statSync(path);
    if (stat.isDirectory()) {
      walkFiles(path, visit);
      continue;
    }
    if (!stat.isFile()) continue;
    visit(path, readFileSync(path).toString("utf8"));
  }
}

function classifyHit(hit: TraceHit): string | undefined {
  const tombstone =
    hit.where === "table:thread_purge_tombstone" || hit.where === "aggregate:thread-retention";
  if (tombstone) return hit.needle.startsWith("marker-") ? undefined : "purge-tombstone";
  if (hit.where.startsWith("table:usage_")) {
    return hit.needle.startsWith("marker-") ? undefined : "usage-records";
  }
  if (hit.where.startsWith("file:") && isSqliteStoreFile(hit.where)) return "sqlite-free-pages";
  return undefined;
}

function isSqliteStoreFile(where: string): boolean {
  return (
    where.endsWith(".sqlite3") || where.endsWith(".sqlite3-wal") || where.endsWith(".sqlite3-shm")
  );
}

function formatHit(hit: TraceHit): string {
  return `${hit.where} contains ${hit.needle}`;
}

function readControl(connection: SqliteConnection): string | undefined {
  const row = connection
    .prepare("SELECT body_text FROM text_content_store WHERE thread_id = ?")
    .get(controlThreadId) as { readonly body_text: string } | undefined;
  return row?.body_text;
}

function usageRowsByThread(connection: SqliteConnection): number {
  const row = connection
    .prepare(
      `SELECT COUNT(*) AS count FROM usage_record_projection
       WHERE subject_id IN (?, ?, ?)`,
    )
    .get(threads.chat.id, threads.work.id, threads.code.id) as { readonly count: number };
  return row.count;
}

function usageRowsDeLinked(connection: SqliteConnection): number {
  const row = connection
    .prepare(
      `SELECT COUNT(*) AS count FROM usage_record_projection
       WHERE subject_id IS NULL AND input_tokens = 3 AND output_tokens = 1`,
    )
    .get() as { readonly count: number };
  return row.count;
}

function seedProjectMemory(connection: SqliteConnection): void {
  connection
    .prepare(
      `INSERT INTO project_memory_projection (
        project_id, entry_id, schema_version, status, memory_kind, entry_json, aggregate_version
      ) VALUES (?, ?, 1, 'active', 'summary', ?, 1)`,
    )
    .run(
      projectId,
      "c3630000-0000-4000-8000-0000000000m1",
      JSON.stringify({
        kind: "summary",
        projectId,
        entryId: "c3630000-0000-4000-8000-0000000000m1",
        text: "The team prefers small focused PRs.",
        provenance: { threadId: threads.code.id },
        createdAt: now,
        updatedAt: now,
      }),
    );
}

function projectMemoryEntriesRemain(connection: SqliteConnection): number {
  const row = connection
    .prepare("SELECT COUNT(*) AS count FROM project_memory_projection")
    .get() as { readonly count: number };
  return row.count;
}

function projectMemoryNamesThread(connection: SqliteConnection, threadId: string): boolean {
  const row = connection
    .prepare("SELECT COUNT(*) AS count FROM project_memory_projection WHERE entry_json LIKE ?")
    .get(`%${threadId}%`) as { readonly count: number };
  return row.count > 0;
}

function sharedWorktreeRemains(directory: string): boolean {
  try {
    const layout = worktreeLayout(directory);
    return (
      readFileSync(join(layout.worktreeFor(controlThreadId), "note.txt"), "utf8") === controlMarker
    );
  } catch {
    return false;
  }
}

/**
 * The layout the managed-worktree service derives. The seeded receipts use the
 * same shape the store writes, so the sweep's containment gate is exercised by
 * the same derivation that created the worktrees.
 */
function worktreeLayout(directory: string): {
  readonly repositoryRoot: string;
  readonly repositoryId: string;
  readonly worktreeFor: (threadId: string) => string;
} {
  const repositoryRoot = join(directory, "repository", "checkout");
  const repositoryId = "repo_" + "a".repeat(64);
  return {
    repositoryRoot,
    repositoryId,
    worktreeFor: (threadId: string) =>
      join(directory, "repository", ".octant-worktrees", repositoryId, threadId),
  };
}

function worktreeReceipt(
  threadId: string,
  canonicalWorktreePath: string,
  layout: ReturnType<typeof worktreeLayout>,
): Record<string, unknown> {
  return {
    version: 1,
    receiptId: randomUUID(),
    repositoryId: layout.repositoryId,
    threadId,
    checkoutId: randomUUID(),
    canonicalRepositoryPath: layout.repositoryRoot,
    canonicalWorktreePath,
    branchIntent: "octant/agent-run/" + threadId,
    refIntent: "refs/heads/octant/agent-run/" + threadId,
    expectedHead: "a".repeat(40),
    state: "ready",
    createdAt: now,
    updatedAt: now,
  };
}

function uuidFor(mode: string, kind: string): string {
  const salt = createHash("sha256").update(`${mode}:${kind}`).digest("hex");
  return `${salt.slice(0, 8)}-${salt.slice(8, 12)}-4${salt.slice(13, 16)}-8${salt.slice(17, 20)}-${salt.slice(20, 32)}`;
}

describe("workflow records in a thread purge", () => {
  const owner = "c3630000-0000-4000-8000-000000000041";
  const stepThread = "c3630000-0000-4000-8000-000000000042";
  const run = "c3630000-0000-4000-8000-000000000043";
  const child = "c3630000-0000-4000-8000-000000000044";
  const otherRun = "c3630000-0000-4000-8000-000000000045";

  function seed(connection: SqliteConnection): void {
    insertEvent(connection, "scripted-workflow-run", run, {
      runId: run,
      projectId,
      ownerThreadId: owner,
    });
    insertEvent(connection, "scripted-workflow-run", child, {
      runId: child,
      projectId,
      parentRunId: run,
    });
    insertEvent(connection, "scripted-workflow-thread-link", `${run}-link`, {
      workflowLinkedThreadId: stepThread,
      runId: run,
      projectId,
    });
    insertEvent(connection, "scripted-workflow-receipt", `${run}-receipt`, {
      runId: run,
      projectId,
    });
    insertEvent(connection, "scripted-workflow-released-turn", stepThread, {
      threadId: stepThread,
      released: [],
    });
    insertEvent(connection, "scripted-workflow-run", otherRun, {
      runId: otherRun,
      projectId,
      ownerThreadId: controlThreadId,
    });
    // Another record that happens to carry the run's id is not the workflow's to take.
    insertEvent(connection, "fixture-run-note", "note", { runId: run });
  }

  function left(connection: SqliteConnection): ReadonlyArray<string> {
    return (
      connection
        .prepare(
          `SELECT stream || ':' || aggregate_id AS key FROM event_journal
           WHERE stream LIKE 'scripted-workflow-%' OR stream = 'fixture-run-note'
           ORDER BY key`,
        )
        .all() as ReadonlyArray<{ readonly key: string }>
    ).map((row) => row.key);
  }

  it("purging an owner thread erases its run tree with its links and receipts, and leaves the released turns and other runs", () => {
    const harness = openHarness();
    seed(harness.connection);

    const erased = erasePurgedThread({
      connection: harness.connection,
      mode: "work",
      threadId: decodeThreadRetentionThreadId(owner),
    });

    expect(left(harness.connection)).toEqual(
      [
        "fixture-run-note:note",
        `scripted-workflow-released-turn:${stepThread}`,
        `scripted-workflow-run:${otherRun}`,
      ].sort(),
    );
    expect(erased.map((key) => `${key.aggregateType}:${key.aggregateId}`).sort()).toEqual(
      expect.arrayContaining([
        `scripted-workflow-run:${run}`,
        `scripted-workflow-run:${child}`,
        `scripted-workflow-thread-link:${run}-link`,
        `scripted-workflow-receipt:${run}-receipt`,
      ]),
    );
  });

  it("purging a step thread erases its links and its released turns, and leaves the run", () => {
    const harness = openHarness();
    seed(harness.connection);

    erasePurgedThread({
      connection: harness.connection,
      mode: "work",
      threadId: decodeThreadRetentionThreadId(stepThread),
    });

    expect(left(harness.connection)).toEqual(
      [
        "fixture-run-note:note",
        `scripted-workflow-receipt:${run}-receipt`,
        `scripted-workflow-run:${child}`,
        `scripted-workflow-run:${otherRun}`,
        `scripted-workflow-run:${run}`,
      ].sort(),
    );
  });
});
