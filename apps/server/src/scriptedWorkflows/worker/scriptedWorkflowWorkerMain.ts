/*
 * The workflow worker: one confined Node process per activation. It reads the
 * host's messages from stdin and answers on stdout, in the frames of
 * `scriptedWorkflowIpcFrames.ts`. The source and input arrive through `load`,
 * never as files or arguments.
 *
 * The script runs in a fresh `vm` context that holds only the listed globals.
 * `vm` is not the security boundary; the OS confinement the host launches
 * this process under is. The context keeps a script deterministic enough to
 * replay: time and randomness throw outside a `w.step` callback.
 *
 * The build bundles this file with its imports into one standalone file,
 * which the launcher copies into the activation's scratch folder and runs.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, getRandomValues, randomUUID } from "node:crypto";
import { stripTypeScriptTypes } from "node:module";
import { format } from "node:util";
import { Script, createContext, runInContext, type Context } from "node:vm";
import { canonicalizeScriptedWorkflowJson } from "@octant/domain/scripted-workflow-canonical-json";
import { redactSecretsAndPrivateKeys } from "@octant/domain/secret-shaped-text-policy";
import {
  ScriptedWorkflowFrameReader,
  SCRIPTED_WORKFLOW_IPC_MESSAGE_BYTES,
  encodeScriptedWorkflowFrames,
} from "../scriptedWorkflowIpcFrames";

type StepKind = "step" | "agent" | "command" | "ask" | "wait" | "sleep" | "start";
type Form = "call" | "try";

interface HostMessage {
  readonly type: string;
  readonly [field: string]: unknown;
}

interface PendingStep {
  readonly seq: number;
  readonly resolve: (value: unknown) => void;
  readonly callback?: () => unknown;
  /** The host answered `open`: a host-driven step the script awaits. */
  open: boolean;
  /** The host answered `run-callback` and the callback has not reported. */
  callbackRunning: boolean;
}

/*
 * The worker sends four times what the host keeps (a 1 KiB log line, a 2 KiB
 * message). The host redacts with its own secrets, which this process does not
 * know, and only then cuts, so a host secret across the kept length arrives
 * whole and is redacted rather than leaving a prefix.
 */
const LOG_LINE_SENT_BYTES = 4 * 1024;
const MESSAGE_SENT_BYTES = 8 * 1024;
const TIME_AND_RANDOMNESS = "use w.step for time and randomness";

const reader = new ScriptedWorkflowFrameReader();
const insideStep = new AsyncLocalStorage<true>();

let context: Context | undefined;
let definition: { readonly run: unknown } | undefined;
let executeInput: unknown = null;
let origin: object = { kind: "person" };
/** Every host message after `load` answers something; the host counts the same. */
let answered = 0;
let nextSeq = 1;
let pending: PendingStep | undefined;
/** The host owes an answer to this worker message. */
let awaiting: "call" | "args" | "callback-result" | undefined;
let pendingArgs: unknown;
let ended = false;
let idleScheduled = false;
let idleSentAt = -1;
let loaded = false;
let began = false;

// The type stripper warns that it is experimental; the warning would only
// reach the host's discarded stderr.
process.removeAllListeners("warning");

function send(message: unknown): void {
  const framed = encodeScriptedWorkflowFrames(message);
  if (framed.status === "too-large") {
    // A value the host would refuse anyway: name it rather than break framing.
    ended = true;
    write({
      type: "script-error",
      kind: "value-too-large",
      message: "A message to the host is over 1 MiB.",
    });
    return;
  }
  for (const line of framed.lines) process.stdout.write(line);
}

/** For a message known to fit. */
function write(message: unknown): void {
  const framed = encodeScriptedWorkflowFrames(message);
  if (framed.status === "framed") for (const line of framed.lines) process.stdout.write(line);
}

function sendScriptError(kind: string, message: string): void {
  if (ended) return;
  ended = true;
  write({ type: "script-error", kind, message: fitRedactedText(message, MESSAGE_SENT_BYTES) });
}

/**
 * Redacts secret-shaped text, then cuts it so its JSON encoding fits
 * `maxBytes`. The host redacts again, but a secret cut here would reach it as
 * a prefix no rule recognises, so a cut never keeps part of a word: the host
 * knows secrets and shapes this process does not, and its redaction can
 * shorten the text before it, pulling such a prefix into what it keeps.
 */
