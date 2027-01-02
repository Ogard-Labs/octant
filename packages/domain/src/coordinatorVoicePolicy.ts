import { briefSpokenReply } from "./readAloudPolicy";
import { redactSecretsAndPrivateKeys } from "./secretShapedTextPolicy";
import { evaluateCallUtterance, type CallUtteranceDeduplicator } from "./voiceCallPolicy";

export type CoordinatorVoiceItemStatus =
  | "needs-approval"
  | "needs-question"
  | "failed"
  | "completed"
  | "running"
  | "done";

export interface CoordinatorVoiceEvidenceItem {
  readonly workerId: string;
  readonly workerTitle: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly mode: "checkout" | "folder";
  /** True only when the worker is actually linked/granted to this coordinator. */
  readonly linked: boolean;
  /** False once a grant has been revoked or narrowed away from this worker. */
  readonly grantActive: boolean;
  /** False for hidden or caller-restricted items; never surfaced in spoken briefings. */
  readonly visibleToCaller: boolean;
  readonly hostReachable: boolean;
  readonly status: CoordinatorVoiceItemStatus;
  readonly summary: string;
  readonly updatedAtMs: number;
  readonly stale?: boolean | undefined;
  /** Stable evidence key so reconnects or multi-view refreshes suppress duplicate speech. */
  readonly evidenceKey: string;
}

export interface CoordinatorVoiceBriefingSource {
  readonly workerId: string;
  readonly workerTitle: string;
  readonly disambiguatedLabel: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly mode: "checkout" | "folder";
  readonly status: CoordinatorVoiceItemStatus;
  readonly summary: string;
  readonly freshnessLabel: string;
  readonly evidenceKey: string;
  readonly needsCardAction: boolean;
  readonly hostReachable: boolean;
  readonly stale: boolean;
}

export interface CoordinatorProjectBriefingGroup {
  readonly projectId: string;
  readonly projectName: string;
  readonly pendingDecisions: number;
  readonly failures: number;
  readonly completed: number;
  readonly running: number;
  readonly staleOrDisconnected: number;
  readonly sources: ReadonlyArray<CoordinatorVoiceBriefingSource>;
}

export interface CoordinatorSpokenBriefing {
  readonly spokenText: string;
  readonly hasNewAnnouncements: boolean;
  readonly newlyAnnouncedKeys: ReadonlyArray<string>;
  readonly groups: ReadonlyArray<CoordinatorProjectBriefingGroup>;
  readonly sources: ReadonlyArray<CoordinatorVoiceBriefingSource>;
  readonly totals: {
    readonly pendingDecisions: number;
    readonly failures: number;
    readonly completed: number;
    readonly running: number;
    readonly staleOrDisconnected: number;
  };
  /** Sampling a briefing never marks items as read. */
  readonly marksRead: false;
}

export interface CoordinatorFollowUpTargetSnapshot {
  readonly workerId: string;
  readonly projectId: string;
  readonly grantActive: boolean;
}

export type CoordinatorVoiceFollowUpDecision =
  | {
      readonly status: "dispatch";
      readonly target: {
        readonly workerId: string;
        readonly workerTitle: string;
        readonly disambiguatedLabel: string;
        readonly projectId: string;
        readonly projectName: string;
        readonly mode: "checkout" | "folder";
      };
      readonly normalizedInstruction: string;
      readonly utteranceId: string;
      readonly requiresConfirmation: boolean;
      readonly sideEffects: "ready";
    }
  | {
      readonly status: "needs-clarification";
      readonly candidates: ReadonlyArray<{
        readonly workerId: string;
        readonly workerTitle: string;
        readonly disambiguatedLabel: string;
        readonly projectId: string;
        readonly projectName: string;
      }>;
      readonly message: string;
      readonly sideEffects: "none";
    }
  | {
      readonly status: "duplicate";
      readonly receiptId: string;
      readonly message: string;
      readonly sideEffects: "none";
    }
  | {
      readonly status: "refused";
      readonly reason:
        | "empty-instruction"
        | "out-of-scope"
        | "target-changed"
        | "thread-done"
        | "approval-card-required"
        | "unknown-receipt"
        | "worker-not-ready";
      readonly message: string;
      readonly sideEffects: "none";
    };

const STATUS_PRIORITY: Readonly<Record<CoordinatorVoiceItemStatus, number>> = {
  "needs-approval": 0,
  "needs-question": 1,
  failed: 2,
  completed: 3,
  running: 4,
  done: 5,
};

function shortWorkerTag(workerId: string): string {
  const clean = workerId.trim();
  return clean.length <= 8 ? clean : clean.slice(-6);
}

