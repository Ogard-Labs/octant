import type { MobileModelOption, MobileProviderDirectoryEntry } from "@octant/client-runtime";
import type {
  AccountMoveTextHandoffCause,
  FolderlessAttemptHandoff,
  FolderlessThreadView,
  CheckoutConversationTurnHandoff,
  ThreadMessageSteeredIntoTurn,
  FolderTurnHandoff,
} from "@octant/contracts";
import { activeFolderlessTurns } from "@octant/domain/folderless-thread-policy";
import { MOBILE_COPY } from "../copy";
import { t } from "../language/translate";

export interface MobileProviderSelection {
  readonly providerInstanceId: unknown;
  readonly modelId: unknown;
}

export type MobileTranscriptHandoffKind =
  | "context-handoff"
  | "model-switch"
  | "fork"
  | "branch"
  | "rewind";

export interface MobileHandoffEndpoint {
  readonly label: string;
  readonly fullLabel: string;
  /**
   * The account and the model the label joins, when it names the account.
   * The divider draws them apart so a long account name gives way before the
   * model does: cut as one line, a move between accounts on different models
   * read "Claude Code (Work) · Cl…" at both ends and hid the model change.
   */
  readonly named?: { readonly account: string; readonly model: string };
  readonly monogram?: string;
  readonly driverKind?: string;
}

export interface MobileTranscriptHandoffEntry {
  readonly kind: MobileTranscriptHandoffKind;
  readonly heading: string;
  readonly accessibleLabel: string;
  readonly route?: {
    readonly from: MobileHandoffEndpoint;
    readonly to: MobileHandoffEndpoint;
    readonly showToMark: boolean;
  };
  readonly disclosure?: string;
}

export type MobileRecordedHandoff =
  | FolderlessAttemptHandoff
  | FolderTurnHandoff
  | CheckoutConversationTurnHandoff;

export type MobileFolderlessTranscriptAnnotation =
  | { readonly kind: "handoff"; readonly entry: MobileTranscriptHandoffEntry }
  | { readonly kind: "described-images" | "question-file"; readonly text: string }
  | { readonly kind: "steered-message"; readonly entry: ThreadMessageSteeredIntoTurn };

export interface MobileFolderlessTranscriptAnnotations {
  readonly beforeContentId: ReadonlyMap<
    string,
    ReadonlyArray<MobileFolderlessTranscriptAnnotation>
  >;
  readonly afterContentId: ReadonlyMap<string, ReadonlyArray<MobileFolderlessTranscriptAnnotation>>;
  readonly trailing: ReadonlyArray<MobileFolderlessTranscriptAnnotation>;
}

const HEADING_FOR_KIND: Readonly<Record<MobileTranscriptHandoffKind, string>> = {
  "context-handoff": t("Context handoff"),
  "model-switch": t("Model switch"),
  fork: t("Forked context"),
  branch: t("Branched context"),
  rewind: t("Rewound context"),
};

function monogram(displayName: string): string {
  const words = displayName.trim().split(/\s+/);
  const first = words[0]?.[0] ?? "?";
  const second = words[1]?.[0] ?? "";
  return `${first}${second}`.toUpperCase();
}

export function providerMeta(
  options: ReadonlyArray<MobileModelOption>,
  directory: ReadonlyArray<MobileProviderDirectoryEntry>,
  selection: MobileProviderSelection,
): {
  readonly modelLabel: string;
  readonly providerName?: string;
  readonly driverKind?: string;
  readonly fullLabel: string;
} {
  const instanceId = String(selection.providerInstanceId);
  const modelId = String(selection.modelId);
  // Check the full directory first so disabled or unready historical accounts
  // keep their display names instead of falling back to raw instance IDs.
  const directoryEntry = directory.find(
    (candidate) => String(candidate.providerInstanceId) === instanceId,
  );
  const directoryModel = directoryEntry?.models.find(
    (candidate) => String(candidate.modelId) === modelId,
  );
  const exactOption = options.find(
    (candidate) =>
      String(candidate.providerInstanceId) === instanceId && String(candidate.modelId) === modelId,
  );
  const providerOption =
    exactOption ?? options.find((candidate) => String(candidate.providerInstanceId) === instanceId);
  const modelLabel = directoryModel?.displayName ?? exactOption?.label ?? modelId;
  const providerName = directoryEntry?.displayName ?? providerOption?.detail;
  const driverKind = directoryEntry?.driverKind ?? providerOption?.driverKind;
  const fullLabel =
    providerName === undefined
      ? `${instanceId} — ${modelLabel}`
      : `${providerName} — ${modelLabel}`;
  return {
    modelLabel,
    ...(providerName === undefined ? {} : { providerName }),
    ...(driverKind === undefined ? {} : { driverKind }),
    fullLabel,
  };
}

