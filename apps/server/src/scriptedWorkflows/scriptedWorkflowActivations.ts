import {
  MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES,
  type ScriptedWorkflowWorkerMessage,
} from "@octant/contracts/scripted-workflows";
import type { ScriptedWorkflowEventStore } from "./scriptedWorkflowEventStore";
import { fitRedactedText } from "./scriptedWorkflowRedaction";
import type {
  ScriptedWorkflowActivationAnswer,
  ScriptedWorkflowActivationPort,
  ScriptedWorkflowRunDriver,
} from "./scriptedWorkflowRunDriver";
import type {
  ScriptedWorkflowChannelEvent,
  ScriptedWorkflowLaunchRefusal,
  ScriptedWorkflowWorkerChannel,
  ScriptedWorkflowWorkerLauncher,
} from "./scriptedWorkflowWorkerLauncher";

/*
 * The host side of each worker process: its state machine, its deadlines and
 * its log. The run driver decides every answer; this layer launches the
 * process, accepts only the messages legal in the activation's state, and
 * stops the process when the driver or a deadline ends it.
 */

/** A timer the tests can drive; `set` returns its cancel. */
export interface ScriptedWorkflowTimers {
  readonly set: (ms: number, run: () => void) => () => void;
}

export const SCRIPTED_WORKFLOW_REAL_TIMERS: ScriptedWorkflowTimers = {
  set: (ms, run) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};

/** The supervisor's own start deadline for a worker process. */
export const SCRIPTED_WORKFLOW_START_MS = 10_000;
export const SCRIPTED_WORKFLOW_LOG_LINES = 200;
/** A kept log line; the worker sends more, so the host's own redaction runs before the cut. */
export const SCRIPTED_WORKFLOW_LOG_LINE_BYTES = 1024;
/** Logs live in memory only, so the host keeps them for the runs that logged last. */
export const SCRIPTED_WORKFLOW_LOG_RUNS = 128;

type Driver = Pick<
  ScriptedWorkflowRunDriver,
  | "described"
  | "call"
  | "args"
  | "callbackResult"
  | "idleReport"
  | "finished"
  | "scriptError"
  | "label"
  | "workerFailed"
>;

export interface ScriptedWorkflowActivationsOptions {
  readonly launcher: Pick<ScriptedWorkflowWorkerLauncher, "launch">;
  readonly store: ScriptedWorkflowEventStore;
  /** `workflowScriptSeconds`: each stretch of script execution, 1 to 600. */
  readonly scriptSeconds: () => number;
  readonly timers?: ScriptedWorkflowTimers;
}

export type ScriptedWorkflowDescription =
  | { readonly status: "described"; readonly declaration: unknown }
  | { readonly status: "invalid"; readonly message: string }
  | {
      readonly status: "refused";
      readonly reason: ScriptedWorkflowLaunchRefusal;
      readonly message: string;
    };

const HOST_STOPPED: ScriptedWorkflowDescription = {
  status: "refused",
  reason: "runtime-unavailable",
  message: "The host stopped.",
};

/**
 * Evaluates a file's top level in a worker and returns its declaration.
 * `run` is never called. A file that fails, or runs past its time, is
 * invalid. A describe is not a run, so the host's stop reaches it through
 * `signal` rather than the activations: once it aborts, a describe under way
 * stops its worker and a describe still queued starts none.
 */
