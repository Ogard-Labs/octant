import { type Questionnaire } from "@octant/contracts";
import { validateQuestionnaireAnswer } from "@octant/domain";
import {
  DEFAULT_WEB_SEARCH_RESULTS,
  decodeUtcTimestamp,
  MAX_NATIVE_HARNESS_SKILL_CHARACTERS,
  MAX_NATIVE_HARNESS_TOOL_DETAIL,
  MAX_PROVIDER_TOOL_RESULT_BYTES,
  NATIVE_HARNESS_TOOL_DEFINITIONS,
  NATIVE_HARNESS_TOOL_NAMES,
  decodeNativeHarnessToolArguments,
  lookupClosedToolCatalogEntry,
  nativeHarnessToolCapabilityId,
  type NativeHarnessAskUserArguments,
  type NativeHarnessBashArguments,
  type NativeHarnessContextRemaining,
  type NativeHarnessDiagnosticsArguments,
  type NativeHarnessEditArguments,
  type NativeHarnessGlobArguments,
  type NativeHarnessGoalArguments,
  type NativeHarnessGoalCheckArguments,
  type NativeHarnessGrepArguments,
  type NativeHarnessJournalLookupArguments,
  type NativeHarnessReadArguments,
  type NativeHarnessReplacement,
  type NativeHarnessSecondOpinionArguments,
  type NativeHarnessSkillArguments,
  type NativeHarnessTodoItem,
  type NativeHarnessTodoWriteArguments,
  type NativeHarnessToolCall,
  type NativeHarnessToolName,
  type NativeHarnessWebFetchArguments,
  type NativeHarnessWebSearchArguments,
  type NativeHarnessWriteArguments,
  type OctantHarnessSettings,
  type ThreadRoute,
  type ProviderExecutionPolicy,
  type ProviderToolDefinition,
  type ProviderToolImage,
  type ShieldWatcherLabel,
  type ToolActionAuthority,
} from "@octant/contracts";
import { defaultOctantHarnessSettings } from "@octant/domain/octant-harness-policy";
import { planRefusesApprovalClass } from "@octant/domain/tool-call-policy";
import { Schema } from "effect";
import { admitNativeHarnessTool } from "./nativeHarnessToolAdmission";
import { runNativeHarnessDiagnostics } from "./nativeHarnessDiagnostics";
import { redactHostSecrets, redactHostSecretsInValue } from "../process/secretRedaction";
import { questionToolResult, type PreparedQuestionFiles } from "./questionFiles";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import type { ToolCallAuthorityService } from "../toolCallAuthorityService";
import type { ToolEgressCallConfirmation } from "./nativeHarnessEgressRules";
import type {
  NativeHarnessEditFilesResult,
  NativeHarnessFileSystemPort,
} from "./nativeHarnessFileSystem";
import type { NativeHarnessJournalLookup } from "./nativeHarnessJournalLookup";
import { nativeHarnessGoalSummary, type NativeHarnessGoalPort } from "./nativeHarnessGoal";
import { executingToolTurnId } from "../toolEffects/toolEffectLedger";

const MAX_TOOL_INPUT_BYTES = 64 * 1024;
/** A criterion's check is often a whole test suite; it gets longer than an ad hoc command. */
const GOAL_CHECK_TIMEOUT_MS = 600_000;
const MAX_FETCH_TEXT_BYTES = 128 * 1024;

function shellExtraRoots(filesystem: { readonly extraRoots?: ReadonlyArray<string> }): {
  readonly extraRoots?: ReadonlyArray<string>;
} {
  return filesystem.extraRoots === undefined || filesystem.extraRoots.length === 0
    ? {}
    : { extraRoots: filesystem.extraRoots };
}

export interface NativeHarnessShellRun {
  readonly status: "ran" | "timed-out" | "cancelled" | "unavailable";
  readonly exitCode?: number;
  readonly output: string;
  readonly truncated: boolean;
  /** Why an `unavailable` command never ran, when Octant refused it on purpose. */
  readonly refusal?: { readonly reason: string; readonly message: string };
  /**
   * `false` on an `unavailable` run whose process never started. Absent, it
   * may have run with an exit status Octant did not read or withheld.
   */
  readonly launched?: false;
}

/**
 * Whether an `unavailable` run's command certainly never started: Octant
 * refused it on purpose, or the shell knows it did not launch. Anything else
 * may have run, and changed things, without an exit status anyone read.
 */
export function shellRunNeverStarted(run: NativeHarnessShellRun): boolean {
  return run.status === "unavailable" && (run.launched === false || run.refusal !== undefined);
}

/**
 * What a run with no exit status says: that it did not run only when that is
 * certain, since a command whose exit status went unread may have run.
 */
export function unreadRunMessage(run: NativeHarnessShellRun, neverStarted: string): string {
  return shellRunNeverStarted(run)
    ? neverStarted
    : "The command may have run, but its exit status could not be read.";
}

/** The answer for a run whose result a wrapper holds back, keeping that it never started. */
export function withheldShellRun(run: NativeHarnessShellRun): NativeHarnessShellRun {
  return shellRunNeverStarted(run)
    ? { status: "unavailable", output: "", truncated: false, launched: false }
    : { status: "unavailable", output: "", truncated: false };
}

export interface NativeHarnessShellPort {
  run(input: {
    /** Final host admission immediately before process spawn. */
    readonly beforeLaunch?: () => boolean;
    readonly command: string;
    readonly cwd: string;
    /** Extra Project folders the command may read and write like `cwd`; it still starts in `cwd`. */
    readonly extraRoots?: ReadonlyArray<string>;
    readonly timeoutMs: number;
    /** The authorized call this command runs for; it names the launch's egress records. */
    readonly callId?: string;
    /**
     * Hosts a person confirmed for this one command on a marked thread. Only
     * a proxied shell reads them, as `call` rules for this launch.
     */
    readonly confirmedHosts?: ToolEgressCallConfirmation;
    /**
     * Variables this one command gets over the shell's own. Never part of the
     * command, so nothing that records or judges a command sees their values.
     */
    readonly environment?: Readonly<Record<string, string>>;
    /**
     * Which end of combined stdout/stderr to keep when output exceeds the
     * process port's capture cap. Defaults to `"first"`; proof checks pass
     * `"newest"` so final failure diagnostics survive long logs.
     */
    readonly outputRetention?: "first" | "newest";
    readonly signal?: AbortSignal;
  }): Promise<NativeHarnessShellRun>;
}

