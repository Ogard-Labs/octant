import type {
  CodeOperationCommand,
  CodeOperationId,
  CodeThread,
  CodeThreadId,
} from "@octant/contracts";
import { turnBlocksInPlaceRestore } from "@octant/domain/code-policy";
import type { CodeTurnOutcome } from "./codeTurnRunner";

type StartCommand = Extract<CodeOperationCommand, { kind: "start-provider-turn" }>;

interface OwnedTurn {
  readonly thread: Pick<CodeThread, "id">;
  readonly operationId: CodeOperationId;
  readonly lastPersistedState?: "running" | CodeTurnOutcome;
  launch?: () => void;
}

/**
 * The lifetime of a provider turn on this host. A thread can have several
 * concurrent admission checks and pending commands, but only one accepted
 * turn. The host also reads the active map for provider and tool authority.
 * Journal state, grants, and resource cleanup stay with the runtime.
 */
export class CodeTurnOwnership<Turn extends OwnedTurn> {
  readonly #checking = new Map<string, number>();
  readonly #pending = new Map<string, StartCommand[]>();
  readonly #active: Map<string, Turn>;

  constructor(active: Map<string, Turn> = new Map()) {
    this.#active = active;
  }

  get active(): ReadonlyMap<string, Turn> {
    return this.#active;
  }

  /** Compaction and session adoption must wait even during the model probe. */
  holdAdmission(threadId: CodeThreadId): () => void {
    this.#checking.set(threadId, (this.#checking.get(threadId) ?? 0) + 1);
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      const count = this.#checking.get(threadId);
      if (count === undefined || count <= 1) this.#checking.delete(threadId);
      else this.#checking.set(threadId, count - 1);
    };
  }

  turnUnderWay(threadId: string): boolean {
    return this.#checking.has(threadId) || this.holdsTurn(threadId);
  }

  /** A service operation holds the thread only once it passes admission. */
  holdsTurn(threadId: string): boolean {
    if (this.#active.has(threadId)) return true;
    for (const commands of this.#pending.values()) {
      if (commands.some((command) => command.threadId === threadId)) return true;
    }
    return false;
  }

  noteStart(command: StartCommand): void {
    // A retry may return before the original start. Each caller owns its
    // own command until it settles, including during the journal scope check.
    const commands = this.#pending.get(command.operationId);
    if (commands === undefined) this.#pending.set(command.operationId, [command]);
    else commands.push(command);
  }

  clearStart(command: StartCommand): void {
    const commands = this.#pending.get(command.operationId);
    if (commands === undefined) return;
    const index = commands.indexOf(command);
    if (index !== -1) commands.splice(index, 1);
    if (commands.length === 0) this.#pending.delete(command.operationId);
  }

  pending(threadId: CodeThreadId, operationId: CodeOperationId): boolean {
    return (
      this.#pending.get(operationId)?.some((command) => command.threadId === threadId) === true
    );
  }

  /** Recovery scans many frames for one thread. It must skip pending starts too. */
  liveInThread(threadId: CodeThreadId, operationId: CodeOperationId): boolean {
    return (
      this.#active.get(threadId)?.operationId === operationId || this.pending(threadId, operationId)
    );
  }

  running(operationId: string): Turn | undefined {
    for (const turn of this.#active.values()) {
      if (turn.operationId === operationId) return turn;
    }
    return undefined;
  }

  operationLive(operationId: string): boolean {
    return this.#pending.has(operationId) || this.running(operationId) !== undefined;
  }

  /**
   * Should readers wait for more events? A provider can keep its session
   * while stopping, even after journaling its end. A journaled waiting
   * result ends this operation too. The reply starts another one.
   */
  holdsOperation(operationId: CodeOperationId): boolean {
    const active = this.running(operationId);
    if (active === undefined) return this.#pending.has(operationId);
    return active.lastPersistedState === undefined || active.lastPersistedState === "running";
  }

  accept(turn: Turn, launch: () => void): void {
    turn.launch = launch;
    this.#active.set(turn.thread.id, turn);
  }

  /** Only the exact operation's result may launch or abandon its accepted turn.
   * A replay on the same thread can also return a journaled running result. */
  takeUnlaunched(threadId: CodeThreadId, operationId: CodeOperationId) {
    const turn = this.#active.get(threadId);
    if (turn?.operationId !== operationId || turn.launch === undefined) return undefined;
    const launch = turn.launch;
    delete turn.launch;
    return { turn, launch };
  }

  release(turn: Turn): void {
    if (this.#active.get(turn.thread.id) === turn) this.#active.delete(turn.thread.id);
  }

  detachAll(): ReadonlyArray<Turn> {
    const active = [...this.#active.values()];
    this.#active.clear();
    this.#pending.clear();
    return active;
  }
}

/** Between checkpoint capture and handoff the start already holds the
 * checkout at its clamped posture, just as a running turn does. */
export function checkoutWriters(
  turns: Iterable<{
    readonly thread: CodeThread;
    readonly checkoutRoot: string;
    readonly state?: "running" | CodeTurnOutcome;
  }>,
  checkoutRoot: string,
  exceptThreadId: CodeThreadId,
): ReadonlyArray<CodeThread> {
  const writers: CodeThread[] = [];
  for (const turn of turns) {
    if (
      turnBlocksInPlaceRestore(
        {
          threadId: turn.thread.id,
          checkoutRoot: turn.checkoutRoot,
          state: turn.state ?? "running",
          posture: turn.thread.executionPolicy,
        },
        { threadId: exceptThreadId, checkoutRoot },
      )
    )
      writers.push(turn.thread);
  }
  return writers;
}
