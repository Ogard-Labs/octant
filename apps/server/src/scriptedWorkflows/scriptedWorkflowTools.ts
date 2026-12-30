import type { ProviderExecutionPolicy, FolderThreadAccess } from "@octant/contracts";
import type { ScriptedWorkflowLevel } from "@octant/contracts/scripted-workflows";
import { permissionModeOf } from "@octant/domain/guardrail-policy";
import { isScriptedWorkflowName } from "@octant/domain/scripted-workflow-policy";
import type {
  PlatformToolConfirmOutcome,
  PlatformToolHostPort,
  PlatformToolTurnContext,
  PlatformWorkflowsHostPort,
  PlatformWorkflowsOutcome,
} from "@octant/plugin-host/ports/platform-tools";
import {
  builtinWorkflowsToolPlugin,
  composeBuiltinPlatformToolSet,
  MAX_WORKFLOWS_TOOL_ANSWER_BYTES,
  platformToolResultTaintsThread,
  WORKFLOWS_TOOL_NAME,
} from "@octant/plugin-host/platform-tools";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import {
  taintAppManagedToolResults,
  type TaintAppManagedToolResultsInput,
} from "../providers/appManagedToolTaint";
import type {
  ScriptedWorkflowAgentCaller,
  ScriptedWorkflowReadBounds,
  ScriptedWorkflowReader,
  ScriptedWorkflowRunSummary,
  ScriptedWorkflowService,
} from "./scriptedWorkflowService";

/*
 * `octant_workflows` over the workflow service's agent paths. The port binds
 * the calling thread and its Project, so no input names one; every check an
 * answer depends on is read from the turn when the call runs. The service owns
 * the authority rules (level, ownership, Plan, Strict asks); this module maps
 * its outcomes to the tool's answers and bounds their size.
 */

/** An agent's reads: 20 items, a 30 KiB page and a 4 KiB log share, so a whole answer stays under 32 KiB. */
export const SCRIPTED_WORKFLOW_TOOL_BOUNDS: ScriptedWorkflowReadBounds = {
  answerBytes: 30 * 1024,
  pageItems: 20,
  logBytes: 4 * 1024,
};

export interface ScriptedWorkflowToolSource {
  readonly service: ScriptedWorkflowService;
  readonly switchedOn: () => boolean;
  readonly platformSupported: () => boolean;
}

export interface ScriptedWorkflowToolTurn {
  /** A turn the host runs as itself: a routine run, the routine host scope, a linked computer's turn or a workflow step's turn. */
  readonly hostRun: boolean;
  readonly caller: Omit<ScriptedWorkflowAgentCaller, "confirm">;
  readonly confirm?: (summary: string, signal?: AbortSignal) => Promise<PlatformToolConfirmOutcome>;
}

/**
 * Whether the turn is offered the tool at all: Workflows is on and supported,
 * and the turn is a person's own, in a window or on a device paired at Full.
 * A turn the host runs as itself, and a device paired below Full, never see it.
 */
export function scriptedWorkflowToolOffered(
  source: ScriptedWorkflowToolSource | undefined,
  scope: { readonly hostRun: boolean; readonly restrictedDevice: boolean },
): source is ScriptedWorkflowToolSource {
  return (
    source !== undefined &&
    !scope.hostRun &&
    !scope.restrictedDevice &&
    source.switchedOn() &&
    source.platformSupported()
  );
}

// ---------------------------------------------------------------------------
// Refusals