export interface NativeHarnessWebSearchResult {
  readonly title: string;
  readonly url: string;
  readonly snippet: string;
}

export interface NativeHarnessWebFetchResult {
  readonly status: number;
  readonly contentType?: string;
  readonly text: string;
  readonly truncated: boolean;
  readonly finalUrl: string;
}

/** A refusal names its reason, and its message says what the lead can do instead. */
interface NativeHarnessSkillRefusal {
  readonly status: "refused";
  readonly reason: string;
  readonly message: string;
}

/**
 * The skills effective for one thread, read through the same catalog and
 * activation ladder a person's selection goes through. Neither call changes
 * what is installed, trusted, enabled, or active.
 */
export interface NativeHarnessSkillPort {
  readonly list: () => Promise<
    | {
        readonly status: "listed";
        readonly skills: ReadonlyArray<{ readonly name: string; readonly description?: string }>;
      }
    | NativeHarnessSkillRefusal
  >;
  readonly load: (
    name: string,
  ) => Promise<
    | { readonly status: "loaded"; readonly name: string; readonly instructions: string }
    | NativeHarnessSkillRefusal
  >;
}

/**
 * Post-edit language-server errors for files just written by `write`, `edit`,
 * or `editFiles`. Absent, or returning undefined, leaves the edit result with
 * nothing extra.
 */
export type NativeHarnessEditDiagnosticsPort = (input: {
  readonly paths: ReadonlyArray<string>;
  readonly signal?: AbortSignal;
  /**
   * Whether attaching `diagnostics` to this edit's serialized tool result
   * stays within the provider tool-result byte limit.
   */
  readonly fits?: (diagnostics: string) => boolean;
}) => Promise<
  | {
      readonly text: string;
      /** Set when any included diagnostic answer came from a `repo-tooling` server. */
      readonly repositoryTooling?: true;
    }
  | undefined
>;

/**
 * What the harness may reach. Every port is optional: a mode or a host that
 * lacks one simply does not offer the tool, it never fakes it.
 */
export interface NativeHarnessToolPorts {
  readonly filesystem?: NativeHarnessFileSystemPort;
  /** Language-server errors checked after a successful Code file edit or write. */
  readonly editDiagnostics?: NativeHarnessEditDiagnosticsPort;
  /**
   * Whether the session's model takes image input, read at each call. Absent
   * or false, `read` refuses an image rather than hand the model bytes it
   * cannot see.
   */
  readonly readsImages?: () => boolean;
  readonly shell?: NativeHarnessShellPort;
  readonly webSearch?: (input: {
    readonly query: string;
    readonly limit: number;
    readonly signal?: AbortSignal;
    /** The thread and the provider's id for the call, so where it went is journaled with it. */
    readonly threadId?: string;
    readonly toolCallId?: string;
  }) => Promise<ReadonlyArray<NativeHarnessWebSearchResult>>;
  readonly webFetch?: (input: {
    readonly url: string;
    readonly maxBytes: number;
    readonly signal?: AbortSignal;
  }) => Promise<NativeHarnessWebFetchResult | { readonly refused: string }>;
  readonly todo?: {
    readonly replace: (items: ReadonlyArray<NativeHarnessTodoItem>) => Promise<void>;
  };
  readonly contextRemaining?: () => NativeHarnessContextRemaining | undefined;
  /**
   * The lead's own journaled conversation, read back after a context cut.
   * Only a mode whose harness conversation is durable across turns has one.
   */
  readonly journalLookup?: (
    input: NativeHarnessJournalLookupArguments,
  ) => NativeHarnessJournalLookup;
  /**
   * The advisor's answer, nothing when no advisor model answered, or a refusal
   * with the reason the lead sees.
   */
  readonly secondOpinion?: (input: {
    readonly question: string;
    readonly signal?: AbortSignal;
  }) => Promise<string | { readonly refused: string; readonly message?: string } | undefined>;
  /**
   * Asks the person to allow a call the policy would only allow with their
   * say-so, and waits. Absent means such a call is refused outright.
   */
  readonly approvals?: (input: {
    readonly toolName: NativeHarnessToolName;
    readonly summary: string;
    readonly approvalClass: string;
    /**
     * The policy wants a person to confirm this one call: the thread has taken
     * in outside content. A remembered "always" approval does not answer it.
     */
    readonly freshConfirmation: boolean;
    /** The call being approved; a command it runs names its launch by it. */
    readonly callId: string;
    /**
     * The call's decoded arguments and, for a goal check, the command it will
     * run: what an automatic reviewer judges. Never the call's result.
     */
    readonly arguments?: unknown;
    readonly command?: string | undefined;
    readonly signal?: AbortSignal;
  }) => Promise<"approved" | "denied" | "shield-denied" | "cancelled" | "too-many-waiting">;
  /** The thread's goal, when the host can reach it. */
  readonly goal?: NativeHarnessGoalPort;
  /** The skills effective for the thread, when the host can resolve them. */
  readonly skills?: NativeHarnessSkillPort;
  /**
   * Queued notes from the person, handed to the lead inside the next tool
   * result: the oldest that `roomBytes` holds as JSON. The rest stay queued.
   */
  readonly steering?: (roomBytes: number) => ReadonlyArray<string>;
  /** Told when an authorized call has finished, whether or not it ran a command. */
  readonly callEnded?: (callId: string) => void;
  /** Asks the person and waits; resolves with the answer or how the wait ended. */
  readonly askUser?: (input: {
    readonly prompt: string;
    readonly questionnaire?: Questionnaire;
    readonly options: ReadonlyArray<string>;
    readonly signal?: AbortSignal;
  }) => Promise<
    | {
        readonly status: "answered";
        readonly answer: string;
        readonly files?: PreparedQuestionFiles;
      }
    | { readonly status: "cancelled" }
    | { readonly status: "too-many-waiting" }
  >;
}

