import type { ProviderInstance } from "@octant/contracts";
import {
  providerCopiesSessionBetweenAccounts,
  providerInstancesAreAccounts,
  type PickerGroup,
} from "@octant/domain";
import { useHostProviderAccounts } from "../providers/hostProviderAccounts";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import { modelName } from "../providers/providerModelLabel";
import { OctantSeparatorWithLabel } from "../ui/base/OctantSeparator";
import { ArrowLeftRight, ArrowRight, GitBranch, GitFork, RotateCcw } from "../ui/icons";
import "./transcript-handoff.css";

export interface TranscriptProviderSelection {
  readonly providerInstanceId: unknown;
  readonly modelId: unknown;
}

export type TranscriptHandoffKind =
  | "context-handoff"
  | "model-switch"
  | "fork"
  | "branch"
  | "rewind";

export type RecordedHandoffReason =
  | "provider-switch"
  | "account-move"
  | "account-move-native-session"
  | "fork"
  | "fork-native-session"
  | "branch"
  | "rewind"
  | "rewind-native-session";

export interface RecordedHandoffSummary {
  readonly reason: RecordedHandoffReason;
  readonly previousProviderInstanceId?: unknown;
  readonly previousModelId?: unknown;
}

export interface TranscriptHandoffEntry {
  readonly kind: TranscriptHandoffKind;
  readonly from?: TranscriptProviderSelection;
  readonly to?: TranscriptProviderSelection;
  readonly disclosure?: string;
  /**
   * The thread's next message will cross this boundary; nothing has been
   * handed over yet. The composer draws it and says it through its own status
   * region (`PendingHandoffAnnouncement`). The boundary writes the note under
   * it itself: which sentence is true depends on the accounts at both ends,
   * which it resolves to draw the route.
   */
  readonly pending?: true;
  /**
   * The host copies no session across this pending boundary whichever
   * accounts stand at its ends, so the note never says one might come along.
   * The thread holds no session of its own that could be copied: a fork that
   * has run no turn, a thread rewound since its last turn, one whose last
   * turn may never have received its own handoff, or a thread in a Project on
   * a server, whose session is out of reach of this computer's account
   * folders.
   */
  readonly noSessionCopy?: true;
}

const HEADING_FOR_KIND: Readonly<Record<TranscriptHandoffKind, string>> = {
  "context-handoff": "Context handoff",
  "model-switch": "Model switch",
  fork: "Forked context",
  branch: "Branched context",
  rewind: "Rewound context",
};

/**
 * Classifies a boundary between turns or attempts for Chat, Work, and Code alike.
 *
 * A provider or account change, or a same-provider model change that forced a
 * text handoff, reads as a context handoff. A same-provider model change without
 * a session handoff stays a model switch so the transcript never claims a fresh
 * session when the provider carried its own.
 */
export function resolveTranscriptHandoff(input: {
  readonly previous?: TranscriptProviderSelection | undefined;
  readonly current?: TranscriptProviderSelection | undefined;
  readonly handoff?: RecordedHandoffSummary | undefined;
  readonly disclosure?: string | undefined;
}): TranscriptHandoffEntry | undefined {
  // Prefer a recorded source pair over the adjacent turn's selection: when a
  // stopped handoff is repeated on the destination provider, the adjacent turn
  // already names the destination while the record still names the true source.
  const recordedFrom =
    input.handoff?.previousProviderInstanceId !== undefined &&
    input.handoff.previousModelId !== undefined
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
  let kind: TranscriptHandoffKind | undefined;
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
  const showRoute = from !== undefined && to !== undefined && (providerChanged || modelChanged);

  return {
    kind,
    ...(showRoute ? { from, to } : {}),
    ...(input.disclosure === undefined ? {} : { disclosure: input.disclosure }),
  };
}

