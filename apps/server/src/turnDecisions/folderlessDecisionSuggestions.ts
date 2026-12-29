import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadId } from "@octant/contracts/thread-id";
import type {
  FolderlessNavigationRow,
  FolderlessThreadView,
} from "@octant/contracts/folderless-threads";
import type { DecisionSuggestion } from "@octant/contracts/pending-requests";
import {
  activeFolderlessTurns,
  folderlessTurnAnsweredAttempt,
  inferDecisionSuggestions,
} from "@octant/domain";
import { suggestionKey } from "./decisionHistory";

interface Sources {
  readonly threads: () => ReadonlyArray<FolderlessNavigationRow>;
  /** The same active project, visible Chat and mode boundary as a pending question. */
  readonly listed: (id: string) => boolean;
  readonly read: (id: ThreadId) => FolderlessThreadView | undefined;
}

interface Cached {
  readonly sequence: FolderlessNavigationRow["lastSequence"];
  readonly rows: ReadonlyArray<DecisionSuggestion>;
}

/**
 * Keep the small derived rows only. A changed journal sequence invalidates the
 * entire thread's rows, including any reply lost to a rewind or a regeneration.
 * An unchanged sequence never takes the place of the current visibility check.
 */
export class FolderlessDecisionSuggestions {
  readonly #sources: Sources;
  readonly #cache = new Map<ThreadId, Cached>();

  constructor(sources: Sources) {
    this.#sources = sources;
  }

  list(threadId?: string): ReadonlyArray<DecisionSuggestion> {
    const rows: DecisionSuggestion[] = [];
    const threads = this.#sources.threads();
    const current = new Set(threads.map((thread) => thread.id));
    for (const id of this.#cache.keys()) {
      if (!current.has(id)) this.#cache.delete(id);
    }
    for (const thread of threads) {
      if (threadId !== undefined && thread.id !== threadId) continue;
      if (
        thread.completedAt !== undefined ||
        thread.snooze !== undefined ||
        !this.#sources.listed(thread.id)
      ) {
        this.#cache.delete(thread.id);
        continue;
      }
      const cached = this.#cache.get(thread.id);
      if (cached?.sequence === thread.lastSequence) {
        for (const row of cached.rows) rows.push(row);
        continue;
      }
      const view = this.#sources.read(thread.id);
      if (
        view === undefined ||
        view.thread.id !== thread.id ||
        view.thread.projectId !== thread.projectId ||
        view.thread.lifecycle !== "active" ||
        view.thread.toolsOff ||
        view.thread.completedAt !== undefined ||
        view.thread.snooze !== undefined
      ) {
        this.#cache.delete(thread.id);
        continue;
      }
      const suggestions = fromConversation(view);
      this.#cache.set(thread.id, { sequence: thread.lastSequence, rows: suggestions });
      for (const row of suggestions) rows.push(row);
    }
    return rows;
  }
}

function fromConversation(view: FolderlessThreadView): ReadonlyArray<DecisionSuggestion> {
  const { thread } = view;
  const content = new Map(view.contents.map((part) => [part.contentId, part]));
  return activeFolderlessTurns(view.turns).flatMap((turn) => {
    const attempt = folderlessTurnAnsweredAttempt(turn);
    if (
      turn.threadId !== thread.id ||
      attempt === undefined ||
      attempt.threadId !== thread.id ||
      attempt.turnId !== turn.id
    ) {
      return [];
    }
    const parts: string[] = [];
    for (const ref of attempt.responseRefs) {
      const part = content.get(ref.contentId);
      // Never cross a gap in the source or read thoughts and tool output as prose.
      if (
        part?.role !== "assistant" ||
        part.digest !== ref.digest ||
        part.parts?.some((item) => item.kind !== "markdown")
      ) {
        return [];
      }
      parts.push(part.body);
    }
    return inferDecisionSuggestions(parts.join("")).map(({ ask, excerpt, offset }) => ({
      mode: THREAD_ROUTE.text,
      ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
      threadId: thread.id,
      threadTitle: thread.title,
      requestedAt: attempt.updatedAt,
      sourceTurnId: turn.id,
      sourceOffset: offset,
      deferralKey: suggestionKey(
        THREAD_ROUTE.text,
        thread.id,
        `${turn.id}:${attempt.id}`,
        offset,
        ask,
      ),
      text: ask,
      excerpt,
    }));
  });
}