export type NativeHarnessCommandLimits = Pick<
  OctantHarnessSettings,
  "commandSeconds" | "commandOutputKilobytes"
>;

export interface CreateNativeHarnessToolsOptions {
  readonly threadId: string;
  readonly mode: ThreadRoute;
  /**
   * The access posture the tools are composed for. Under Plan the set leaves
   * out every tool Plan refuses, so the model is never offered one it cannot
   * use; the authority service still refuses a call that arrives anyway.
   */
  readonly executionPolicy?: ProviderExecutionPolicy;
  /**
   * The posture the running turn holds at the moment of a call, when it can
   * be narrower than the thread's stored one (a turn narrowed to Plan). The
   * authority check uses the narrower of the two on every call, so the offered
   * set above is never what keeps a Plan turn read-only.
   */
  readonly resolveTurnExecutionPolicy?: () => ProviderExecutionPolicy | undefined;
  /** The single server choke point every proposal passes before a port runs. */
  readonly authority: Pick<ToolCallAuthorityService, "authorize">;
  /** The authority the thread holds right now; absent means the thread speaks for nothing. */
  readonly resolveAuthority: () => ToolActionAuthority | undefined;
  readonly ports: NativeHarnessToolPorts;
  readonly uuid: () => string;
  /**
   * How long a command runs when the model names no time of its own and how
   * much of its output the model reads, as Settings has them when the command
   * starts. Absent, the defaults.
   */
  readonly commandLimits?: (() => NativeHarnessCommandLimits) | undefined;
  /** Told about every call, refused ones included, so a surface can show the turn's work. */
  readonly observe?: (call: NativeHarnessToolCall) => void;
  readonly clock?: () => string;
}

const MAX_TOOL_SUMMARY_LENGTH = 240;
const isToolName = Schema.is(Schema.Literals(NATIVE_HARNESS_TOOL_NAMES));

/**
 * The native harness tool set: the nine working tools and three harness reads,
 * offered in one fixed order and trimmed to the mode and the ports at hand.
 *
 * Every call is decoded against its argument schema, wrapped as a
 * `ToolActionRequest` under the thread's current authority, and authorized by
 * the server choke point before any port runs. A deny or a prompt comes back
 * to the model as a value with the policy's own reason, never as a throw and
 * never as a silently different action.
 */
