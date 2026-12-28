import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet } from "react-native";
import { Text } from "../ui/Text";
import {
  decideMobileMemoryProposal,
  decideMobileRoutineProposal,
  listMobileMemoryProposals,
  listMobileRoutineProposals,
  type MobileProposalAnswer,
  type MobileProposalDecision,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { ProjectMemoryProposal } from "@octant/contracts";
import type { RoutineAgentRequest } from "@octant/contracts/automation";
import { accessLevelPhrase, routineScheduleLabel } from "@octant/domain";
import { useTheme } from "../../design-system";
import { ApprovalDecisionButtons } from "../approvals/ApprovalDecisionButtons";
import { MOBILE_COPY } from "../copy";
import { useAskFollow } from "../runtime/hostNotices";
import { usePolledResource, type PolledResource } from "../runtime/usePolledResource";
import { decideWithConfirmation, type BiometricAuthenticator } from "../security/BiometricGate";
import { createExpoBiometricAuthenticator } from "../security/expoBiometricAuthenticator";
import { mobileTypography } from "../theme/tokens";
import { OutsideContentNote } from "./OutsideContentNote";
import { AskCard, AskCardHead } from "./AskCard";
import { AskSlot } from "./AskSlot";
import { spokenLabels, spokenLocale, t, tShared } from "../language/translate";

export interface AgentProposalCardProps {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  /**
   * What the host said of this session. The decision routes take an answer
   * only from a device the host's own person paired; any other session is
   * shown the proposal and told to answer it on the computer.
   */
  readonly actsAsHostPerson: boolean;
  readonly refreshIntervalMs?: number;
  /** Confirms a Save or Create on this phone; the device's own biometrics when absent. */
  readonly authenticator?: BiometricAuthenticator;
}

/**
 * A change to Project memory this phone's turn asked for, as the desktop card
 * shows it: exactly what would be written, and nothing changes until Save.
 */
export function MemoryProposalCard(props: AgentProposalCardProps) {
  const { transport, threadId } = props;
  const load = useCallback(
    () => listMobileMemoryProposals({ transport, threadId }),
    [transport, threadId],
  );
  // A waiting proposal holds the turn's tool call, so it is read often while
  // the phone is in front of someone.
  const resource = usePolledResource(load, {
    intervalMs: props.refreshIntervalMs ?? 2_000,
    follow: useAskFollow(transport.hostId),
  });
  const answer = useProposalAnswer(props, resource, (proposalId, decision) =>
    decideMobileMemoryProposal({ transport, proposalId, decision }),
  );
  const pendingList = (resource.value ?? []).filter(
    (item) => answer.answeredId !== String(item.proposalId),
  );
  if (pendingList.length === 0) {
    return answer.failure === undefined ? null : (
      <ProposalFailureNote
        message={tShared(answer.failure)}
        onDismiss={answer.dismissFailure}
        testID="mobile-memory-proposal-failed"
      />
    );
  }
  return (
    <>
      {answer.failure === undefined ? null : (
        <ProposalFailureNote
          message={tShared(answer.failure)}
          onDismiss={answer.dismissFailure}
          testID="mobile-memory-proposal-failed"
        />
      )}
      {pendingList.map((pending) => {
        const { change } = pending;
        return (
          <ProposalFrame
            key={String(pending.proposalId)}
            requestId={String(pending.proposalId)}
            allowLabel={change.kind === "retract" ? t("Retract") : t("Save to memory")}
            answer={answer}
            denyLabel={t("Decline")}
            detail={t(
              "Every later thread in this Project starts with this memory. It is marked as written by an agent.",
            )}
            onDecide={(decision) => void answer.decide(String(pending.proposalId), decision)}
            props={props}
            stale={resource.error !== undefined}
            summary={memorySummary(change)}
            testID="mobile-memory-proposal"
          >
            {change.kind === "supersede" ? (
              <ProposalText>{t`Replaces: ${change.previousContent}`}</ProposalText>
            ) : null}
            {change.kind === "retract" ? (
              <ProposalText>{t`Reason: ${change.reason}`}</ProposalText>
            ) : null}
            <ProposalText strong>{change.content}</ProposalText>
            {pending.outsideContent === undefined ? null : (
              <OutsideContentNote outsideContent={pending.outsideContent} />
            )}
          </ProposalFrame>
        );
      })}
    </>
  );
}

/**
 * A routine this phone's turn proposed, or its request to pause or archive
 * one, as the desktop card shows it: what would run and when, and nothing
 * exists or changes until the person confirms.
 */
export function RoutineProposalCard(props: AgentProposalCardProps) {
  const { transport, threadId } = props;
  const load = useCallback(
    () => listMobileRoutineProposals({ transport, threadId }),
    [transport, threadId],
  );
  const resource = usePolledResource(load, {
    intervalMs: props.refreshIntervalMs ?? 2_000,
    follow: useAskFollow(transport.hostId),
  });
  const answer = useProposalAnswer(props, resource, (proposalId, decision) =>
    decideMobileRoutineProposal({ transport, proposalId, decision }),
  );
  const pendingList = (resource.value ?? []).filter(
    (item) => answer.answeredId !== String(item.proposalId),
  );
  if (pendingList.length === 0) {
    return answer.failure === undefined ? null : (
      <ProposalFailureNote
        message={tShared(answer.failure)}
        onDismiss={answer.dismissFailure}
        testID="mobile-routine-proposal-failed"
      />
    );
  }
  return (
    <>
      {answer.failure === undefined ? null : (
        <ProposalFailureNote
          message={tShared(answer.failure)}
          onDismiss={answer.dismissFailure}
          testID="mobile-routine-proposal-failed"
        />
      )}
      {pendingList.map((pending) => {
        const words = routineWords(pending);
        return (
          <ProposalFrame
            key={String(pending.proposalId)}
            requestId={String(pending.proposalId)}
            allowLabel={words.allowLabel}
            answer={answer}
            denyLabel={words.denyLabel}
            detail={tShared(words.detail)}
            onDecide={(decision) => void answer.decide(String(pending.proposalId), decision)}
            props={props}
            stale={resource.error !== undefined}
            summary={tShared(words.summary)}
            testID="mobile-routine-proposal"
          >
            <ProposalText strong>{pending.displayName}</ProposalText>
            {words.body === undefined ? null : <ProposalText>{words.body}</ProposalText>}
          </ProposalFrame>
        );
      })}
    </>
  );
}

interface ProposalAnswerState {
  readonly busy: boolean;
  readonly note: string | undefined;
  /** The proposal this card answered, hidden until the host's list drops it. */
  readonly answeredId: string | undefined;
  /**
   * A change the host could not apply, said where the card was until the
   * person dismisses it or leaves the screen.
   */
  readonly failure: string | undefined;
  readonly dismissFailure: () => void;
  readonly decide: (proposalId: string, decision: MobileProposalDecision) => Promise<void>;
}

function useProposalAnswer(
  props: AgentProposalCardProps,
  resource: PolledResource<unknown>,
  send: (proposalId: string, decision: MobileProposalDecision) => Promise<MobileProposalAnswer>,
): ProposalAnswerState {
  const deviceAuthenticator = useMemo(() => createExpoBiometricAuthenticator(), []);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [note, setNote] = useState<string>();
  const [answeredId, setAnsweredId] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const decide = async (proposalId: string, decision: MobileProposalDecision) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNote(undefined);
    setFailure(undefined);
    try {
      const deliver = () => send(proposalId, decision);
      // Declining is the safe direction, so only a confirm asks this phone first.
      const outcome =
        decision === "decline"
          ? { status: "sent" as const, value: await deliver() }
          : await decideWithConfirmation({
              authenticator: props.authenticator ?? deviceAuthenticator,
              reason: "approve",
              send: deliver,
            });
      if (outcome.status === "blocked") setNote(outcome.message);
      else if (outcome.value.status === "refused") setNote(MOBILE_COPY.proposalAnswerOnComputer);
      else if (outcome.value.status === "unrecorded") {
        // The host kept the proposal, so the card stays answerable and the
        // failure reads above it until dismissed or retried.
        setFailure(outcome.value.message);
      } else {
        // Every answer the host took, and a proposal already gone, leaves its
        // list. A confirmed change the host could not apply says why where the
        // card was: withdrawing the card alone would lose the reason.
        setAnsweredId(proposalId);
        if (outcome.value.status === "not-applied") {
          setFailure(MOBILE_COPY.proposalNotSaved(outcome.value.message));
        }
      }
    } catch {
      setNote(MOBILE_COPY.approvalSendFailed);
    } finally {
      inFlight.current = false;
      setBusy(false);
      void resource.reload();
    }
  };
  return { busy, note, answeredId, failure, dismissFailure: () => setFailure(undefined), decide };
}

