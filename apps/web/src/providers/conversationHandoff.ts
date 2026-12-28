import type {
  FolderlessAttempt,
  FolderlessAttemptHandoff,
  FolderlessTurn,
  ProviderInstanceId,
  FolderTurnHandoff,
} from "@octant/contracts";
import {
  accountMoveMayCopySession,
  providerKeepsConversation,
  type PickerGroup,
} from "@octant/domain";
import { activeFolderlessTurns } from "@octant/domain/folderless-thread-policy";
import {
  accountMoveSessionDisclosure,
  conversationHandoffDisclosure,
  omissionsDisclosure,
} from "../checkout/providerSwitchHandoff";
import {
  handoffAccountOf,
  pendingTranscriptHandoff,
  type HandoffAccount,
  type TranscriptHandoffEntry,
  type TranscriptProviderSelection,
} from "../transcript/TranscriptHandoff";

function count(value: number, one: string, many: string): string {
  return `${value} ${value === 1 ? one : many}`;
}

/**
 * What a folderless attempt or folder turn handed to its new provider session and what
 * stayed behind, in one sentence. A provider switch reads like Code's, so the
 * three modes disclose a handoff the same way; a branch says the source's later
 * replies did not come with it.
 */
export function threadHandoffDisclosure(
  handoff: FolderlessAttemptHandoff | FolderTurnHandoff,
  label: (selection: { readonly providerInstanceId: string; readonly modelId: string }) => string,
): string {
  if (handoff.reason === "provider-switch") return conversationHandoffDisclosure(handoff, label);
  if (handoff.reason === "account-move") return accountMoveSessionDisclosure(handoff, label);
  if (handoff.reason === "rewind")
    return [
      `After the rewind, a fresh session started with ${count(handoff.messages, "recent message", "recent messages")} of the kept conversation as text.`,
      omissionsDisclosure(handoff),
      handoff.externalContentIngested ? " This thread has taken in outside content." : "",
      " The removed turns, hidden reasoning, tool activity and the previous session did not transfer.",
    ].join("");
  if (handoff.reason === "fork")
    return [
      `Forked with ${count(handoff.messages, "recent message", "recent messages")} of the source conversation as text, up to the reply it was forked from.`,
      omissionsDisclosure(handoff),
      handoff.externalContentIngested ? " This thread has taken in outside content." : "",
      " Hidden reasoning, tool activity, the source's session and its later replies did not transfer.",
    ].join("");
  return [
    `Branched with ${count(handoff.messages, "recent message", "recent messages")} of the original conversation as text, up to the reply it was branched from.`,
    omissionsDisclosure(handoff),
    handoff.externalContentIngested ? " The original thread has taken in outside content." : "",
    " Hidden reasoning, tool activity, the original session and its later replies did not transfer.",
  ].join("");
}

/**
 * The attempt whose session a text thread's next message takes up, read the
 * way the host reads it when the message arrives. A rewound tail turn ran in
 * a session that still holds the turns the person removed, so it is never
 * taken up again; an attempt that ran on a kept turn since the rewind (a
 * retry) started a session of its own and is the one to carry on from. With
 * nothing kept the thread starts again as it did at first.
 */
export function folderlessSessionTail(turns: ReadonlyArray<FolderlessTurn>): {
  readonly turn: FolderlessTurn | undefined;
  readonly attempt: FolderlessAttempt | undefined;
  /** The thread was rewound and no attempt has run since. */
  readonly rewound: boolean;
} {
  const tail = turns.at(-1);
  const rewoundAt = tail?.rewound?.rewoundAt;
  if (rewoundAt === undefined)
    return { turn: tail, attempt: tail?.attempts.at(-1), rewound: false };
  const kept = activeFolderlessTurns(turns);
  const since = kept
    .flatMap((turn) => turn.attempts.map((attempt) => ({ turn, attempt })))
    .filter(({ attempt }) => attempt.createdAt > rewoundAt)
    .reduce<{ turn: FolderlessTurn; attempt: FolderlessAttempt } | undefined>(
      (latest, candidate) =>
        latest === undefined || candidate.attempt.createdAt >= latest.attempt.createdAt
          ? candidate
          : latest,
      undefined,
    );
  if (since !== undefined) return { ...since, rewound: false };
  const turn = kept.length === 0 ? undefined : tail;
  return { turn, attempt: turn?.attempts.at(-1), rewound: true };
}

/**
 * The handoff a thread's latest attempt or turn started its session with and
 * may never have delivered: the session's cursor is recorded before the
 * provider is sent anything, so one that did not complete is not taken up
 * again and the host hands the conversation over once more. A session copied
 * from another account already held the whole conversation, so it left
 * nothing undelivered.
 */
export function undeliveredHandoff<Handoff extends { readonly reason: string }>(
  latest: { readonly handoff?: Handoff | undefined; readonly completed: boolean } | undefined,
): Handoff | undefined {
  return latest?.handoff === undefined ||
    latest.completed ||
    latest.handoff.reason === "account-move"
    ? undefined
    : latest.handoff;
}

/**
 * Whether a move to one of these accounts may keep the provider's own
 * session, so the Move to account dialog says what the host will do.
 * `sessionAccountId` is the account the thread's latest turn ran on, absent
 * when the thread holds no session the host could copy: a branch or fork that
 * has run no turn of its own, a thread rewound since its last turn, one whose
 * last turn may never have received its own handoff or stopped before its
 * session started, or a thread in a Project on a server.
 */