export function createNativeHarnessTools(
  options: CreateNativeHarnessToolsOptions,
): AppManagedToolSet {
  const offered = NATIVE_HARNESS_TOOL_DEFINITIONS.filter((definition) =>
    isOffered(definition.name, options),
  );
  const clock = options.clock ?? (() => new Date().toISOString());
  return {
    definitions: offered,
    execute: async ({ name, inputJson, signal, toolCallId }) => {
      const startedAt = Date.now();
      const outcome = await run({ name, inputJson, signal, toolCallId });
      const redactedResult = redactHostSecretsInValue(outcome.result);
      const toolName = NATIVE_HARNESS_TOOL_NAMES.find((candidate) => candidate === name);
      if (options.observe !== undefined && toolName !== undefined) {
        let summary: string = toolName;
        try {
          const parsed: unknown = inputJson.trim().length === 0 ? {} : JSON.parse(inputJson);
          summary = intentFor(toolName, parsed);
        } catch {
          // An unparseable input still counts as a call; the name is its summary.
        }
        const redactedSummary = redactHostSecrets(summary).trim();
        const boundedSummary = (
          redactedSummary.length > MAX_TOOL_SUMMARY_LENGTH
            ? redactedSummary.slice(0, MAX_TOOL_SUMMARY_LENGTH)
            : redactedSummary
        ).trim();
        const detail = detailFor(toolName, inputJson, redactedResult);
        const redactedDetail = detail === undefined ? undefined : redactHostSecrets(detail);
        options.observe({
          ...(redactedDetail === undefined
            ? {}
            : { detail: redactedDetail.slice(0, MAX_NATIVE_HARNESS_TOOL_DETAIL) }),
          name: toolName,
          summary: boundedSummary.length > 0 ? boundedSummary : toolName,
          status:
            outcome.isError === true ? (outcome.refused === true ? "refused" : "failed") : "ok",
          durationMs: Math.max(0, Date.now() - startedAt),
          at: decodeUtcTimestamp(clock()),
        });
      }
      return {
        result: redactedResult,
        ...(outcome.isError === undefined ? {} : { isError: outcome.isError }),
        ...(outcome.images === undefined ? {} : { images: outcome.images }),
        ...(outcome.questionFiles === undefined ? {} : { questionFiles: outcome.questionFiles }),
        ...(outcome.outsideContent === undefined ? {} : { outsideContent: outcome.outsideContent }),
      };
    },
  };

  async function run({
    name,
    inputJson,
    signal,
    toolCallId,
  }: {
    readonly name: string;
    readonly inputJson: string;
    readonly signal?: AbortSignal | undefined;
    readonly toolCallId?: string | undefined;
  }): Promise<{
    readonly result: unknown;
    readonly isError?: boolean;
    readonly refused?: boolean;
    readonly images?: ReadonlyArray<ProviderToolImage>;
    readonly questionFiles?: PreparedQuestionFiles["texts"];
    readonly outsideContent?: { readonly labels: ReadonlyArray<ShieldWatcherLabel> };
  }> {
    if (signal?.aborted) return refused("tool-interrupted");
    if (!isToolName(name) || !offered.some((definition) => definition.name === name)) {
      return refused("tool-unavailable");
    }
    if (Buffer.byteLength(inputJson, "utf8") > MAX_TOOL_INPUT_BYTES) {
      return refused("invalid-tool-input", "The tool input is too large.");
    }
    let raw: unknown;
    try {
      raw = inputJson.trim().length === 0 ? {} : JSON.parse(inputJson);
    } catch {
      return refused("invalid-tool-input", "The tool input is not valid JSON.");
    }
    let args: unknown;
    try {
      args = decodeNativeHarnessToolArguments(name, raw);
    } catch {
      return refused("invalid-tool-input", `The ${name} arguments do not match the tool's schema.`);
    }
    if (name === "diagnostics") {
      try {
        return withNotes(
          await runNativeHarnessDiagnostics(
            args as NativeHarnessDiagnosticsArguments,
            options,
            signal,
          ),
        );
      } catch {
        return { ...refused("tool-execution-failed"), refused: false };
      }
    }
    // The command a person approves is fixed here, before any wait, and is
    // the only one the check may run.
    const approvedCheck =
      name === "goal-check"
        ? criterionCheck(args as NativeHarnessGoalCheckArguments, options.ports.goal)
        : undefined;
    const admission = await admitNativeHarnessTool(options, {
      name,
      args,
      intent:
        name === "goal-check"
          ? `goal-check: ${approvedCheck ?? (args as NativeHarnessGoalCheckArguments).criterionId}`
          : intentFor(name, args),
      approvedCheck,
      ...(signal === undefined ? {} : { signal }),
    });
    if (admission.status === "refused") return admission.outcome;
    const { request } = admission;
    // Read once the call may run, so a command keeps the limits it started with.
    const limits = options.commandLimits?.() ?? defaultOctantHarnessSettings(true);
    let outcome;
    try {
      outcome =
        name === "goal-check"
          ? await checkGoalCriterion(
              (args as NativeHarnessGoalCheckArguments).criterionId,
              approvedCheck,
              options.ports,
              signal,
              String(request.actionId),
              limits,
            )
          : await execute(name, args, options.ports, signal, String(request.actionId), {
              threadId: options.threadId,
              toolCallId,
              limits,
            });
    } catch {
      return { ...refused("tool-execution-failed"), refused: false };
    } finally {
      // A check can stop before its command runs, so whatever its approval
      // left for the command is let go here rather than when a shell starts.
      options.ports.callEnded?.(String(request.actionId));
    }
    return withNotes(outcome);
  }

  function withNotes<
    T extends {
      readonly result: unknown;
      readonly isError?: boolean;
      readonly refused?: boolean;
      readonly images?: ReadonlyArray<ProviderToolImage>;
      readonly questionFiles?: PreparedQuestionFiles["texts"];
      readonly outsideContent?: { readonly labels: ReadonlyArray<ShieldWatcherLabel> };
    },
  >(outcome: T): T {
    const result: unknown = outcome.result;
    // A command's result took its notes before its output was cut.
    if (typeof result !== "object" || result === null || "note_from_person" in result) {
      return outcome;
    }
    const notes = notesFromPerson(
      options.ports,
      MAX_PROVIDER_TOOL_RESULT_BYTES -
        REMARK_ROOM_BYTES -
        Buffer.byteLength(JSON.stringify({ ...result, note_from_person: [] }), "utf8"),
    );
    return notes.note_from_person === undefined
      ? outcome
      : { ...outcome, result: { ...result, ...notes } };
  }
}

/**
 * The person's queued notes as they ride inside a tool result, so they land
 * mid-turn. Only what fits is asked for: a result that grows too large is
 * replaced, and a note in it would be lost with the answer.
 */
function notesFromPerson(
  ports: NativeHarnessToolPorts,
  roomBytes: number,
): { readonly note_from_person?: ReadonlyArray<string> } {
  const notes = ports.steering?.(roomBytes) ?? [];
  return notes.length === 0 ? {} : { note_from_person: notes };
}

function isOffered(
  name: string,
  options: CreateNativeHarnessToolsOptions,
): name is NativeHarnessToolName {
  if (!isToolName(name)) return false;
  const entry = lookupClosedToolCatalogEntry({
    id: nativeHarnessToolCapabilityId(name) as never,
    version: 1,
  });
  if (entry === undefined || !entry.modes.includes(options.mode)) return false;
  if (options.executionPolicy === "plan" && planRefusesApprovalClass(entry.approvalClass)) {
    return false;
  }
  const ports = options.ports;
  switch (name) {
    case "read":
    case "grep":
    case "glob":
    case "edit":
    case "write":
      return ports.filesystem !== undefined;
    case "bash":
      return ports.shell !== undefined && ports.filesystem !== undefined;
    case "web-fetch":
      return ports.webFetch !== undefined;
    case "web-search":
      return ports.webSearch !== undefined;
    case "todo-write":
      return ports.todo !== undefined;
    case "context-remaining":
      return ports.contextRemaining !== undefined;
    case "journal-lookup":
      return ports.journalLookup !== undefined;
    case "second-opinion":
      return ports.secondOpinion !== undefined;
    case "ask-user":
      return ports.askUser !== undefined;
    case "goal":
      return ports.goal !== undefined;
    case "goal-check":
      return (
        ports.goal !== undefined && ports.shell !== undefined && ports.filesystem !== undefined
      );
    case "skill":
      return ports.skills !== undefined;
    case "diagnostics":
      return ports.shell !== undefined && ports.filesystem !== undefined;
  }
}