function formatFreshness(
  updatedAtMs: number,
  nowMs: number,
  stale: boolean,
  reachable: boolean,
): string {
  if (!reachable) return "host disconnected";
  const ageMs = Math.max(0, nowMs - updatedAtMs);
  const mins = Math.floor(ageMs / 60_000);
  const base =
    mins < 1
      ? "just now"
      : mins < 60
        ? `${String(mins)}m ago`
        : `${String(Math.floor(mins / 60))}h ago`;
  return stale ? `${base} (stale)` : base;
}

function authorizedVisibleItems(
  items: ReadonlyArray<CoordinatorVoiceEvidenceItem>,
): ReadonlyArray<CoordinatorVoiceEvidenceItem> {
  return items.filter((item) => item.linked && item.grantActive && item.visibleToCaller);
}

function disambiguatedLabels(
  items: ReadonlyArray<CoordinatorVoiceEvidenceItem>,
): ReadonlyMap<string, string> {
  const titleCounts = new Map<string, number>();
  for (const item of items) {
    const key = item.workerTitle.trim().toLowerCase();
    titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1);
  }
  const labels = new Map<string, string>();
  for (const item of items) {
    const key = item.workerTitle.trim().toLowerCase();
    if ((titleCounts.get(key) ?? 0) > 1) {
      labels.set(
        item.workerId,
        `${item.workerTitle} (${item.projectName} · ${shortWorkerTag(item.workerId)})`,
      );
    } else {
      labels.set(item.workerId, item.workerTitle);
    }
  }
  return labels;
}

/**
 * Builds a concise, evidence-backed spoken briefing strictly from linked,
 * active-grant, caller-visible workers. Suppresses repeated announcements for
 * already-announced evidence keys, disambiguates duplicate worker names,
 * reports stale or disconnected hosts honestly, and never marks items read.
 */
export function buildCoordinatorSpokenBriefing(input: {
  readonly items: ReadonlyArray<CoordinatorVoiceEvidenceItem>;
  readonly announcedKeys?: ReadonlySet<string> | undefined;
  readonly nowMs?: number | undefined;
  readonly includeAlreadyAnnounced?: boolean | undefined;
}): CoordinatorSpokenBriefing {
  const nowMs = input.nowMs ?? Date.now();
  const visible = authorizedVisibleItems(input.items);
  const labels = disambiguatedLabels(visible);
  const announced = input.announcedKeys ?? new Set<string>();

  const sorted = [...visible].sort((left, right) => {
    const projectCmp = left.projectName.localeCompare(right.projectName);
    if (projectCmp !== 0) return projectCmp;
    const statusCmp = STATUS_PRIORITY[left.status] - STATUS_PRIORITY[right.status];
    if (statusCmp !== 0) return statusCmp;
    return right.updatedAtMs - left.updatedAtMs || left.workerId.localeCompare(right.workerId);
  });

  const groupMap = new Map<
    string,
    {
      readonly projectId: string;
      readonly projectName: string;
      pendingDecisions: number;
      failures: number;
      completed: number;
      running: number;
      staleOrDisconnected: number;
      sources: CoordinatorVoiceBriefingSource[];
    }
  >();

  const allSources: CoordinatorVoiceBriefingSource[] = [];
  const newlyAnnouncedKeys: string[] = [];
  const totals = {
    pendingDecisions: 0,
    failures: 0,
    completed: 0,
    running: 0,
    staleOrDisconnected: 0,
  };

  for (const item of sorted) {
    const stale = item.stale === true;
    const needsCardAction = item.status === "needs-approval" || item.status === "needs-question";
    const source: CoordinatorVoiceBriefingSource = {
      workerId: item.workerId,
      workerTitle: item.workerTitle,
      disambiguatedLabel: labels.get(item.workerId) ?? item.workerTitle,
      projectId: item.projectId,
      projectName: item.projectName,
      mode: item.mode,
      status: item.status,
      summary: redactSecretsAndPrivateKeys(
        briefSpokenReply(item.summary, { maxCharacters: 160, maxSentences: 2 }),
      ),
      freshnessLabel: formatFreshness(item.updatedAtMs, nowMs, stale, item.hostReachable),
      evidenceKey: item.evidenceKey,
      needsCardAction,
      hostReachable: item.hostReachable,
      stale,
    };
    allSources.push(source);

    let group = groupMap.get(item.projectId);
    if (group === undefined) {
      group = {
        projectId: item.projectId,
        projectName: item.projectName,
        pendingDecisions: 0,
        failures: 0,
        completed: 0,
        running: 0,
        staleOrDisconnected: 0,
        sources: [],
      };
      groupMap.set(item.projectId, group);
    }
    group.sources.push(source);

    if (needsCardAction) {
      group.pendingDecisions += 1;
      totals.pendingDecisions += 1;
    } else if (item.status === "failed") {
      group.failures += 1;
      totals.failures += 1;
    } else if (item.status === "completed") {
      group.completed += 1;
      totals.completed += 1;
    } else if (item.status === "running") {
      group.running += 1;
      totals.running += 1;
    }
    if (stale || !item.hostReachable) {
      group.staleOrDisconnected += 1;
      totals.staleOrDisconnected += 1;
    }

    if (!announced.has(item.evidenceKey)) {
      newlyAnnouncedKeys.push(item.evidenceKey);
    }
  }

  const groups: ReadonlyArray<CoordinatorProjectBriefingGroup> = [...groupMap.values()];
  const newSources =
    input.includeAlreadyAnnounced === true
      ? allSources
      : allSources.filter((source) => !announced.has(source.evidenceKey));

  if (allSources.length === 0) {
    return {
      spokenText: "No linked workers in your permitted scope have updates right now.",
      hasNewAnnouncements: false,
      newlyAnnouncedKeys: [],
      groups: [],
      sources: [],
      totals,
      marksRead: false,
    };
  }

  if (newSources.length === 0) {
    return {
      spokenText: "",
      hasNewAnnouncements: false,
      newlyAnnouncedKeys: [],
      groups,
      sources: allSources,
      totals,
      marksRead: false,
    };
  }

  const parts: string[] = [];
  const countBits: string[] = [];
  if (totals.pendingDecisions > 0) {
    countBits.push(
      `${String(totals.pendingDecisions)} ${totals.pendingDecisions === 1 ? "decision" : "decisions"} waiting on screen`,
    );
  }
  if (totals.failures > 0) {
    countBits.push(`${String(totals.failures)} ${totals.failures === 1 ? "failure" : "failures"}`);
  }
  if (totals.completed > 0) {
    countBits.push(`${String(totals.completed)} finished`);
  }
  if (totals.running > 0) {
    countBits.push(`${String(totals.running)} still running`);
  }
  if (countBits.length > 0) {
    parts.push(
      `Across ${String(groups.length)} ${groups.length === 1 ? "Project" : "Projects"}: ${countBits.join(", ")}.`,
    );
  }

  const topAction = newSources[0];
  if (topAction !== undefined) {
    if (topAction.needsCardAction) {
      parts.push(
        `Next up: ${topAction.disambiguatedLabel} in ${topAction.projectName} is waiting for your on-screen decision (${topAction.freshnessLabel}).`,
      );
    } else if (topAction.status === "failed") {
      parts.push(
        `First issue: ${topAction.disambiguatedLabel} in ${topAction.projectName} failed (${topAction.freshnessLabel}).`,
      );
    } else {
      parts.push(
        `Latest update: ${topAction.disambiguatedLabel} in ${topAction.projectName} (${topAction.freshnessLabel}): ${topAction.summary}`,
      );
    }
  }

  if (totals.staleOrDisconnected > 0) {
    parts.push(
      `${String(totals.staleOrDisconnected)} ${totals.staleOrDisconnected === 1 ? "update is" : "updates are"} stale or from a disconnected host.`,
    );
  }

  return {
    spokenText: parts.join(" "),
    hasNewAnnouncements: true,
    newlyAnnouncedKeys,
    groups,
    sources: allSources,
    totals,
    marksRead: false,
  };
}