const PENDING_NOTE = {
  "provider-switch":
    "Your next message starts a new session. Recent messages go as text; hidden reasoning and the previous session do not carry over.",
  // The host copies the session into the new account on that turn and only
  // then knows whether it could, so the sentence covers both outcomes: said
  // as a text handoff, it was wrong for every move that kept its session.
  "account-move":
    "Your next message continues on the new account. The provider's own session is copied there when it can be; otherwise recent messages go as text.",
  branch:
    "Your next message starts a new session. The branched conversation goes as text; hidden reasoning and the original session do not carry over.",
  fork: "Your next message starts a new session. The forked conversation goes as text; hidden reasoning and the source's session do not carry over.",
} as const;

/**
 * The boundary a thread's next message will cross, said before the person
 * sends: the same hairline the transcript draws once the handoff is recorded,
 * so picking another provider shows where the conversation changes hands
 * instead of a card of prose. The route names both ends, so the note under it
 * says only what goes along and what stays behind.
 */
export function pendingTranscriptHandoff(input: {
  readonly kind: "context-handoff" | "branch" | "fork";
  /** Where the conversation so far is held; absent when no turn has run. */
  readonly from: TranscriptProviderSelection | undefined;
  readonly to: TranscriptProviderSelection;
  readonly noSessionCopy?: boolean;
}): TranscriptHandoffEntry {
  const { from, to } = input;
  const changed =
    from !== undefined &&
    (String(from.providerInstanceId) !== String(to.providerInstanceId) ||
      String(from.modelId) !== String(to.modelId));
  return {
    kind: input.kind,
    ...(changed ? { from, to } : {}),
    pending: true,
    ...(input.noSessionCopy === true ? { noSessionCopy: true } : {}),
  };
}

export type HandoffAccount = Pick<ProviderInstance, "id" | "driverKind" | "displayName">;

interface ResolvedEndpoint {
  /** The account this end ran on, while the window still knows it. */
  readonly account: HandoffAccount | undefined;
  readonly label: string;
  readonly fullLabel: string;
  /** The label names the account beside the model, so it needs room for both. */
  readonly namesAccount: boolean;
}

/**
 * The account one end of a handoff ran on. The picker lists only accounts
 * that can answer now. One that is signed out or turned off is read from the
 * computer's full account list: the host decides from every account set up,
 * so a move off such an account still copies its session, and the boundary
 * would otherwise wear its raw id.
 */
export function handoffAccountOf(
  groups: ReadonlyArray<PickerGroup>,
  accounts: ReadonlyArray<HandoffAccount>,
  providerInstanceId: unknown,
): HandoffAccount | undefined {
  const id = String(providerInstanceId);
  return (
    groups.find((candidate) => String(candidate.instance.id) === id)?.instance ??
    accounts.find((candidate) => String(candidate.id) === id)
  );
}

/**
 * The model at one end of a handoff. An end the picker leaves out has no
 * model name there. Accounts of one provider list the same models, so another
 * account of its kind names it: a move off a signed-out account read "Claude
 * Personal · claude-sonnet-4". Two endpoints or added agents that merely
 * share a driver are unrelated services, so one never names the other's
 * model. A model nobody names reads as the composer reads it (`modelName`).
 */
export function handoffModelNameOf(
  groups: ReadonlyArray<PickerGroup>,
  selection: TranscriptProviderSelection,
  account: HandoffAccount | undefined,
): string {
  const instanceId = String(selection.providerInstanceId);
  const modelId = String(selection.modelId);
  const nameAmong = (candidates: ReadonlyArray<PickerGroup>) =>
    candidates
      .flatMap((group) => group.sections)
      .flatMap((section) => section.models)
      .find((candidate) => String(candidate.model.id) === modelId)?.model.displayName;
  return modelName(
    modelId,
    nameAmong(groups.filter((group) => String(group.instance.id) === instanceId)) ??
      (account === undefined || !providerInstancesAreAccounts(account.driverKind)
        ? undefined
        : nameAmong(groups.filter((group) => group.instance.driverKind === account.driverKind))),
  );
}

/**
 * One end of a handoff as `Account — Model`, named the way its route names
 * it. The sentence under a recorded boundary uses this, so it says the same
 * account the route draws above it, also once that account is signed out and
 * the picker no longer lists it.
 */