interface HandoffOmissions {
  readonly earlierMessages: number;
  readonly missingBodies: number;
  readonly oversizedBodies: number;
  readonly emptyBodies: number;
  readonly unfinishedReplies: number;
  readonly attachments: number;
  readonly truncatedMessages: number;
  readonly truncatedCharacters: number;
  readonly sourceTruncatedMessages: number;
}

function omissionsDisclosure(omissions: HandoffOmissions): string {
  const left = [
    omissions.earlierMessages > 0
      ? omissions.earlierMessages === 1
        ? t`${omissions.earlierMessages} earlier message`
        : t`${omissions.earlierMessages} earlier messages`
      : undefined,
    omissions.missingBodies > 0
      ? omissions.missingBodies === 1
        ? t`${omissions.missingBodies} message no longer stored`
        : t`${omissions.missingBodies} messages no longer stored`
      : undefined,
    omissions.oversizedBodies > 0
      ? omissions.oversizedBodies === 1
        ? t`${omissions.oversizedBodies} message too large to read`
        : t`${omissions.oversizedBodies} messages too large to read`
      : undefined,
    omissions.emptyBodies > 0
      ? omissions.emptyBodies === 1
        ? t`${omissions.emptyBodies} empty message`
        : t`${omissions.emptyBodies} empty messages`
      : undefined,
    omissions.unfinishedReplies > 0
      ? omissions.unfinishedReplies === 1
        ? t`${omissions.unfinishedReplies} unfinished reply`
        : t`${omissions.unfinishedReplies} unfinished replies`
      : undefined,
    omissions.attachments > 0
      ? omissions.attachments === 1
        ? t`${omissions.attachments} attachment`
        : t`${omissions.attachments} attachments`
      : undefined,
  ].filter((part): part is string => part !== undefined);
  const characters =
    omissions.truncatedCharacters === 1
      ? t`${omissions.truncatedCharacters} character`
      : t`${omissions.truncatedCharacters} characters`;
  return [
    left.length === 0 ? "" : t` Left out: ${left.join(", ")}.`,
    omissions.truncatedMessages > 0
      ? omissions.truncatedMessages === 1
        ? t` ${omissions.truncatedMessages} message was shortened by ${characters}.`
        : t` ${omissions.truncatedMessages} messages were shortened by ${characters}.`
      : "",
    omissions.sourceTruncatedMessages > 0
      ? omissions.sourceTruncatedMessages === 1
        ? t` ${omissions.sourceTruncatedMessages} message was already cut short when recorded.`
        : t` ${omissions.sourceTruncatedMessages} messages were already cut short when recorded.`
      : "",
  ].join("");
}

function accountMoveTextCauseDisclosure(cause: AccountMoveTextHandoffCause | undefined): string {
  switch (cause) {
    case undefined:
      return "";
    case "provider-cannot-carry":
      return t(" This provider's session cannot be copied to another account.");
    case "account-unavailable":
      return t(" The previous account is no longer set up, so its session could not be copied.");
    case "session-not-copied":
      return t(" The previous account's session could not be copied safely.");
    case "session-not-adopted":
      return t(" The new account could not continue the copied session.");
  }
}

/**
 * Formats the host's recorded handoff disclosure using the same wording as
 * desktop and web transcripts so the phone reports omissions and taint honestly.
 */
