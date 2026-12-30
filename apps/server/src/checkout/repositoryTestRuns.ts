import type {
  CodeCheckoutId,
  CodeRepositoryTestDefinition,
  CodeRepositoryTestRun,
  CodeRepositoryTestWait,
  ThreadId,
} from "@octant/contracts";
import type {
  CodeOperationRepositoryTestPort,
  CodeOperationServerTestPort,
} from "./codeOperationService";
import { codeRepositoryTestDefinitionsMatch } from "./repositoryTestDiscoveryService";

type RunRequest = Omit<
  Parameters<CodeOperationRepositoryTestPort["run"]>[0],
  "checkoutRevision" | "signal" | "onWaiting"
>;
type Target =
  | {
      readonly kind: "host";
      readonly tests: CodeOperationRepositoryTestPort;
      readonly revision: string | undefined;
    }
  | { readonly kind: "server"; readonly tests: CodeOperationServerTestPort };

export type RepositoryTestPassedListener = (input: {
  readonly threadId: string;
  readonly checkoutRoot: string;
  readonly revision: string;
  readonly runId: string;
}) => Promise<void> | void;

type RunOutcome = (
  | { readonly status: "ran"; readonly run: CodeRepositoryTestRun }
  | { readonly status: "interrupted" }
  | {
      readonly status: "refused";
      readonly category: "unauthorized" | "unavailable" | "stale";
      readonly message: string;
    }
) & {
  /** What the run was still waiting for when it ended, for one whose command never started. */
  readonly neverStarted?: CodeRepositoryTestWait;
};

/** A single owner from revision lookup through process cleanup, on either computer. */
export class RepositoryTestRuns {
  readonly #active = new Map<
    string,
    {
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutId;
      readonly controller: AbortController;
      readonly definitionId: CodeRepositoryTestDefinition["id"];
      waitingFor: CodeRepositoryTestWait | undefined;
      finished: boolean;
      readonly done: Promise<void>;
    }
  >();
  readonly #listeners = new Set<RepositoryTestPassedListener>();
  #closed = false;

  onPassed(listener: RepositoryTestPassedListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  async run(target: Target, input: RunRequest): Promise<RunOutcome> {
    if (this.#closed) return { status: "interrupted" };
    if (this.#active.has(input.runId)) {
      return {
        status: "refused",
        category: "unavailable",
        message: "Repository test is already running.",
      };
    }
    const controller = new AbortController();
    const { signal } = controller;
    const done = Promise.withResolvers<void>();
    const active = {
      threadId: input.threadId,
      checkoutId: input.checkoutId,
      controller,
      definitionId: input.definition.id,
      waitingFor: undefined as CodeRepositoryTestWait | undefined,
      done: done.promise,
      finished: false,
    };
    const ended = <T extends RunOutcome>(outcome: T): T =>
      active.waitingFor === undefined ? outcome : { ...outcome, neverStarted: active.waitingFor };
    this.#active.set(input.runId, active);
    try {
      const revision = target.kind === "server" ? await target.tests.head(signal) : target.revision;
      if (signal.aborted) return { status: "interrupted" };
      if (revision === undefined) {
        return {
          status: "refused",
          category: "unavailable",
          message:
            target.kind === "host"
              ? "Repository tests need a Git repository; this folder has none."
              : "Repository tests need a Git repository on the server, and the server must answer. Nothing ran.",
        };
      }
      // The renderer only selects a definition. Recheck the exact argv and cwd at launch.
      const discovered = await target.tests.discover({
        checkoutId: input.checkoutId,
        rootPath: input.checkoutRoot,
        signal,
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
      });
      if (signal.aborted) return { status: "interrupted" };
      if (
        !discovered.some((candidate) =>
          codeRepositoryTestDefinitionsMatch(candidate, input.definition),
        )
      ) {
        return {
          status: "refused",
          category: "unauthorized",
          message: "Repository test definition was not discovered in this checkout.",
        };
      }
      const run = await target.tests.run({
        ...input,
        checkoutRevision: revision,
        signal,
        onWaiting: (waitingFor) => {
          active.waitingFor = waitingFor;
        },
      });
      active.finished = true;
      // A stopped lookup can answer unavailable, and a process can race its
      // stop. Neither answer supersedes an accepted cancellation. Keep any
      // genuine cancellation evidence returned by the runner.
      if (signal.aborted && run.termination !== "cancelled")
        return ended({ status: "interrupted" });
      if (
        run.id !== input.runId ||
        run.threadId !== input.threadId ||
        run.checkoutId !== input.checkoutId ||
        run.checkoutRevision !== revision
      ) {
        return {
          status: "refused",
          category: "stale",
          message: "Repository test identity is invalid.",
        };
      }
      // Only a verified local pass can satisfy a host delivery check.
      if (
        target.kind === "host" &&
        run.verdict === "passed" &&
        run.termination === "exited" &&
        run.exitCode === 0
      ) {
        for (const listener of this.#listeners) {
          if (signal.aborted) break;
          try {
            await listener({
              threadId: run.threadId,
              checkoutRoot: input.checkoutRoot,
              revision,
              runId: run.id,
            });
          } catch {
            // An observer cannot change the test result or prevent the next observer seeing it.
          }
        }
      }
      return ended({ status: "ran", run });
    } catch (error) {
      if (signal.aborted) return ended({ status: "interrupted" });
      throw error;
    } finally {
      this.#active.delete(input.runId);
      done.resolve();
    }
  }

  /** The newest run still going in a thread's checkout, and what holds it if it has not started. */
  active(input: { readonly threadId: ThreadId; readonly checkoutId: CodeCheckoutId }):
    | {
        readonly testRunId: string;
        readonly definitionId: CodeRepositoryTestDefinition["id"];
        readonly waitingFor?: CodeRepositoryTestWait;
      }
    | undefined {
    const found = [...this.#active].findLast(
      ([, run]) =>
        !run.finished && run.threadId === input.threadId && run.checkoutId === input.checkoutId,
    );
    if (found === undefined) return undefined;
    const [testRunId, run] = found;
    return {
      testRunId,
      definitionId: run.definitionId,
      ...(run.waitingFor === undefined ? {} : { waitingFor: run.waitingFor }),
    };
  }

  cancel(input: {
    readonly testRunId: string;
    readonly threadId: ThreadId;
    readonly checkoutId: CodeCheckoutId;
  }): boolean {
    const active = this.#active.get(input.testRunId);
    if (
      active === undefined ||
      active.finished ||
      active.threadId !== input.threadId ||
      active.checkoutId !== input.checkoutId
    )
      return false;
    active.controller.abort();
    return true;
  }

  async close(): Promise<void> {
    this.#closed = true;
    const runs = [...this.#active.values()];
    for (const run of runs) run.controller.abort();
    await Promise.all(runs.map((run) => run.done));
    this.#listeners.clear();
  }
}