export function handoffEndpointLabel(
  groups: ReadonlyArray<PickerGroup>,
  accounts: ReadonlyArray<HandoffAccount>,
  selection: TranscriptProviderSelection,
): string {
  const account = handoffAccountOf(groups, accounts, selection.providerInstanceId);
  return `${account?.displayName ?? String(selection.providerInstanceId)} — ${handoffModelNameOf(groups, selection, account)}`;
}

function resolveRoute(
  groups: ReadonlyArray<PickerGroup>,
  accounts: ReadonlyArray<HandoffAccount>,
  from: TranscriptProviderSelection,
  to: TranscriptProviderSelection,
): {
  readonly from: ResolvedEndpoint;
  readonly to: ResolvedEndpoint;
  readonly showToGlyph: boolean;
  /** The host tries to copy the provider's own session across this boundary. */
  readonly sessionMayBeCopied: boolean;
} {
  const fromAccount = handoffAccountOf(groups, accounts, from.providerInstanceId);
  const toAccount = handoffAccountOf(groups, accounts, to.providerInstanceId);
  const fromModel = handoffModelNameOf(groups, from, fromAccount);
  const toModel = handoffModelNameOf(groups, to, toAccount);
  const differentInstance = String(from.providerInstanceId) !== String(to.providerInstanceId);
  const sharedDriverKind =
    differentInstance &&
    fromAccount !== undefined &&
    fromAccount.driverKind === toAccount?.driverKind
      ? fromAccount.driverKind
      : undefined;
  // Two accounts running the same model would otherwise read "Model -> Model",
  // and two accounts of one provider wear the same mark whatever they run;
  // name each account beside the model so the move stays legible.
  const disambiguateAccount =
    differentInstance && (fromModel === toModel || sharedDriverKind !== undefined);
  const endpoint = (
    account: HandoffAccount | undefined,
    selection: TranscriptProviderSelection,
    model: string,
  ): ResolvedEndpoint => ({
    account,
    label:
      disambiguateAccount && account !== undefined ? `${account.displayName} · ${model}` : model,
    fullLabel: `${account?.displayName ?? String(selection.providerInstanceId)} — ${model}`,
    namesAccount: disambiguateAccount && account !== undefined,
  });

  return {
    from: endpoint(fromAccount, from, fromModel),
    to: endpoint(toAccount, to, toModel),
    showToGlyph: differentInstance,
    // Only a provider whose driver can copy a session between accounts keeps
    // it across a move. Two accounts of any other provider, and two unrelated
    // agents that merely share a driver, hand over as text like any switch.
    sessionMayBeCopied:
      sharedDriverKind !== undefined && providerCopiesSessionBetweenAccounts(sharedDriverKind),
  };
}

function LeadIcon(props: { readonly kind: TranscriptHandoffKind }) {
  switch (props.kind) {
    case "context-handoff":
    case "model-switch":
      return <ArrowLeftRight aria-hidden="true" className="transcript-handoff__icon" size={16} />;
    case "fork":
      return <GitFork aria-hidden="true" className="transcript-handoff__icon" size={16} />;
    case "branch":
      return <GitBranch aria-hidden="true" className="transcript-handoff__icon" size={16} />;
    case "rewind":
      return <RotateCcw aria-hidden="true" className="transcript-handoff__icon" size={16} />;
  }
}

function HandoffEndpoint(props: {
  readonly endpoint: ResolvedEndpoint;
  readonly emphasized?: boolean;
  readonly showGlyph: boolean;
}) {
  const { endpoint, emphasized, showGlyph } = props;
  return (
    <span
      className={
        emphasized === true
          ? "transcript-handoff__endpoint transcript-handoff__endpoint--to"
          : "transcript-handoff__endpoint"
      }
      title={endpoint.fullLabel}
    >
      {showGlyph && endpoint.account !== undefined ? (
        <ProviderGlyph
          className="transcript-handoff__glyph"
          displayName={endpoint.account.displayName}
          driverKind={endpoint.account.driverKind}
          size={14}
        />
      ) : null}
      <span
        className={
          endpoint.namesAccount
            ? "transcript-handoff__model transcript-handoff__model--account"
            : "transcript-handoff__model"
        }
      >
        {endpoint.label}
      </span>
    </span>
  );
}