export function formatMobileHandoffDisclosure(
  handoff: MobileRecordedHandoff,
  options: ReadonlyArray<MobileModelOption>,
  directory: ReadonlyArray<MobileProviderDirectoryEntry> = [],
): string {
  const label = (selection: MobileProviderSelection) =>
    providerMeta(options, directory, selection).fullLabel;
  switch (handoff.reason) {
    case "provider-switch": {
      const inherited = "inherited" in handoff ? handoff.inherited : undefined;
      const cause = "accountMoveTextCause" in handoff ? handoff.accountMoveTextCause : undefined;
      return [
        handoff.messages === 1
          ? t`Handed over ${handoff.messages} recent message from ${label({
              providerInstanceId: handoff.previousProviderInstanceId,
              modelId: handoff.previousModelId,
            })} as text.`
          : t`Handed over ${handoff.messages} recent messages from ${label({
              providerInstanceId: handoff.previousProviderInstanceId,
              modelId: handoff.previousModelId,
            })} as text.`,
        inherited === undefined
          ? ""
          : inherited.messages === 1
            ? t` ${inherited.messages} of them comes from the conversation this was forked from, up to the reply it was forked from.`
            : t` ${inherited.messages} of them come from the conversation this was forked from, up to the reply it was forked from.`,
        omissionsDisclosure(handoff.omissions),
        handoff.externalContentIngested ? t(" This thread has taken in outside content.") : "",
        inherited?.externalContentIngested === true
          ? t(" The thread it was forked from has taken in outside content.")
          : "",
        t(" Hidden reasoning, tool activity and the previous session did not transfer."),
        accountMoveTextCauseDisclosure(cause),
      ].join("");
    }
    case "account-move":
    case "account-move-native-session":
      return t`Moved from ${label({
        providerInstanceId: handoff.previousProviderInstanceId,
        modelId: handoff.previousModelId,
      })}. The provider's own session was copied into this account and continued, with its messages and tool activity.`;
    case "fork": {
      const sourceTaint = "forkedFrom" in handoff;
      return [
        handoff.messages === 1
          ? t`Forked with ${handoff.messages} recent message of the source conversation as text, up to the reply it was forked from.`
          : t`Forked with ${handoff.messages} recent messages of the source conversation as text, up to the reply it was forked from.`,
        omissionsDisclosure(handoff.omissions),
        handoff.externalContentIngested
          ? sourceTaint
            ? t(" The source thread has taken in outside content.")
            : t(" This thread has taken in outside content.")
          : "",
        t(
          " Hidden reasoning, tool activity, the source's session and its later replies did not transfer.",
        ),
      ].join("");
    }
    case "fork-native-session":
      return t(
        "Forked by continuing the source's own session up to the reply it was forked from, with its messages and tool activity. The source's later replies did not transfer.",
      );
    case "branch":
      return [
        handoff.messages === 1
          ? t`Branched with ${handoff.messages} recent message of the original conversation as text, up to the reply it was branched from.`
          : t`Branched with ${handoff.messages} recent messages of the original conversation as text, up to the reply it was branched from.`,
        omissionsDisclosure(handoff.omissions),
        handoff.externalContentIngested
          ? t(" The original thread has taken in outside content.")
          : "",
        t(
          " Hidden reasoning, tool activity, the original session and its later replies did not transfer.",
        ),
      ].join("");
    case "rewind": {
      const inherited = "inherited" in handoff ? handoff.inherited : undefined;
      return [
        handoff.messages === 1
          ? t`After the rewind, a fresh session started with ${handoff.messages} recent message of the kept conversation as text.`
          : t`After the rewind, a fresh session started with ${handoff.messages} recent messages of the kept conversation as text.`,
        inherited === undefined
          ? ""
          : inherited.messages === 1
            ? t` ${inherited.messages} of them comes from the conversation this was forked from, up to the reply it was forked from.`
            : t` ${inherited.messages} of them come from the conversation this was forked from, up to the reply it was forked from.`,
        omissionsDisclosure(handoff.omissions),
        handoff.externalContentIngested ? t(" This thread has taken in outside content.") : "",
        t(
          " The removed turns, hidden reasoning, tool activity and the previous session did not transfer.",
        ),
      ].join("");
    }
    case "rewind-native-session":
      return t(
        "After the rewind, the provider continued its own session cut back to the last kept reply, with its messages and tool activity. The removed turns did not transfer.",
      );
  }
}

/**
 * Classifies a boundary between turns or attempts for the phone's Chat, Work,
 * and checkout transcripts, mirroring desktop `resolveTranscriptHandoff`.
 */
