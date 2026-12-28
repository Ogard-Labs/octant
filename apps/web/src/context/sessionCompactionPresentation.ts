import type {
  ContextCompactionCause,
  ContextCompactionExecutor,
  ContextCompactionReceipt,
  ContextCompactionFailureReason,
  ContextCompactionRecord,
  ContextCompactionRefusalReason,
} from "@octant/contracts/context";
import type { ContextCompactionState } from "@octant/contracts/context-rpc";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts/providers";
import { providerLimitWindowLabel } from "@octant/client-runtime";
import { readableModelId } from "../providers/providerModelLabel";
import { driverLabel, isModelEndpointDriverKind } from "../providers/providerSettingsPresentation";
import { compactionStartedByRule } from "./compactionCause";
import { compactTokenCount } from "./contextInspectorModel";

/**
 * The names the window knows for a provider instance and its models. A
 * provider with no known name reads as "the thread's provider"; a model with
 * none is shown by its model id.
 */
export interface CompactionNames {
  readonly provider: (providerInstanceId: ProviderInstanceId) => string | undefined;
  readonly model: (
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ) => string | undefined;
}

export type CompactionOffer =
  | { readonly kind: "hidden" }
  | { readonly kind: "available"; readonly executor: ContextCompactionExecutor }
  | { readonly kind: "disabled"; readonly reason: string }
  | { readonly kind: "not-offered"; readonly note: string };

/**
 * Refusals that come from the runtime itself, or from where it runs. Nothing
 * at this window can change them, so there is no button to wait on, but a
 * thread whose runtime keeps a history no one can compact (an ACP agent) says so: with the button simply gone, a
 * person looking for it could not tell a missing feature from a broken one.
 */
const RUNTIME_REFUSALS: ReadonlyMap<ContextCompactionRefusalReason, string> = new Map([
  [
    "runtime-cannot-compact",
    "This runtime keeps its own history and Octant has no compaction request for it, so this session can't be compacted.",
  ],
  [
    "runtime-version-unsupported",
    "This version of the runtime can't compact; a newer release takes the request.",
  ],
]);

/**
 * Whether the Compact session button shows, and whether it can be pressed.
 * Only the host's answer decides it; a window with no answer offers nothing.
 */
export function compactionOffer(state: ContextCompactionState | undefined): CompactionOffer {
  if (state === undefined) return { kind: "hidden" };
  const { compaction } = state;
  if (compaction.status === "available") {
    return state.executor === undefined
      ? { kind: "hidden" }
      : { kind: "available", executor: state.executor };
  }
  const runtimeNote = RUNTIME_REFUSALS.get(compaction.reason);
  if (runtimeNote !== undefined) return { kind: "not-offered", note: runtimeNote };
  // A paired device is refused outright; the host window is where it is done.
  if (compaction.reason === "remote-client") return { kind: "hidden" };
  return { kind: "disabled", reason: sentence(refusalClause(compaction.reason)) };
}

export function refusalClause(reason: ContextCompactionRefusalReason): string {
  switch (reason) {
    case "nothing-to-compact":
      return "there is nothing earlier to summarize yet";
    case "no-session":
      return "this thread has no session to compact yet";
    case "runtime-version-unsupported":
      return "this version of the runtime can't compact";
    case "runtime-cannot-compact":
      return "this runtime can't compact";
    case "turn-running":
      return "a reply is running";
    case "compaction-running":
      return "this session is already being compacted";
    case "provider-unavailable":
      return "the provider is unavailable";
    case "spend-ceiling-reached":
      return "a spend ceiling has been reached";
    case "mode-disabled":
      return "this thread is unavailable on this computer";
    case "remote-client":
      return "a session is compacted from a window on this computer";
    case "project-unavailable":
      return "the thread or its Project is archived or unavailable";
    case "model-options-unsupported":
      return "the model no longer offers this thread's saved options";
    case "thread-paused":
      return "the thread is paused; resume its harness session first";
    case "host-draining":
      return "this computer is about to update; try again in a few minutes";
  }
}