function readHandoff(
  entry: TranscriptHandoffEntry,
  providerGroups: ReadonlyArray<PickerGroup>,
  accounts: ReadonlyArray<HandoffAccount>,
) {
  const heading = HEADING_FOR_KIND[entry.kind];
  const route =
    entry.from !== undefined && entry.to !== undefined
      ? resolveRoute(providerGroups, accounts, entry.from, entry.to)
      : undefined;
  // A branch or fork that has run no turn of its own has no session to copy,
  // whichever accounts stand at its two ends.
  const note =
    entry.pending !== true
      ? entry.disclosure
      : entry.kind === "branch"
        ? PENDING_NOTE.branch
        : entry.kind === "fork"
          ? PENDING_NOTE.fork
          : route?.sessionMayBeCopied === true && entry.noSessionCopy !== true
            ? PENDING_NOTE["account-move"]
            : PENDING_NOTE["provider-switch"];
  const accessibleLabel =
    route === undefined
      ? heading
      : route.showToGlyph
        ? `${heading} from ${route.from.fullLabel} to ${route.to.fullLabel}`
        : `${heading} from ${route.from.label} to ${route.to.label}`;
  return { heading, route, note, accessibleLabel };
}

/**
 * Shared inline handoff boundary for folderless, folder, and checkout transcripts: a full-width
 * hairline with the transition's icon, label, and source-to-target models with their
 * provider marks, followed by the host's disclosure note when context was carried.
 * The composer draws the same boundary ahead of a message that will start a new
 * session.
 */
export function TranscriptHandoff(props: {
  readonly entry: TranscriptHandoffEntry;
  readonly providerGroups: ReadonlyArray<PickerGroup>;
}) {
  const { entry, providerGroups } = props;
  const accounts = useHostProviderAccounts();
  const { heading, route, note, accessibleLabel } = readHandoff(entry, providerGroups, accounts);

  return (
    <div
      className="transcript-handoff"
      data-handoff-kind={entry.kind}
      {...(entry.pending === true ? { "data-handoff-pending": "true" } : {})}
    >
      <OctantSeparatorWithLabel aria-label={accessibleLabel} className="transcript-handoff__rule">
        <span className="transcript-handoff__content">
          <span className="transcript-handoff__lead">
            <LeadIcon kind={entry.kind} />
            <span>{heading}</span>
          </span>
          {route === undefined ? null : (
            <span className="transcript-handoff__route">
              <HandoffEndpoint endpoint={route.from} showGlyph />
              <ArrowRight aria-hidden="true" className="transcript-handoff__arrow" size={12} />
              <HandoffEndpoint emphasized endpoint={route.to} showGlyph={route.showToGlyph} />
            </span>
          )}
        </span>
      </OctantSeparatorWithLabel>
      {note === undefined ? null : (
        <p className="transcript-handoff__note" role="note">
          {note}
        </p>
      )}
    </div>
  );
}

/**
 * What assistive technology hears for a boundary the next message will cross:
 * both ends, then the sentence under the hairline. The composer says it in
 * its status region, which is in the page before the boundary appears and
 * describes the prompt. A status mounted together with its text, as the
 * boundary's own note was, is not announced by every screen reader, and the
 * prompt no longer said it on focus.
 */
export function PendingHandoffAnnouncement(props: {
  readonly entry: TranscriptHandoffEntry;
  readonly providerGroups: ReadonlyArray<PickerGroup>;
}) {
  const accounts = useHostProviderAccounts();
  const { note, accessibleLabel } = readHandoff(props.entry, props.providerGroups, accounts);
  return <>{note === undefined ? accessibleLabel : `${accessibleLabel}. ${note}`}</>;
}
