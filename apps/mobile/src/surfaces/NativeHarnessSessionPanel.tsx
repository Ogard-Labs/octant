import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { harnessRetryStatusText, nativeHarnessApprovalSessionAnswer } from "@octant/domain";
import {
  answerMobileNativeHarnessQuestion,
  commandMobileNativeHarnessSession,
  decideMobileNativeHarnessApproval,
  loadMobileNativeHarnessSession,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { NativeHarnessQuestion } from "@octant/contracts";
import { useTheme } from "../../design-system";
import {
  forgetSettledQuestionnaireDrafts,
  heldQuestionnaireDraft,
  questionnaireDraftKey,
} from "../approvals/questionnaireDraft";
import { MOBILE_COPY } from "../copy";
import type { ThreadNotice } from "../inbox/thread/ResumeBar";
import { usePolledResource } from "../runtime/usePolledResource";
import { decideWithConfirmation, type BiometricAuthenticator } from "../security/BiometricGate";
import { createExpoBiometricAuthenticator } from "../security/expoBiometricAuthenticator";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { Text } from "../ui/Text";
import { AskCard, AskCardHead } from "./AskCard";
import { AskSlot } from "./AskSlot";
import {
  harnessSourceLine,
  NativeHarnessApprovalCard,
  NativeHarnessLostApprovalCard,
} from "./NativeHarnessApprovalCard";
import { NativeHarnessFollowUps, type StartedFollowUpThread } from "./NativeHarnessFollowUps";
import {
  QuestionnaireCard,
  questionCardAnswerText,
  type QuestionCardAnswer,
} from "./QuestionnaireCard";
import { t, tShared } from "../language/translate";

/** A stopped turn with nothing left to answer, as the thread's notices draw it. */
export type HarnessRecoveryNotice = ThreadNotice & { readonly busy: boolean };

export interface NativeHarnessSessionPanelProps {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  /** The thread's mode, which decides whose questions this panel answers. */
  readonly mode?: ThreadRoute;
  readonly watchingOnly?: boolean;
  readonly onCheckoutFileQuestions?: (requestIds: ReadonlyArray<string>) => void;
  /** The countdown to a provider retry, for the thread's working indicator. */
  readonly onRetryStatus?: (label: string | undefined) => void;
  /** A restart that stopped a turn while no approval of its own was waiting. */
  readonly onRecovery?: (notice: HarnessRecoveryNotice | undefined) => void;
  readonly onSeedDraft: (prompt: string, started: StartedFollowUpThread | undefined) => void;
  readonly onOpenThread: (thread: StartedFollowUpThread) => void;
  readonly refreshIntervalMs?: number;
  /** Confirms Allow on this phone; the device's own biometrics when absent. */
  readonly authenticator?: BiometricAuthenticator;
}

/**
 * What an Octant Harness session needs from the person, and nothing else: its
 * own and its children's permissions and questions, one ask at a time, the way
 * back after a restart, and the next tasks the lead suggested. How the session
 * is doing is the Agents pane's to say.
 */
export function NativeHarnessSessionPanel(props: NativeHarnessSessionPanelProps) {
  const { colors } = useTheme();
  const { transport, threadId } = props;
  const watchingOnly = props.watchingOnly === true;
  const deviceAuthenticator = useMemo(() => createExpoBiometricAuthenticator(), []);
  const authenticator = props.authenticator ?? deviceAuthenticator;
  const [fast, setFast] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resumeNote, setResumeNote] = useState<string>();
  const busyRef = useRef(false);

  const load = useCallback(
    () => loadMobileNativeHarnessSession({ transport, threadId }),
    [transport, threadId],
  );
  // A running turn is read more often so a short retry is not missed.
  const resource = usePolledResource(load, {
    intervalMs: props.refreshIntervalMs ?? (fast ? 1_000 : 8_000),
  });
  const view = resource.value;
  const stale = resource.error !== undefined;
  const sessionView =
    view === undefined || view === null || !("session" in view) ? undefined : view;
  const running =
    sessionView?.session.status === "running" ||
    (view !== undefined &&
      view !== null &&
      !("session" in view) &&
      (view.approvals.length > 0 || view.questions.length > 0));
  useEffect(() => setFast(running), [running]);

  // Every action goes through here: one at a time, and a failure comes back as
  // words instead of a silent no-op. The session is read again either way.
  const run = async (action: () => Promise<string | undefined>): Promise<string | undefined> => {
    if (watchingOnly || busyRef.current) return undefined;
    if (stale) return MOBILE_COPY.approvalSendFailed;
    busyRef.current = true;
    setBusy(true);
    try {
      return await action();
    } catch {
      return MOBILE_COPY.approvalSendFailed;
    } finally {
      busyRef.current = false;
      setBusy(false);
      void resource.reload();
    }
  };

  const { onRetryStatus } = props;
  const retrying = sessionView?.retrying;
  useEffect(() => {
    if (retrying === undefined || onRetryStatus === undefined) return;
    const say = () => onRetryStatus(tShared(harnessRetryStatusText(retrying, Date.now())));
    say();
    const timer = setInterval(say, 1_000);
    return () => {
      clearInterval(timer);
      onRetryStatus(undefined);
    };
  }, [onRetryStatus, retrying]);

  const draftKey = (questionId: string) =>
    questionnaireDraftKey(transport.hostId, "harness", threadId, questionId);
  useEffect(() => {
    if (view === undefined || view === null) return;
    forgetSettledQuestionnaireDrafts(
      questionnaireDraftKey(transport.hostId, "harness", threadId),
      view.questions
        .filter((question) => question.status === "pending")
        .map((question) =>
          questionnaireDraftKey(transport.hostId, "harness", threadId, String(question.id)),
        ),
    );
  }, [view, threadId, transport.hostId]);

  const approvals = (view?.approvals ?? []).filter((approval) => approval.status === "pending");
  // A restart ended the turn these were asked in. The computer takes no answer
  // to them until the session is resumed, so none is offered.
  const recovering = sessionView?.session.status === "recovery-required";
  const lost = recovering ? approvals.find((approval) => approval.source === undefined) : undefined;
  const asked = recovering
    ? approvals.filter((approval) => approval.source !== undefined)
    : approvals;
  const pending = recovering
    ? []
    : (view?.questions ?? []).filter((question) => question.status === "pending");
  // The computer refuses a secret from a paired device, so no field is drawn.
  const secrets = pending.filter((question) => question.secret === true);
  // Code mirrors the lead's question as a provider request. Only take over
  // that card for an advertised file capability, or to recover a held draft.
  const questions = pending.filter((question) => {
    if (question.secret === true) return false;
    if (
      props.mode === undefined ||
      props.mode === THREAD_ROUTE.folder ||
      question.source !== undefined
    )
      return true;
    if (props.mode !== THREAD_ROUTE.checkout || question.questionnaire === undefined) return false;
    return (
      (question.attachmentKinds?.length ?? 0) > 0 ||
      heldQuestionnaireDraft(draftKey(String(question.id)), question.questionnaire) !== undefined
    );
  });
  const mirrored = questions
    .filter((question) => question.source === undefined)
    .map((question) => String(question.id))
    .join("\n");
  const report = props.onCheckoutFileQuestions;
  useEffect(() => {
    if (props.mode === THREAD_ROUTE.checkout) report?.(mirrored === "" ? [] : mirrored.split("\n"));
  }, [props.mode, report, mirrored]);

  const resume = () => {
    if (sessionView === undefined) return;
    void run(async () => {
      const result = await commandMobileNativeHarnessSession({
        transport,
        threadId,
        kind: "resume-native-harness-session",
        sessionId: String(sessionView.session.id),
        expectedVersion: sessionView.session.version,
        continueInterrupted: true,
      });
      return result.ok ? undefined : (result.message ?? MOBILE_COPY.harnessRefused);
    }).then(setResumeNote);
  };
  // The notice is drawn above the composer, which the thread screen owns.
  const { onRecovery } = props;
  const announced = recovering && lost === undefined;
  const latestResume = useRef(resume);
  useLayoutEffect(() => {
    latestResume.current = resume;
  });
  useEffect(() => {
    if (!announced || onRecovery === undefined) return;
    onRecovery({
      icon: "refresh-outline",
      label: MOBILE_COPY.harnessRecovery,
      detail: resumeNote,
      busy,
      ...(watchingOnly
        ? {}
        : {
            action: {
              label: busy ? MOBILE_COPY.harnessResuming : MOBILE_COPY.harnessResume,
              onPress: () => latestResume.current(),
            },
          }),
    });
  }, [announced, busy, onRecovery, resumeNote, watchingOnly]);
  useEffect(() => {
    if (!announced || onRecovery === undefined) return;
    return () => onRecovery(undefined);
  }, [announced, onRecovery]);

  if (view === undefined || view === null) return null;

  // The computer takes a questionnaire's answer only as its JSON response, and
  // a plain question's as the words; either way it settles the question once.
  const sendAnswer = async (questionId: string, reply: QuestionCardAnswer) => {
    try {
      const result = await answerMobileNativeHarnessQuestion({
        transport,
        threadId,
        questionId,
        answer: questionCardAnswerText(reply),
        ...(reply.kind === "questionnaire" && reply.attachments !== undefined
          ? { attachments: reply.attachments }
          : {}),
      });
      return result?.kind === "question-answered"
        ? undefined
        : (result?.message ?? t("The answer was refused."));
    } finally {
      void resource.reload();
    }
  };
  const sourceOf = (question: NativeHarnessQuestion) =>
    question.source === undefined ? undefined : harnessSourceLine(question.source);
  const delivered = view.questions.findLast(
    (question) => question.status === "answered" && (question.answerAttachments?.length ?? 0) > 0,
  );
  const caption = [mobileTypography.caption, { color: colors.textSecondary }];

  return (
    <>
      {delivered === undefined ? null : (
        <View style={styles.receipts}>
          {delivered.answerAttachments?.map((receipt) => {
            const question = delivered.questionnaire?.questions.find(
              (item) => item.id === receipt.questionId,
            );
            return (
              <Text accessibilityLiveRegion="polite" key={receipt.attachmentId} style={caption}>
                {MOBILE_COPY.questionFileReceived(
                  question?.header ?? question?.prompt ?? delivered.prompt,
                  receipt.displayName,
                  receipt.byteLength,
                )}
              </Text>
            );
          })}
        </View>
      )}
      {watchingOnly || sessionView === undefined ? null : (
        <NativeHarnessFollowUps
          activatedIds={sessionView.activatedFollowUpIds.map(String)}
          busy={busy}
          followUps={sessionView.followUps}
          // What was said of one reply's suggestions goes with them.
          key={String(sessionView.followUps?.turnId ?? "none")}
          onOpenThread={props.onOpenThread}
          onSeedDraft={props.onSeedDraft}
          run={run}
          threadId={threadId}
          transport={transport}
        />
      )}
      {lost === undefined ? null : (
        <AskSlot key={String(lost.id)}>
          <NativeHarnessLostApprovalCard
            approval={lost}
            busy={busy}
            note={tShared(resumeNote)}
            onResume={watchingOnly ? undefined : resume}
          />
        </AskSlot>
      )}
      {asked.map((approval) => (
        <AskSlot key={String(approval.id)} requestId={String(approval.id)}>
          <NativeHarnessApprovalCard
            approval={approval}
            busy={busy}
            sessionAnswer={nativeHarnessApprovalSessionAnswer(approval, view.approvalAnswers)}
            onDecide={(decision, commandHosts) =>
              run(async () => {
                const send = () =>
                  decideMobileNativeHarnessApproval({
                    transport,
                    threadId,
                    approvalId: String(approval.id),
                    decision,
                    ...(commandHosts === undefined ? {} : { commandHosts }),
                  });
                // Denying is the safe direction, so only the two Allow answers
                // ask the person to confirm on this phone.
                if (decision !== "deny") {
                  const outcome = await decideWithConfirmation({
                    authenticator,
                    reason: "approve",
                    send,
                  });
                  if (outcome.status === "blocked") return outcome.message;
                  return refusalOf(outcome.value);
                }
                return refusalOf(await send());
              })
            }
            stale={stale}
            watchingOnly={watchingOnly}
          />
        </AskSlot>
      ))}
      {secrets.map((question) => {
        const source = sourceOf(question);
        return (
          <AskSlot key={String(question.id)} requestId={String(question.id)}>
            <AskCard testID="mobile-native-harness-secret">
              <AskCardHead kind="sign-in" />
              <Text style={[mobileTypography.rowLabel, { color: colors.textStrong }]}>
                {question.prompt}
              </Text>
              {source === undefined ? null : <Text style={caption}>{source}</Text>}
              <Text style={caption}>{MOBILE_COPY.proposalAnswerOnComputer}</Text>
            </AskCard>
          </AskSlot>
        );
      })}
      {questions.map((question) => (
        <AskSlot key={String(question.id)} requestId={String(question.id)}>
          <QuestionnaireCard
            ask={
              question.questionnaire === undefined
                ? { kind: "plain", prompt: question.prompt, options: question.options }
                : { kind: "questionnaire", questionnaire: question.questionnaire }
            }
            draftKey={draftKey(String(question.id))}
            fileContext={
              question.source === undefined &&
              props.mode !== THREAD_ROUTE.text &&
              question.questionnaire !== undefined
                ? {
                    threadId,
                    requestId: String(question.id),
                    kinds: question.attachmentKinds ?? [],
                    imageMediaTypes: question.imageMediaTypes,
                  }
                : undefined
            }
            onSend={(reply) => sendAnswer(String(question.id), reply)}
            source={sourceOf(question)}
            testID="mobile-native-harness-question"
            title={question.prompt}
            watchingOnly={watchingOnly || stale}
          />
          {stale ? (
            <Text
              style={[caption, styles.reconnecting]}
              testID="mobile-native-harness-reconnecting"
            >
              {MOBILE_COPY.approvalReconnecting}
            </Text>
          ) : null}
        </AskSlot>
      ))}
    </>
  );
}

function refusalOf(
  result: Awaited<ReturnType<typeof decideMobileNativeHarnessApproval>>,
): string | undefined {
  return result?.kind === "approval-decided"
    ? undefined
    : (result?.message ?? t("The decision was refused."));
}

const styles = StyleSheet.create({
  receipts: { gap: mobileSpacing.xs },
  reconnecting: { marginBottom: mobileSpacing.sm },
});