export function resolveMobileTranscriptHandoff(input: {
  readonly previous?: MobileProviderSelection | undefined;
  readonly current?: MobileProviderSelection | undefined;
  readonly handoff?: MobileRecordedHandoff | undefined;
  readonly modelOptions: ReadonlyArray<MobileModelOption>;
  readonly providerDirectory?: ReadonlyArray<MobileProviderDirectoryEntry> | undefined;
}): MobileTranscriptHandoffEntry | undefined {
  const directory = input.providerDirectory ?? [];
  // Prefer a recorded source pair over the adjacent selection so repeated
  // handoffs after a stopped turn still show the true origin.
  const recordedFrom =
    input.handoff !== undefined &&
    "previousProviderInstanceId" in input.handoff &&
    "previousModelId" in input.handoff
      ? {
          providerInstanceId: input.handoff.previousProviderInstanceId,
          modelId: input.handoff.previousModelId,
        }
      : undefined;
  const from = recordedFrom ?? input.previous;
  const to = input.current;
  const providerChanged =
    from !== undefined &&
    to !== undefined &&
    String(from.providerInstanceId) !== String(to.providerInstanceId);
  const modelChanged =
    from !== undefined &&
    to !== undefined &&
    String(from.providerInstanceId) === String(to.providerInstanceId) &&
    String(from.modelId) !== String(to.modelId);
  const reason = input.handoff?.reason;

  // Explicit recorded reasons take precedence over inferred endpoint changes so
  // a text fork, branch, or rewind onto another model never reads as a model switch.
  let kind: MobileTranscriptHandoffKind | undefined;
  if (
    reason === "provider-switch" ||
    reason === "account-move" ||
    reason === "account-move-native-session"
  ) {
    kind = "context-handoff";
  } else if (reason === "fork" || reason === "fork-native-session") {
    kind = "fork";
  } else if (reason === "branch") {
    kind = "branch";
  } else if (reason === "rewind" || reason === "rewind-native-session") {
    kind = "rewind";
  } else if (providerChanged) {
    kind = "context-handoff";
  } else if (modelChanged) {
    kind = "model-switch";
  }

  if (kind === undefined) return undefined;
  const heading = HEADING_FOR_KIND[kind];
  const disclosure =
    input.handoff === undefined
      ? undefined
      : formatMobileHandoffDisclosure(input.handoff, input.modelOptions, directory);

  if (from === undefined || to === undefined || (!providerChanged && !modelChanged)) {
    return {
      kind,
      heading,
      accessibleLabel: heading,
      ...(disclosure === undefined ? {} : { disclosure }),
    };
  }

  const fromMeta = providerMeta(input.modelOptions, directory, from);
  const toMeta = providerMeta(input.modelOptions, directory, to);
  const differentInstance = String(from.providerInstanceId) !== String(to.providerInstanceId);
  // Two accounts of one provider wear the same mark whatever they run, so the
  // accounts are named then too, not only when the model names match.
  const disambiguateAccount =
    differentInstance &&
    (fromMeta.modelLabel === toMeta.modelLabel ||
      (fromMeta.driverKind !== undefined && fromMeta.driverKind === toMeta.driverKind));
  const namedOf = (meta: typeof fromMeta) =>
    disambiguateAccount && meta.providerName !== undefined
      ? { account: meta.providerName, model: meta.modelLabel }
      : undefined;
  const fromNamed = namedOf(fromMeta);
  const toNamed = namedOf(toMeta);
  const fromLabel =
    fromNamed === undefined ? fromMeta.modelLabel : `${fromNamed.account} · ${fromNamed.model}`;
  const toLabel =
    toNamed === undefined ? toMeta.modelLabel : `${toNamed.account} · ${toNamed.model}`;

  const accessibleLabel = differentInstance
    ? t`${heading} from ${fromMeta.fullLabel} to ${toMeta.fullLabel}`
    : t`${heading} from ${fromLabel} to ${toLabel}`;

  return {
    kind,
    heading,
    accessibleLabel,
    route: {
      from: {
        label: fromLabel,
        fullLabel: fromMeta.fullLabel,
        ...(fromNamed === undefined ? {} : { named: fromNamed }),
        ...(fromMeta.providerName === undefined
          ? {}
          : { monogram: monogram(fromMeta.providerName) }),
        ...(fromMeta.driverKind === undefined ? {} : { driverKind: fromMeta.driverKind }),
      },
      to: {
        label: toLabel,
        fullLabel: toMeta.fullLabel,
        ...(toNamed === undefined ? {} : { named: toNamed }),
        ...(toMeta.providerName === undefined ? {} : { monogram: monogram(toMeta.providerName) }),
        ...(toMeta.driverKind === undefined ? {} : { driverKind: toMeta.driverKind }),
      },
      showToMark: differentInstance,
    },
    ...(disclosure === undefined ? {} : { disclosure }),
  };
}

function appendAnnotation(
  map: Map<string, MobileFolderlessTranscriptAnnotation[]>,
  key: string,
  annotation: MobileFolderlessTranscriptAnnotation,
): void {
  const existing = map.get(key);
  if (existing === undefined) {
    map.set(key, [annotation]);
    return;
  }
  existing.push(annotation);
}

/**
 * Places each Chat handoff divider and Sees images attribution note in strict
 * attempt order: turn-to-turn transitions ahead of the turn's user message,
 * reply-bearing retries and image notes ahead of that attempt's first reply,
 * and replyless attempts immediately after the preceding visible message in the
 * same turn so earlier image attributions never cross a later retry's handoff.
 */
