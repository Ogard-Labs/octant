import type { CodeCheckoutId, CodeRepositoryTestRun, CodeThreadId } from "@octant/contracts";
import type {
  CodeOperationRepositoryTestPort,
  CodeOperationServerTestPort,
} from "./codeOperationService";
import { codeRepositoryTestDefinitionsMatch } from "./repositoryTestDiscoveryService";

type RunRequest = Omit<
  Parameters<CodeOperationRepositoryTestPort["run"]>[0],
  "checkoutRevision" | "signal"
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

type RunOutcome =
  | { readonly status: "ran"; readonly run: CodeRepositoryTestRun }
  | { readonly status: "interrupted" }
  | {
      readonly status: "refused";
      readonly category: "unauthorized" | "unavailable" | "stale";
      readonly message: string;
    };

/** A single owner from revision lookup through process cleanup, on either computer. */
export class RepositoryTestRuns {
  readonly #active = new Map<
    string,
    {
      readonly threadId: CodeThreadId;
      readonly checkoutId: CodeCheckoutId;
      readonly controller: AbortController;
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
      done: done.promise,
      finished: false,
    };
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
      const run = await target.tests.run({ ...input, checkoutRevision: revision, signal });
      active.finished = true;
      // A stopped lookup can answer unavailable, and a process can race its
      // stop. Neither answer supersedes an accepted cancellation. Keep any
      // genuine cancellation evidence returned by the runner.
      if (signal.aborted && run.termination !== "cancelled") return { status: "interrupted" };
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
      return { status: "ran", run };
    } catch (error) {
      if (signal.aborted) return { status: "interrupted" };
      throw error;
    } finally {
      this.#active.delete(input.runId);
      done.resolve();
    }
  }

  cancel(input: {
    readonly testRunId: string;
    readonly threadId: CodeThreadId;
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