const REFUSAL_MESSAGES: Readonly<Record<string, string>> = {
  "host-scope": "Workflows are not available to a turn the host runs as itself.",
  "workflows-off": "Workflows is switched off on this host.",
  "unsupported-platform": "Workflows are not supported on this platform.",
  "runtime-unavailable": "The workflow runtime is not available on this host.",
  "plan-mode-read-only":
    "Plan access is read-only. Change the access level to start, signal or cancel.",
  "not-enabled": "No enabled workflow has that name in this Project.",
  "level-exceeds-thread": "That workflow's level is above this thread's level.",
  revoked: "The run's authorization was revoked.",
  "revision-changed": "A different revision was enabled since the call was made.",
  "needs-review": "The workflow file changed since it was reviewed. A person must review it again.",
  "wait-not-open": "That wait is not open on the run.",
  "from-workflow-step": "A thread a workflow run created may read workflows but not change them.",
  "key-reused": "That key was already used with a different input.",
  "signal-id-reused": "That signal id was already used with a different value.",
  "thread-gone": "This thread is no longer available.",
  "not-held": "This turn's scope no longer holds the thread's Project.",
  "not-found": "No such run, step or workflow in this Project.",
  "not-owned-by-thread": "This thread did not start that run.",
  "run-ended": "The run has already ended.",
  "bad-cursor": "That cursor is not valid. Start again without one.",
  "bad-offset": "That offset is outside the text or inside a character.",
  "no-value": "There is no value to read yet.",
  "invalid-key": "The key is empty or too long.",
  "invalid-input": "The input is not valid JSON data the workflow accepts.",
  "invalid-value": "The value is not valid JSON data.",
  "invalid-signal-id": "The signal id is empty or too long.",
  "value-too-large": "The value is too large.",
  "secret-in-key": "A secret was found in a key of the value.",
  "secret-in-control-value": "A secret was found in the key, signal id or value.",
  "confirmation-declined": "The person declined.",
  "confirmation-unavailable": "The person could not be asked.",
  "file-missing": "The workflow file is missing.",
  "file-unreadable": "The workflow file could not be read.",
  unauthorized: "This turn is not allowed to do that.",
  conflict: "The run changed at the same moment. Try again.",
  erasing: "The Project's data is being erased.",
  "project-unavailable": "The Project is not available.",
  "folder-link": "The workflows folder is a link, which Octant does not follow.",
  "folder-unreadable": "The workflows folder could not be read.",
  "answer-too-large": "The answer exceeds 32 KiB.",
};

/** The renames from the service's words to the tool's; every other reason passes through. */
const REFUSAL_RENAMES: Readonly<Record<string, string>> = {
  "plan-mode": "plan-mode-read-only",
  "not-owned": "not-owned-by-thread",
  ended: "run-ended",
  "changed-since-review": "needs-review",
};

/** One fixed sentence per refusal name; a name this map does not know still answers with its own. */
export function scriptedWorkflowToolRefusal(reason: string): {
  readonly error: string;
  readonly message: string;
} {
  const error = REFUSAL_RENAMES[reason] ?? reason;
  return { error, message: REFUSAL_MESSAGES[error] ?? "The workflows tool refused this call." };
}

function refused(reason: string): PlatformWorkflowsOutcome {
  return { status: "refused", ...scriptedWorkflowToolRefusal(reason) };
}

function ok(result: Readonly<Record<string, unknown>>): PlatformWorkflowsOutcome {
  return { status: "ok", result };
}

// ---------------------------------------------------------------------------
// Paging text

const textEncoder = new TextEncoder();

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** Whether a cut at `index` would split a surrogate pair. */
function splitsPair(text: string, index: number): boolean {
  return (
    index > 0 &&
    index < text.length &&
    isHighSurrogate(text.charCodeAt(index - 1)) &&
    isLowSurrogate(text.charCodeAt(index))
  );
}

/**
 * The page of `text` that starts at `offset` and is the longest one `fits`
 * accepts. Offsets count UTF-16 code units. A page never ends inside a
 * surrogate pair and always holds at least one code point, so paging always
 * advances; a caller whose answer cannot hold even that sees its own size
 * check refuse. An offset outside the text, or inside a pair, is `bad-offset`.
 */
export function pageScriptedWorkflowText(
  text: string,
  offset: number,
  fits: (slice: string) => boolean,
):
  | { readonly status: "page"; readonly slice: string; readonly nextOffset?: number }
  | { readonly status: "bad-offset" } {
  if (!Number.isInteger(offset) || offset < 0 || offset > text.length || splitsPair(text, offset)) {
    return { status: "bad-offset" };
  }
  if (offset === text.length) return { status: "page", slice: "" };
  const wholeRest = text.slice(offset);
  if (fits(wholeRest)) return { status: "page", slice: wholeRest };
  // The smallest page is one code point.
  const first = isHighSurrogate(text.charCodeAt(offset)) ? offset + 2 : offset + 1;
  let low = Math.min(first, text.length);
  let high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const end = splitsPair(text, middle) ? middle - 1 : middle;
    if (end > low && fits(text.slice(offset, end))) low = end;
    else high = middle - 1;
  }
  return {
    status: "page",
    slice: text.slice(offset, low),
    ...(low < text.length ? { nextOffset: low } : {}),
  };
}