async function execute(
  name: NativeHarnessToolName,
  args: unknown,
  ports: NativeHarnessToolPorts,
  signal: AbortSignal | undefined,
  callId: string,
  call: {
    readonly threadId: string;
    readonly toolCallId: string | undefined;
    readonly limits: NativeHarnessCommandLimits;
  },
): Promise<{
  readonly result: unknown;
  readonly isError?: boolean;
  readonly images?: ReadonlyArray<ProviderToolImage>;
  readonly questionFiles?: PreparedQuestionFiles["texts"];
  readonly outsideContent?: { readonly labels: ReadonlyArray<ShieldWatcherLabel> };
}> {
  switch (name) {
    case "read": {
      const input = args as NativeHarnessReadArguments;
      const outcome = await ports.filesystem!.read(input);
      if (outcome.kind === "refused") return refused(outcome.reason, outcome.message);
      if (outcome.kind !== "image") return ok(outcome);
      if (ports.readsImages?.() !== true) {
        return refused(
          "image-input-unsupported",
          "This is an image, and the model this thread uses does not take image input. Select a vision-capable model to read it.",
        );
      }
      // The pixels ride beside the result, never in it, so the journal and
      // the activity row hold only what the image is.
      const { data, ...image } = outcome;
      return { ...ok(image), images: [{ mimeType: outcome.mimeType, data }] };
    }
    case "grep": {
      const input = args as NativeHarnessGrepArguments;
      const outcome = await ports.filesystem!.grep(input);
      return outcome.kind === "refused" ? refused(outcome.reason, outcome.message) : ok(outcome);
    }
    case "glob": {
      const input = args as NativeHarnessGlobArguments;
      const outcome = await ports.filesystem!.glob(input);
      return outcome.kind === "refused" ? refused(outcome.reason, outcome.message) : ok(outcome);
    }
    case "edit": {
      const input = args as NativeHarnessEditArguments;
      if (ports.filesystem === undefined) return refused("tool-unavailable");
      if ("edits" in input) {
        const outcome = await ports.filesystem.editFiles(input.edits);
        if (outcome.kind !== "edited") return editedFiles(input.edits, outcome);
        return withEditDiagnostics(
          outcome,
          outcome.files.map((file) => file.path),
          ports.editDiagnostics,
          signal,
        );
      }
      const outcome = await ports.filesystem.edit(input);
      if (outcome.kind === "refused") return refused(outcome.reason, outcome.message);
      return withEditDiagnostics(outcome, [outcome.path], ports.editDiagnostics, signal);
    }
    case "write": {
      const input = args as NativeHarnessWriteArguments;
      if (ports.filesystem === undefined) return refused("tool-unavailable");
      const outcome = await ports.filesystem.write(input);
      if (outcome.kind === "refused") return refused(outcome.reason, outcome.message);
      return withEditDiagnostics(outcome, [outcome.path], ports.editDiagnostics, signal);
    }
    case "bash": {
      const input = args as NativeHarnessBashArguments;
      const run = await ports.shell!.run({
        command: input.command,
        cwd: ports.filesystem!.root,
        ...shellExtraRoots(ports.filesystem ?? {}),
        timeoutMs: input.timeoutMs ?? call.limits.commandSeconds * 1_000,
        callId,
        ...(signal === undefined ? {} : { signal }),
      });
      if (run.status === "unavailable") {
        return run.refusal === undefined
          ? refused("shell-unavailable")
          : refused(run.refusal.reason, run.refusal.message);
      }
      if (run.status === "cancelled") return refused("tool-interrupted");
      const ended = {
        status: run.status,
        ...(run.exitCode === undefined ? {} : { exitCode: run.exitCode }),
      };
      const notes = notesFromPerson(ports, COMMAND_NOTES_BYTES);
      return {
        result: {
          ...ended,
          ...commandOutput(run.output, call.limits, { ...ended, ...notes }),
          ...notes,
        },
        isError: run.status === "timed-out" || (run.exitCode !== undefined && run.exitCode !== 0),
      };
    }
    case "web-fetch": {
      const input = args as NativeHarnessWebFetchArguments;
      const fetched = await ports.webFetch!({
        url: input.url,
        maxBytes: input.maxBytes ?? MAX_FETCH_TEXT_BYTES,
        ...(signal === undefined ? {} : { signal }),
      });
      return "refused" in fetched ? refused("fetch-refused", fetched.refused) : ok(fetched);
    }
    case "web-search": {
      const input = args as NativeHarnessWebSearchArguments;
      const results = await ports.webSearch!({
        query: input.query,
        limit: input.limit ?? DEFAULT_WEB_SEARCH_RESULTS,
        ...(signal === undefined ? {} : { signal }),
        threadId: call.threadId,
        ...(call.toolCallId === undefined ? {} : { toolCallId: call.toolCallId }),
      });
      return ok({ query: input.query, results });
    }
    case "todo-write": {
      const input = args as NativeHarnessTodoWriteArguments;
      await ports.todo!.replace(input.items);
      return ok({ status: "recorded", items: input.items.length });
    }
    case "context-remaining": {
      const remaining = ports.contextRemaining!();
      return remaining === undefined ? refused("context-unavailable") : ok(remaining);
    }
    case "journal-lookup": {
      const lookup = ports.journalLookup;
      if (lookup === undefined) return refused("tool-unavailable");
      const looked = lookup(args as NativeHarnessJournalLookupArguments);
      if (looked.status === "refused") return refused(looked.reason, looked.message);
      return ok({
        messages: looked.messages,
        total: looked.total,
        ...(looked.next === undefined ? {} : { next: looked.next }),
      });
    }
    case "second-opinion": {
      const input = args as NativeHarnessSecondOpinionArguments;
      const answer = await ports.secondOpinion!({
        question: input.question,
        ...(signal === undefined ? {} : { signal }),
      });
      if (answer === undefined) return refused("advisor-unavailable");
      return typeof answer === "string" ? ok({ answer }) : refused(answer.refused, answer.message);
    }
    case "ask-user": {
      const input = args as NativeHarnessAskUserArguments;
      const outcome = await ports.askUser!({
        prompt: input.prompt,
        ...(input.questionnaire === undefined ? {} : { questionnaire: input.questionnaire }),
        options: input.questionnaire === undefined ? (input.options ?? []) : [],
        ...(signal === undefined ? {} : { signal }),
      });
      if (outcome.status === "answered") {
        if (input.questionnaire === undefined) return ok({ answer: outcome.answer });
        const validated = validateQuestionnaireAnswer(input.questionnaire, outcome.answer);
        if (validated.status !== "valid")
          return refused("question-invalid-answer", validated.message);
        return { ...questionToolResult(validated.response, outcome.files), isError: false };
      }
      if (outcome.status === "too-many-waiting") {
        return refused(
          "question-too-many-waiting",
          "Too many questions are already waiting for a person, so this one was not asked. Continue with your best judgment and say what you assumed.",
        );
      }
      return refused("question-cancelled", "The turn was cancelled while waiting for an answer.");
    }
    case "goal": {
      const input = args as NativeHarnessGoalArguments;
      const port = ports.goal;
      if (port === undefined) return refused("tool-unavailable");
      if (input.operation === "read") {
        const goal = port.read();
        return goal === undefined
          ? refused(
              "no-goal",
              "This thread has no goal. Ask the person to set one if the work needs it.",
            )
          : ok(nativeHarnessGoalSummary(goal));
      }
      const changed = await port.setCriteria(input.criteria);
      return changed.status === "recorded"
        ? ok(nativeHarnessGoalSummary(changed.goal))
        : refused(changed.reason, changed.message);
    }
    case "goal-check":
      // Runs through `checkGoalCriterion` with the command fixed before
      // approval; reaching here would mean a check with nothing approved.
      return refused("tool-unavailable");
    case "skill": {
      const input = args as NativeHarnessSkillArguments;
      const port = ports.skills;
      if (port === undefined) return refused("tool-unavailable");
      if (input.operation === "list") {
        const listed = await port.list();
        return listed.status === "listed"
          ? ok({ skills: listed.skills })
          : refused(listed.reason, listed.message);
      }
      const loaded = await port.load(input.name);
      if (loaded.status === "refused") return refused(loaded.reason, loaded.message);
      return pagedSkillInstructions(loaded.name, loaded.instructions, input.offset ?? 0);
    }
    case "diagnostics":
      // Runs through `runNativeHarnessDiagnostics`, which authorizes each
      // command as a `bash` call; reaching here would skip that.
      return refused("tool-unavailable");
  }
}

