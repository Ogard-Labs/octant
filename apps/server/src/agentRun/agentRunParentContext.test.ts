import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeEvidenceStore } from "../checkout/codeEvidenceStore";
import {
  CODE_OPERATION_EVENT_RECORDED,
  CodeOperationEventStore,
} from "../checkout/codeOperationEventStore";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import {
  CheckoutThreadProjection,
  readCheckoutThreadActivity,
} from "../persistence/checkoutThreadProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite } from "../persistence/sqlitePort";
import {
  ActorId,
  decodeAgentRunAdmittedContext,
  decodeFolderlessAttempt,
  decodeFolderlessContentId,
  decodeThreadId,
  decodeFolderlessTurn,
  decodeCheckoutConversationTurn,
  decodeCodeEvidenceReference,
  decodeCodeOperationId,
  decodeProjectId,
  decodeFolderTurnState,
  MAX_AGENT_RUN_ADMITTED_CONTEXT_BLOCKS,
  type CheckoutConversationPage,
  type CodeEvidenceReference,
  type FolderTurnState,
} from "@octant/contracts";
import {
  CodeOperationEventFrame,
  decodeCodeOperationEvent,
} from "@octant/contracts/code-operation-events";
import {
  admittedFolderlessConversationContext,
  admittedParentCodeContext,
  admittedParentWorkContext,
  MAX_PARENT_CONTEXT_SOURCE_BYTES,
  MAX_PARENT_CONTEXT_CODE_PAGES,
  type ImportedConversationHistory,
} from "./agentRunParentContext";
import { readImportedConversationHistoryWithForkAncestors } from "./importedConversationHistory";
import {
  decodeEventActor,
  decodeUtcTimestamp,
  NATIVE_SESSION_HISTORY_IMPORTED_EVENT,
  NativeSessionHistoryImported,
  decodeProviderInstanceId,
  decodeTerminalSessionId,
} from "@octant/contracts";
import { nativeSessionHistoryAppend } from "../providers/nativeSessionHistory";
import {
  registerTerminalSessionEvents,
  TerminalSessionImports,
  TERMINAL_SESSION_TEXT_CONTINUITY,
} from "../terminalSessions/terminalSessionImports";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const projectId = decodeProjectId(id(1));
const folderThreadId = decodeThreadId(id(2));
const checkoutThreadId = decodeThreadId(id(3));
const at = "2026-10-03T10:00:00.000Z";
const folderThread = {
  id: folderThreadId,
  projectId,
  version: 1 as never,
  lifecycle: "active" as const,
};
const checkoutThread = {
  id: checkoutThreadId,
  projectId,
  version: 1 as never,
  lifecycle: "active" as const,
};

function folderTurn(n: number, status: FolderTurnState["status"] = "completed") {
  return decodeFolderTurnState({
    requestId: id(100 + n),
    turnId: id(200 + n),
    threadId: folderThreadId,
    projectId,
    authority: {
      hostId: "local",
      projectId,
      bindingRevisionId: id(4),
      workingDirectory: ".",
      confinementPosture: "project-root-confined",
      providerInstanceId: id(5),
      modelId: "model",
    },
    status,
    prompt: `question ${n}`,
    response: `answer ${n}`,
    transcript: [
      { role: "user", text: `question ${n}` },
      { role: "assistant", text: `answer ${n}`, status },
    ],
    capabilities: {
      workspace: "project-backed",
      confinement: "project-root-confined",
      shell: "denied",
      git: "denied",
      worktree: "denied",
      pullRequest: "denied",
      code: "denied",
    },
    version: 2,
    acceptedAt: at,
    updatedAt: at,
  });
}
function evidence(n: number, overrides: Partial<CodeEvidenceReference> = {}) {
  return decodeCodeEvidenceReference({
    contentId: id(n),
    digest: "a".repeat(64),
    byteLength: 20,
    ...overrides,
  });
}
function checkoutTurn(n: number, status = "completed") {
  return decodeCheckoutConversationTurn({
    operationId: id(300 + n),
    providerInstanceId: id(5),
    modelId: "model",
    sessionId: id(6),
    prompt: evidence(400 + n),
    assistant: [evidence(500 + n)],
    steps: [{ kind: "reasoning", content: evidence(600 + n) }],
    status,
    startedAt: at,
    updatedAt: at,
  });
}
function codeInput(turns = [checkoutTurn(1), checkoutTurn(2, "incomplete")]) {
  return {
    threadId: checkoutThreadId,
    externalContentIngested: false,
    readThread: () => checkoutThread,
    readActivity: () => ({ threadId: checkoutThreadId, lastSequence: 20 as never }),
    conversation: (): CheckoutConversationPage => ({
      version: 3,
      threadId: checkoutThreadId,
      turns,
      nextCursor: 10,
      hasMore: false,
    }),
    readEvidence: vi.fn(
      (reference: CodeEvidenceReference): string | undefined => `body ${reference.contentId}`,
    ),
  };
}