export async function describeScriptedWorkflow(
  options: {
    readonly launcher: Pick<ScriptedWorkflowWorkerLauncher, "launch">;
    readonly scriptSeconds: () => number;
    readonly timers?: ScriptedWorkflowTimers;
    readonly signal?: AbortSignal;
  },
  source: string,
  instanceId: string,
): Promise<ScriptedWorkflowDescription> {
  const timers = options.timers ?? SCRIPTED_WORKFLOW_REAL_TIMERS;
  const seconds = boundedScriptSeconds(options.scriptSeconds());
  if (options.signal?.aborted === true) return HOST_STOPPED;
  const launched = await options.launcher.launch(instanceId);
  if (launched.status === "refused") return launched;
  const worker = launched.worker;
  let hostStopped: () => void = () => undefined;
  const outcome = await new Promise<ScriptedWorkflowDescription>((resolve) => {
    hostStopped = () => resolve(HOST_STOPPED);
    if (options.signal?.aborted === true) hostStopped();
    options.signal?.addEventListener("abort", hostStopped, { once: true });
    let cancel = timers.set(SCRIPTED_WORKFLOW_START_MS, () =>
      resolve({ status: "invalid", message: "The worker did not start in time." }),
    );
    worker.listen((event) => {
      if (event.kind === "exited" || event.kind === "broken") {
        cancel();
        resolve({
          status: "invalid",
          message:
            event.kind === "broken" ? event.reason : "The worker stopped before it described.",
        });
        return;
      }
      const message = event.message;
      if (message.type === "ready") {
        cancel();
        cancel = timers.set(seconds * 1_000, () =>
          resolve({ status: "invalid", message: `The file ran past its ${seconds} seconds.` }),
        );
        worker.send({ type: "load", mode: "describe", source });
      } else if (message.type === "described") {
        cancel();
        resolve({ status: "described", declaration: message.declaration });
      } else if (message.type === "script-error") {
        cancel();
        resolve({
          status: "invalid",
          message: fitRedactedText(message.message, MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES),
        });
      }
    });
  });
  options.signal?.removeEventListener("abort", hostStopped);
  await worker.stop();
  return outcome;
}

function boundedScriptSeconds(seconds: number): number {
  return Math.min(600, Math.max(1, Math.floor(seconds)));
}

type Phase = "starting" | "loading" | "live" | "stopping";

interface Activation {
  readonly runId: string;
  readonly id: string;
  phase: Phase;
  worker?: ScriptedWorkflowWorkerChannel;
  cancelTimer?: () => void;
  /** A `finished` waits one microtask, so a script error read with it outranks it. */
  finishing?: Extract<ScriptedWorkflowWorkerMessage, { type: "finished" }>;
}

/** Messages after which the script waits for the host: they end a stretch. */
const HANDS_BACK = new Set<ScriptedWorkflowWorkerMessage["type"]>([
  "described",
  "call",
  "args",
  "callback-result",
  "finished",
  "script-error",
]);

const LEGAL: Readonly<Record<Phase, ReadonlySet<ScriptedWorkflowWorkerMessage["type"]>>> = {
  starting: new Set(["ready"]),
  loading: new Set(["described", "script-error", "log"]),
  live: new Set([
    "call",
    "args",
    "callback-result",
    "idle",
    "log",
    "label",
    "finished",
    "script-error",
  ]),
  stopping: new Set(),
};

export class ScriptedWorkflowActivations implements ScriptedWorkflowActivationPort {
  readonly #launcher: Pick<ScriptedWorkflowWorkerLauncher, "launch">;
  readonly #store: ScriptedWorkflowEventStore;
  readonly #scriptSeconds: () => number;
  readonly #timers: ScriptedWorkflowTimers;
  readonly #activations = new Map<string, Activation>();
  /** Per run: settles once its latest process has exited, so the next waits for it. */
  readonly #exits = new Map<string, Promise<void>>();
  /** Activations whose process has not exited yet, stopped ones included. */
  readonly #live = new Set<string>();
  readonly #logs = new Map<string, string[]>();
  #driver: Driver | undefined;
  #closed = false;

  constructor(options: ScriptedWorkflowActivationsOptions) {
    this.#launcher = options.launcher;
    this.#store = options.store;
    this.#scriptSeconds = options.scriptSeconds;
    this.#timers = options.timers ?? SCRIPTED_WORKFLOW_REAL_TIMERS;
  }

  /** The driver is built with this port, so it is attached once both exist. */
  attach(driver: Driver): void {
    this.#driver = driver;
  }