export function mobileFolderlessTranscriptAnnotations(
  view: FolderlessThreadView,
  modelOptions: ReadonlyArray<MobileModelOption>,
  providerDirectory: ReadonlyArray<MobileProviderDirectoryEntry> = [],
  shownContentIds?: ReadonlySet<string>,
): MobileFolderlessTranscriptAnnotations {
  const beforeContentId = new Map<string, MobileFolderlessTranscriptAnnotation[]>();
  const afterContentId = new Map<string, MobileFolderlessTranscriptAnnotation[]>();
  const trailing: MobileFolderlessTranscriptAnnotation[] = [];
  const visibleIds =
    shownContentIds ?? new Set(view.contents.map((content) => String(content.contentId)));
  const placeForAttempt = (
    firstVisibleReply: string | undefined,
    lastVisibleAnchor: string | undefined,
    item: MobileFolderlessTranscriptAnnotation,
  ) => {
    if (firstVisibleReply !== undefined) {
      appendAnnotation(beforeContentId, firstVisibleReply, item);
    } else if (lastVisibleAnchor !== undefined) {
      appendAnnotation(afterContentId, lastVisibleAnchor, item);
    } else {
      trailing.push(item);
    }
  };
  const turns = activeFolderlessTurns(view.turns);
  let previousTurnAttempt: FolderlessThreadView["turns"][number]["attempts"][number] | undefined;

  for (const turn of turns) {
    const userContentId = String(turn.userMessageRef.contentId);
    let lastVisibleAnchor: string | undefined = visibleIds.has(userContentId)
      ? userContentId
      : undefined;

    for (let index = 0; index < turn.attempts.length; index += 1) {
      const attempt = turn.attempts[index];
      if (attempt === undefined) continue;
      const firstVisibleReply = attempt.responseRefs
        .map((ref) => String(ref.contentId))
        .find((id) => visibleIds.has(id));
      const handoffEntry = resolveMobileTranscriptHandoff({
        previous: index === 0 ? previousTurnAttempt : turn.attempts[index - 1],
        current: attempt,
        handoff: attempt.handoff,
        modelOptions,
        providerDirectory,
      });
      if (handoffEntry !== undefined) {
        if (index === 0) {
          if (visibleIds.has(userContentId)) {
            appendAnnotation(beforeContentId, userContentId, {
              kind: "handoff",
              entry: handoffEntry,
            });
          } else {
            trailing.push({ kind: "handoff", entry: handoffEntry });
          }
        } else {
          placeForAttempt(firstVisibleReply, lastVisibleAnchor, {
            kind: "handoff",
            entry: handoffEntry,
          });
        }
      }
      if (attempt.describedImages !== undefined && attempt.describedImages.length > 0) {
        const text = attempt.describedImages
          .map(
            (image) =>
              t`${image.name} described by ${image.describedBy.model} (${image.describedBy.provider})`,
          )
          .join(" · ");
        placeForAttempt(firstVisibleReply, lastVisibleAnchor, {
          kind: "described-images",
          text,
        });
      }
      for (const answered of attempt.answeredQuestions ?? []) {
        for (const file of answered.answerAttachments ?? []) {
          const question = answered.questionnaire?.questions.find(
            (item) => item.id === file.questionId,
          );
          placeForAttempt(firstVisibleReply, lastVisibleAnchor, {
            kind: "question-file",
            text: MOBILE_COPY.questionFileReceived(
              question?.header ?? question?.prompt ?? answered.prompt,
              file.displayName,
              file.byteLength,
            ),
          });
        }
      }
      for (const ref of attempt.responseRefs) {
        const id = String(ref.contentId);
        if (visibleIds.has(id)) lastVisibleAnchor = id;
      }
      if (attempt.researchRef !== undefined) {
        const researchId = String(attempt.researchRef.contentId);
        if (visibleIds.has(researchId)) lastVisibleAnchor = researchId;
      }
    }

    // What the person said while the turn ran follows its reply, as on the desktop.
    for (const entry of turn.steeredMessages ?? []) {
      const item: MobileFolderlessTranscriptAnnotation = { kind: "steered-message", entry };
      if (lastVisibleAnchor !== undefined)
        appendAnnotation(afterContentId, lastVisibleAnchor, item);
      else trailing.push(item);
    }

    const latest = turn.attempts.at(-1);
    if (latest !== undefined) previousTurnAttempt = latest;
  }

  return { beforeContentId, afterContentId, trailing };
}