describe("admitted parent context", () => {
  it("includes accepted Work prompts and completed replies with durable source attribution", () => {
    const turns = [folderTurn(1), folderTurn(2, "failed"), folderTurn(3, "running")];
    const result = admittedParentWorkContext({
      threadId: folderThreadId,
      externalContentIngested: true,
      readThread: () => folderThread,
      readTurns: () => turns,
    });
    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    expect(result.blocks.map((block) => block.kind)).toEqual([
      "conversation-summary",
      "user-message",
      "assistant-message",
      "user-message",
      "user-message",
    ]);
    expect(result.blocks[1]?.text).toContain(id(201));
    expect(result.blocks[1]?.text).toContain("question 1");
    expect(JSON.stringify(result.blocks)).not.toContain("answer 2");
    expect(JSON.stringify(result.blocks)).not.toContain("answer 3");
    expect(result.source).toMatchObject({
      mode: "work",
      threadId: folderThreadId,
      projectId,
      externalContentIngested: true,
    });
    expect(result.omissions.unfinishedReplies).toBe(2);
    expect(result.blocks[0]?.text).toContain(
      "Native provider sessions and hidden reasoning are not transferred",
    );
    expect(decodeAgentRunAdmittedContext(result.blocks)).toEqual(result.blocks);
  });
  it("bounds a provider-switch handoff by the target model's context window", () => {
    const input = {
      ...codeInput([
        checkoutTurn(1),
        checkoutTurn(2),
        checkoutTurn(3),
        checkoutTurn(4),
        checkoutTurn(5),
        checkoutTurn(6),
      ]),
      purpose: "provider-switch" as const,
      targetContextLimitTokens: 8_000,
    };
    const result = admittedParentCodeContext(input);
    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    // 8,000 tokens ≈ 16,000 characters ≈ 4 blocks: one summary and the last
    // three messages, with the nine earlier messages disclosed as omitted.
    expect(result.blocks).toHaveLength(4);
    expect(result.blocks[0]?.text).toContain('"maxBlocks":4');
    expect(result.omissions.earlierMessages).toBe(9);
  });

  it("keeps the fixed bound when the target model's window is large or unknown", () => {
    for (const targetContextLimitTokens of [undefined, 200_000]) {
      const input = {
        ...codeInput([
          checkoutTurn(1),
          checkoutTurn(2),
          checkoutTurn(3),
          checkoutTurn(4),
          checkoutTurn(5),
          checkoutTurn(6),
        ]),
        purpose: "provider-switch" as const,
        ...(targetContextLimitTokens === undefined ? {} : { targetContextLimitTokens }),
      };
      const result = admittedParentCodeContext(input);
      expect(result.status).toBe("available");
      if (result.status !== "available") return;
      expect(result.blocks[0]?.text).toContain('"maxBlocks":24');
      expect(result.omissions.earlierMessages).toBe(0);
    }
  });

  it("reads only Code prompts and completed message evidence, never reasoning or partial replies", () => {
    const input = codeInput();
    const result = admittedParentCodeContext(input);
    expect(result.status).toBe("available");
    expect(input.readEvidence.mock.calls.map(([ref]) => ref.contentId)).toEqual([
      id(401),
      id(501),
      id(402),
    ]);
    if (result.status !== "available") return;
    expect(result.source).toMatchObject({
      mode: "code",
      threadId: checkoutThreadId,
      projectId,
      point: { lastSequence: 20, conversationCursor: 10 },
    });
    expect(result.blocks[1]?.text).toContain(id(401));
    expect(result.blocks[1]?.text).toContain(id(301));
    expect(result.omissions.unfinishedReplies).toBe(1);
  });
  it("hands over a message the person steered into a turn as that turn's user message, after its prompt", () => {
    const steeredMessages = [
      {
        messageId: id(700),
        body: "Only change the test; keep the public API as it is.",
        steeredAt: "2026-10-03T10:00:05.000Z",
      },
    ];
    const code = admittedParentCodeContext({
      ...codeInput([decodeCheckoutConversationTurn({ ...checkoutTurn(1), steeredMessages })]),
      purpose: "provider-switch",
    });
    const work = admittedParentWorkContext({
      threadId: folderThreadId,
      externalContentIngested: false,
      purpose: "provider-switch",
      readThread: () => folderThread,
      readTurns: () => [decodeFolderTurnState({ ...folderTurn(1), steeredMessages })],
    });
    for (const result of [code, work]) {
      expect(result.status).toBe("available");
      if (result.status !== "available") return;
      expect(result.blocks.map((block) => block.kind)).toEqual([
        "conversation-summary",
        "user-message",
        "user-message",
        "assistant-message",
      ]);
      expect(result.blocks[2]?.text).toContain(
        "Only change the test; keep the public API as it is.",
      );
      expect(result.blocks[2]?.text).toContain("2026-10-03T10:00:05.000Z");
    }
  });
  it("refuses foreign threads, Projects and pages before reading source bodies", () => {
    const input = codeInput();
    const foreign = decodeThreadId(id(99));
    expect(
      admittedParentCodeContext({
        ...input,
        readThread: () => ({ ...checkoutThread, id: foreign }),
      }),
    ).toMatchObject({ status: "unavailable", reason: "foreign-thread" });
    expect(
      admittedParentCodeContext({
        ...input,
        conversation: () => ({ ...input.conversation(), threadId: foreign }),
      }),
    ).toMatchObject({ status: "unavailable", reason: "foreign-thread" });
    expect(input.readEvidence).not.toHaveBeenCalled();
    const readTurns = vi.fn(() => [folderTurn(1)]);
    expect(
      admittedParentWorkContext({
        threadId: folderThreadId,
        externalContentIngested: false,
        readThread: () => undefined,
        readTurns,
      }),
    ).toMatchObject({ status: "unavailable", reason: "thread-unavailable" });
    expect(readTurns).not.toHaveBeenCalled();
    expect(
      admittedParentWorkContext({
        threadId: folderThreadId,
        externalContentIngested: false,
        readThread: () => folderThread,
        readTurns: () => [{ ...folderTurn(1), projectId: decodeProjectId(id(98)) }],
      }),
    ).toMatchObject({ status: "unavailable", reason: "foreign-project" });
  });
  it("keeps the recent window within both contract bounds and discloses lost text", () => {
    const turns = Array.from({ length: 20 }, (_, n) => ({
      ...folderTurn(n),
      prompt: "😀".repeat(4_000),
    }));
    const result = admittedParentWorkContext({
      threadId: folderThreadId,
      externalContentIngested: false,
      readThread: () => folderThread,
      readTurns: () => turns,
    });
    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    expect(result.blocks).toHaveLength(24);
    expect(
      result.blocks.every((block) => block.text.length <= 4_000 && block.text.isWellFormed()),
    ).toBe(true);
    expect(result.omissions.earlierMessages).toBe(17);
    expect(result.omissions.truncatedMessages).toBeGreaterThan(0);
    expect(result.omissions.truncatedCharacters).toBeGreaterThan(0);
    expect(result.blocks.some((block) => block.text.includes("characters omitted"))).toBe(true);
    expect(result.blocks.at(-1)?.text).toContain("answer 19");
    expect(decodeAgentRunAdmittedContext(result.blocks)).toEqual(result.blocks);
  });
  it("discloses missing, oversized and already-truncated Code bodies without reading oversized evidence", () => {
    const turn = checkoutTurn(1);
    const oversized = evidence(502, { byteLength: MAX_PARENT_CONTEXT_SOURCE_BYTES + 1 });
    const input = codeInput([
      {
        ...turn,
        prompt: { ...turn.prompt, truncated: true },
        assistant: [evidence(501), oversized],
      },
    ]);
    input.readEvidence.mockImplementation((ref) =>
      ref.contentId === turn.prompt.contentId ? "readable prompt" : undefined,
    );
    const result = admittedParentCodeContext(input);
    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    expect(result.omissions).toMatchObject({
      missingBodies: 1,
      oversizedBodies: 1,
      sourceTruncatedMessages: 1,
    });
    expect(result.blocks[0]?.text).toContain('"missingBodies":1');
    expect(result.blocks[1]?.text).toContain("source body was already truncated");
    expect(
      input.readEvidence.mock.calls.some(([ref]) => ref.contentId === oversized.contentId),
    ).toBe(false);
  });
  it("refuses unstable snapshots and a Code page sequence that stops advancing", () => {
    const input = codeInput();
    let reads = 0;
    expect(
      admittedParentCodeContext({
        ...input,
        readActivity: () => ({ threadId: checkoutThreadId, lastSequence: (++reads + 20) as never }),
      }),
    ).toMatchObject({ status: "unavailable", reason: "source-changed" });
    expect(
      admittedParentCodeContext({
        ...input,
        conversation: () => ({ ...input.conversation(), hasMore: true, nextCursor: 0 }),
      }),
    ).toMatchObject({ status: "unavailable", reason: "invalid-page" });
    let workReads = 0;
    expect(
      admittedParentWorkContext({
        threadId: folderThreadId,
        externalContentIngested: false,
        readThread: () => folderThread,
        readTurns: () => [{ ...folderTurn(1), version: ++workReads as never }],
      }),
    ).toMatchObject({ status: "unavailable", reason: "source-changed" });
  });
  it("selects the newest Code page with source references intact and skips failed Work entries inside a completed turn", () => {
    const input = codeInput();
    const calls: number[] = [];
    const result = admittedParentCodeContext({
      ...input,
      conversation: ({ afterCursor }) => {
        calls.push(afterCursor);
        return {
          version: 3,
          threadId: checkoutThreadId,
          turns: afterCursor === 0 ? [checkoutTurn(1)] : [checkoutTurn(2)],
          nextCursor: afterCursor === 0 ? 10 : 20,
          hasMore: afterCursor === 0,
        };
      },
    });
    expect(calls).toEqual([0, 10]);
    expect(result.status).toBe("available");
    if (result.status === "available") {
      expect(result.blocks.at(-1)?.text).toContain(id(502));
      expect(result.source.point).toMatchObject({ conversationCursor: 20 });
    }
    const turn = folderTurn(1);
    const selected = admittedParentWorkContext({
      threadId: folderThreadId,
      externalContentIngested: false,
      readThread: () => folderThread,
      readTurns: () => [
        {
          ...turn,
          transcript: [
            { role: "assistant", text: "abandoned", status: "failed" },
            { role: "assistant", text: "accepted", status: "completed" },
          ],
        },
      ],
    });
    expect(selected.status).toBe("available");
    if (selected.status === "available") {
      expect(JSON.stringify(selected.blocks)).not.toContain("abandoned");
      expect(selected.blocks.at(-1)?.text).toContain("accepted");
      expect(selected.omissions.unfinishedReplies).toBe(1);
    }
  });

  it("refuses histories beyond its bounded Code scan instead of mislabelling old turns as recent", () => {
    const input = codeInput();
    let pages = 0;
    const result = admittedParentCodeContext({
      ...input,
      conversation: () => ({
        version: 3,
        threadId: checkoutThreadId,
        turns: [checkoutTurn(++pages)],
        nextCursor: pages,
        hasMore: true,
      }),
    });
    expect(result).toMatchObject({ status: "unavailable", reason: "history-window-exceeded" });
    expect(pages).toBe(MAX_PARENT_CONTEXT_CODE_PAGES);
    expect(input.readEvidence).not.toHaveBeenCalled();
  });
  it("is deterministic for the same source and refuses when every body is purged", () => {
    const input = codeInput();
    expect(admittedParentCodeContext(input)).toEqual(admittedParentCodeContext(input));
    input.readEvidence.mockReturnValue(undefined);
    expect(admittedParentCodeContext(input)).toMatchObject({
      status: "unavailable",
      reason: "source-empty",
    });
    expect(admittedParentCodeContext({ ...input, readActivity: () => undefined })).toMatchObject({
      status: "unavailable",
      reason: "source-point-unavailable",
    });
  });
});

