import { SCRIPTED_WORKFLOW_EVENT_NAMES } from "@octant/contracts/scripted-workflows";
import { vi } from "vitest";
import { Journal } from "../persistence/journal";
import type { RealWorkflowHost } from "./scriptedWorkflowRealHost.test-support";

/*
 * Test support for the Code agent step criteria on the real host: a record
 * of what the workflow's journal held at the moment Code answered each start,
 * and a host that dies just after the journal commits a spend refusal.
 */

/** What the run's journal held when Code answered one start, by the start's operation id. */
export interface CodeStartAnswer {
  readonly operationId: string;
  readonly runEvents: ReadonlyArray<string>;
}

/**
 * Set before `start()`: every boot's Code receiver logs, as Code answers a
 * start (or throws), the names of the events the run's journal already held.
 */
export function recordCodeStartAnswers(
  host: RealWorkflowHost,
  runOf: () => string,
): ReadonlyArray<CodeStartAnswer> {
  const answers: CodeStartAnswer[] = [];
  host.wrapCode = (code) => ({
    ...code,
    startTurn: async (command, options) => {
      try {
        return await code.startTurn(command, options);
      } finally {
        const runId = runOf();
        answers.push({
          operationId: String(command["operationId"]),
          runEvents: runId === "" ? [] : host.names(runId),
        });
      }
    },
  });
  return answers;
}

function appendedEventNames(input: unknown): ReadonlyArray<string> {
  if (typeof input !== "object" || input === null || !("events" in input)) return [];
  if (!Array.isArray(input.events)) return [];
  return input.events.flatMap((event: unknown) =>
    typeof event === "object" &&
    event !== null &&
    "eventName" in event &&
    typeof event.eventName === "string"
      ? [event.eventName]
      : [],
  );
}

function aggregateTypeOf(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null || !("aggregate" in input)) return undefined;
  const aggregate = input.aggregate;
  return typeof aggregate === "object" &&
    aggregate !== null &&
    "aggregateType" in aggregate &&
    typeof aggregate.aggregateType === "string"
    ? aggregate.aggregateType
    : undefined;
}

// Read before any test spies on them, so a second armed crash wraps the journal itself.
const ORIGINAL_APPEND = Journal.prototype.append;
const ORIGINAL_TRANSACTION = Journal.prototype.transaction;

/**
 * Arms a crash: the host dies just after the journal commits the next
 * `launch-refused`, and every later write of that boot fails, as a dead
 * process writes nothing. A commit inside a transaction counts once the
 * outermost transaction has committed, so the crash never takes back what it
 * follows. The spend ceiling's own writes stay open: they are the person's,
 * made between two boots. Resolves once the host has died.
 */
export function crashAfterLaunchRefused(): Promise<void> {
  const dead = new WeakSet<Journal>();
  const depth = new WeakMap<Journal, number>();
  let armed = true;
  const pending = new WeakSet<Journal>();
  let died: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    died = resolve;
  });
  const append = ORIGINAL_APPEND;
  const transaction = ORIGINAL_TRANSACTION;
  vi.spyOn(Journal.prototype, "transaction").mockImplementation(function (this: Journal, body) {
    depth.set(this, (depth.get(this) ?? 0) + 1);
    try {
      return transaction.call(this, body);
    } finally {
      const remaining = (depth.get(this) ?? 1) - 1;
      depth.set(this, remaining);
      if (remaining === 0 && pending.has(this)) {
        pending.delete(this);
        dead.add(this);
        died();
      }
    }
  });
  vi.spyOn(Journal.prototype, "append").mockImplementation(
    function (this: Journal, input, options) {
      if (dead.has(this) && aggregateTypeOf(input) !== "spend-ceiling") {
        throw new Error("The host crashed.");
      }
      const committed = append.call(this, input, options);
      if (
        armed &&
        appendedEventNames(input).includes(SCRIPTED_WORKFLOW_EVENT_NAMES.launchRefused)
      ) {
        armed = false;
        if ((depth.get(this) ?? 0) > 0) {
          pending.add(this);
        } else {
          dead.add(this);
          died();
        }
      }
      return committed;
    },
  );
  return promise;
}