function ProposalFrame(props: {
  readonly requestId: string;
  readonly props: AgentProposalCardProps;
  readonly testID: string;
  readonly summary: string;
  readonly detail: string | undefined;
  readonly allowLabel: string;
  readonly denyLabel: string;
  readonly answer: ProposalAnswerState;
  readonly stale: boolean;
  readonly onDecide: (decision: MobileProposalDecision) => void;
  readonly children: ReactNode;
}) {
  const { colors } = useTheme();
  const caption = { ...mobileTypography.caption, color: colors.textSecondary };
  return (
    <AskSlot requestId={props.requestId}>
      <AskCard testID={props.testID}>
        <AskCardHead kind="proposal" />
        <Text style={[mobileTypography.rowLabel, { color: colors.textStrong }]}>
          {tShared(props.summary)}
        </Text>
        {props.children}
        {props.detail === undefined ? null : <Text style={caption}>{tShared(props.detail)}</Text>}
        {props.props.actsAsHostPerson ? (
          <ApprovalDecisionButtons
            allowLabel={props.allowLabel}
            busy={props.answer.busy || props.stale}
            denyLabel={props.denyLabel}
            onAllow={() => props.onDecide("confirm")}
            onDeny={() => props.onDecide("decline")}
          />
        ) : (
          <Text style={caption}>{MOBILE_COPY.proposalAnswerOnComputer}</Text>
        )}
        {props.stale || props.answer.note !== undefined ? (
          <Text accessibilityLiveRegion="polite" style={caption}>
            {props.stale ? MOBILE_COPY.approvalReconnecting : tShared(props.answer.note)}
          </Text>
        ) : null}
      </AskCard>
    </AskSlot>
  );
}