function jsonBytes(value: unknown): number {
  return textEncoder.encode(JSON.stringify(value)).byteLength;
}

// ---------------------------------------------------------------------------
// The port

/** What `validate` answers as a finding about the file instead of a refusal. */
const VALIDATION_FINDINGS: ReadonlySet<string> = new Set([
  "no-folder",
  "project-unavailable",
  "folder-link",
  "folder-unreadable",
  "file-missing",
  "file-link",
  "file-too-large",
  "file-unreadable",
  "file-invalid-text",
  "invalid",
  "source-contains-secret",
  "too-large",
]);

/** The file argument as a workflow name: a name, `<name>.ts` or `.octant/workflows/<name>.ts`. */
function workflowNameOf(file: string): string | undefined {
  const bare = file.startsWith(".octant/workflows/")
    ? file.slice(".octant/workflows/".length)
    : file;
  const name = bare.endsWith(".ts") ? bare.slice(0, -".ts".length) : bare;
  return isScriptedWorkflowName(name) ? name : undefined;
}

function withoutDefinitionId(
  run: ScriptedWorkflowRunSummary,
): Omit<ScriptedWorkflowRunSummary, "definitionId"> {
  const { definitionId, ...rest } = run;
  void definitionId;
  return rest;
}

export function createScriptedWorkflowsHostPort(
  source: ScriptedWorkflowToolSource,
  turn: ScriptedWorkflowToolTurn,
): PlatformWorkflowsHostPort {
  const { service } = source;
  const gate = (): PlatformWorkflowsOutcome | undefined => {
    if (turn.hostRun) return refused("host-scope");
    if (!source.switchedOn()) return refused("workflows-off");
    if (!source.platformSupported()) return refused("unsupported-platform");
    return undefined;
  };
  const reader = (): ScriptedWorkflowReader => ({
    kind: "agent",
    caller: turn.caller,
    bounds: SCRIPTED_WORKFLOW_TOOL_BOUNDS,
  });
  /** The ask is the service's, made inside its own check, ask, check-again sequence. */
  const callerFor = (signal: AbortSignal | undefined): ScriptedWorkflowAgentCaller => {
    const confirm = turn.confirm;
    return {
      ...turn.caller,
      ...(confirm === undefined ? {} : { confirm: (summary: string) => confirm(summary, signal) }),
    };
  };
  const tooLarge = (read: {
    readonly item: string;
    readonly bytes: number;
    readonly skip?: string;
  }): PlatformWorkflowsOutcome =>
    ok({
      itemTooLarge: {
        item: read.item,
        bytes: read.bytes,
        ...(read.skip === undefined ? {} : { skip: read.skip }),
      },
    });

  return {
    list: async ({ cursor }) => {
      const refusal = gate();
      if (refusal !== undefined) return refusal;
      const read = await service.definitions(reader(), turn.caller.projectId, cursor);
      if (read.status === "refused") return refused(read.reason);
      if (read.status === "item-too-large") return tooLarge(read);
      if (read.status === "no-folder") return ok({ workflows: [] });
      if (read.status !== "page") return refused(read.status);
      return ok({
        workflows: read.items.map((item) => ({
          name: item.name,
          file: item.file.status,
          ...(item.state === undefined ? {} : { state: item.state }),
          ...(item.enabled === undefined
            ? {}
            : {
                enabled: {
                  revisionId: item.enabled.revisionId,
                  level: item.enabled.level,
                  active: item.enabled.active,
                },
              }),
        })),
        ...(read.next === undefined ? {} : { next: read.next }),
      });
    },

    validate: async ({ file }) => {
      const refusal = gate();
      if (refusal !== undefined) return refusal;
      const name = workflowNameOf(file);
      if (name === undefined) return refused("invalid-input");
      const check = await service.agentValidate(turn.caller, { name });
      if (check.status === "valid") {
        return ok({
          valid: true,
          workflow: name,
          callSites: check.callSites,
          models: check.models,
          declarationBytes: check.declarationBytes,
          input: check.input,
          output: check.output,
        });
      }
      // A file the check could not accept is an answer about the file; a switch,
      // the platform, the runtime or the caller's own scope is a refusal.
      if (!VALIDATION_FINDINGS.has(check.reason)) return refused(check.reason);
      const reason = check.reason;
      return ok({
        valid: false,
        workflow: name,
        reason,
        ...("message" in check && check.message !== undefined ? { message: check.message } : {}),
      });
    },

    start: async ({ workflow, input, key }, signal) => {
      const refusal = gate();
      if (refusal !== undefined) return refusal;
      // The worker reads an absent input as null, so a repeat with and without
      // an explicit null names the same input and the same run.
      const started = await service.agentStart(callerFor(signal), {
        name: workflow,
        input: input === undefined ? null : input,
        key,
      });
      if (started.status === "refused") return refused(started.reason);
      return ok({ runId: started.runId, repeated: started.repeated });
    },

    runs: async ({ cursor }) => {
      const refusal = gate();
      if (refusal !== undefined) return refusal;
      const read = service.runs(reader(), {
        projectId: turn.caller.projectId,
        ...(cursor === undefined ? {} : { cursor }),
      });
      if (read.status === "refused") return refused(read.reason);
      if (read.status === "item-too-large") return tooLarge(read);
      return ok({
        runs: read.items.map((run) => ({
          runId: run.runId,
          workflow: run.workflow,
          revisionId: run.revisionId,
          status: run.status,
          overlay: run.overlay,
          level: run.level,
          origin: run.origin,
          startedAt: run.startedAt,
          steps: run.steps,
          ...(run.pause === undefined ? {} : { pause: { reason: run.pause.reason } }),
          ...(run.outcome === undefined ? {} : { outcome: run.outcome }),
        })),
        ...(read.next === undefined ? {} : { next: read.next }),
      });
    },

    run: async ({ runId, cursor }) => {
      const refusal = gate();
      if (refusal !== undefined) return refusal;
      const read = service.run(reader(), runId, cursor);
      if (read.status === "refused") return refused(read.reason);
      if (read.status === "item-too-large") return tooLarge(read);
      const run = withoutDefinitionId(read.run);
      return ok({
        run,
        steps: read.steps.items,
        ...(read.steps.next === undefined ? {} : { next: read.steps.next }),
        waits: read.waits,
        log: read.log,
        ended: read.run.outcome !== undefined,
      });
    },

    step: async ({ runId, seq, offset }) => {
      const refusal = gate();
      if (refusal !== undefined) return refusal;
      const read = service.stepValue(reader(), runId, seq);
      if (read.status === "refused") return refused(read.reason);
      if (read.status === "no-value") return refused("no-value");
      const start = offset ?? 0;
      const answer = (slice: string, nextOffset: number | undefined) => ({
        runId,
        seq: read.seq,
        name: read.name,
        kind: read.kind,
        text: slice,
        offset: start,
        ...(nextOffset === undefined ? {} : { nextOffset }),
        length: read.text.length,
      });
      const page = pageScriptedWorkflowText(
        read.text,
        start,
        (slice) => jsonBytes(answer(slice, read.text.length)) <= MAX_WORKFLOWS_TOOL_ANSWER_BYTES,
      );
      if (page.status === "bad-offset") return refused("bad-offset");
      return ok(answer(page.slice, page.nextOffset));
    },

    result: async ({ runId, offset }) => {
      const refusal = gate();
      if (refusal !== undefined) return refusal;
      const read = service.runResult(reader(), runId);
      if (read.status === "refused") return refused(read.reason);
      if (read.status === "no-value") return refused("no-value");
      const start = offset ?? 0;
      const answer = (slice: string, nextOffset: number | undefined) => ({
        runId,
        outcome: read.outcome,
        text: slice,
        offset: start,
        ...(nextOffset === undefined ? {} : { nextOffset }),
        length: read.text.length,
      });
      const page = pageScriptedWorkflowText(
        read.text,
        start,
        (slice) => jsonBytes(answer(slice, read.text.length)) <= MAX_WORKFLOWS_TOOL_ANSWER_BYTES,
      );
      if (page.status === "bad-offset") return refused("bad-offset");
      return ok(answer(page.slice, page.nextOffset));
    },

    signal: async ({ runId, waitId, value, signalId }, signal) => {
      const refusal = gate();
      if (refusal !== undefined) return refusal;
      const sent = await service.agentSignal(callerFor(signal), {
        runId,
        waitId,
        signalId,
        value,
      });
      if (sent.status === "refused") return refused(sent.reason);
      return ok({ delivered: true, repeated: sent.repeated });
    },

    cancel: async ({ runId, reason }) => {
      const refusal = gate();
      if (refusal !== undefined) return refusal;
      const cancelled = service.agentCancel(callerFor(undefined), runId, reason);
      if (cancelled.status === "refused") return refused(cancelled.reason);
      return ok({ cancelled: true });
    },
  };
}