function fitRedactedText(value: string, maxBytes: number): string {
  const text = redactSecretsAndPrivateKeys(value);
  const encoded = (value: string) => Buffer.byteLength(JSON.stringify(value));
  if (encoded(text) <= maxBytes) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (encoded(text.slice(0, middle)) <= maxBytes) low = middle;
    else high = middle - 1;
  }
  let cut = text.slice(0, low);
  if (/\S$/u.test(cut) && /^\S/u.test(text.slice(low))) cut = cut.replace(/\S+$/u, "");
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

function errorMessage(error: unknown): string {
  if (error !== null && typeof error === "object" && "message" in error) {
    const message = (error as { readonly message: unknown }).message;
    if (typeof message === "string") return message;
  }
  return String(error);
}

// ---------------------------------------------------------------------------
// The script's context

function contextValue<T>(expression: string): T {
  if (context === undefined) throw new Error("No script is loaded.");
  return runInContext(expression, context) as T;
}

/** A value made in the script's own realm, so its prototypes are the script's. */
function intoContext(value: unknown): unknown {
  if (value === undefined) return undefined;
  const parse = contextValue<(text: string) => unknown>("JSON.parse");
  return parse(JSON.stringify(value));
}

function contextError(kind: "Error" | "TypeError", message: string): Error {
  const make = contextValue<new (message: string) => Error>(kind);
  return new make(message);
}

function guardTimeAndRandomness(): void {
  if (insideStep.getStore() === undefined) throw contextError("Error", TIME_AND_RANDOMNESS);
}

/**
 * Replaces the context's own `Date`, `Math.random`, `Temporal.Now` and the
 * no-date forms of `Intl.DateTimeFormat` (which read the clock on their own)
 * with guarded ones. It runs inside the context, so `instanceof Date` and
 * subclasses still work. It also removes `Atomics.waitAsync`, which settles
 * from a timer: the worker would report the script idle while it waits, and
 * the host would fail the run as stalled.
 */
const GUARD_PRELUDE = `(function (guard) {
  const RealDate = Date;
  const realNow = RealDate.now;
  const realRandom = Math.random;
  const GuardedDate = function Date(...args) {
    if (new.target === undefined) {
      guard();
      return RealDate();
    }
    if (args.length === 0) guard();
    return Reflect.construct(RealDate, args, new.target);
  };
  Object.defineProperty(GuardedDate, "prototype", { value: RealDate.prototype });
  GuardedDate.parse = RealDate.parse;
  GuardedDate.UTC = RealDate.UTC;
  GuardedDate.now = function now() {
    guard();
    return realNow.call(RealDate);
  };
  Object.defineProperty(RealDate.prototype, "constructor", {
    value: GuardedDate,
    writable: true,
    configurable: true,
  });
  Object.defineProperty(globalThis, "Date", {
    value: GuardedDate,
    writable: true,
    configurable: true,
  });
  Math.random = function random() {
    guard();
    return realRandom();
  };
  if (typeof Temporal === "object" && Temporal !== null && typeof Temporal.Now === "object") {
    const now = Temporal.Now;
    for (const key of Reflect.ownKeys(now)) {
      const real = now[key];
      if (typeof real !== "function") continue;
      Object.defineProperty(now, key, {
        value: function (...args) {
          guard();
          return Reflect.apply(real, now, args);
        },
        writable: true,
        configurable: true,
      });
    }
  }
  const formatPrototype = Intl.DateTimeFormat.prototype;
  const realFormat = Object.getOwnPropertyDescriptor(formatPrototype, "format").get;
  Object.defineProperty(formatPrototype, "format", {
    get() {
      const format = realFormat.call(this);
      return function (date) {
        if (date === undefined) guard();
        return format(date);
      };
    },
    configurable: true,
  });
  const realFormatToParts = formatPrototype.formatToParts;
  Object.defineProperty(formatPrototype, "formatToParts", {
    value: function formatToParts(date) {
      if (date === undefined) guard();
      return Reflect.apply(realFormatToParts, this, [date]);
    },
    writable: true,
    configurable: true,
  });
  if (typeof Atomics === "object") delete Atomics.waitAsync;
})`;

function makeConsole() {
  const write = (...values: ReadonlyArray<unknown>) => {
    if (ended) return;
    send({ type: "log", line: fitRedactedText(format(...values), LOG_LINE_SENT_BYTES) });
  };
  return Object.freeze({
    log: write,
    info: write,
    warn: write,
    error: write,
    debug: write,
  });
}

function makeCrypto() {
  return Object.freeze({
    randomUUID() {
      guardTimeAndRandomness();
      return randomUUID();
    },
    getRandomValues(array: Parameters<typeof getRandomValues>[0]) {
      guardTimeAndRandomness();
      return getRandomValues(array);
    },
  });
}