/**
 * Attaches language-server diagnostics to a succeeded edit or write when a
 * server answered in time, bounded so the full serialized tool result never
 * exceeds the 64 KiB provider tool-result limit. A missing, refused, or
 * timed-out check adds nothing.
 */
async function withEditDiagnostics<T extends object>(
  outcome: T,
  paths: ReadonlyArray<string>,
  editDiagnostics: NativeHarnessEditDiagnosticsPort | undefined,
  signal: AbortSignal | undefined,
): Promise<{
  readonly result: T & { readonly diagnostics?: string };
  readonly isError: false;
  readonly outsideContent?: { readonly labels: ReadonlyArray<ShieldWatcherLabel> };
}> {
  if (editDiagnostics === undefined || paths.length === 0) {
    return { result: outcome, isError: false };
  }
  const fits = (diagnostics: string): boolean => {
    try {
      const serialized = JSON.stringify({ ...outcome, diagnostics });
      return (
        serialized !== undefined &&
        Buffer.byteLength(serialized, "utf8") <= MAX_PROVIDER_TOOL_RESULT_BYTES
      );
    } catch {
      return false;
    }
  };
  let checked: Awaited<ReturnType<NativeHarnessEditDiagnosticsPort>>;
  try {
    checked = await editDiagnostics({
      paths,
      fits,
      ...(signal === undefined ? {} : { signal }),
    });
  } catch {
    return { result: outcome, isError: false };
  }
  if (checked === undefined || checked.text.length === 0) {
    return { result: outcome, isError: false };
  }
  const bounded = fits(checked.text)
    ? { text: checked.text, retainedContent: true }
    : boundEditDiagnosticText(checked.text, fits);
  if (bounded === undefined) {
    return { result: outcome, isError: false };
  }
  return {
    result: { ...outcome, diagnostics: bounded.text },
    isError: false,
    ...(checked.repositoryTooling === true && bounded.retainedContent
      ? { outsideContent: { labels: [] } }
      : {}),
  };
}

/**
 * Defense-in-depth bound for a diagnostics port that did not consult `fits`:
 * retains as many leading lines as fit beside an explicit omission notice, or
 * drops diagnostics when even the notice would exceed the tool-result limit.
 */
function boundEditDiagnosticText(
  text: string,
  fits: (diagnostics: string) => boolean,
): { readonly text: string; readonly retainedContent: boolean } | undefined {
  const lines = text.split("\n");
  const kept: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined) continue;
    const next = [...kept, line];
    const omitted = lines.length - next.length;
    const candidate =
      omitted === 0
        ? next.join("\n")
        : [
            ...next,
            `Diagnostics omitted for ${omitted} more ${omitted === 1 ? "line" : "lines"} to keep the edit result within its size limit.`,
          ].join("\n");
    if (!fits(candidate)) break;
    kept.push(line);
  }
  if (kept.length > 0) {
    const omitted = lines.length - kept.length;
    const finalText =
      omitted === 0
        ? kept.join("\n")
        : [
            ...kept,
            `Diagnostics omitted for ${omitted} more ${omitted === 1 ? "line" : "lines"} to keep the edit result within its size limit.`,
          ].join("\n");
    return { text: finalText, retainedContent: true };
  }
  const notice = `Diagnostics omitted (${lines.length} ${lines.length === 1 ? "line" : "lines"}) to keep the edit result within its size limit.`;
  return fits(notice) ? { text: notice, retainedContent: false } : undefined;
}