/**
 * Resolves a spoken coordinator follow-up strictly within authorized, active-grant
 * workers. Never adopts an unrelated thread, never expands grants, never answers
 * approval cards by voice, and refuses with zero side effects on ambiguity,
 * target drift, removed scope, Done, or uncertain prior receipt.
 */
export function resolveCoordinatorVoiceFollowUp(input: {
  readonly spokenTarget: string;
  readonly instruction: string;
  readonly utteranceId: string;
  readonly roster: ReadonlyArray<CoordinatorVoiceEvidenceItem>;
  readonly resolvedSnapshot?: CoordinatorFollowUpTargetSnapshot | undefined;
  readonly receiptTracker?: CallUtteranceDeduplicator | undefined;
  readonly unknownPriorReceipt?: boolean | undefined;
}): CoordinatorVoiceFollowUpDecision {
  const cleanInstruction = input.instruction.trim();
  if (cleanInstruction.length === 0) {
    return {
      status: "refused",
      reason: "empty-instruction",
      message: "Nothing to send. Repeat the follow-up instruction.",
      sideEffects: "none",
    };
  }

  if (input.unknownPriorReceipt === true) {
    return {
      status: "refused",
      reason: "unknown-receipt",
      message:
        "The previous follow-up delivery receipt is uncertain. Inspect the target thread before retrying so it is not sent twice.",
      sideEffects: "none",
    };
  }

  const existingReceipt = input.receiptTracker?.receiptFor(input.utteranceId);
  if (existingReceipt !== undefined) {
    return {
      status: "duplicate",
      receiptId: existingReceipt,
      message: "That follow-up was already delivered once.",
      sideEffects: "none",
    };
  }

  const permitted = authorizedVisibleItems(input.roster);
  const labels = disambiguatedLabels(permitted);

  if (input.resolvedSnapshot !== undefined) {
    const pinned = permitted.find((item) => item.workerId === input.resolvedSnapshot?.workerId);
    if (
      pinned === undefined ||
      pinned.projectId !== input.resolvedSnapshot.projectId ||
      !pinned.grantActive ||
      !input.resolvedSnapshot.grantActive
    ) {
      return {
        status: "refused",
        reason: "target-changed",
        message: "That worker is no longer in this coordinator's active scope. Nothing was sent.",
        sideEffects: "none",
      };
    }
    return finalizeTargetDecision(pinned, labels, cleanInstruction, input.utteranceId);
  }

  const needle = input.spokenTarget.trim().toLowerCase();
  if (needle.length === 0) {
    return {
      status: "refused",
      reason: "out-of-scope",
      message: "Name which authorized worker should receive the follow-up.",
      sideEffects: "none",
    };
  }

  const exactIdMatches = permitted.filter((item) => item.workerId.toLowerCase() === needle);
  const normalizedNeedle = normalizeSpokenWorkerName(needle);
  const matches =
    exactIdMatches.length > 0
      ? exactIdMatches
      : permitted.filter((item) => {
          const title = item.workerTitle.toLowerCase();
          const withProject = `${title} ${item.projectName.toLowerCase()}`;
          if (title === needle || title.includes(needle) || withProject.includes(needle)) {
            return true;
          }
          if (normalizedNeedle.length === 0) return false;
          const normTitle = normalizeSpokenWorkerName(title);
          const normWithProject = normalizeSpokenWorkerName(withProject);
          return (
            normTitle === normalizedNeedle ||
            normTitle.includes(normalizedNeedle) ||
            normWithProject.includes(normalizedNeedle)
          );
        });

  if (matches.length === 0) {
    return {
      status: "refused",
      reason: "out-of-scope",
      message: `No linked worker matching "${input.spokenTarget.trim()}" is inside this coordinator's permitted scope. Nothing was sent and no worker was adopted.`,
      sideEffects: "none",
    };
  }

  if (matches.length > 1) {
    return {
      status: "needs-clarification",
      candidates: matches.map((item) => ({
        workerId: item.workerId,
        workerTitle: item.workerTitle,
        disambiguatedLabel: labels.get(item.workerId) ?? item.workerTitle,
        projectId: item.projectId,
        projectName: item.projectName,
      })),
      message: `Multiple workers match "${input.spokenTarget.trim()}": ${matches
        .map((item) => labels.get(item.workerId) ?? item.workerTitle)
        .join(", ")}. Specify which one.`,
      sideEffects: "none",
    };
  }

  const [target] = matches;
  if (target === undefined) {
    return {
      status: "refused",
      reason: "out-of-scope",
      message: "No authorized worker matched.",
      sideEffects: "none",
    };
  }
  return finalizeTargetDecision(target, labels, cleanInstruction, input.utteranceId);
}