function makeContext(): Context {
  const created = createContext(
    {
      workflow: (fields: unknown) => declare(fields),
      console: makeConsole(),
      crypto: makeCrypto(),
      URL,
      URLSearchParams,
      TextEncoder,
      TextDecoder,
      structuredClone,
      atob,
      btoa,
    },
    { name: "workflow", codeGeneration: { strings: true, wasm: false } },
  );
  const install = runInContext(GUARD_PRELUDE, created) as (guard: () => void) => void;
  install(guardTimeAndRandomness);
  return created;
}

function declare(fields: unknown): void {
  if (definition !== undefined) {
    throw contextError("Error", "workflow() is called more than once.");
  }
  if (fields === null || typeof fields !== "object") {
    throw contextError("TypeError", "workflow() takes an object.");
  }
  const run = (fields as { readonly run?: unknown }).run;
  if (typeof run !== "function") {
    throw contextError("TypeError", "workflow() needs an async run(input, w) function.");
  }
  definition = { ...(fields as Record<string, unknown>), run };
}

// ---------------------------------------------------------------------------
// Loading

function load(message: HostMessage): void {
  if (loaded) return protocolBreak("A second load.");
  loaded = true;
  const mode = message["mode"];
  const source = message["source"];
  if ((mode !== "describe" && mode !== "execute") || typeof source !== "string") {
    return protocolBreak("A load without its mode or source.");
  }
  executeInput = message["input"] ?? null;
  const loadedOrigin = message["origin"];
  if (loadedOrigin !== null && typeof loadedOrigin === "object" && "kind" in loadedOrigin) {
    origin = loadedOrigin;
  }
  let stripped: string;
  try {
    stripped = stripTypeScriptTypes(source, { mode: "strip" });
  } catch (error) {
    return sendScriptError(
      "script-error",
      `The file uses TypeScript that cannot be erased: ${errorMessage(error)}`,
    );
  }
  try {
    context = makeContext();
    new Script(stripped, { filename: "workflow.ts" }).runInContext(context);
  } catch (error) {
    return sendScriptError("script-error", errorMessage(error));
  }
  if (definition === undefined) {
    return sendScriptError("script-error", "The file does not call workflow({ ... }).");
  }
  const { run: _run, ...fields } = definition as Record<string, unknown>;
  const canonical = canonicalizeScriptedWorkflowJson(fields);
  if (canonical.status !== "canonical") {
    return sendScriptError(
      "invalid-arguments",
      `The declaration holds ${canonical.reason} at ${canonical.path}.`,
    );
  }
  send({ type: "described", declaration: JSON.parse(canonical.text) });
  if (mode === "describe") {
    // Describe never calls run: the declaration is all it reports.
    ended = true;
    process.stdout.write("", () => process.exit(0));
  }
}

// ---------------------------------------------------------------------------
// The run context

const STOP = Symbol("stop");

interface StopMark {
  readonly [STOP]: "stopped" | "skipped";
  readonly reason: string;
}

function isStopMark(value: unknown): value is StopMark {
  return value !== null && typeof value === "object" && STOP in value;
}

function call(kind: StepKind, form: Form, name: unknown, args: unknown, callback?: unknown) {
  if (ended) return new (contextValue<PromiseConstructor>("Promise"))(() => undefined);
  if (typeof name !== "string") throw contextError("TypeError", "A step needs a name.");
  if (kind === "step" && typeof callback !== "function") {
    throw contextError("TypeError", `w.step("${name}") needs a function.`);
  }
  if (pending !== undefined) {
    sendScriptError("parallel-step", `Step "${name}" was called while another was still pending.`);
    return new (contextValue<PromiseConstructor>("Promise"))(() => undefined);
  }
  const canonical = canonicalizeScriptedWorkflowJson(args);
  if (canonical.status !== "canonical") {
    sendScriptError(
      "invalid-arguments",
      `Step "${name}" has ${canonical.reason} at ${canonical.path} in its arguments.`,
    );
    return new (contextValue<PromiseConstructor>("Promise"))(() => undefined);
  }
  const seq = nextSeq;
  nextSeq += 1;
  const Promise = contextValue<PromiseConstructor>("Promise");
  return new Promise((resolve) => {
    pending = {
      seq,
      resolve,
      ...(kind === "step" ? { callback: callback as () => unknown } : {}),
      open: false,
      callbackRunning: false,
    };
    pendingArgs = JSON.parse(canonical.text);
    awaiting = "call";
    send({
      type: "call",
      call: {
        seq,
        kind,
        form,
        name,
        argsDigest: `sha256:${createHash("sha256").update(canonical.text, "utf8").digest("hex")}`,
      },
    });
  });
}