function failureClause(reason: ContextCompactionFailureReason, executor: string): string {
  switch (reason) {
    case "runtime-failed":
      return `${executor} reported a failure`;
    case "summary-failed":
      return "the summary request failed";
    case "summary-not-smaller":
      return "the summary was not smaller than what it replaces";
    case "context-changed":
      return "the context changed while the summary was written";
    case "timed-out":
      return "it took too long";
    case "subject-unavailable":
      return "the thread or its session was unavailable";
    case "interrupted":
      return "Octant restarted while it ran";
  }
}

/** Who writes the summary, in the words the result line and the confirm use. */
export function executorName(executor: ContextCompactionExecutor, names: CompactionNames): string {
  if (executor.kind === "host") {
    return names.provider(executor.providerInstanceId) ?? "the thread's provider";
  }
  // Octant Harness keeps a Code session on a model endpoint, and it is the one
  // that summarizes, not the endpoint.
  return isModelEndpointDriverKind(executor.driverKind)
    ? "Octant Harness"
    : driverLabel(executor.driverKind);
}

/** Where the confirm says the conversation goes: provider, then model. */
export function executorDestination(
  executor: ContextCompactionExecutor,
  names: CompactionNames,
): string {
  if (executor.modelId === undefined) {
    return names.provider(executor.providerInstanceId) ?? "the thread's provider";
  }
  // The model alone, as the composer names it ("Atlas Large"): with its
  // provider in front it read "Atlas · Atlas Large" beside the composer's
  // "Atlas Large". A model listed by its id, or not named at all, reads as
  // words, not as the id ("atlas-large"); a real display name is kept.
  return readableModelId(
    names.model(executor.providerInstanceId, executor.modelId) ?? String(executor.modelId),
  );
}

/** The line that says how the latest compaction went, or that one is running. */
export function compactionResultLine(
  record: ContextCompactionRecord,
  names: CompactionNames,
): string {
  const byRule = compactionStartedByRule(record);
  if (record.status === "running") {
    return byRule ? "Compacting automatically…" : "Compacting…";
  }
  if (record.status === "failed") {
    const reason = failureClause(record.reason, executorName(record.executor, names));
    const verb = byRule ? "Couldn't compact automatically" : "Couldn't compact";
    // A restart's span includes the time the host was closed, when nothing waited.
    const held =
      record.reason === "interrupted" ? "" : heldClause(record.requestedAt, record.failedAt);
    return record.sessionMayHaveChanged
      ? `${verb}: ${reason}${held}. The session may have changed; the next reply shows what it holds.`
      : `${verb}: ${reason}${held}.`;
  }
  const { receipt } = record;
  return `${completedLine(receipt, names)}${heldClause(receipt.requestedAt, receipt.completedAt)}`;
}

/** " · held 12 s": how long the thread waited, or nothing when the times can't say. */
function heldClause(requestedAt: string | undefined, endedAt: string): string {
  if (requestedAt === undefined) return "";
  const milliseconds = Date.parse(endedAt) - Date.parse(requestedAt);
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return "";
  if (milliseconds < 1000) return ` · held ${(Math.floor(milliseconds / 100) / 10).toFixed(1)} s`;
  const seconds = Math.floor(milliseconds / 1000);
  if (seconds < 60) return ` · held ${String(seconds)} s`;
  if (seconds < 3600) {
    return ` · held ${String(Math.floor(seconds / 60))} min ${String(seconds % 60)} s`;
  }
  return ` · held ${String(Math.floor(seconds / 3600))} h ${String(Math.floor(seconds / 60) % 60)} min`;
}

