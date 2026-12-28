import { isAbsolute, relative, sep } from "node:path";
import type {
  CodeOperationCommand,
  CodeOperationId,
  ThreadWithCheckout,
  ThreadId,
  Thread,
} from "@octant/contracts";
import { turnBlocksInPlaceRestore } from "@octant/domain/checkout-thread-policy";
import { TurnOwnership } from "../turnOwnership";
import type { CheckoutTurnOutcome } from "./checkoutTurnRunner";

type StartCommand = Extract<CodeOperationCommand, { kind: "start-provider-turn" }>;

interface OwnedTurn {
  readonly thread: Pick<Thread, "id">;
  readonly operationId: CodeOperationId;
  readonly lastPersistedState?: "running" | CheckoutTurnOutcome;
  launch?: () => void;
}

/**
 * The lifetime of a provider turn on this host. A thread can have several
 * concurrent admission checks and pending commands, but only one accepted
 * turn. The host also reads the active map for provider and tool authority.
 * Journal state, grants, and resource cleanup stay with the runtime.
 */
export class CheckoutTurnOwnership<Turn extends OwnedTurn> {
  readonly #turns: TurnOwnership<ThreadId, CodeOperationId, Turn>;
  readonly #pending = new Map<string, StartCommand[]>();

  constructor(active: Map<string, Turn> = new Map()) {
    this.#turns = new TurnOwnership({ active, executionId: (turn) => turn.operationId });
  }

  get active(): ReadonlyMap<string, Turn> {
    return this.#turns.active;
  }

  /** Compaction and session adoption must wait even during the model probe. */
  holdAdmission(threadId: ThreadId): () => void {
    return this.#turns.admissions.hold(threadId);
  }

  turnUnderWay(threadId: string): boolean {
    return this.#turns.turnUnderWay(threadId) || this.#pendingInThread(threadId);
  }

  /** A service operation holds the thread only once it passes admission. */
  holdsTurn(threadId: string): boolean {
    return this.#turns.active.has(threadId) || this.#pendingInThread(threadId);
  }

  #pendingInThread(threadId: string): boolean {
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

  pending(threadId: ThreadId, operationId: CodeOperationId): boolean {
    return (
      this.#pending.get(operationId)?.some((command) => command.threadId === threadId) === true
    );
  }

  /** Recovery scans many frames for one thread. It must skip pending starts too. */
  liveInThread(threadId: ThreadId, operationId: CodeOperationId): boolean {
    return (
      this.#turns.current(threadId, operationId) !== undefined ||
      this.pending(threadId, operationId)
    );
  }

  running(operationId: string): Turn | undefined {
    return this.#turns.executions.get(operationId);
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
    this.#turns.accept(turn.thread.id, turn.operationId, turn);
    turn.launch = launch;
  }

  /** Only the exact operation's result may launch or abandon its accepted turn.
   * A replay on the same thread can also return a journaled running result. */
  takeUnlaunched(threadId: ThreadId, operationId: CodeOperationId) {
    const turn = this.#turns.current(threadId, operationId);
    if (turn?.launch === undefined) return undefined;
    const launch = turn.launch;
    delete turn.launch;
    return { turn, launch };
  }

  release(turn: Turn): void {
    this.#turns.release(turn.thread.id, turn.operationId, turn);
  }

  detachAll(): ReadonlyArray<Turn> {
    this.#pending.clear();
    return this.#turns.detachAll();
  }
}

interface TurnFolders {
  readonly checkoutRoot: string;
  readonly providerRoot?: string;
  readonly extraFolders?: ReadonlyArray<string>;
}

/** All roots given to a writer count, including a selected working folder. */
export function turnFolders(turn: TurnFolders): ReadonlyArray<string> {
  return [
    ...new Set([
      turn.checkoutRoot,
      turn.providerRoot ?? turn.checkoutRoot,
      ...(turn.extraFolders ?? []),
    ]),
  ];
}

/** The host supplies resolved roots. A nested folder also shares files. */
export function rootsOverlap(left: string, right: string): boolean {
  const canonical = (root: string) =>
    process.platform === "darwin" || process.platform === "win32"
      ? root.normalize("NFC").toLowerCase()
      : root;
  const inside = (root: string, path: string) => {
    const suffix = relative(canonical(root), canonical(path));
    return !isAbsolute(suffix) && suffix !== ".." && !suffix.startsWith(`..${sep}`);
  };
  return left === right || inside(left, right) || inside(right, left);
}

export function turnFoldersOverlap(left: TurnFolders, right: TurnFolders): boolean {
  const folders = turnFolders(right);
  return turnFolders(left).some((root) => folders.some((folder) => rootsOverlap(root, folder)));
}

/** Between checkpoint capture and handoff the start already holds the
 * checkout at its clamped posture, just as a running turn does. */
export function checkoutWriters(
  turns: Iterable<
    TurnFolders & {
      readonly thread: ThreadWithCheckout;
      readonly state?: "running" | CheckoutTurnOutcome;
    }
  >,
  checkoutRoot: string,
  exceptThreadId: ThreadId,
): ReadonlyArray<ThreadWithCheckout> {
  const writers: ThreadWithCheckout[] = [];
  for (const turn of turns) {
    if (
      turnFoldersOverlap(turn, { checkoutRoot }) &&
      turnBlocksInPlaceRestore(
        {
          threadId: turn.thread.id,
          checkoutRoot,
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