function stepFunction(kind: StepKind, argsOf: (...values: unknown[]) => unknown) {
  const make =
    (form: Form) =>
    (name: unknown, ...values: unknown[]) =>
      call(kind, form, name, argsOf(...values), kind === "step" ? values[0] : undefined);
  return Object.assign(make("call"), { try: make("try") });
}

function commandArguments(key: unknown, options: unknown = {}, ...extra: unknown[]) {
  if (
    typeof key !== "string" ||
    options === null ||
    typeof options !== "object" ||
    Array.isArray(options) ||
    extra.length > 0
  ) {
    return sendScriptError(
      "invalid-arguments",
      "w.command() takes a text key followed by an optional object.",
    );
  }
  // Take one snapshot before merging. Flattening unchecked options could
  // replace the positional key or erase a malformed value before the host sees it.
  const prototype: unknown = Object.getPrototypeOf(options);
  const values = { ...options };
  if (
    (prototype !== null && Object.getPrototypeOf(prototype) !== null) ||
    Reflect.ownKeys(values).some((field) => field !== "env" && field !== "thread")
  ) {
    return sendScriptError(
      "invalid-arguments",
      "w.command() accepts only env and thread as options.",
    );
  }
  return { key, ...values };
}

function makeRunContext() {
  const label = (field: "title" | "subject" | "tags", value: unknown) => {
    if (ended) return;
    // Text and a list of text; the host checks their sizes and the URL.
    const valid =
      field === "tags"
        ? Array.isArray(value) && value.every((tag) => typeof tag === "string")
        : typeof value === "string";
    if (!valid) {
      const expected = field === "tags" ? "a list of text" : "text";
      return sendScriptError("invalid-arguments", `w.${field}() takes ${expected}.`);
    }
    send({ type: "label", [field]: value });
  };
  const stop = (outcome: "stopped" | "skipped") => (reason: unknown) =>
    Object.freeze({ [STOP]: outcome, reason: typeof reason === "string" ? reason : "" });
  return Object.freeze({
    step: stepFunction("step", () => null),
    agent: stepFunction("agent", (options) => options),
    command: stepFunction("command", commandArguments),
    ask: stepFunction("ask", (options) => options),
    wait: stepFunction("wait", (options) => options),
    sleep: stepFunction("sleep", (duration) => ({ duration })),
    start: stepFunction("start", (workflow, input) => ({ workflow, input })),
    title: (text: unknown) => label("title", text),
    subject: (url: unknown) => label("subject", url),
    tags: (list: unknown) => label("tags", list),
    stop: stop("stopped"),
    skip: stop("skipped"),
    origin: contextValue<(value: unknown) => unknown>(
      "(function freeze(value) { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; })",
    )(intoContext(origin)),
  });
}

function begin(): void {
  if (definition === undefined || context === undefined) {
    return protocolBreak("begin before a declaration.");
  }
  const run = definition.run as (input: unknown, w: unknown) => unknown;
  let result: unknown;
  try {
    result = run(intoContext(executeInput), makeRunContext());
  } catch (error) {
    return sendScriptError("script-error", errorMessage(error));
  }
  const Promise = contextValue<PromiseConstructor>("Promise");
  Promise.resolve(result).then(finish, (error: unknown) =>
    sendScriptError("script-error", errorMessage(error)),
  );
}

function finish(value: unknown): void {
  if (ended) return;
  if (isStopMark(value)) {
    ended = true;
    send({
      type: "finished",
      outcome: value[STOP],
      ...(value.reason === "" ? {} : { reason: value.reason }),
    });
    return;
  }
  const canonical = canonicalizeScriptedWorkflowJson(value ?? null);
  if (canonical.status !== "canonical") {
    return sendScriptError(
      "invalid-arguments",
      `The run returned ${canonical.reason} at ${canonical.path}.`,
    );
  }
  ended = true;
  send({
    type: "finished",
    outcome: "completed",
    ...(value === undefined ? {} : { value: JSON.parse(canonical.text) }),
  });
}

// ---------------------------------------------------------------------------
// Host answers

function protocolBreak(reason: string): void {
  // The host stops a worker that breaks protocol; this one stops itself.
  process.stderr.write(`${reason}\n`);
  process.exit(70);
}