// ---------------------------------------------------------------------------
// Composing the tool

/**
 * The folder turn's `octant_workflows`: the platform plugin over this port,
 * wrapped so a read of a run, a step or a result marks the reading thread.
 * Code builds the same plugin inside its platform set instead.
 */
export function createScriptedWorkflowTools(input: {
  readonly source: ScriptedWorkflowToolSource;
  readonly turn: ScriptedWorkflowToolTurn;
  readonly context: PlatformToolTurnContext;
  readonly threadId: string;
  readonly recordExternalContentIngestion: TaintAppManagedToolResultsInput["recordExternalContentIngestion"];
  readonly uuid: () => string;
}): AppManagedToolSet {
  const port: PlatformToolHostPort = {
    turn: input.context,
    workflows: createScriptedWorkflowsHostPort(input.source, input.turn),
  };
  const set = composeBuiltinPlatformToolSet({ plugins: [builtinWorkflowsToolPlugin], port });
  return taintAppManagedToolResults({
    tools: {
      definitions: set.definitions,
      close: async () => {
        await set.close();
      },
      execute: async ({ name, inputJson, signal }) => {
        const outcome = await set.execute({
          name,
          inputJson,
          ...(signal === undefined ? {} : { signal }),
        });
        return { result: outcome.result, isError: outcome.isError === true };
      },
    },
    threadId: input.threadId,
    recordExternalContentIngestion: input.recordExternalContentIngestion,
    uuid: input.uuid,
    resultTaintsThread: platformToolResultTaintsThread,
  });
}