/** Where a withdrawn card was: why the host saved nothing, until dismissed. */
function ProposalFailureNote(props: {
  readonly message: string;
  readonly onDismiss: () => void;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  return (
    <AskCard testID={props.testID}>
      <Text
        accessibilityLiveRegion="polite"
        style={[mobileTypography.body, { color: colors.textPrimary }]}
      >
        {tShared(props.message)}
      </Text>
      <Pressable
        accessibilityRole="button"
        hitSlop={8}
        onPress={props.onDismiss}
        style={styles.quiet}
        testID={`${props.testID}-dismiss`}
      >
        <Text style={[mobileTypography.body, { color: colors.textSecondary }]}>
          {MOBILE_COPY.proposalFailureDismiss}
        </Text>
      </Pressable>
    </AskCard>
  );
}

function ProposalText(props: { readonly children: ReactNode; readonly strong?: boolean }) {
  const { colors } = useTheme();
  return (
    <Text
      style={[
        mobileTypography.caption,
        { color: props.strong === true ? colors.textPrimary : colors.textSecondary },
      ]}
    >
      {props.children}
    </Text>
  );
}

const MEMORY_SAVE = {
  decision: t("Save a decision to Project memory?"),
  fact: t("Save a fact to Project memory?"),
  preference: t("Save a preference to Project memory?"),
  summary: t("Save a summary to Project memory?"),
  outcome: t("Save an outcome to Project memory?"),
} as const;

function memorySummary(change: ProjectMemoryProposal["change"]): string {
  switch (change.kind) {
    case "create":
      return MEMORY_SAVE[change.memoryKind];
    case "supersede":
      return t("Replace a Project memory entry?");
    case "retract":
      return t("Retract a Project memory entry?");
  }
}

function routineWords(request: RoutineAgentRequest): {
  readonly summary: string;
  readonly body: string | undefined;
  readonly detail: string | undefined;
  readonly allowLabel: string;
  readonly denyLabel: string;
} {
  if ("kind" in request) {
    if (request.kind === "routine-finish-wait-proposal") {
      const id = String(request.targetThreadId).slice(0, 8);
      const targetRef =
        request.targetMemberId === undefined
          ? t`thread ${id}`
          : t`thread ${id} on another computer`;
      const effectText =
        request.action === "same-thread"
          ? request.mode === THREAD_ROUTE.text
            ? t("It sends this prompt as a new turn in this thread.")
            : t(
                "It sends this prompt as a new turn in this thread, at this thread's level when it runs.",
              )
          : request.action === "run-routine"
            ? t("It runs that automation once more, at the level it already has.")
            : t("It starts a new thread in this Project with this prompt, asking first.");
      return {
        summary: t`Wait for ${targetRef}? The agent asks.`,
        body: request.taskPrompt,
        detail:
          request.condition === "done"
            ? t`Once, when ${targetRef} is settled. ${effectText}`
            : t`Once, when ${targetRef} finishes its turn. ${effectText}`,
        allowLabel: request.action === "run-routine" ? t("Arm wait") : t("Arm follow-up"),
        denyLabel: t("Decline"),
      };
    }
    const followUp = request.targetPolicy === "same-thread";
    const allowLabel =
      request.change === "pause"
        ? t("Pause automation")
        : followUp
          ? t("Cancel follow-up")
          : t("Archive automation");
    return {
      summary: t`${allowLabel}? The agent asks.`,
      body: request.reason,
      detail:
        request.change === "pause"
          ? t("It stops until you resume it in Automations.")
          : followUp
            ? t("Its scheduled turn will not be sent.")
            : t("It stops for good. Its run history stays in Automations."),
      allowLabel,
      denyLabel: t("Keep it"),
    };
  }
  const inThisThread = request.targetPolicy === "same-thread";
  const followUp = inThisThread && request.trigger.kind === "once";
  const firstRunAt = new Date(request.firstRunAt);
  const firstRun = firstRunAt.toLocaleString(spokenLocale());
  // A weekly routine repeats in its trigger's zone, which can be a country
  // away from the phone: name it, and name the phone's zone on the first run
  // when it is another zone's clock the time is shown in.
  const scheduleZone =
    request.trigger.kind === "weekly-local"
      ? ` ${shortZoneName(request.trigger.timeZone, firstRunAt)}`
      : "";
  const firstRunZone =
    request.trigger.kind === "weekly-local" &&
    resolvedTimeZone(request.trigger.timeZone) !== resolvedTimeZone(undefined)
      ? ` ${shortZoneName(undefined, firstRunAt)}`
      : "";
  // The proposing turn's level, stored on the proposal; a text thread has none.
  // Without one, a run in this thread takes the thread's level and a new thread asks first.
  const levelClause =
    request.mode === THREAD_ROUTE.text
      ? ""
      : request.runLevel !== undefined
        ? `, ${accessLevelPhrase(request.runLevel)}`
        : inThisThread
          ? t(", at this thread's level when it runs")
          : t(", asking first");
  const playbookClause =
    request.playbookName === undefined
      ? ""
      : t` Each run first starts the playbook ${request.playbookName}.`;
  const missedClause =
    request.missedRunPolicy === "skip"
      ? t(" Missed runs are skipped.")
      : request.missedRunPolicy === "run-once"
        ? t(" Runs once if missed while asleep.")
        : "";
  return {
    summary: followUp ? t("Schedule a follow-up here?") : t("Create this automation?"),
    body: request.taskPrompt,
    detail: followUp
      ? t`Once, ${firstRun}. It sends this prompt as a new turn in this thread${levelClause}.${playbookClause}${missedClause}`
      : inThisThread
        ? request.sessionPolicy === "fresh-each-run"
          ? t`${routineScheduleLabel(request.trigger, spokenLabels())}${scheduleZone} · First run ${firstRun}${firstRunZone}. Each run is a new turn in this thread on a fresh session with this prompt${levelClause}.${playbookClause}${missedClause}`
          : t`${routineScheduleLabel(request.trigger, spokenLabels())}${scheduleZone} · First run ${firstRun}${firstRunZone}. Each run is a new turn in this thread with this prompt${levelClause}.${playbookClause}${missedClause}`
        : t`${routineScheduleLabel(request.trigger, spokenLabels())}${scheduleZone} · First run ${firstRun}${firstRunZone}. Each run starts a new thread in this Project with this prompt${levelClause}.${playbookClause}${missedClause}`,
    allowLabel: followUp ? t("Schedule follow-up") : t("Create automation"),
    denyLabel: t("Decline"),
  };
}

/** The zone a clock time is read in, as people see it ("CET", "GMT+1"). */
function shortZoneName(timeZone: string | undefined, at: Date): string {
  const part = new Intl.DateTimeFormat("en-US", {
    ...(timeZone === undefined ? {} : { timeZone }),
    timeZoneName: "short",
  })
    .formatToParts(at)
    .find((entry) => entry.type === "timeZoneName");
  return part?.value ?? timeZone ?? "";
}

/** Canonical IANA id, so a routine's zone and the phone's still compare as one. */
function resolvedTimeZone(timeZone: string | undefined): string {
  return new Intl.DateTimeFormat(
    "en-US",
    timeZone === undefined ? {} : { timeZone },
  ).resolvedOptions().timeZone;
}

const styles = StyleSheet.create({
  quiet: { minHeight: 44, alignItems: "center", justifyContent: "center" },
});