function runCallback(step: PendingStep): void {
  const callback = step.callback;
  if (callback === undefined) return protocolBreak("run-callback for a step without one.");
  step.callbackRunning = true;
  const Promise = contextValue<PromiseConstructor>("Promise");
  const report = (outcome: Record<string, unknown>) => {
    if (ended) return;
    step.callbackRunning = false;
    awaiting = "callback-result";
    send({ type: "callback-result", seq: step.seq, ...outcome });
  };
  insideStep.run(true, () => {
    let result: unknown;
    try {
      result = callback();
    } catch (error) {
      report({
        outcome: "failed",
        reason: fitRedactedText(errorMessage(error), MESSAGE_SENT_BYTES),
      });
      return;
    }
    Promise.resolve(result).then(
      (value: unknown) => {
        const canonical = canonicalizeScriptedWorkflowJson(value ?? null);
        if (canonical.status !== "canonical") {
          sendScriptError(
            "invalid-arguments",
            `A step returned ${canonical.reason} at ${canonical.path}.`,
          );
          return;
        }
        if (Buffer.byteLength(canonical.text) > SCRIPTED_WORKFLOW_IPC_MESSAGE_BYTES - 1024) {
          sendScriptError("value-too-large", "A step's value is over 64 KiB.");
          return;
        }
        report({ outcome: "done", value: JSON.parse(canonical.text) });
      },
      (error: unknown) =>
        report({
          outcome: "failed",
          reason: fitRedactedText(errorMessage(error), MESSAGE_SENT_BYTES),
        }),
    );
  });
}

function settle(result: unknown): void {
  const step = pending;
  if (step === undefined) return;
  pending = undefined;
  step.resolve(intoContext(result));
}

function answer(message: HostMessage): void {
  answered += 1;
  const step = pending;
  const seq = message["seq"];
  switch (message.type) {
    case "stop":
    case "diverged":
      process.exit(0);
      return;
    case "begin":
      return begin();
    case "recorded":
      if (awaiting !== "call" || step?.seq !== seq) return protocolBreak("An unasked recorded.");
      awaiting = undefined;
      return settle(message["result"]);
    case "new":
      if (awaiting !== "call" || step?.seq !== seq) return protocolBreak("An unasked new.");
      awaiting = "args";
      send({ type: "args", seq, args: pendingArgs });
      return;
    case "open":
      if ((awaiting !== "call" && awaiting !== "args") || step === undefined || step.seq !== seq) {
        return protocolBreak("An unasked open.");
      }
      awaiting = undefined;
      step.open = true;
      return;
    case "run-callback":
      if ((awaiting !== "call" && awaiting !== "args") || step === undefined || step.seq !== seq) {
        return protocolBreak("An unasked run-callback.");
      }
      awaiting = undefined;
      return runCallback(step);
    case "result":
      if (awaiting !== "callback-result" || step?.seq !== seq) {
        return protocolBreak("An unasked result.");
      }
      awaiting = undefined;
      return settle(message["result"]);
    default:
      return protocolBreak(`An unknown message: ${message.type}.`);
  }
}

/**
 * Once the script's microtasks have drained with no request of the worker's
 * own in flight, only a host answer can make progress, so the worker says
 * so. It sends one idle per quiet state.
 */
function scheduleIdle(): void {
  if (idleScheduled) return;
  idleScheduled = true;
  setImmediate(() => {
    idleScheduled = false;
    if (ended || !loaded || definition === undefined || awaiting !== undefined) return;
    if (!began || idleSentAt === answered) return;
    idleSentAt = answered;
    send({
      type: "idle",
      ...(pending?.open === true ? { openSeq: pending.seq } : {}),
      ...(pending?.callbackRunning === true ? { callback: true } : {}),
      answered,
    });
  });
}

function receive(message: unknown): void {
  if (message === null || typeof message !== "object" || !("type" in message)) {
    return protocolBreak("A message without a type.");
  }
  const host = message as HostMessage;
  if (host.type === "load") return load(host);
  if (!loaded) return protocolBreak("A message before load.");
  if (host.type === "begin") began = true;
  answer(host);
}

// No process error listeners: a rejection the script leaves unhandled ends
// this process as Node's default does, and the host pauses the run as
// `worker-failed`. Every error the script's own calls raise is caught above.

process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  const read = reader.push(chunk);
  for (const message of read.messages) receive(message);
  if (read.broken !== undefined) return protocolBreak(read.broken);
  scheduleIdle();
});
// The host closing stdin ends the activation.
process.stdin.on("end", () => process.exit(0));
send({ type: "ready" });
