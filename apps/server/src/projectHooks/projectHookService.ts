import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import {
  MAX_PROJECT_HOOK_FOLLOW_UPS,
  MAX_PROJECT_HOOK_OUTPUT_BYTES,
  UtcTimestamp,
  type ProjectHook,
  type ProjectHookRun,
} from "@octant/contracts";
import { Schema } from "effect";
import { frameExternalContentForModel } from "../context/externalContentFraming";
import { redactHostSecrets } from "../process/secretRedaction";

const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

export interface ProjectHookScope {
  readonly threadId: string;
  readonly operationId: string;
  readonly mode: FolderBoundRoute;
  readonly root: string;
  /** The exact local folder binding and request authority still apply. */
  readonly current: () => boolean;
  readonly signal?: AbortSignal;
}

export type ProjectHookCommandOutcome =
  | { readonly status: "exited"; readonly exitCode: number; readonly output: string }
  | { readonly status: "timed-out"; readonly output: string }
  | { readonly status: "unavailable"; readonly message: string };

export type ProjectHookCommand = (
  scope: ProjectHookScope,
  action: Extract<ProjectHook["action"], { kind: "command" }>,
) => Promise<ProjectHookCommandOutcome>;

export type ProjectHookFollowUp = (
  prompt: string,
  round: number,
  outsideContent: boolean,
) => Promise<boolean>;

function boundHookOutput(value: string): string {
  const plainText = value.replace(/\p{Cc}/gu, (character) =>
    character === "\n" || character === "\t" ? character : "",
  );
  const bytes = Buffer.from(redactHostSecrets(plainText));
  return new TextDecoder().decode(bytes.subarray(0, MAX_PROJECT_HOOK_OUTPUT_BYTES), {
    stream: true,
  });
}

function enabledHooks(hooks: ReadonlyArray<ProjectHook>, event: ProjectHook["event"]) {
  return hooks.filter((hook) => hook.enabled && hook.event === event);
}

export class ProjectHookService {
  readonly #running = new Set<string>();
  readonly #lifetime = new AbortController();
  readonly #command: ProjectHookCommand;
  readonly #record: (run: ProjectHookRun) => void;
  readonly #clock: () => string;

  constructor(
    command: ProjectHookCommand,
    record: (run: ProjectHookRun) => void,
    clock: () => string,
  ) {
    this.#command = command;
    this.#record = record;
    this.#clock = clock;
  }

  close() {
    this.#lifetime.abort();
  }

  async afterTurn(
    scope: ProjectHookScope,
    hooks: ReadonlyArray<ProjectHook>,
    changed: boolean,
    round: number,
    next: ProjectHookFollowUp,
  ): Promise<void> {
    if (!changed || !scope.current() || this.#lifetime.signal.aborted) return;
    const results: Array<{
      readonly run: ProjectHookRun;
      readonly prompt?: string;
      readonly outsideContent: boolean;
    }> = [];
    for (const hook of enabledHooks(hooks, "after-turn")) {
      if (!scope.current()) break;
      const run = await this.#run(scope, hook);
      if (hook.action.kind === "command") this.#record(run);
      const outsideContent = run.status === "failed" || run.status === "timed-out";
      const prompt =
        hook.action.kind === "prompt"
          ? redactHostSecrets(hook.action.text)
          : hook.onFailure === "ask-agent-to-fix" && outsideContent
            ? `The Project hook “${run.name}” did not pass. Review and address the failure within this thread's existing permissions.\n\n${
                frameExternalContentForModel({
                  origin: "external-content",
                  sourceLabel: "Project hook output",
                  body: run.output,
                  section: "tool-results",
                }).text
              }`
            : undefined;
      results.push({ run, ...(prompt === undefined ? {} : { prompt }), outsideContent });
    }
    const followUps = results.filter((result) => result.prompt !== undefined);
    const followUp =
      followUps.length === 0
        ? undefined
        : round >= MAX_PROJECT_HOOK_FOLLOW_UPS
          ? "limit-reached"
          : (await (scope.current() &&
                !this.#lifetime.signal.aborted &&
                next(
                  followUps.map(({ prompt }) => prompt).join("\n\n"),
                  round + 1,
                  followUps.some((result) => result.outsideContent),
                ).catch(() => false)))
            ? "started"
            : "refused";
    for (const { run, prompt } of results) {
      if (prompt !== undefined && followUp !== undefined) {
        this.#record({
          ...run,
          followUp,
          ...(run.status === "passed" && followUp !== "started" ? { status: "refused" } : {}),
        });
      }
    }
  }

  async beforeCommit(
    scope: ProjectHookScope,
    hooks: ReadonlyArray<ProjectHook>,
  ): Promise<string | undefined> {
    let blocked: string | undefined;
    for (const hook of enabledHooks(hooks, "before-commit")) {
      if (!scope.current()) return "The checkout or commit authority changed during Project hooks.";
      const run = await this.#run(scope, hook);
      this.#record(run);
      if (hook.onFailure === "block-commit" && run.status !== "passed") {
        blocked ??= `Project hook “${run.name}” ${run.status}. See the hook result in this thread.`;
      }
    }
    return !scope.current()
      ? "The checkout or commit authority changed during Project hooks."
      : blocked;
  }

  async manual(scope: ProjectHookScope, hook: ProjectHook): Promise<ProjectHookRun | undefined> {
    const key = `${scope.mode}:${scope.threadId}:${scope.operationId}:${hook.id}`;
    if (hook.event !== "manual" || !hook.enabled || !scope.current() || this.#running.has(key))
      return undefined;
    this.#running.add(key);
    try {
      const run = await this.#run(scope, hook);
      this.#record(run);
      return run;
    } finally {
      this.#running.delete(key);
    }
  }

  async #run(scope: ProjectHookScope, hook: ProjectHook): Promise<ProjectHookRun> {
    const startedAt = decodeTimestamp(this.#clock());
    const action = hook.action;
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      this.#lifetime.signal,
      ...(scope.signal === undefined ? [] : [scope.signal]),
    ]);
    const watch = setInterval(() => {
      try {
        if (!scope.current()) controller.abort();
      } catch {
        controller.abort();
      }
    }, 250);
    const outcome =
      action.kind === "prompt"
        ? undefined
        : await this.#command({ ...scope, signal }, action)
            .catch(() => ({
              status: "unavailable" as const,
              message: "The confined check could not run.",
            }))
            .finally(() => clearInterval(watch));
    clearInterval(watch);
    return {
      hookId: hook.id,
      name: redactHostSecrets(hook.name),
      event: hook.event,
      mode: scope.mode,
      threadId: scope.threadId,
      operationId: scope.operationId,
      status:
        outcome === undefined
          ? "passed"
          : outcome.status === "exited"
            ? outcome.exitCode === 0
              ? "passed"
              : "failed"
            : outcome.status === "timed-out"
              ? "timed-out"
              : "refused",
      ...(outcome?.status === "exited" ? { exitCode: outcome.exitCode } : {}),
      output: boundHookOutput(
        outcome === undefined
          ? ""
          : outcome.status === "unavailable"
            ? outcome.message
            : outcome.output,
      ),
      startedAt,
      finishedAt: decodeTimestamp(this.#clock()),
    };
  }
}
