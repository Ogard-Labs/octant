import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import type {
  DecisionSuggestion,
  PendingRequest,
  ProjectId,
  TurnDecisionAskedBy,
} from "@octant/contracts";
import { inferDecisionSuggestions, parseTurnDecision, type TurnDecision } from "@octant/domain";

type Request = Extract<PendingRequest, { kind: "decision" }>;
interface Thread {
  readonly mode: FolderBoundRoute;
  readonly projectId: ProjectId;
  readonly id: string;
  readonly title: string;
}
interface Turn {
  readonly id: string;
  readonly completed: boolean;
  readonly requestedAt: Request["requestedAt"];
  readonly read: () =>
    | {
        readonly prompt?: string | undefined;
        readonly reply: string;
        readonly askedBy?: TurnDecisionAskedBy | undefined;
      }
    | undefined;
}
interface ParsedTurn {
  readonly decision?: TurnDecision;
  readonly askedBy?: TurnDecisionAskedBy;
  readonly suggestions: ReturnType<typeof inferDecisionSuggestions>;
  /** Hash the identifying paragraphs only. Never retain the person's message. */
  readonly choice?: string;
  readonly regarding?: string;
}
function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
export function suggestionKey(
  mode: DecisionSuggestion["mode"],
  threadId: string,
  sourceTurnId: string,
  offset: number,
  ask: string,
): string {
  return digest(`suggestion:${mode}:${threadId}:${sourceTurnId}:${offset}:${ask}`);
}
export function decisionKey(mode: Thread["mode"], threadId: string, turnId: string): string {
  return digest(`decision:${mode}:${threadId}:${turnId}`);
}

export function decisionKeyFor(row: Request): string {
  const turnId = row.mode === THREAD_ROUTE.checkout ? row.answer.operationId : row.answer.turnId;
  return decisionKey(row.mode, row.threadId, turnId);
}

/** The caches survive reads, while each window gets its own accumulator and fresh authority checks. */
export interface DecisionHistoryRead {
  readonly history: DecisionHistory;
  readonly threadId?: string;
  readonly answeringKey?: string;
  readonly suggestions: DecisionSuggestion[];
  /**
   * Told of each request in a Project the window may browse but has not opened.
   * Present only for the person's own window, which lists those to be found;
   * the answer commands still refuse until the window opens the thread.
   */
  readonly onUnopened?: (request: PendingRequest) => void;
  /** A reader about to hide the thread needs to distinguish an unreadable reply from no ask. */
  readonly onUnreadable?: () => void;
}

/**
 * Rebuild from the current, ordered turn projections, so rewinds, removed turns
 * and thread visibility take effect immediately. A completed reply is immutable:
 * read its evidence and extract proposals once, keeping only the small result.
 */
export class DecisionHistory {
  readonly #parsed = new Map<string, ParsedTurn>();

  /** Settlement requires the entire active history, including any deferred choices. */
  clearForSettlement(
    read: (history: DecisionHistoryRead) => ReadonlyArray<Request> | undefined,
    resolved: (key: string) => boolean,
  ): boolean {
    let complete = true;
    const open = read({
      history: this,
      suggestions: [],
      onUnreadable: () => {
        complete = false;
      },
    });
    return complete && open !== undefined && open.every((row) => resolved(decisionKeyFor(row)));
  }

  collect<T extends Turn>(
    thread: Thread,
    turns: ReadonlyArray<T>,
    { suggestions, answeringKey, onUnreadable }: DecisionHistoryRead,
    request: (turn: T, decision: TurnDecision, askedBy: TurnDecisionAskedBy | undefined) => Request,
  ): ReadonlyArray<Request> {
    const open = new Map<string, Request>();
    let previous: string | undefined;
    for (const turn of turns) {
      const needsRead = turn.completed || open.size !== 0;
      const parsed = needsRead ? this.#read(thread, turn) : undefined;
      if (needsRead && parsed === undefined) onUnreadable?.();
      // A turn accepted just before a crash or from an older client can lack a
      // separate resolution event. Recognize only an exact option in the
      // appropriate context. A duplicate historical question needs its key.
      if (parsed?.choice !== undefined) {
        const id = matchingAnswer(open, previous, parsed);
        if (id !== undefined && answeringKey !== decisionKey(thread.mode, thread.id, id))
          open.delete(id);
      }
      previous = undefined;
      if (parsed === undefined || !turn.completed) continue;
      const { decision } = parsed;
      if (decision !== undefined) {
        if (decision.supersedes !== undefined) {
          const prior = [...open].findLast(([, row]) => row.text === decision.supersedes);
          if (prior !== undefined) open.delete(prior[0]);
        }
        const row = request(turn, decision, parsed.askedBy);
        open.set(turn.id, turn === turns.at(-1) ? row : { ...row, historical: true });
        previous = turn.id;
      }
      for (const { ask, offset, excerpt } of parsed.suggestions) {
        suggestions.push({
          mode: thread.mode,
          threadId: thread.id,
          threadTitle: thread.title,
          projectId: thread.projectId,
          sourceTurnId: turn.id,
          sourceOffset: offset,
          requestedAt: turn.requestedAt,
          text: ask,
          excerpt,
          deferralKey: suggestionKey(thread.mode, thread.id, turn.id, offset, ask),
        });
      }
    }
    return [...open.values()];
  }

  #read(thread: Thread, turn: Turn): ParsedTurn | undefined {
    const key = `${thread.mode}:${thread.id}:${turn.id}`;
    const prior = this.#parsed.get(key);
    if (prior !== undefined && turn.completed) return prior;
    const read = turn.read();
    if (read === undefined) return undefined;
    const [first, second] = read.prompt?.split("\n\n", 2) ?? [];
    const contextual =
      first !== undefined &&
      first.startsWith("Regarding “") &&
      first.endsWith("”") &&
      second !== undefined;
    const label = contextual ? second : first;
    const decision = turn.completed ? parseTurnDecision(read.reply) : undefined;
    const parsed: ParsedTurn = {
      ...(decision === undefined ? {} : { decision }),
      ...(read.askedBy === undefined ? {} : { askedBy: read.askedBy }),
      ...(label === undefined ? {} : { choice: digest(label) }),
      ...(contextual ? { regarding: digest(first) } : {}),
      suggestions: turn.completed ? inferDecisionSuggestions(read.reply) : [],
    };
    if (turn.completed) {
      if (this.#parsed.size >= 32768) {
        const oldest = this.#parsed.keys().next().value;
        if (oldest !== undefined) this.#parsed.delete(oldest);
      }
      this.#parsed.set(key, parsed);
    }
    return parsed;
  }
}

function matchingAnswer(
  open: ReadonlyMap<string, Request>,
  previous: string | undefined,
  parsed: ParsedTurn,
): string | undefined {
  const matches = (row: Request) =>
    row.options.some(({ label }) => digest(label) === parsed.choice);
  if (parsed.regarding === undefined) {
    const last = previous === undefined ? undefined : open.get(previous);
    return last !== undefined && matches(last) ? previous : undefined;
  }
  let found: string | undefined;
  for (const [id, row] of open) {
    if (digest(`Regarding “${row.text}”`) !== parsed.regarding || !matches(row)) continue;
    if (found !== undefined) return undefined;
    found = id;
  }
  return found;
}