/**
 * A turn the host runs as itself is not offered the tool, and a call that
 * names it anyway is refused as `host-scope` instead of `tool-unavailable`.
 * Any other name goes to the set's own answer.
 */
export function refuseScriptedWorkflowToolInHostScope(
  tools: AppManagedToolSet,
  hostRun: boolean,
): AppManagedToolSet {
  if (!hostRun) return tools;
  return {
    ...tools,
    // A driver can call the set directly, with no enclosing combine reading
    // `refuses`, so the answer is also given here.
    execute: async (call) =>
      call.name === WORKFLOWS_TOOL_NAME &&
      !tools.definitions.some((definition) => definition.name === WORKFLOWS_TOOL_NAME)
        ? { result: scriptedWorkflowToolRefusal("host-scope"), isError: true }
        : tools.execute(call),
    refuses: (name) =>
      name === WORKFLOWS_TOOL_NAME
        ? scriptedWorkflowToolRefusal("host-scope")
        : tools.refuses?.(name),
  };
}

// ---------------------------------------------------------------------------
// Levels

/** A folder thread's access as a workflow level; Plan and no access have none. */
export function scriptedWorkflowLevelOfFolderThreadAccess(
  access: FolderThreadAccess | undefined,
): ScriptedWorkflowLevel | undefined {
  return access === undefined || access === "plan" ? undefined : access;
}

/** A checkout thread's posture as a workflow level; Plan and no posture have none. */
export function scriptedWorkflowLevelOfCodeAccess(
  access:
    | {
        readonly executionPolicy: ProviderExecutionPolicy;
        readonly autoApprove?: boolean | undefined;
      }
    | undefined,
): ScriptedWorkflowLevel | undefined {
  if (access === undefined) return undefined;
  const mode = permissionModeOf(access);
  if (mode === "plan") return undefined;
  return mode === "accept-edits" ? "auto-accept-edits" : mode;
}
