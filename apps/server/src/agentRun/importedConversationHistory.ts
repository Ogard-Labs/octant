import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import type { Journal } from "../persistence/journal";
import { readJournaledSessionHistoryRecord } from "../providers/nativeSessionHistory";
import { readJournaledTerminalSessionHistory } from "../terminalSessions/terminalSessionImports";
import type { ImportedConversationHistory } from "./agentRunParentContext";

const MAX_FORK_ANCESTOR_DEPTH = 16;

type ImportedHistoryJournal = Pick<Journal, "latestAggregateEvent" | "replayAggregate">;

interface ForkableThreadSummary {
  readonly id: string;
  readonly projectId: string;
  readonly forkedFrom?: { readonly threadId: string };
}

/**
 * Reads either an imported terminal session or an adopted native session's
 * imported history for one thread, returning honest imported provenance.
 */
export function readImportedConversationHistory(
  journal: ImportedHistoryJournal,
  threadId: string,
  mode: FolderBoundRoute,
  sourceThreadId?: string,
): ImportedConversationHistory | undefined {
  const terminal = readJournaledTerminalSessionHistory(journal, threadId);
  if (terminal !== undefined && terminal.entries.length > 0) {
    return {
      origin: "imported-terminal-session",
      ...(sourceThreadId === undefined ? {} : { sourceThreadId }),
      provider: terminal.provider,
      sessionId: String(terminal.sessionId),
      importedAt: terminal.importedAt,
      ...(terminal.truncated ? { truncated: true } : {}),
      messages: terminal.entries.map((entry) => ({
        role: entry.role,
        text: entry.text,
      })),
    };
  }
  const native = readJournaledSessionHistoryRecord(journal, threadId, mode);
  if (native !== undefined && native.history.status === "imported") {
    return {
      origin: "imported-native-session",
      ...(sourceThreadId === undefined ? {} : { sourceThreadId }),
      providerInstanceId: String(native.providerInstanceId),
      sessionId: native.nativeSessionId,
      ...(native.history.omittedMessages === undefined
        ? {}
        : { omittedEarlierMessages: native.history.omittedMessages }),
      messages: native.history.messages.map((message) => ({
        role: message.role === "person" ? "user" : "assistant",
        text: message.text,
        ...(message.clipped === true ? { clipped: true } : {}),
      })),
    };
  }
  return undefined;
}

/**
 * Reads imported session history for a thread, falling back through same-Project
 * `forkedFrom` ancestors when a fork itself has no direct import. Stops before
 * `stopAtThreadId` when the caller already scanned that inherited ancestor so
 * imported messages are never duplicated.
 */
export function readImportedConversationHistoryWithForkAncestors(input: {
  readonly journal: ImportedHistoryJournal;
  readonly threadId: string;
  readonly mode: FolderBoundRoute;
  readonly readThread: (threadId: string) => ForkableThreadSummary | undefined;
  readonly stopAtThreadId?: string;
}): ImportedConversationHistory | undefined {
  const direct = readImportedConversationHistory(input.journal, input.threadId, input.mode);
  if (direct !== undefined) return direct;
  const start = input.readThread(input.threadId);
  if (start === undefined) return undefined;
  const projectId = start.projectId;
  const visited = new Set<string>([input.threadId]);
  let cursor = start.forkedFrom?.threadId;
  for (let depth = 0; depth < MAX_FORK_ANCESTOR_DEPTH && cursor !== undefined; depth++) {
    if (cursor === input.stopAtThreadId || visited.has(cursor)) return undefined;
    visited.add(cursor);
    const ancestor = input.readThread(cursor);
    if (ancestor === undefined || ancestor.projectId !== projectId) return undefined;
    const found = readImportedConversationHistory(input.journal, cursor, input.mode, cursor);
    if (found !== undefined) return found;
    cursor = ancestor.forkedFrom?.threadId;
  }
  return undefined;
}