function finalizeTargetDecision(
  target: CoordinatorVoiceEvidenceItem,
  labels: ReadonlyMap<string, string>,
  cleanInstruction: string,
  utteranceId: string,
): CoordinatorVoiceFollowUpDecision {
  if (target.status === "done") {
    return {
      status: "refused",
      reason: "thread-done",
      message: `${labels.get(target.workerId) ?? target.workerTitle} is marked Done. Nothing was sent.`,
      sideEffects: "none",
    };
  }

  const pendingApprovals = target.status === "needs-approval" ? 1 : 0;
  const utteranceCheck = evaluateCallUtterance({
    text: cleanInstruction,
    isFinal: true,
    pendingApprovals,
  });
  if (!utteranceCheck.accept) {
    return {
      status: "refused",
      reason: "approval-card-required",
      message:
        utteranceCheck.reason ??
        "Approvals remain on their on-screen card. Spoken approval was ignored.",
      sideEffects: "none",
    };
  }

  return {
    status: "dispatch",
    target: {
      workerId: target.workerId,
      workerTitle: target.workerTitle,
      disambiguatedLabel: labels.get(target.workerId) ?? target.workerTitle,
      projectId: target.projectId,
      projectName: target.projectName,
      mode: target.mode,
    },
    normalizedInstruction: utteranceCheck.normalizedText,
    utteranceId,
    requiresConfirmation: !target.hostReachable || target.stale === true,
    sideEffects: "ready",
  };
}

const WORKER_STOP_WORDS = new Set(["the", "my", "a", "an", "worker", "agent", "thread"]);

function normalizeSpokenWorkerName(raw: string): string {
  const tokens = raw
    .toLowerCase()
    .replace(/[^a-z0-9\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter((token) => token.length > 0 && !WORKER_STOP_WORDS.has(token));
  return tokens.join(" ");
}