export function accountMoveCopiesSession(input: {
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly accounts: ReadonlyArray<HandoffAccount>;
  readonly sessionAccountId: unknown;
  readonly targets: ReadonlyArray<PickerGroup>;
}): boolean {
  return accountMoveMayCopySession({
    sessionAccount:
      input.sessionAccountId === undefined
        ? undefined
        : handoffAccountOf(input.groups, input.accounts, input.sessionAccountId),
    targets: input.targets.map((group) => group.instance),
  });
}

/**
 * The account among a move's targets that already holds the session the
 * thread's next message would take up. A thread pointed at another account
 * that has run no turn there still has its session where its latest turn ran,
 * so a move back continues it: called a new session started from text, the
 * way back from a move made by mistake read as one that loses the session.
 * `session` is absent when the next message would take no session up.
 */
export function accountMoveContinuesOn(input: {
  readonly session: TranscriptProviderSelection | undefined;
  /** The thread's model, which a move keeps. */
  readonly modelId: unknown;
  readonly targets: ReadonlyArray<PickerGroup>;
}): ProviderInstanceId | undefined {
  const { session } = input;
  if (session === undefined) return undefined;
  return input.targets.find(
    (target) =>
      String(target.instance.id) === String(session.providerInstanceId) &&
      providerKeepsConversation(target.instance.driverKind) &&
      (String(session.modelId) === String(input.modelId) || target.modelSwitch === "supported"),
  )?.instance.id;
}

/**
 * The boundary the next message will cross when it starts a new provider
 * session: drawn above the composer before the person sends, only when the
 * selected provider keeps its own session and the conversation so far is not
 * in one of its sessions, because another provider holds it, because a branch
 * or fork carries only its source's messages, or because the turn that was to
 * hand it over stopped before it finished.
 */
export function pendingThreadHandoff(input: {
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly selected: TranscriptProviderSelection;
  /** The latest attempt or turn, whose provider holds the conversation so far. */
  readonly latest: TranscriptProviderSelection | undefined;
  /** A branch (Chat) or fork (Work) that has run no turn of its own yet. */
  readonly copyWithoutSession?: "branch" | "fork" | undefined;
  /** What `latest` was to hand over and may never have delivered (`undeliveredHandoff`). */
  readonly undelivered?: FolderlessAttemptHandoff | FolderTurnHandoff | undefined;
  /**
   * `latest` is still going. Its own handoff may yet be delivered, so no
   * boundary is drawn for it again: drawn while the switching turn streamed,
   * it told the person under that reply that their next message starts a new
   * session, which a finished turn makes false.
   */
  readonly turnGoing?: boolean | undefined;
  /**
   * `latest` left no session the host would copy to another account: the
   * thread was rewound and nothing has run since, so its session still holds
   * the removed turns, or the turn stopped before its session started.
   */
  readonly noSessionToCopy?: boolean | undefined;
  /**
   * The thread routes its turns through this model pool. The pool picks each
   * turn's provider when the message is sent and never changes the thread's
   * own, so nothing here says where the next turn runs: a boundary drawn from
   * the thread's provider named a handoff after every routed turn, also when
   * the next one went back to the same session.
   */
  readonly modelPool?:
    | { readonly candidates: ReadonlyArray<{ readonly providerInstanceId: unknown }> }
    | undefined;
}): TranscriptHandoffEntry | undefined {
  const keepsItsSession = (providerInstanceId: unknown) => {
    const group = input.groups.find(
      (candidate) => String(candidate.instance.id) === String(providerInstanceId),
    );
    return group !== undefined && providerKeepsConversation(group.instance.driverKind);
  };
  if (input.modelPool !== undefined) {
    // A branch or fork still starts its first session from its source's
    // messages whichever model the pool picks, as long as each keeps a
    // session of its own. Where it will run is not known, so no route.
    return input.copyWithoutSession !== undefined &&
      input.modelPool.candidates.every((candidate) => keepsItsSession(candidate.providerInstanceId))
      ? pendingTranscriptHandoff({
          kind: input.copyWithoutSession,
          from: undefined,
          to: input.selected,
        })
      : undefined;
  }
  if (!keepsItsSession(input.selected.providerInstanceId)) return undefined;
  if (input.copyWithoutSession !== undefined) {
    return pendingTranscriptHandoff({
      kind: input.copyWithoutSession,
      from: input.latest,
      to: input.selected,
    });
  }
  const { undelivered } = input;
  const stopped = input.turnGoing === true ? undefined : undelivered;
  // A switch that stopped is made again from the provider the conversation
  // came from, not the one that may never have received it. Its session is
  // not copied to another account either: it may hold less than the thread.
  if (stopped?.reason === "provider-switch") {
    return pendingTranscriptHandoff({
      kind: "context-handoff",
      from: {
        providerInstanceId: stopped.previousProviderInstanceId,
        modelId: stopped.previousModelId,
      },
      to: input.selected,
      noSessionCopy: true,
    });
  }
  const onSelectedAccount =
    input.latest !== undefined &&
    String(input.latest.providerInstanceId) === String(input.selected.providerInstanceId);
  // A branch's or fork's first turn that stopped left the thread as it was
  // before it: still only its source's messages, handed over again. On another
  // provider since, the host reads the same turn as a plain switch.
  if (onSelectedAccount && (stopped?.reason === "branch" || stopped?.reason === "fork")) {
    return pendingTranscriptHandoff({
      kind: stopped.reason,
      from: input.latest,
      to: input.selected,
    });
  }
  if (input.latest === undefined || onSelectedAccount) return undefined;
  return pendingTranscriptHandoff({
    kind: "context-handoff",
    from: input.latest,
    to: input.selected,
    noSessionCopy: input.noSessionToCopy === true || undelivered !== undefined,
  });
}