  /** A new activation starts only after the run's previous process has exited. */
  start(runId: string, activationId: string): void {
    // A recovery that was already under way when the host stopped must not
    // start a worker that nothing will stop.
    if (this.#closed) return;
    const activation: Activation = { runId, id: activationId, phase: "starting" };
    this.#activations.set(activationId, activation);
    this.#live.add(activationId);
    const previous = this.#exits.get(runId) ?? Promise.resolve();
    const exited = previous
      .then(() =>
        this.#launch(activation).catch(() => this.#fail(activation, "The worker could not start.")),
      )
      .finally(() => this.#live.delete(activationId));
    this.#exits.set(runId, exited);
    void exited.then(() => {
      if (this.#exits.get(runId) === exited) this.#exits.delete(runId);
    });
  }

  stop(_runId: string, activationId: string): void {
    const activation = this.#activations.get(activationId);
    if (activation !== undefined) this.#end(activation);
  }

  /** Host stop: every process ends, and no later start is accepted. */
  async stopAll(): Promise<void> {
    this.#closed = true;
    // Deleting the current entry while iterating a Map is safe.
    for (const activation of this.#activations.values()) this.#end(activation);
    await Promise.all(this.#exits.values());
  }

  processOutstanding(runId: string): boolean {
    return this.#exits.has(runId);
  }

  /** The run's last log lines, kept in memory only. */
  log(runId: string): ReadonlyArray<string> {
    return this.#logs.get(runId) ?? [];
  }

  /**
   * Whether the activation's process is starting, running or still exiting.
   * A stop ends the activation at once, but a purge waits for the process.
   */
  running(activationId: string): boolean {
    return this.#live.has(activationId);
  }

  async #launch(activation: Activation): Promise<void> {
    if (activation.phase === "stopping") return;
    const launched = await this.#launcher.launch(activation.id);
    if (launched.status === "refused") {
      this.#fail(activation, launched.message);
      return;
    }
    const worker = launched.worker;
    activation.worker = worker;
    // Stopped while it launched: the process ends before it is heard.
    if (!this.#activations.has(activation.id)) {
      await worker.stop();
      return;
    }
    this.#arm(
      activation,
      SCRIPTED_WORKFLOW_START_MS,
      "The worker did not start within 10 seconds.",
    );
    worker.listen((event) => this.#onEvent(activation, event));
    await worker.exited;
  }

  #onEvent(activation: Activation, event: ScriptedWorkflowChannelEvent): void {
    if (activation.phase === "stopping") return;
    switch (event.kind) {
      case "exited":
        // A `finished` read before the exit or a break outranks it.
        if (activation.finishing !== undefined) return;
        return this.#fail(activation, "The worker exited.");
      case "broken":
        if (activation.finishing !== undefined) return;
        return this.#fail(activation, `The worker broke protocol: ${event.reason}`);
      case "message":
        return this.#onMessage(activation, event.message);
    }
  }

  #onMessage(activation: Activation, message: ScriptedWorkflowWorkerMessage): void {
    const driver = this.#driver;
    if (driver === undefined) return this.#end(activation);
    if (activation.finishing !== undefined) {
      // A script error read with `finished` outranks it; anything else after
      // `finished` is the worker's last noise, which never outranks it.
      if (message.type !== "script-error") return;
      delete activation.finishing;
    } else if (!LEGAL[activation.phase].has(message.type)) {
      return this.#fail(activation, `The worker sent ${message.type} out of turn.`);
    }
    if (HANDS_BACK.has(message.type)) this.#disarm(activation);
    const { runId, id } = activation;
    switch (message.type) {
      case "ready":
        return this.#load(activation);
      case "described":
        return this.#deliver(activation, driver.described(runId, id, message.declaration), true);
      case "call":
        return this.#deliver(activation, driver.call(runId, id, message.call), true);
      case "args":
        return this.#deliver(activation, driver.args(runId, id, message.seq, message.args), true);
      case "callback-result":
        return this.#deliver(
          activation,
          driver.callbackResult(runId, id, {
            seq: message.seq,
            outcome: message.outcome,
            ...(message.value === undefined ? {} : { value: message.value }),
            ...(message.reason === undefined ? {} : { reason: message.reason }),
          }),
          true,
        );
      case "idle":
        return this.#deliver(
          activation,
          driver.idleReport(runId, id, { answered: message.answered }),
          false,
        );
      case "label":
        return this.#deliver(
          activation,
          driver.label(runId, id, {
            ...(message.title === undefined ? {} : { title: message.title }),
            ...(message.subject === undefined ? {} : { subject: message.subject }),
            ...(message.tags === undefined ? {} : { tags: message.tags }),
          }),
          false,
        );
      case "log":
        return this.#keepLog(runId, message.line);
      case "script-error":
        return this.#deliver(
          activation,
          driver.scriptError(runId, id, { kind: message.kind, message: message.message }),
          true,
        );
      case "finished":
        activation.finishing = message;
        queueMicrotask(() => {
          const finished = activation.finishing;
          if (finished === undefined || activation.phase === "stopping") return;
          delete activation.finishing;
          this.#deliver(
            activation,
            driver.finished(runId, id, {
              outcome: finished.outcome,
              ...(finished.value === undefined ? {} : { value: finished.value }),
              ...(finished.reason === undefined ? {} : { reason: finished.reason }),
            }),
            true,
          );
        });
        return;
    }
  }

  #load(activation: Activation): void {
    this.#disarm(activation);
    const run = this.#store.readRun(activation.runId);
    const revision =
      run === undefined ? undefined : this.#store.projection.revision(run.started.revisionId);
    if (run === undefined || revision === undefined) {
      return this.#fail(activation, "The run's revision is not in the journal.");
    }
    activation.phase = "loading";
    this.#arm(activation, this.#scriptMs(), this.#pastTime());
    activation.worker?.send({
      type: "load",
      mode: "execute",
      source: revision.source,
      input: run.started.input,
      ...(run.started.triggerOrigin === undefined
        ? run.started.origin === "trigger"
          ? {}
          : { origin: { kind: run.started.origin } }
        : { origin: run.started.triggerOrigin }),
    });
  }

  /**
   * Sends the driver's answer. An ignored answer to a request means this
   * activation is no longer the run's current one, so its process ends; an
   * ignored idle or label is normal and changes nothing.
   */
  #deliver(
    activation: Activation,
    answer: ScriptedWorkflowActivationAnswer,
    request: boolean,
  ): void {
    if (activation.phase === "stopping") return;
    if (answer.type === "ignored") {
      if (request) this.#end(activation);
      return;
    }
    activation.worker?.send(answer);
    if (answer.type === "stop" || answer.type === "diverged") return this.#end(activation);
    if (answer.type === "begin") activation.phase = "live";
    // The script runs again until it hands the turn back.
    this.#arm(activation, this.#scriptMs(), this.#pastTime());
  }

  #keepLog(runId: string, line: string): void {
    const lines = this.#logs.get(runId) ?? [];
    lines.push(fitRedactedText(line, SCRIPTED_WORKFLOW_LOG_LINE_BYTES));
    if (lines.length > SCRIPTED_WORKFLOW_LOG_LINES) {
      lines.splice(0, lines.length - SCRIPTED_WORKFLOW_LOG_LINES);
    }
    // Re-inserting keeps the map in order of each run's latest line.
    this.#logs.delete(runId);
    this.#logs.set(runId, lines);
    for (const oldest of this.#logs.keys()) {
      if (this.#logs.size <= SCRIPTED_WORKFLOW_LOG_RUNS) break;
      this.#logs.delete(oldest);
    }
  }

  #scriptMs(): number {
    return boundedScriptSeconds(this.#scriptSeconds()) * 1_000;
  }

  #pastTime(): string {
    return `The script ran past its ${boundedScriptSeconds(this.#scriptSeconds())} seconds.`;
  }

  #arm(activation: Activation, ms: number, message: string): void {
    this.#disarm(activation);
    activation.cancelTimer = this.#timers.set(ms, () => this.#fail(activation, message));
  }

  #disarm(activation: Activation): void {
    activation.cancelTimer?.();
    delete activation.cancelTimer;
  }

  /** The worker failed: its process ends, and the driver decides what the run does. */
  #fail(activation: Activation, message: string): void {
    if (activation.phase === "stopping") return;
    this.#end(activation);
    this.#driver?.workerFailed(activation.runId, activation.id, message);
  }

  #end(activation: Activation): void {
    if (activation.phase === "stopping") return;
    activation.phase = "stopping";
    delete activation.finishing;
    this.#disarm(activation);
    this.#activations.delete(activation.id);
    void activation.worker?.stop();
  }
}