/** Says which replacement stopped the call and that nothing changed, so the model can fix that one and retry. */
function editedFiles(
  edits: ReadonlyArray<NativeHarnessReplacement>,
  outcome: NativeHarnessEditFilesResult,
): { readonly result: unknown; readonly isError: boolean; readonly refused?: boolean } {
  if (outcome.kind === "edited") return ok(outcome);
  if (outcome.kind === "refused") {
    const path = edits[outcome.edit]?.path ?? "";
    return {
      result: {
        error: outcome.reason,
        edit: outcome.edit,
        message: `edits[${outcome.edit}] (${path}) was refused: ${outcome.message ?? outcome.reason}. No file was changed.`,
      },
      isError: true,
      refused: true,
    };
  }
  return {
    result: {
      error: "write-failed",
      path: outcome.path,
      ...(outcome.unrestored.length === 0 ? {} : { unrestored: outcome.unrestored }),
      message:
        outcome.unrestored.length === 0
          ? `Writing ${outcome.path} failed after every replacement was checked. The files this call had written were put back as you read them, so no file was changed.`
          : `Writing ${outcome.path} failed after every replacement was checked, and ${outcome.unrestored.join(", ")} could not be put back as you read them. Read those files again before editing them.`,
    },
    isError: true,
  };
}

/**
 * One page of a skill's instructions. A cut is never silent: the result says
 * how many characters were left out and the offset that continues.
 */
function pagedSkillInstructions(
  name: string,
  instructions: string,
  offset: number,
): { readonly result: unknown; readonly isError?: boolean } {
  if (offset > 0 && offset >= instructions.length) {
    return refused(
      "offset-out-of-range",
      `${name} has ${instructions.length} characters; offset must be below that.`,
    );
  }
  const end = offset + MAX_NATIVE_HARNESS_SKILL_CHARACTERS;
  const page = instructions.slice(offset, end);
  if (end >= instructions.length) {
    return ok({ name, instructions: page, truncated: false });
  }
  const omittedCharacters = instructions.length - end;
  return ok({
    name,
    instructions: page,
    truncated: true,
    omittedCharacters,
    nextOffset: end,
    note: `Cut after ${MAX_NATIVE_HARNESS_SKILL_CHARACTERS} characters; ${omittedCharacters} more remain. Load ${name} again with offset ${end} to read on.`,
  });
}

/**
 * Runs a criterion's own check in the checkout and records what it showed.
 * Met means the command ran and exited zero; anything else is recorded as
 * unmet with the reason, so a failed check is visible evidence too.
 */
async function checkGoalCriterion(
  criterionId: string,
  approvedCheck: string | undefined,
  ports: NativeHarnessToolPorts,
  signal: AbortSignal | undefined,
  callId: string,
  limits: NativeHarnessCommandLimits,
): Promise<{ readonly result: unknown; readonly isError?: boolean }> {
  const { goal: port, shell, filesystem } = ports;
  if (port === undefined || shell === undefined || filesystem === undefined) {
    return refused("tool-unavailable");
  }
  const goal = port.read();
  if (goal === undefined) return refused("no-goal", "This thread has no goal.");
  if (goal.status === "complete") return refused("goal-complete", "The goal is already complete.");
  const criterion = (goal.criteria ?? []).find((candidate) => candidate.id === criterionId);
  if (criterion === undefined) {
    return refused("criterion-not-found", `The goal has no criterion ${criterionId}.`);
  }
  if (criterion.check === undefined) {
    return refused(
      "needs-person",
      `${criterionId} has no check command, so a person confirms it. Ask them with ask-user if it matters now.`,
    );
  }
  if (criterion.check !== approvedCheck) {
    return refused(
      "criterion-changed",
      `${criterionId}'s check changed while it waited for approval; nothing ran. Read the goal and check it again.`,
    );
  }
  const fileChangeSequence = port.codeFileChangeSequence();
  const turnId = fileChangeSequence === undefined ? undefined : executingToolTurnId();
  const run = await shell.run({
    command: criterion.check,
    cwd: filesystem.root,
    ...shellExtraRoots(filesystem),
    timeoutMs: GOAL_CHECK_TIMEOUT_MS,
    callId,
    ...(signal === undefined ? {} : { signal }),
  });
  if (run.status === "unavailable") {
    return run.refusal === undefined
      ? refused("shell-unavailable")
      : refused(run.refusal.reason, run.refusal.message);
  }
  if (run.status === "cancelled") return refused("tool-interrupted");
  const met = run.status === "ran" && run.exitCode === 0;
  const changed = await port.recordCheck({
    criterionId,
    checked: { goalId: goal.id, text: criterion.text, check: criterion.check, fileChangeSequence },
    outcome: met ? "met" : "unmet",
    evidence: {
      kind: "test",
      ...(turnId === undefined ? {} : { turnId }),
      referenceId: `goal-check:${criterionId}:${callId}`,
      summary: (run.status === "timed-out"
        ? `${criterion.check} timed out`
        : `${criterion.check} exited ${run.exitCode ?? "without a code"}`
      ).slice(0, 512),
      observedAt: decodeUtcTimestamp(new Date().toISOString()),
    },
  });
  if (changed.status !== "recorded") return refused(changed.reason, changed.message);
  const checked = {
    criterionId,
    outcome: met ? "met" : "unmet",
    ...(run.exitCode === undefined ? {} : { exitCode: run.exitCode }),
  };
  const after = {
    goal: nativeHarnessGoalSummary(changed.goal),
    ...notesFromPerson(ports, COMMAND_NOTES_BYTES),
  };
  return ok({
    ...checked,
    ...commandOutput(run.output, limits, { ...checked, ...after }),
    ...after,
  });
}

function criterionCheck(
  args: NativeHarnessGoalCheckArguments,
  goal: NativeHarnessGoalPort | undefined,
): string | undefined {
  return goal?.read()?.criteria?.find((criterion) => criterion.id === args.criterionId)?.check;
}

/**
 * What a surface can show under a call: an edit as a unified diff of the
 * replaced text, a write as its first lines, a command as the tail of its
 * output. Bounded, and never the whole file.
 */
