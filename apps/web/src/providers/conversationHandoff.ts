import type { ChatAttemptHandoff, WorkTurnHandoff } from "@octant/contracts";
import { providerKeepsConversation, type PickerGroup } from "@octant/domain";
import {
  accountMoveSessionDisclosure,
  conversationHandoffDisclosure,
  omissionsDisclosure,
} from "../code/providerSwitchHandoff";
import {
  pendingTranscriptHandoff,
  type TranscriptHandoffEntry,
  type TranscriptProviderSelection,
} from "../transcript/TranscriptHandoff";

function count(value: number, one: string, many: string): string {
  return `${value} ${value === 1 ? one : many}`;
}

/**
 * What a Chat attempt or Work turn handed to its new provider session and what
 * stayed behind, in one sentence. A provider switch reads like Code's, so the
 * three modes disclose a handoff the same way; a branch says the source's later
 * replies did not come with it.
 */
export function threadHandoffDisclosure(
  handoff: ChatAttemptHandoff | WorkTurnHandoff,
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
 * The boundary the next message will cross when it starts a new provider
 * session: drawn above the composer before the person sends, only when the
 * selected provider keeps its own session and the conversation so far is not
 * in one of its sessions, because another provider holds it or because a
 * branch or fork carries only its source's messages.
 */
export function pendingThreadHandoff(input: {
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly selected: TranscriptProviderSelection;
  /** The latest attempt or turn, whose provider holds the conversation so far. */
  readonly latest: TranscriptProviderSelection | undefined;
  /** A branch (Chat) or fork (Work) that has run no turn of its own yet. */
  readonly copyWithoutSession?: "branch" | "fork" | undefined;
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
  if (
    input.latest === undefined ||
    String(input.latest.providerInstanceId) === String(input.selected.providerInstanceId)
  )
    return undefined;
  return pendingTranscriptHandoff({
    kind: "context-handoff",
    from: input.latest,
    to: input.selected,
  });
}
