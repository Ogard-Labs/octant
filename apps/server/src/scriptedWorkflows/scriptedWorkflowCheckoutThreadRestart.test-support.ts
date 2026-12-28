import { randomUUID } from "node:crypto";
import { vi } from "vitest";
import {
  CodeOperationEventStore,
  type AppendCodeOperationEventInput,
} from "../checkout/codeOperationEventStore";
import type { RealWorkflowHost } from "./scriptedWorkflowRealHost.test-support";

/*
 * What the thread's person does on a workflow's checkout thread, through the
 * routes their window uses: the thread opened in a pane, a message sent, a
 * Stop pressed, the harness session's Resume. A window reaches a checkout thread
 * only while its workspace shows it, as the app's own window would.
 */

function codeReceiver(host: RealWorkflowHost) {
  const code = host.engine.host.code;
  if (code === undefined) throw new Error("The host has no Code.");
  return code;
}

function checkoutOf(host: RealWorkflowHost, threadId: string): string {
  const thread = codeReceiver(host).readThread(threadId);
  if (thread === undefined) throw new Error("The checkout thread is missing.");
  return String(thread.checkoutId);
}

function objectField(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
}

/** Opens the checkout thread in the test window's Code layout, so its routes admit the window. */
export async function openCheckoutThreadInWindow(
  host: RealWorkflowHost,
  threadId: string,
): Promise<void> {
  const bootstrap = await host.boot.json("/api/shell/bootstrap", "POST");
  const version = objectField(objectField(bootstrap, "workspace"), "version");
  if (typeof version !== "number") throw new Error("The window has no workspace.");
  await host.boot.json("/api/shell/commands", "POST", {
    kind: "apply-workspace-operation",
    windowId: host.windowId,
    expectedVersion: version,
    operation: {
      kind: "switch-project-surface",
      mode: "code",
      surface: { kind: "thread", id: randomUUID(), threadId, mode: "code", title: "Step" },
    },
  });
}

/** The person's message on the thread, sent from their window; answers the turn's operation id. */
export async function sendPersonTurn(
  host: RealWorkflowHost,
  threadId: string,
  text: string,
): Promise<string> {
  await openCheckoutThreadInWindow(host, threadId);
  // Evidence is stored by its content, so staging it as the host names the same bytes.
  const prompt = await codeReceiver(host).stageEvidence(threadId, text);
  const operationId = randomUUID();
  await host.boot.json("/api/code/commands", "POST", {
    kind: "start-provider-turn",
    operationId,
    threadId,
    checkoutId: checkoutOf(host, threadId),
    sessionId: randomUUID(),
    prompt,
  });
  return operationId;
}

/** The person's Stop of one turn, pressed in their window. */
export async function stopFromWindow(
  host: RealWorkflowHost,
  threadId: string,
  turnOperationId: string,
): Promise<unknown> {
  await openCheckoutThreadInWindow(host, threadId);
  return host.boot.json("/api/code/commands", "POST", {
    kind: "cancel-provider-turn",
    operationId: randomUUID(),
    threadId,
    checkoutId: checkoutOf(host, threadId),
    turnOperationId,
  });
}

export interface HarnessSessionRead {
  readonly id: string;
  readonly version: number;
  readonly status: string;
}

/** The thread's harness session as the person's window reads it. */
export async function harnessSession(
  host: RealWorkflowHost,
  threadId: string,
): Promise<HarnessSessionRead | undefined> {
  await openCheckoutThreadInWindow(host, threadId);
  const read = await host.boot.json(`/api/native-harness/sessions/${threadId}`, "GET");
  const session = objectField(objectField(read, "view"), "session");
  const id = objectField(session, "id");
  const version = objectField(session, "version");
  const status = objectField(session, "status");
  return typeof id === "string" && typeof version === "number" && typeof status === "string"
    ? { id, version, status }
    : undefined;
}

/** The person's Resume of the thread's harness session, as its banner sends it. */
export async function resumeHarnessFromWindow(
  host: RealWorkflowHost,
  threadId: string,
): Promise<HarnessSessionRead> {
  const session = await harnessSession(host, threadId);
  if (session === undefined) throw new Error("The thread has no harness session.");
  // The window's first Code read after a restart checks the thread's checkout, as opening it does.
  await host.boot.json("/api/code/bootstrap", "GET");
  const answer = await host.boot.json(`/api/native-harness/sessions/${threadId}/commands`, "POST", {
    kind: "resume-native-harness-session",
    sessionId: session.id,
    expectedVersion: session.version,
  });
  const resumed = objectField(answer, "session");
  const status = objectField(resumed, "status");
  const version = objectField(resumed, "version");
  if (typeof status !== "string" || typeof version !== "number") {
    throw new Error("The Resume answered no session.");
  }
  return { id: session.id, version, status };
}

/**
 * Code's journal refuses every write to these operations until restored, as a
 * store that cannot take that operation's rows would. Each refused write is
 * logged with the phase the test was in, so a test can tell who tried.
 */
export function refuseCodeOperationWrites(operationIds: ReadonlyArray<string>): {
  readonly attempts: ReadonlyArray<{ readonly operationId: string; readonly phase: string }>;
  phase: string;
  readonly restore: () => void;
} {
  const refused = new Set(operationIds);
  const attempts: Array<{ readonly operationId: string; readonly phase: string }> = [];
  const original = CodeOperationEventStore.prototype.append;
  const control = {
    attempts,
    phase: "start",
    restore: () => spy.mockRestore(),
  };
  const spy = vi.spyOn(CodeOperationEventStore.prototype, "append").mockImplementation(function (
    this: CodeOperationEventStore,
    input: AppendCodeOperationEventInput,
  ) {
    const operationId = String(input.operationId);
    if (refused.has(operationId)) {
      attempts.push({ operationId, phase: control.phase });
      throw new Error("The journal refused the operation's write.");
    }
    return original.call(this, input);
  });
  return control;
}

/**
 * Logs every write Code makes to these operations, with what `phaseOf`
 * answers at that moment, and lets each through.
 */
export function watchCodeOperationWrites(
  operationIds: ReadonlyArray<string>,
  phaseOf: () => string,
): {
  readonly writes: ReadonlyArray<{ readonly operationId: string; readonly phase: string }>;
  readonly restore: () => void;
} {
  const watched = new Set(operationIds);
  const writes: Array<{ readonly operationId: string; readonly phase: string }> = [];
  const original = CodeOperationEventStore.prototype.append;
  const spy = vi.spyOn(CodeOperationEventStore.prototype, "append").mockImplementation(function (
    this: CodeOperationEventStore,
    input: AppendCodeOperationEventInput,
  ) {
    const operationId = String(input.operationId);
    if (watched.has(operationId)) writes.push({ operationId, phase: phaseOf() });
    return original.call(this, input);
  });
  return { writes, restore: () => spy.mockRestore() };
}