function detailFor(
  name: NativeHarnessToolName,
  inputJson: string,
  result: unknown,
): string | undefined {
  let args: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(inputJson);
    args = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    args = {};
  }
  const bound = (text: string) =>
    text.length > MAX_NATIVE_HARNESS_TOOL_DETAIL
      ? `${text.slice(0, MAX_NATIVE_HARNESS_TOOL_DETAIL - 2)}…`
      : text;
  if (name === "edit") {
    const replacements = Array.isArray(args.edits)
      ? (args.edits as ReadonlyArray<unknown>)
      : [args];
    const hunks = replacements.flatMap((replacement) => {
      if (typeof replacement !== "object" || replacement === null) return [];
      const edit = replacement as Record<string, unknown>;
      if (typeof edit.oldText !== "string" || typeof edit.newText !== "string") return [];
      const path = typeof edit.path === "string" ? edit.path : "file";
      const removed = edit.oldText.split("\n").map((line) => `-${line}`);
      const added = edit.newText.split("\n").map((line) => `+${line}`);
      return [
        `--- a/${path}`,
        `+++ b/${path}`,
        `@@ -1,${removed.length} +1,${added.length} @@`,
        ...removed,
        ...added,
      ];
    });
    if (hunks.length > 0) return bound(hunks.join("\n"));
  }
  if (name === "write" && typeof args.content === "string") {
    const path = typeof args.path === "string" ? args.path : "file";
    const lines = args.content.split("\n");
    const added = lines.slice(0, 40).map((line) => `+${line}`);
    return bound(
      [
        `--- /dev/null`,
        `+++ b/${path}`,
        `@@ -0,0 +1,${lines.length} @@`,
        ...added,
        ...(lines.length > 40 ? [`… ${lines.length - 40} more lines`] : []),
      ].join("\n"),
    );
  }
  if (typeof result === "object" && result !== null) {
    const record = result as Record<string, unknown>;
    const text =
      typeof record.output === "string"
        ? record.output
        : typeof record.message === "string"
          ? record.message
          : typeof record.error === "string"
            ? record.error
            : undefined;
    if (text === undefined || text.trim().length === 0) return undefined;
    const tail = text.length > 2_000 ? `…${text.slice(-2_000)}` : text;
    return bound(tail);
  }
  return undefined;
}

function intentFor(name: NativeHarnessToolName, args: unknown): string {
  const record = (args ?? {}) as Record<string, unknown>;
  if (name === "skill") {
    return typeof record.name === "string" ? `skill: ${record.name}` : name;
  }
  // Every file a call changes is named, so one approval shows them all.
  const editedPaths = Array.isArray(record.edits)
    ? [
        ...new Set(
          record.edits.flatMap((edit: unknown) =>
            typeof edit === "object" && edit !== null && "path" in edit
              ? typeof edit.path === "string"
                ? [edit.path]
                : []
              : [],
          ),
        ),
      ]
    : [];
  const detail =
    editedPaths.length > 0
      ? editedPaths.join(", ")
      : typeof record.path === "string"
        ? record.path
        : typeof record.command === "string"
          ? record.command
          : typeof record.url === "string"
            ? record.url
            : typeof record.query === "string"
              ? record.query
              : typeof record.pattern === "string"
                ? record.pattern
                : "";
  const label = editedPaths.length > 1 ? `${name} (${editedPaths.length} files)` : name;
  return detail.length === 0 ? name : `${label}: ${detail}`;
}

/** What a result leaves free for Octant's remark that the same call keeps coming back. */
const REMARK_ROOM_BYTES = 1_024;

/**
 * The most the person's notes take of a command's result, whose output is cut
 * to leave them room. One note of any length fits, in any script.
 */
const COMMAND_NOTES_BYTES = 25 * 1_024;

/**
 * The end of a command's output, which usually carries the answer: as much as
 * the person lets the model read, and no more than the result can carry beside
 * the `rest` of it. A quote or a line break takes twice its size there, and a
 * result that is too large is replaced, its end first.
 */
function commandOutput(
  output: string,
  limits: NativeHarnessCommandLimits,
  rest: object,
): {
  readonly output: string;
  readonly bounds: {
    readonly truncated: boolean;
    readonly returnedBytes: number;
    readonly omittedBytes?: number;
    readonly nextOffset?: number;
  };
} {
  const bytes = Buffer.from(output, "utf8");
  // Never from the middle of a character.
  const startOfCharacter = (offset: number) => {
    let start = offset;
    while (start < bytes.length && ((bytes[start] ?? 0) & 0xc0) === 0x80) start += 1;
    return start;
  };
  const fits = (start: number) =>
    Buffer.byteLength(
      JSON.stringify({ ...rest, output: bytes.subarray(startOfCharacter(start)).toString("utf8") }),
      "utf8",
    ) <=
    MAX_PROVIDER_TOOL_RESULT_BYTES - REMARK_ROOM_BYTES;
  let from = Math.max(0, bytes.length - limits.commandOutputKilobytes * 1_024);
  if (!fits(from)) {
    let fitting = bytes.length;
    while (from < fitting) {
      const middle = Math.floor((from + fitting) / 2);
      if (fits(middle)) fitting = middle;
      else from = middle + 1;
    }
  }
  const start = startOfCharacter(from);
  return {
    output: start === 0 ? output : bytes.subarray(start).toString("utf8"),
    bounds:
      start === 0
        ? { truncated: false, returnedBytes: bytes.length }
        : {
            truncated: true,
            returnedBytes: bytes.length - start,
            omittedBytes: start,
            nextOffset: start,
          },
  };
}

function ok(result: unknown) {
  return { result, isError: false } as const;
}

function refused(error: string, message?: string) {
  return {
    result: { error, ...(message === undefined ? {} : { message }) },
    isError: true,
    refused: true,
  } as const;
}

export function nativeHarnessToolDefinitionsFor(
  mode: ThreadRoute,
  ports: NativeHarnessToolPorts,
): ReadonlyArray<ProviderToolDefinition> {
  return NATIVE_HARNESS_TOOL_DEFINITIONS.filter((definition) =>
    isOffered(definition.name, {
      mode,
      ports,
      threadId: "",
      authority: { authorize: () => ({ kind: "deny" }) as never },
      resolveAuthority: () => undefined,
      uuid: () => "",
    }),
  );
}