const journalDirectories: string[] = [];
afterEach(() => {
  for (const directory of journalDirectories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe("a Code parent's context during its own turn", () => {
  it("resolves the conversation the parent has journaled while its turn is still running", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-parent-context-"));
    journalDirectories.push(directory);
    const connection = openSqlite(join(directory, "events.sqlite3"));
    const occurredAt = "2026-10-05T17:35:00.000Z";
    applyMigrations(connection, MIGRATIONS, () => occurredAt);
    const journal = new Journal({
      connection,
      registry: new EventRegistry().register(
        CODE_OPERATION_EVENT_RECORDED,
        1,
        CodeOperationEventFrame,
      ),
      projections: new ProjectionRegistry()
        .register(new AggregateHeadsProjection())
        .register(new CheckoutThreadProjection()),
      clock: () => occurredAt,
    });
    let counter = 0;
    const store = new CodeOperationEventStore({
      journal,
      actor: {
        kind: "system",
        actorId: Schema.decodeUnknownSync(ActorId)(id(900)),
      },
      clock: () => occurredAt,
      uuid: () => id(1_000 + counter++),
    });
    const evidence = new CodeEvidenceStore({ connection });
    const operationId = decodeCodeOperationId(id(10));
    let cursor = 0;
    const append = (event: Record<string, unknown>) =>
      store.append({
        threadId: checkoutThreadId,
        operationId,
        expectedCursor: cursor++,
        event: decodeCodeOperationEvent(event),
      });
    append({
      kind: "conversation-turn-started",
      providerInstanceId: id(40),
      modelId: "gpt-6-astra",
      sessionId: id(50),
      prompt: evidence.put("Delegate a short plan to a helper."),
    });
    append({
      kind: "provider-content",
      channel: "message",
      content: evidence.put("I will ask a helper."),
    });
    // The delegation itself is a tool call the parent has started and not yet
    // finished, so its own turn is exactly what the child must read.
    append({
      kind: "tool-activity",
      toolCallId: id(60),
      toolName: "octant_agents",
      state: "started",
    });
    append({
      kind: "tool-activity",
      toolCallId: id(60),
      toolName: "octant_agents",
      state: "running",
      summary: "delegate",
    });

    const selection = admittedParentCodeContext({
      threadId: checkoutThreadId,
      externalContentIngested: false,
      readThread: () => checkoutThread,
      readActivity: (threadId) =>
        readCheckoutThreadActivity(connection).find(
          (activity) => String(activity.threadId) === String(threadId),
        ),
      conversation: (input) => store.conversation(input),
      readEvidence: (reference) => evidence.read(reference),
    });

    expect(selection.status).toBe("available");
    if (selection.status !== "available") return;
    expect(selection.blocks.map((block) => block.kind)).toEqual([
      "conversation-summary",
      "user-message",
    ]);
    expect(selection.blocks[1]?.text).toContain("Delegate a short plan to a helper.");
    // The unfinished reply is disclosed as omitted, never handed over as if the
    // parent had accepted it.
    expect(selection.omissions.unfinishedReplies).toBe(1);
    connection.close();
  });
});

describe("a provider switch reading its own thread's conversation", () => {
  it("frames the excerpts as this thread's history and leaves out the switching turn", () => {
    const switching = checkoutTurn(3, "incomplete");
    const oversized = evidence(502, { byteLength: MAX_PARENT_CONTEXT_SOURCE_BYTES + 1 });
    const input = codeInput([
      checkoutTurn(1),
      { ...checkoutTurn(2), assistant: [oversized] },
      switching,
    ]);
    const result = admittedParentCodeContext({
      ...input,
      purpose: "provider-switch",
      excludeOperationId: String(switching.operationId),
    });
    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    expect(result.blocks[0]?.text).toContain("this thread's earlier conversation");
    expect(result.blocks[0]?.text).not.toContain("parent conversation");
    expect(
      result.blocks
        .slice(1)
        .every((block) => block.text.startsWith("Earlier conversation source:")),
    ).toBe(true);
    // The switching turn's prompt goes to the provider as the prompt; its
    // unfinished reply is not history either, so neither is counted.
    expect(
      input.readEvidence.mock.calls.some(([ref]) => ref.contentId === switching.prompt.contentId),
    ).toBe(false);
    expect(result.omissions).toMatchObject({ oversizedBodies: 1, unfinishedReplies: 0 });
    expect(result.blocks).toHaveLength(4);
  });
});

describe("a fork reading the thread it was forked from", () => {
  it("selects only through the reply the fork was made at", () => {
    const later = checkoutTurn(3);
    const input = codeInput([checkoutTurn(1), checkoutTurn(2), later]);
    const result = admittedParentCodeContext({
      ...input,
      purpose: "fork",
      throughOperationId: String(checkoutTurn(2).operationId),
    });
    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    expect(result.blocks[0]?.text).toContain("forked from, through the reply it was forked at");
    expect(
      result.blocks.slice(1).every((block) => block.text.startsWith("Forked conversation source:")),
    ).toBe(true);
    // A later turn of the source is a direction the fork did not take.
    expect(
      input.readEvidence.mock.calls.some(
        ([ref]) =>
          ref.contentId === later.prompt.contentId ||
          ref.contentId === later.assistant[0]?.contentId,
      ),
    ).toBe(false);
    expect(result.blocks).toHaveLength(5);
    expect(result.source.point).toMatchObject({
      throughOperationId: String(checkoutTurn(2).operationId),
    });
  });

  it("refuses a fork point the source no longer holds rather than handing over a different window", () => {
    const result = admittedParentCodeContext({
      ...codeInput([checkoutTurn(1), checkoutTurn(2)]),
      purpose: "fork",
      throughOperationId: id(399),
    });
    expect(result).toEqual({ status: "unavailable", reason: "source-point-unavailable" });
  });

  it("keeps a read through the fork point while the source runs a later turn", () => {
    let sequence = 20;
    const input = {
      ...codeInput([checkoutTurn(1), checkoutTurn(2, "incomplete")]),
      readActivity: () => ({ threadId: checkoutThreadId, lastSequence: sequence++ as never }),
    };
    expect(
      admittedParentCodeContext({
        ...input,
        throughOperationId: String(checkoutTurn(1).operationId),
      }).status,
    ).toBe("available");
    // The same moving source refuses a whole-thread read.
    expect(admittedParentCodeContext(input)).toEqual({
      status: "unavailable",
      reason: "source-changed",
    });
  });
});

describe("a fork's conversation merged back into the thread it was forked from", () => {
  it("selects only the fork's turns after its previous merge, through the named turn", () => {
    const input = codeInput([checkoutTurn(1), checkoutTurn(2), checkoutTurn(3), checkoutTurn(4)]);
    const result = admittedParentCodeContext({
      ...input,
      purpose: "fork-merge-back",
      afterOperationId: String(checkoutTurn(1).operationId),
      throughOperationId: String(checkoutTurn(3).operationId),
    });
    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    expect(result.blocks[0]?.text).toContain("merged back here because the person asked");
    expect(result.blocks[0]?.text).toContain("unless they were merged through Git review");
    expect(
      result.blocks
        .slice(1)
        .every((block) => block.text.startsWith("Merged fork conversation source:")),
    ).toBe(true);
    const read = input.readEvidence.mock.calls.map(([reference]) => reference.contentId);
    expect(read).toEqual([
      checkoutTurn(2).prompt.contentId,
      checkoutTurn(2).assistant[0]?.contentId,
      checkoutTurn(3).prompt.contentId,
      checkoutTurn(3).assistant[0]?.contentId,
    ]);
    // Already-merged turns are neither carried nor counted as left out.
    expect(result.omissions.earlierMessages).toBe(0);
  });

  it("finds nothing new when the end point is not after the previous merge", () => {
    const input = codeInput([checkoutTurn(1), checkoutTurn(2)]);
    expect(
      admittedParentCodeContext({
        ...input,
        purpose: "fork-merge-back",
        afterOperationId: String(checkoutTurn(2).operationId),
        throughOperationId: String(checkoutTurn(1).operationId),
      }),
    ).toEqual({ status: "unavailable", reason: "source-empty" });
    expect(input.readEvidence).not.toHaveBeenCalled();
  });

  it("refuses a previous merge point the fork no longer holds rather than repeating turns", () => {
    expect(
      admittedParentCodeContext({
        ...codeInput([checkoutTurn(1), checkoutTurn(2)]),
        purpose: "fork-merge-back",
        afterOperationId: id(399),
      }),
    ).toEqual({ status: "unavailable", reason: "source-point-unavailable" });
  });
});

describe("a forked thread reading its conversation for a provider switch", () => {
  const sourceThreadId = decodeThreadId(id(7));
  const sourceThread = { ...checkoutThread, id: sourceThreadId };

  function forkedInput(
    sourceTurns: ReturnType<typeof checkoutTurn>[],
    ownTurns = [checkoutTurn(21)],
  ) {
    const turnsOf = (threadId: unknown) =>
      String(threadId) === String(sourceThreadId) ? sourceTurns : ownTurns;
    return {
      ...codeInput(ownTurns),
      purpose: "provider-switch" as const,
      readThread: (threadId: unknown) =>
        String(threadId) === String(sourceThreadId) ? sourceThread : checkoutThread,
      readActivity: (threadId: unknown) => ({
        threadId: String(threadId) === String(sourceThreadId) ? sourceThreadId : checkoutThreadId,
        lastSequence: 20 as never,
      }),
      conversation: (page: { readonly threadId: unknown }): CheckoutConversationPage => ({
        version: 3,
        threadId:
          String(page.threadId) === String(sourceThreadId) ? sourceThreadId : checkoutThreadId,
        turns: turnsOf(page.threadId),
        nextCursor: 10,
        hasMore: false,
      }),
    };
  }

  it("hands over the source's conversation through the fork point ahead of the fork's own turns", () => {
    const later = checkoutTurn(3);
    const switching = checkoutTurn(22, "incomplete");
    const result = admittedParentCodeContext({
      ...forkedInput([checkoutTurn(1), checkoutTurn(2), later], [checkoutTurn(21), switching]),
      excludeOperationId: String(switching.operationId),
      inherited: {
        threadId: sourceThreadId,
        throughOperationId: String(checkoutTurn(2).operationId),
        externalContentIngested: true,
      },
    });
    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    const messages = result.blocks.slice(1).map((block) => block.text);
    // Source turns 1 and 2, then the fork's own turn 21; never the source's
    // later turn 3 or the switching turn.
    expect(messages).toHaveLength(6);
    expect(
      messages.slice(0, 4).every((text) => text.startsWith("Forked conversation source:")),
    ).toBe(true);
    expect(messages[0]).toContain(`"threadId":"${String(sourceThreadId)}"`);
    expect(messages[0]).toContain(String(checkoutTurn(1).prompt.contentId));
    expect(messages.slice(4).every((text) => text.startsWith("Earlier conversation source:"))).toBe(
      true,
    );
    expect(messages[4]).toContain(String(checkoutTurn(21).prompt.contentId));
    expect(messages.some((text) => text.includes(String(later.prompt.contentId)))).toBe(false);
    expect(messages.some((text) => text.includes(String(switching.prompt.contentId)))).toBe(false);
    expect(result.blocks[0]?.text).toContain("This thread is a fork");
    expect(result.inherited).toMatchObject({
      messages: 4,
      source: {
        threadId: String(sourceThreadId),
        externalContentIngested: true,
        point: { throughOperationId: String(checkoutTurn(2).operationId) },
      },
    });
    expect(result.source).toMatchObject({
      threadId: String(checkoutThreadId),
      externalContentIngested: false,
    });
  });

  it("keeps the newest messages within the budget and discloses the inherited ones it left out", () => {
    const source = Array.from({ length: 15 }, (_, index) => checkoutTurn(index + 1));
    const own = [checkoutTurn(21), checkoutTurn(22), checkoutTurn(23)];
    const result = admittedParentCodeContext({
      ...forkedInput(source, own),
      inherited: {
        threadId: sourceThreadId,
        throughOperationId: String(checkoutTurn(15).operationId),
        externalContentIngested: false,
      },
    });
    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    // 30 inherited and 6 own messages share one window of 23.
    expect(result.blocks).toHaveLength(MAX_AGENT_RUN_ADMITTED_CONTEXT_BLOCKS);
    expect(result.omissions.earlierMessages).toBe(13);
    expect(result.inherited?.messages).toBe(17);
    const messages = result.blocks.slice(1).map((block) => block.text);
    // Every one of the fork's own messages survives; the oldest inherited go first.
    expect(
      messages.slice(-6).every((text) => text.startsWith("Earlier conversation source:")),
    ).toBe(true);
    expect(messages[0]).toContain(String(checkoutTurn(7).assistant[0]?.contentId));
    expect(messages.some((text) => text.includes(String(checkoutTurn(6).prompt.contentId)))).toBe(
      false,
    );
    expect(result.blocks[0]?.text).toContain('"earlierMessages":13');
  });

  it("names the inherited source as the part it could not read", () => {
    const input = forkedInput([checkoutTurn(1)]);
    expect(
      admittedParentCodeContext({
        ...input,
        readThread: (threadId: unknown) =>
          String(threadId) === String(sourceThreadId) ? undefined : checkoutThread,
        inherited: {
          threadId: sourceThreadId,
          throughOperationId: String(checkoutTurn(1).operationId),
          externalContentIngested: false,
        },
      }),
    ).toEqual({ status: "unavailable", reason: "thread-unavailable", part: "inherited" });
    expect(
      admittedParentCodeContext({
        ...input,
        inherited: {
          threadId: sourceThreadId,
          throughOperationId: id(399),
          externalContentIngested: false,
        },
      }),
    ).toEqual({ status: "unavailable", reason: "source-point-unavailable", part: "inherited" });
  });

  it("refuses rather than hand over only the fork's own turns when no inherited message is readable", () => {
    const input = forkedInput([checkoutTurn(1)]);
    const result = admittedParentCodeContext({
      ...input,
      readEvidence: vi.fn((reference: CodeEvidenceReference) =>
        String(reference.contentId) === String(checkoutTurn(1).prompt.contentId) ||
        String(reference.contentId) === String(checkoutTurn(1).assistant[0]?.contentId)
          ? undefined
          : `body ${reference.contentId}`,
      ),
      inherited: {
        threadId: sourceThreadId,
        throughOperationId: String(checkoutTurn(1).operationId),
        externalContentIngested: false,
      },
    });
    expect(result).toEqual({ status: "unavailable", reason: "source-empty", part: "inherited" });
  });
});

describe("admitted folderless conversation context", () => {
  const folderlessThreadId = decodeThreadId(id(7));
  const folderlessThread = {
    id: folderlessThreadId,
    version: 4 as never,
    lifecycle: "active" as const,
  };
  const digest = "b".repeat(64);
  const contentId = (n: number) => decodeFolderlessContentId(id(1_000 + n));
  const reference = (n: number, byteLength = 20) => ({
    contentId: contentId(n),
    digest,
    byteLength,
  });

  function attempt(
    n: number,
    outcome: "completed" | "failed" | "streaming" = "completed",
    responses: ReadonlyArray<ReturnType<typeof reference>> = [reference(2_000 + n)],
  ) {
    return decodeFolderlessAttempt({
      id: id(3_000 + n),
      turnId: id(4_000 + n),
      threadId: folderlessThreadId,
      providerInstanceId: id(5),
      providerSessionId: id(6),
      modelId: "model",
      contextManifestId: id(8),
      outcome,
      responseRefs: responses,
      citationIds: [],
      createdAt: at,
      updatedAt: at,
    });
  }
  function turn(
    n: number,
    attempts: ReadonlyArray<ReturnType<typeof attempt>> = [attempt(n)],
    extra: { readonly supersedes?: string; readonly attachments?: number } = {},
  ) {
    return decodeFolderlessTurn({
      id: id(4_000 + n),
      threadId: folderlessThreadId,
      sequence: n,
      userMessageRef: reference(n),
      attachmentIds: Array.from({ length: extra.attachments ?? 0 }, (_, index) =>
        id(5_000 + n * 10 + index),
      ),
      attempts,
      ...(extra.supersedes === undefined ? {} : { supersedes: extra.supersedes }),
      createdAt: at,
    });
  }
  /** Bodies for every reference a turn names, so a test removes the ones it wants purged. */
  function bodies(
    turns: ReadonlyArray<ReturnType<typeof turn>>,
    missing: ReadonlySet<string> = new Set(),
  ) {
    const contents: Array<{ contentId: string; role: "user" | "assistant"; body: string }> = [];
    for (const item of turns) {
      contents.push({
        contentId: String(item.userMessageRef.contentId),
        role: "user",
        body: `question ${item.sequence}`,
      });
      for (const candidate of item.attempts)
        for (const response of candidate.responseRefs)
          contents.push({
            contentId: String(response.contentId),
            role: "assistant",
            body: `answer ${item.sequence}`,
          });
    }
    return contents
      .filter((content) => !missing.has(content.contentId))
      .map((content) => ({ ...content, digest, byteLength: content.body.length }));
  }
  const input = (
    turns: ReadonlyArray<ReturnType<typeof turn>>,
    overrides: Partial<Parameters<typeof admittedFolderlessConversationContext>[0]> = {},
    missing?: ReadonlySet<string>,
  ): Parameters<typeof admittedFolderlessConversationContext>[0] => ({
    threadId: folderlessThreadId,
    purpose: "provider-switch",
    externalContentIngested: false,
    readThread: () => folderlessThread,
    readView: () => ({ turns, contents: bodies(turns, missing) }) as never,
    ...overrides,
  });

  it.each(["child-delegation", "provider-switch", "branch", "rewind"] as const)(
    "refuses Tools off before reading messages for %s",
    (purpose) => {
      const readView = vi.fn(() => undefined);
      expect(
        admittedFolderlessConversationContext(
          input([], {
            purpose,
            readThread: () => ({ ...folderlessThread, toolsOff: true }),
            readView,
          }),
        ),
      ).toEqual({ status: "unavailable", reason: "thread-unavailable" });
      expect(readView).not.toHaveBeenCalled();
    },
  );

  it.each(
    (["child-delegation", "provider-switch", "branch"] as const).flatMap((purpose) =>
      (["finalized", "carried"] as const).map((source) => ({ purpose, source })),
    ),
  )("selects one repeated $source original before $purpose input bounds", ({ purpose, source }) => {
    const original = {
      source: {
        mode: "chat" as const,
        threadId: String(folderlessThreadId),
        attachmentId: id(9_000),
        projectId: null,
      },
      displayName: "original.txt",
      mediaType: "text/plain",
      byteLength: 8,
      digest,
    };
    const turns = Array.from({ length: 9 }, (_, index) =>
      decodeFolderlessTurn({
        ...turn(index + 1),
        ...(source === "carried"
          ? { originalInputs: [original] }
          : { attachmentIds: [original.source.attachmentId] }),
      }),
    );
    const result = admittedFolderlessConversationContext(
      input(turns, {
        purpose,
        readView: () =>
          ({
            turns,
            contents: bodies(turns),
            attachments: [
              {
                id: original.source.attachmentId,
                threadId: folderlessThreadId,
                status: "finalized",
                ...original,
              },
            ],
          }) as never,
      }),
    );
    expect(result.status).toBe("available");
    if (result.status === "available") expect(result.inputs).toEqual([original]);
  });

  it.each(["displayName", "mediaType", "byteLength", "digest", "projectId"] as const)(
    "refuses conflicting %s metadata for one original identity",
    (field) => {
      const original = {
        source: {
          mode: "chat" as const,
          threadId: String(folderlessThreadId),
          attachmentId: id(9_000),
          projectId: null,
        },
        displayName: "original.txt",
        mediaType: "text/plain",
        byteLength: 8,
        digest,
      };
      const changed =
        field === "projectId"
          ? { ...original, source: { ...original.source, projectId: String(projectId) } }
          : {
              ...original,
              [field]: field === "byteLength" ? 9 : field === "digest" ? "c".repeat(64) : "changed",
            };
      const turns = [
        decodeFolderlessTurn({ ...turn(1), originalInputs: [original] }),
        decodeFolderlessTurn({ ...turn(2), originalInputs: [changed] }),
      ];
      expect(admittedFolderlessConversationContext(input(turns))).toEqual({
        status: "unavailable",
        reason: "source-changed",
      });
    },
  );

  it("a Chat handoff carries the person's steered message after its turn's message", () => {
    const steeredMessages = [
      {
        messageId: id(701),
        body: "Use the staging database.",
        steeredAt: "2026-10-03T10:00:05.000Z",
      },
    ];
    const result = admittedFolderlessConversationContext(
      input([decodeFolderlessTurn({ ...turn(1), steeredMessages })]),
    );

    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    expect(result.blocks.map((block) => block.kind)).toEqual([
      "conversation-summary",
      "user-message",
      "user-message",
      "assistant-message",
    ]);
    expect(result.blocks[2]?.text).toContain("Use the staging database.");
    expect(result.blocks[2]?.text).toContain("2026-10-03T10:00:05.000Z");
  });

  it("reads the active conversation with each message attributed to the provider and model that wrote it", () => {
    const result = admittedFolderlessConversationContext(input([turn(1), turn(2)]));

    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    expect(result.blocks.map((block) => block.kind)).toEqual([
      "conversation-summary",
      "user-message",
      "assistant-message",
      "user-message",
      "assistant-message",
    ]);
    expect(result.blocks[2]?.text).toContain('"modelId":"model"');
    expect(result.blocks[2]?.text).toContain("answer 1");
    expect(result.blocks[0]?.text).toContain("handed over because the thread moved");
    expect(result.blocks[0]?.text).toContain(
      "The previous provider's native session and hidden reasoning were not transferred",
    );
    expect(result.source).toMatchObject({
      mode: "chat",
      threadId: folderlessThreadId,
      threadVersion: 4,
      externalContentIngested: false,
    });
    expect(result.source.projectId).toBeUndefined();
    expect(decodeAgentRunAdmittedContext(result.blocks)).toEqual(result.blocks);
  });

  it("carries the thread's Project and outside-content mark on the source", () => {
    const result = admittedFolderlessConversationContext(
      input([turn(1)], {
        externalContentIngested: true,
        readThread: () => ({ ...folderlessThread, projectId }),
      }),
    );

    expect(result).toMatchObject({
      status: "available",
      source: { projectId, externalContentIngested: true },
    });
  });

  it("leaves out a superseded turn and an answer the turn did not keep, and counts what it dropped", () => {
    const edited = turn(3, [attempt(3)], { supersedes: id(4_001) });
    const result = admittedFolderlessConversationContext(
      input([turn(1), turn(2, [attempt(2, "failed")], { attachments: 2 }), edited]),
    );

    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    const text = JSON.stringify(result.blocks);
    // Turn 3 revised turn 1, so neither turn 1 nor the turn after it is the conversation.
    expect(text).not.toContain("question 1");
    expect(text).not.toContain("answer 2");
    expect(text).toContain("question 3");
    expect(text).toContain("answer 3");
    expect(result.omissions).toMatchObject({ unfinishedReplies: 0, attachments: 0 });
  });

  it("counts an unfinished reply and the attachments it never carries", () => {
    const result = admittedFolderlessConversationContext(
      input([turn(1), turn(2, [attempt(2, "failed")], { attachments: 2 })]),
    );

    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    expect(result.blocks.map((block) => block.kind)).toEqual([
      "conversation-summary",
      "user-message",
      "assistant-message",
      "user-message",
    ]);
    expect(JSON.stringify(result.blocks)).not.toContain("answer 2");
    expect(result.omissions).toMatchObject({ unfinishedReplies: 1, attachments: 2 });
  });

  it("names a purged body, an oversized body and an empty body instead of dropping them silently", () => {
    const turns = [
      turn(1),
      turn(2, [attempt(2, "completed", [reference(2_002, MAX_PARENT_CONTEXT_SOURCE_BYTES + 1)])]),
      turn(3),
    ];
    const result = admittedFolderlessConversationContext(
      input(turns, {}, new Set([String(contentId(2))])),
    );

    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    expect(result.omissions).toMatchObject({
      missingBodies: 1,
      oversizedBodies: 1,
      earlierMessages: 0,
    });
    expect(JSON.stringify(result.blocks)).not.toContain("answer 2");
  });

  it("reads a reply streamed as many chunks as one message, so the prompt and earlier turns stay in the window", () => {
    const chunks = Array.from({ length: 40 }, (_, index) => reference(6_000 + index, 3));
    const streamed = turn(2, [attempt(2, "completed", chunks)]);
    const turns = [turn(1), streamed];
    const contents = [
      ...bodies(turns).filter(
        (content) =>
          !chunks.some((chunk) => String(chunk.contentId) === content.contentId) &&
          content.body !== "answer 2",
      ),
      ...chunks.map((chunk, index) => ({
        contentId: String(chunk.contentId),
        role: "assistant" as const,
        body: `<${index}>`,
        digest,
        byteLength: 3,
      })),
    ];
    const result = admittedFolderlessConversationContext(
      input(turns, { readView: () => ({ turns, contents }) as never }),
    );

    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    expect(result.blocks.map((block) => block.kind)).toEqual([
      "conversation-summary",
      "user-message",
      "assistant-message",
      "user-message",
      "assistant-message",
    ]);
    expect(result.omissions.earlierMessages).toBe(0);
    expect(result.blocks[4]?.text).toContain(chunks.map((_, index) => `<${index}>`).join(""));
    expect(result.blocks[3]?.text).toContain("question 2");
  });

  it("refuses when no message is readable rather than hand over an empty conversation", () => {
    const turns = [turn(1)];
    const missing = new Set(bodies(turns).map((content) => content.contentId));

    expect(admittedFolderlessConversationContext(input(turns, {}, missing))).toEqual({
      status: "unavailable",
      reason: "source-empty",
    });
  });

  it("keeps the newest messages within the block bound and counts the earlier ones", () => {
    const turns = Array.from({ length: 15 }, (_, index) => turn(index + 1));
    const result = admittedFolderlessConversationContext(input(turns));

    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    expect(result.blocks).toHaveLength(MAX_AGENT_RUN_ADMITTED_CONTEXT_BLOCKS);
    expect(result.omissions.earlierMessages).toBe(30 - (MAX_AGENT_RUN_ADMITTED_CONTEXT_BLOCKS - 1));
    expect(JSON.stringify(result.blocks)).toContain("question 15");
    expect(JSON.stringify(result.blocks)).not.toContain('question 1"');
  });

  it("refuses a thread that is gone, deleting, unreadable or has no recorded conversation", () => {
    const turns = [turn(1)];
    expect(
      admittedFolderlessConversationContext(input(turns, { readThread: () => undefined })),
    ).toEqual({
      status: "unavailable",
      reason: "thread-unavailable",
    });
    expect(
      admittedFolderlessConversationContext(
        input(turns, {
          readThread: () => ({ ...folderlessThread, lifecycle: "deleting" as const }),
        }),
      ),
    ).toEqual({ status: "unavailable", reason: "thread-unavailable" });
    expect(
      admittedFolderlessConversationContext(input(turns, { readView: () => undefined })),
    ).toEqual({
      status: "unavailable",
      reason: "source-point-unavailable",
    });
    expect(admittedFolderlessConversationContext(input([]))).toEqual({
      status: "unavailable",
      reason: "source-empty",
    });
    expect(
      admittedFolderlessConversationContext(
        input(turns, {
          readView: () => {
            throw new Error("projection unavailable");
          },
        }),
      ),
    ).toEqual({ status: "unavailable", reason: "source-unavailable" });
  });

  it("refuses a turn that belongs to another thread", () => {
    const foreign = decodeFolderlessTurn({
      ...turn(1),
      threadId: id(99),
      attempts: [],
    });

    expect(admittedFolderlessConversationContext(input([foreign]))).toEqual({
      status: "unavailable",
      reason: "foreign-thread",
    });
  });

  it("words a branch's handoff for the conversation it was branched from", () => {
    const result = admittedFolderlessConversationContext(input([turn(1)], { purpose: "branch" }));

    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    expect(result.blocks[0]?.text).toContain("branched from");
    expect(result.blocks[0]?.text).toContain("Later turns of that conversation are not included");
    expect(result.blocks[1]?.text).toContain("Branched conversation source");
  });

  it("words a Work provider switch for the thread's own conversation, not a parent's", () => {
    const result = admittedParentWorkContext({
      threadId: folderThreadId,
      purpose: "provider-switch",
      externalContentIngested: false,
      readThread: () => folderThread,
      readTurns: () => [folderTurn(1)],
    });

    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    expect(result.blocks[0]?.text).toContain("handed over because the thread moved");
    expect(result.blocks[1]?.text).toContain("Earlier conversation source");
  });
});

describe("imported session continuity across fork and provider-switch handoffs", () => {
  const importedTerminalHistory: ImportedConversationHistory = {
    origin: "imported-terminal-session",
    provider: "claude",
    sessionId: "cli-session-1",
    importedAt: at,
    messages: [
      { role: "user", text: "Inspect the failing migration." },
      { role: "assistant", text: "The index name collides on SQLite 3.45." },
    ],
  };

  it("carries imported terminal-session messages chronologically ahead of native turns in Code fork and provider-switch handoffs", () => {
    for (const purpose of ["fork", "provider-switch"] as const) {
      const result = admittedParentCodeContext({
        ...codeInput([checkoutTurn(1)]),
        purpose,
        ...(purpose === "fork" ? { throughOperationId: id(301) } : {}),
        readImportedHistory: () => importedTerminalHistory,
      });

      expect(result.status).toBe("available");
      if (result.status !== "available") return;
      expect(result.blocks.map((block) => block.kind)).toEqual([
        "conversation-summary",
        "user-message",
        "assistant-message",
        "user-message",
        "assistant-message",
      ]);
      expect(result.blocks[0]?.text).toContain('"origin":"imported-terminal-session"');
      expect(result.blocks[0]?.text).toContain("imported session source");
      expect(result.blocks[1]?.text).toContain("Imported session source:");
      expect(result.blocks[1]?.text).toContain('"terminalSessionId":"cli-session-1"');
      expect(result.blocks[1]?.text).toContain("Inspect the failing migration.");
      expect(result.blocks[2]?.text).toContain("The index name collides on SQLite 3.45.");
      expect(result.blocks[3]?.text).toContain(`body ${id(401)}`);
      expect(result.blocks[4]?.text).toContain(`body ${id(501)}`);
      expect(decodeAgentRunAdmittedContext(result.blocks)).toEqual(result.blocks);
    }
  });

  it("carries inherited imported messages once when a forked checkout thread switches providers", () => {
    const sourceThreadId = decodeThreadId(id(30));
    const forkThreadId = decodeThreadId(id(31));
    const sourceTurn = checkoutTurn(1);
    const forkTurn = checkoutTurn(2);
    const result = admittedParentCodeContext({
      ...codeInput([forkTurn]),
      threadId: forkThreadId,
      purpose: "provider-switch",
      readThread: (tid) =>
        String(tid) === String(sourceThreadId)
          ? { ...checkoutThread, id: sourceThreadId }
          : { ...checkoutThread, id: forkThreadId },
      readActivity: (tid) => ({ threadId: tid, lastSequence: 20 as never }),
      conversation: (query): CheckoutConversationPage => ({
        version: 3,
        threadId: query.threadId,
        turns: String(query.threadId) === String(sourceThreadId) ? [sourceTurn] : [forkTurn],
        nextCursor: 10,
        hasMore: false,
      }),
      inherited: {
        threadId: sourceThreadId,
        throughOperationId: String(sourceTurn.operationId),
        externalContentIngested: true,
      },
      readImportedHistory: (tid) =>
        String(tid) === String(sourceThreadId) ? importedTerminalHistory : undefined,
    });

    expect(result.status).toBe("available");
    if (result.status !== "available") return;
    expect(result.blocks.map((block) => block.kind)).toEqual([
      "conversation-summary",
      "user-message",
      "assistant-message",
      "user-message",
      "assistant-message",
      "user-message",
      "assistant-message",
    ]);
    expect(result.blocks[1]?.text).toContain("Forked imported session source:");
    expect(result.blocks[1]?.text).toContain("Inspect the failing migration.");
    expect(result.blocks[3]?.text).toContain("Forked conversation source:");
    expect(result.blocks[5]?.text).toContain("Earlier conversation source:");
    expect(result.inherited?.messages).toBe(4);
  });

  it("bounds imported and native messages together and leaves imported history out of fork-merge-back and child-delegation", () => {
    const manyImported: ImportedConversationHistory = {
      origin: "imported-native-session",
      providerInstanceId: id(5),
      sessionId: "native-99",
      omittedEarlierMessages: 3,
      messages: Array.from({ length: 24 }, (_, index) => ({
        role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
        text: `imported ${index + 1}`,
      })),
    };
    const switched = admittedParentCodeContext({
      ...codeInput([checkoutTurn(1)]),
      purpose: "provider-switch",
      readImportedHistory: () => manyImported,
    });
    expect(switched.status).toBe("available");
    if (switched.status !== "available") return;
    expect(switched.blocks).toHaveLength(MAX_AGENT_RUN_ADMITTED_CONTEXT_BLOCKS);
    // 24 imported + 2 native = 26 messages; 23 fit -> 3 trimmed + 3 already omitted = 6.
    expect(switched.omissions.earlierMessages).toBe(6);
    expect(switched.blocks.at(-1)?.text).toContain(`body ${id(501)}`);
    expect(JSON.stringify(switched.blocks)).not.toContain("imported 1\n");

    const delegated = admittedParentCodeContext({
      ...codeInput([checkoutTurn(1)]),
      purpose: "child-delegation",
      readImportedHistory: () => importedTerminalHistory,
    });
    expect(delegated.status).toBe("available");
    if (delegated.status !== "available") return;
    expect(JSON.stringify(delegated.blocks)).not.toContain("Inspect the failing migration.");

    const mergeBack = admittedParentCodeContext({
      ...codeInput([checkoutTurn(1), checkoutTurn(2)]),
      purpose: "fork-merge-back",
      afterOperationId: id(301),
      throughOperationId: id(302),
      readImportedHistory: () => importedTerminalHistory,
    });
    expect(mergeBack.status).toBe("available");
    if (mergeBack.status !== "available") return;
    expect(JSON.stringify(mergeBack.blocks)).not.toContain("Inspect the failing migration.");
  });

  it("carries imported session messages in Work fork and provider-switch handoffs and resolves ancestor imports through the journal", () => {
    const connection = openSqlite(":memory:");
    try {
      applyMigrations(connection, MIGRATIONS, () => at);
      const registry = registerTerminalSessionEvents(new EventRegistry()).register(
        NATIVE_SESSION_HISTORY_IMPORTED_EVENT,
        1,
        NativeSessionHistoryImported,
      );
      const journal = new Journal({
        connection,
        registry,
        projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
        clock: () => at,
      });
      const sourceThreadId = decodeThreadId(id(50));
      const forkThreadId = decodeThreadId(id(51));
      const foreignProjectThreadId = decodeThreadId(id(52));
      const nativeThreadId = decodeThreadId(id(53));
      const imports = new TerminalSessionImports({
        journal,
        roots: () => ({ claudeProjects: "/nonexistent", codexSessions: "/nonexistent" }),
        clock: () => at,
        uuid: (() => {
          let n = 7_000;
          return () => id(n++);
        })(),
        actor: decodeEventActor({ kind: "system", actorId: id(9) }),
      });
      imports.journalImported(String(sourceThreadId), {
        mark: { sourceLabel: "terminal-session", contentReference: "terminal-session-claude-1" },
        imported: {
          provider: "claude",
          sessionId: decodeTerminalSessionId("cli-work-1"),
          title: "Terminal investigation",
          continuity: TERMINAL_SESSION_TEXT_CONTINUITY,
          updatedAt: decodeUtcTimestamp(at),
          importedAt: decodeUtcTimestamp(at),
          truncated: false,
          entries: [
            { role: "user", text: "Check the invoice parser." },
            { role: "assistant", text: "Found a rounding bug in cents." },
          ],
        },
      });
      journal.append(
        nativeSessionHistoryAppend({
          threadId: String(nativeThreadId),
          mode: "work",
          providerInstanceId: decodeProviderInstanceId(id(5)),
          nativeSessionId: "native-work-1",
          history: {
            status: "imported",
            messages: [
              { role: "person", text: "Earlier adopted question." },
              { role: "agent", text: "Earlier adopted answer." },
            ],
            omittedMessages: 2,
          },
          eventId: id(7_900),
          correlationId: id(7_901),
          actor: decodeEventActor({ kind: "system", actorId: id(9) }),
          occurredAt: at,
        }),
      );

      const threads = new Map([
        [String(sourceThreadId), { id: String(sourceThreadId), projectId: String(projectId) }],
        [
          String(forkThreadId),
          {
            id: String(forkThreadId),
            projectId: String(projectId),
            forkedFrom: { threadId: String(sourceThreadId) },
          },
        ],
        [
          String(foreignProjectThreadId),
          {
            id: String(foreignProjectThreadId),
            projectId: id(999),
            forkedFrom: { threadId: String(sourceThreadId) },
          },
        ],
        [String(nativeThreadId), { id: String(nativeThreadId), projectId: String(projectId) }],
      ]);

      const readImported = (tid: typeof folderThreadId) =>
        readImportedConversationHistoryWithForkAncestors({
          journal,
          threadId: String(tid),
          mode: "work",
          readThread: (candidate) => threads.get(candidate),
        });

      const forkedWork = admittedParentWorkContext({
        threadId: forkThreadId,
        purpose: "fork",
        externalContentIngested: true,
        readThread: () => ({ ...folderThread, id: forkThreadId }),
        readTurns: () => [{ ...folderTurn(1), threadId: forkThreadId }],
        readImportedHistory: readImported,
      });
      expect(forkedWork.status).toBe("available");
      if (forkedWork.status !== "available") return;
      expect(forkedWork.blocks.map((block) => block.kind)).toEqual([
        "conversation-summary",
        "user-message",
        "assistant-message",
        "user-message",
        "assistant-message",
      ]);
      expect(forkedWork.blocks[1]?.text).toContain("Forked imported session source:");
      expect(forkedWork.blocks[1]?.text).toContain("Check the invoice parser.");
      expect(forkedWork.blocks[2]?.text).toContain("Found a rounding bug in cents.");
      expect(forkedWork.blocks[3]?.text).toContain("question 1");

      // Cross-Project fork links never leak an ancestor's imported history.
      expect(readImported(foreignProjectThreadId)).toBeUndefined();

      // Stopping at an already-scanned inherited ancestor prevents duplication.
      expect(
        readImportedConversationHistoryWithForkAncestors({
          journal,
          threadId: String(forkThreadId),
          mode: "work",
          readThread: (candidate) => threads.get(candidate),
          stopAtThreadId: String(sourceThreadId),
        }),
      ).toBeUndefined();

      // Provider switch on an adopted native session carries its imported messages and omission count.
      const switchedWork = admittedParentWorkContext({
        threadId: nativeThreadId,
        purpose: "provider-switch",
        externalContentIngested: true,
        readThread: () => ({ ...folderThread, id: nativeThreadId }),
        readTurns: () => [{ ...folderTurn(1), threadId: nativeThreadId }],
        readImportedHistory: readImported,
      });
      expect(switchedWork.status).toBe("available");
      if (switchedWork.status !== "available") return;
      expect(switchedWork.omissions.earlierMessages).toBe(2);
      expect(switchedWork.blocks[1]?.text).toContain("Imported session source:");
      expect(switchedWork.blocks[1]?.text).toContain("Earlier adopted question.");
      expect(switchedWork.blocks[2]?.text).toContain("Earlier adopted answer.");
    } finally {
      connection.close();
    }
  });
});