function completedLine(receipt: ContextCompactionReceipt, names: CompactionNames): string {
  const freed = receipt.tokensFreed;
  if (receipt.cause?.kind === "returned") {
    // "Compacted when you returned · cache expired 2 h ago · 41.2K freed"
    return [
      "Compacted when you returned",
      `cache expired ${minutesAgo(receipt.cause.cacheExpiredMinutes)} ago`,
      ...(freed.kind === "unknown"
        ? []
        : [freed.tokens === 0 ? "nothing freed" : `${compactTokenCount(freed.tokens)} freed`]),
    ].join(" · ");
  }
  if (receipt.cause !== undefined) {
    // A rule the person set: say which rule and how full the window was, so
    // a compaction they did not ask for this time is never a mystery.
    const parts = [
      receipt.background === true ? "Compacted in the background" : "Compacted automatically",
      causeClause(receipt.cause),
      ...(freed.kind === "unknown"
        ? []
        : [freed.tokens === 0 ? "nothing freed" : `${compactTokenCount(freed.tokens)} freed`]),
      `summary by ${executorName(receipt.executor, names)}`,
    ];
    return parts.join(" · ");
  }
  if (receipt.trigger === "automatic") {
    // Nothing revisits a receipt the runtime's own compaction left, so an
    // amount it did not report is left out rather than promised for later.
    const line = `${receipt.background === true ? "Compacted in the background" : "Compacted automatically"} by ${executorName(receipt.executor, names)}`;
    if (freed.kind === "unknown") return line;
    if (freed.tokens === 0) return `${line} · nothing freed`;
    return `${line} · ${compactTokenCount(freed.tokens)} freed`;
  }
  const by = `summary by ${executorName(receipt.executor, names)}`;
  if (freed.kind === "unknown") {
    return freed.reason === "awaiting-next-report"
      ? `Compacted · freed amount shows after the next reply · ${by}`
      : `Compacted · freed amount not reported · ${by}`;
  }
  if (freed.tokens === 0) return `Compacted · nothing freed · ${by}`;
  return `Compacted · ${compactTokenCount(freed.tokens)} freed · ${by}`;
}

export function refusalLine(reason: ContextCompactionRefusalReason): string {
  return `Couldn't compact: ${refusalClause(reason)}.`;
}

/** Why a "Compact first" did not start: the host's refusal, or no answer. */
export function compactFirstFailureLine(
  outcome: ContextCompactionRefusalReason | "unreachable",
): string {
  return outcome === "unreachable"
    ? "Couldn't compact: this computer did not answer."
    : refusalLine(outcome);
}

function sentence(clause: string): string {
  return `${clause.charAt(0).toUpperCase()}${clause.slice(1)}.`;
}

/**
 * Which rule acted and what it measured: "window 91% full", "idle 31 min",
 * "5-hour limit 91%".
 */
function causeClause(cause: ContextCompactionCause): string {
  if (cause.kind === "prompt-cache") {
    return cause.reason === "expiry"
      ? "before estimated cache expiry"
      : "before a later scheduled run";
  }
  if (cause.kind === "window-fill") return `window ${String(cause.filledPercent)}% full`;
  if (cause.kind === "limit-near") {
    return `${providerLimitWindowLabel(cause.window)} ${String(cause.usedPercent)}%`;
  }
  if (cause.kind === "returned")
    return `cache expired ${minutesAgo(cause.cacheExpiredMinutes)} ago`;
  return `idle ${minutesAgo(cause.idleMinutes)}`;
}

/** "31 min", and from two hours "2 h". */
function minutesAgo(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  return hours < 2 ? `${String(minutes)} min` : `${String(hours)} h`;
}

/**
 * What the person is told after the limit rule compacted a thread, so they
 * can move it before the limit stops them; undefined for any other cause.
 */
export function limitNearNotice(
  receipt: ContextCompactionReceipt,
  names: CompactionNames,
): string | undefined {
  const { cause } = receipt;
  if (cause?.kind !== "limit-near") return undefined;
  const limit = providerLimitWindowLabel(cause.window);
  return `${executorName(receipt.executor, names)} is at ${String(cause.usedPercent)}% of its ${limit}. This thread is compacted and ready to move.`;
}
