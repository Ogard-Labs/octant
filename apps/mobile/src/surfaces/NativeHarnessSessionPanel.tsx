import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  harnessRetryStatusText,
  nativeHarnessSessionHeld,
  nativeHarnessStatusLabel,
  nativeHarnessTaskLabel,
  sessionStatsInputOf,
  threadStatsLine,
} from "@octant/domain";
import * as Clipboard from "expo-clipboard";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import {
  activateMobileNativeHarnessFollowUp,
  answerMobileNativeHarnessQuestion,
  commandMobileNativeHarnessSession,
  decideMobileNativeHarnessApproval,
  loadMobileNativeHarnessSession,
  previewMobileNativeHarnessFollowUp,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { NativeHarnessFollowUpPreview } from "@octant/contracts";
import { GlassChip, radii, useTheme } from "../../design-system";
import { ApprovalDecisionButtons } from "../approvals/ApprovalDecisionButtons";
import { MOBILE_COPY } from "../copy";
import { usePolledResource } from "../runtime/usePolledResource";
import {
  decideWithConfirmation,
  type BiometricAuthenticator,
  type ConfirmedSendResult,
} from "../security/BiometricGate";
import { createExpoBiometricAuthenticator } from "../security/expoBiometricAuthenticator";
import { OutsideContentNote } from "./OutsideContentNote";
import { AskCard, AskCardHead, AskWell } from "./AskCard";
import { AskSlot } from "./AskSlot";
import {
  QuestionnaireCard,
  questionCardAnswerText,
  type QuestionCardAnswer,
} from "./QuestionnaireCard";
import {
  forgetSettledQuestionnaireDrafts,
  heldQuestionnaireDraft,
  questionnaireDraftKey,
} from "../approvals/questionnaireDraft";

function harnessDraftKey(
  transport: MobileRemoteTransport,
  threadId: string,
  questionId: string,
): string {
  return questionnaireDraftKey(transport.hostId, "harness", threadId, questionId);
}
import { mobileSpacing, mobileTypography } from "../theme/tokens";

export interface NativeHarnessSessionPanelProps {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  /** The thread's mode, which decides whose questions this panel answers. */
  readonly mode?: "chat" | "work" | "code";
  readonly watchingOnly?: boolean;
  readonly onCodeFileQuestions?: (requestIds: ReadonlyArray<string>) => void;
  readonly refreshIntervalMs?: number;
  /** Confirms Allow on this phone; the device's own biometrics when absent. */
  readonly authenticator?: BiometricAuthenticator;
}

/**
 * The thread's harness session on the phone: status, the lead's model, the
 * last routing decisions, what the advisor did, and the follow-ups the lead
 * suggested. A follow-up is previewed and confirmed here exactly as on the
 * desktop; the host records the activation and the prompt is shown for the
 * person to carry into the thread they create.
 */
export function NativeHarnessSessionPanel(props: NativeHarnessSessionPanelProps) {
  const { colors } = useTheme();
  const deviceAuthenticator = useMemo(() => createExpoBiometricAuthenticator(), []);
  const authenticator = props.authenticator ?? deviceAuthenticator;
  const [preview, setPreview] = useState<NativeHarnessFollowUpPreview>();
  const [note, setNote] = useState<string>();
  const [approvalSelection, setApprovalSelection] = useState<string>();
  const [questionSelection, setQuestionSelection] = useState<string>();
  const [nowMs, setNowMs] = useState(() => Date.now());
  // Hosts ticked on a marked thread's command, for the approval they were ticked on.
  const [tickedHosts, setTickedHosts] = useState<{
    readonly approvalId: string;
    readonly keys: ReadonlySet<string>;
  }>();

  const [fast, setFast] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const load = useCallback(async () => {
    const next = await loadMobileNativeHarnessSession({
      transport: props.transport,
      threadId: props.threadId,
    });
    return next;
  }, [props.transport, props.threadId]);

  // A running turn is read more often so a short retry is not missed.
  const resource = usePolledResource(load, {
    intervalMs: props.refreshIntervalMs ?? (fast ? 1_000 : 8_000),
  });
  const view = resource.value;
  const sessionView =
    view === undefined || view === null || !("session" in view) ? undefined : view;
  const running =
    sessionView?.session.status === "running" ||
    (view !== undefined &&
      view !== null &&
      !("session" in view) &&
      (view.approvals.length > 0 || view.questions.length > 0));
  useEffect(() => setFast(running), [running]);

  // Every host action goes through here: one at a time, a failure becomes a
  // note instead of a silent no-op, and the view is re-read either way.
  const run = async (action: () => Promise<string | undefined>) => {
    if (props.watchingOnly === true || busyRef.current || resource.error !== undefined) return;
    busyRef.current = true;
    setBusy(true);
    try {
      setNote(await action());
    } catch {
      setNote(MOBILE_COPY.approvalSendFailed);
    } finally {
      busyRef.current = false;
      setBusy(false);
      void resource.reload();
    }
  };

  useEffect(() => {
    if (sessionView?.retrying === undefined) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [sessionView?.retrying]);

  useEffect(() => {
    if (view === undefined || view === null) return;
    forgetSettledQuestionnaireDrafts(
      questionnaireDraftKey(props.transport.hostId, "harness", props.threadId),
      view.questions
        .filter((question) => question.status === "pending")
        .map((question) => harnessDraftKey(props.transport, props.threadId, String(question.id))),
    );
  }, [view, props.threadId, props.transport]);

  // Code mirrors the lead's question as a provider request. Only take over
  // that card for an advertised file capability, or to recover a held draft.
  const questions = (view?.questions ?? []).filter((question) => {
    if (question.status !== "pending") return false;
    if (props.mode === undefined || props.mode === "work" || question.source !== undefined)
      return true;
    if (props.mode !== "code" || question.questionnaire === undefined || question.secret === true)
      return false;
    return (
      (question.attachmentKinds?.length ?? 0) > 0 ||
      heldQuestionnaireDraft(
        harnessDraftKey(props.transport, props.threadId, String(question.id)),
        question.questionnaire,
      ) !== undefined
    );
  });
  const mirrored = questions
    .filter((question) => question.source === undefined)
    .map((question) => String(question.id))
    .join("\n");
  const report = props.onCodeFileQuestions;
  useEffect(() => {
    if (props.mode === "code") report?.(mirrored === "" ? [] : mirrored.split("\n"));
  }, [props.mode, report, mirrored]);
  if (view === undefined || view === null) return null;
  const delivered = view.questions.findLast(
    (question) => question.status === "answered" && (question.answerAttachments?.length ?? 0) > 0,
  );
  const approvals = view.approvals?.filter((approval) => approval.status === "pending") ?? [];
  const pendingQuestion =
    questions.find((item) => String(item.id) === questionSelection) ?? questions[0];
  const pendingApproval =
    approvals.find((item) => String(item.id) === approvalSelection) ?? approvals[0];
  const hostKey = (entry: { readonly host: string; readonly port: number }) =>
    `${entry.host}:${String(entry.port)}`;
  const listedHosts = pendingApproval?.commandHosts;
  const ticked =
    pendingApproval !== undefined && tickedHosts?.approvalId === String(pendingApproval.id)
      ? tickedHosts.keys
      : new Set((listedHosts ?? []).filter((entry) => entry.preselected).map(hostKey));
  const toggleHost = (key: string) => {
    if (pendingApproval === undefined) return;
    const keys = new Set(ticked);
    if (keys.has(key)) keys.delete(key);
    else keys.add(key);
    setTickedHosts({ approvalId: String(pendingApproval.id), keys });
  };
  const decide = (decision: "approve" | "approve-always" | "deny") => {
    if (pendingApproval === undefined) return;
    void run(async () => {
      const send = () =>
        decideMobileNativeHarnessApproval({
          transport: props.transport,
          threadId: props.threadId,
          approvalId: String(pendingApproval.id),
          decision,
          ...(listedHosts === undefined || decision !== "approve"
            ? {}
            : {
                commandHosts: listedHosts
                  .filter((entry) => ticked.has(hostKey(entry)))
                  .map((entry) => ({ host: entry.host, port: entry.port })),
              }),
        });
      // Denying is the safe direction, so only the two Allow answers ask the
      // person to confirm on this phone.
      const outcome: ConfirmedSendResult<Awaited<ReturnType<typeof send>>> =
        decision === "deny"
          ? { status: "sent", value: await send() }
          : await decideWithConfirmation({ authenticator, reason: "approve", send });
      if (outcome.status === "blocked") return outcome.message;
      const result = outcome.value;
      return result?.kind === "approval-decided"
        ? undefined
        : (result?.message ?? "The decision was refused.");
    });
  };
  // The host takes a questionnaire's answer only as its JSON response, and a
  // plain question's as the words; either way it settles the question once.
  const sendAnswer = async (questionId: string, reply: QuestionCardAnswer) => {
    try {
      const result = await answerMobileNativeHarnessQuestion({
        transport: props.transport,
        threadId: props.threadId,
        questionId,
        answer: questionCardAnswerText(reply),
        ...(reply.kind === "questionnaire" && reply.attachments !== undefined
          ? { attachments: reply.attachments }
          : {}),
      });
      return result?.kind === "question-answered"
        ? undefined
        : (result?.message ?? "The answer was refused.");
    } finally {
      void resource.reload();
    }
  };
  // The same words the desktop composer and the terminal footer use, read-only.
  const stats = sessionView === undefined ? "" : threadStatsLine(sessionStatsInputOf(sessionView));
  const lastRoute = sessionView?.routes.at(-1);
  const lastIntervention = sessionView?.interventions.at(-1);

  const hasPendingAsk = approvals.length > 0 || questions.length > 0;
  const card = (
    <AskCard testID="mobile-native-harness">
      {sessionView === undefined ? (
        <AskCardHead
          kind={approvals.length > 0 ? "permission" : "question"}
          label="Child requests"
        />
      ) : (
        <>
          <View style={styles.row}>
            <AskCardHead
              kind={
                approvals.length > 0 ? "permission" : questions.length > 0 ? "question" : "proposal"
              }
              label="Native harness"
            />
            <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
              {nativeHarnessStatusLabel(sessionView.session.status)}
            </Text>
            {props.watchingOnly === true ? null : (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                hitSlop={12}
                onPress={() => {
                  const paused = nativeHarnessSessionHeld(sessionView.session.status);
                  void run(async () => {
                    const result = await commandMobileNativeHarnessSession({
                      transport: props.transport,
                      threadId: props.threadId,
                      kind: paused
                        ? "resume-native-harness-session"
                        : "pause-native-harness-session",
                      sessionId: String(sessionView.session.id),
                      expectedVersion: sessionView.session.version,
                      ...(sessionView.session.status === "recovery-required"
                        ? { continueInterrupted: true }
                        : {}),
                    });
                    return result.ok ? undefined : (result.message ?? "The host refused that.");
                  });
                }}
                testID="mobile-native-harness-pause"
              >
                <Text style={[mobileTypography.caption, { color: colors.textPrimary }]}>
                  {nativeHarnessSessionHeld(sessionView.session.status) ? "Resume" : "Pause"}
                </Text>
              </Pressable>
            )}
          </View>
          <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
            {String(sessionView.session.lead.modelId)} · {sessionView.session.turnsRun} turns ·{" "}
            {sessionView.session.cutovers} context cuts
          </Text>
          {stats.length === 0 ? null : (
            <Text
              style={[mobileTypography.caption, { color: colors.textSecondary }]}
              testID="mobile-native-harness-stats"
            >
              {stats}
            </Text>
          )}
          {sessionView.session.detail === undefined ? null : (
            <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
              {sessionView.session.detail}
            </Text>
          )}
          {sessionView.retrying === undefined ? null : (
            <Text
              style={[mobileTypography.caption, { color: colors.textSecondary }]}
              testID="mobile-native-harness-retry"
            >
              {harnessRetryStatusText(sessionView.retrying, nowMs)}
            </Text>
          )}
        </>
      )}
      {approvals.length < 2 ? null : (
        <View style={styles.chips}>
          {approvals.map((item, index) => (
            <GlassChip
              key={String(item.id)}
              active={item.id === pendingApproval?.id}
              label={`Approval ${index + 1}`}
              onPress={() => setApprovalSelection(String(item.id))}
            />
          ))}
        </View>
      )}
      {pendingApproval === undefined ? null : (
        <View
          style={[styles.question, { borderColor: colors.border }]}
          testID="mobile-native-harness-approval"
        >
          {pendingApproval.source === undefined ? null : (
            <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
              Child {String(pendingApproval.source.runId).slice(0, 8)} ·{" "}
              {pendingApproval.source.providerName ??
                String(pendingApproval.source.providerInstanceId)}{" "}
              · {pendingApproval.source.modelId} ·{" "}
              {pendingApproval.source.targetFolder ?? "No folder reported"}
            </Text>
          )}
          <AskWell
            copyable
            value={`${pendingApproval.toolName} · ${pendingApproval.summary.replace(/^[a-z-]+: /, "")}`}
          />
          <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
            {pendingApproval.source === undefined
              ? MOBILE_COPY.approvalAskedPlain
              : MOBILE_COPY.approvalChildAsked}
          </Text>
          {pendingApproval.outsideContent === undefined ? null : (
            <OutsideContentNote outsideContent={pendingApproval.outsideContent} />
          )}
          {listedHosts === undefined ? null : (
            <>
              <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
                {listedHosts.length === 0
                  ? "This command can reach no host: this thread and its Project allow none."
                  : props.watchingOnly === true
                    ? "Hosts offered for this command."
                    : "This command can reach only the hosts you select, and only while it runs."}
              </Text>
              {listedHosts.length === 0 ? null : (
                <View style={styles.chips} testID="mobile-native-harness-command-hosts">
                  {listedHosts.map((entry) => {
                    const key = hostKey(entry);
                    const label = entry.port === 443 ? entry.host : key;
                    return props.watchingOnly === true ? (
                      <Text
                        key={key}
                        style={[mobileTypography.caption, { color: colors.textSecondary }]}
                      >
                        {label}
                      </Text>
                    ) : (
                      <GlassChip
                        active={ticked.has(key)}
                        key={key}
                        label={label}
                        onPress={() => toggleHost(key)}
                      />
                    );
                  })}
                </View>
              )}
            </>
          )}
          {/* A child request is never remembered, and neither is a call after
              the thread took in outside content. Offering the session choice
              there would describe a decision the host ignores. */}
          {props.watchingOnly === true ? null : (
            <ApprovalDecisionButtons
              busy={busy || resource.error !== undefined}
              onAllow={() => decide("approve")}
              onAllowSession={
                pendingApproval.source === undefined && pendingApproval.singleUse !== true
                  ? () => decide("approve-always")
                  : undefined
              }
              onDeny={() => decide("deny")}
            />
          )}
        </View>
      )}
      {delivered?.answerAttachments?.map((receipt) => {
        const question = delivered.questionnaire?.questions.find(
          (item) => item.id === receipt.questionId,
        );
        return (
          <Text
            key={receipt.attachmentId}
            accessibilityLiveRegion="polite"
            style={[mobileTypography.caption, { color: colors.textSecondary }]}
          >
            {MOBILE_COPY.questionFileReceived(
              question?.header ?? question?.prompt ?? delivered.prompt,
              receipt.displayName,
              receipt.byteLength,
            )}
          </Text>
        );
      })}
      {questions.length < 2 ? null : (
        <View style={styles.chips}>
          {questions.map((item, index) => (
            <GlassChip
              key={String(item.id)}
              active={item.id === pendingQuestion?.id}
              label={`Question ${index + 1}`}
              onPress={() => setQuestionSelection(String(item.id))}
            />
          ))}
        </View>
      )}
      {pendingQuestion === undefined ? null : (
        <QuestionnaireCard
          ask={
            pendingQuestion.questionnaire === undefined
              ? { kind: "plain", prompt: pendingQuestion.prompt, options: pendingQuestion.options }
              : { kind: "questionnaire", questionnaire: pendingQuestion.questionnaire }
          }
          draftKey={harnessDraftKey(props.transport, props.threadId, String(pendingQuestion.id))}
          embedded
          fileContext={
            pendingQuestion.source === undefined &&
            pendingQuestion.secret !== true &&
            props.mode !== "chat" &&
            pendingQuestion.questionnaire !== undefined
              ? {
                  threadId: props.threadId,
                  requestId: String(pendingQuestion.id),
                  kinds: pendingQuestion.attachmentKinds ?? [],
                  imageMediaTypes: pendingQuestion.imageMediaTypes,
                }
              : undefined
          }
          key={String(pendingQuestion.id)}
          onSend={(reply) => sendAnswer(String(pendingQuestion.id), reply)}
          source={
            pendingQuestion.source === undefined
              ? undefined
              : `Child ${String(pendingQuestion.source.runId).slice(0, 8)} · ${
                  pendingQuestion.source.providerName ??
                  String(pendingQuestion.source.providerInstanceId)
                } · ${pendingQuestion.source.targetFolder ?? "No folder reported"}`
          }
          testID="mobile-native-harness-question"
          title={pendingQuestion.prompt}
          watchingOnly={props.watchingOnly === true || resource.error !== undefined}
        />
      )}
      {sessionView === undefined ? null : (
        <>
          {(sessionView.tasks ?? []).map((task, index) => (
            <Text
              key={index}
              style={[mobileTypography.caption, { color: colors.textSecondary }]}
              testID="mobile-native-harness-task"
            >
              {nativeHarnessTaskLabel(task.status)}: {task.title}
            </Text>
          ))}
          {lastRoute === undefined ? null : (
            <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
              {lastRoute.job} →{" "}
              {lastRoute.kind === "inherited-parent" ? "parent" : String(lastRoute.slotId)}:{" "}
              {lastRoute.kind}
            </Text>
          )}
          {lastIntervention === undefined ? null : (
            <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
              advisor {lastIntervention.kind}:{" "}
              {lastIntervention.kind === "redirect"
                ? lastIntervention.instruction
                : lastIntervention.kind === "second-opinion"
                  ? lastIntervention.answer
                  : lastIntervention.reason}
            </Text>
          )}
          {props.watchingOnly === true ||
          sessionView.followUps === undefined ||
          sessionView.followUps.suggestions.length === 0 ? null : (
            <View style={styles.chips}>
              {sessionView.followUps.suggestions.map((suggestion) => (
                <GlassChip
                  active={sessionView.activatedFollowUpIds.includes(suggestion.id)}
                  key={String(suggestion.id)}
                  label={suggestion.title}
                  onPress={() => {
                    void run(async () => {
                      const result = await previewMobileNativeHarnessFollowUp({
                        transport: props.transport,
                        threadId: props.threadId,
                        suggestionId: String(suggestion.id),
                      });
                      setPreview(result);
                      return result === undefined
                        ? "The host could not preview this follow-up."
                        : undefined;
                    });
                  }}
                  testID={`mobile-native-harness-follow-up-${String(suggestion.id)}`}
                />
              ))}
            </View>
          )}
          {props.watchingOnly === true || preview === undefined ? null : (
            <View style={styles.preview} testID="mobile-native-harness-preview">
              <Text style={[mobileTypography.rowLabel, { color: colors.textStrong }]}>
                {preview.suggestion.title}
              </Text>
              <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
                {preview.wouldCreate.kind === "same-thread"
                  ? "Continues in this thread."
                  : preview.wouldCreate.kind === "new-thread"
                    ? `Starts a new ${preview.wouldCreate.mode} thread.`
                    : "Starts a new Code thread on its own worktree."}
              </Text>
              <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>
                {preview.suggestion.prompt}
              </Text>
              <View style={styles.row}>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  hitSlop={8}
                  onPress={() => {
                    if (sessionView.followUps === undefined) return;
                    const followUps = sessionView.followUps;
                    void run(async () => {
                      const result = await activateMobileNativeHarnessFollowUp({
                        transport: props.transport,
                        threadId: props.threadId,
                        turnId: String(followUps.turnId),
                        suggestionId: String(preview.suggestion.id),
                      });
                      if (result?.kind !== "follow-up-activated") {
                        return result?.message ?? "The host did not activate this follow-up.";
                      }
                      // No composer to seed from here: the prompt rides the clipboard.
                      void Clipboard.setStringAsync(preview.suggestion.prompt).catch(
                        () => undefined,
                      );
                      const created = result.created;
                      setPreview(undefined);
                      return created.kind === "same-thread"
                        ? "Activated. The prompt is on your clipboard for this thread."
                        : created.threadId === undefined
                          ? "Activated."
                          : `Created "${created.title}". The prompt is on your clipboard; paste it there.`;
                    });
                  }}
                  style={[styles.button, { backgroundColor: colors.proceedFill }]}
                  testID="mobile-native-harness-confirm"
                >
                  <Text
                    style={[
                      mobileTypography.detail,
                      styles.confirmLabel,
                      { color: colors.proceedLabel },
                    ]}
                  >
                    Confirm
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => setPreview(undefined)}
                  style={[styles.button, { borderColor: colors.hairlineStrong, borderWidth: 1 }]}
                >
                  <Text style={[mobileTypography.detail, { color: colors.textSecondary }]}>
                    Cancel
                  </Text>
                </Pressable>
              </View>
            </View>
          )}
        </>
      )}
      {resource.error === undefined ? null : (
        <Text
          style={[mobileTypography.caption, { color: colors.textSecondary }]}
          testID="mobile-native-harness-reconnecting"
        >
          {MOBILE_COPY.approvalReconnecting}
        </Text>
      )}
      {note === undefined ? null : (
        <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>{note}</Text>
      )}
    </AskCard>
  );
  return hasPendingAsk ? <AskSlot>{card}</AskSlot> : card;
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    alignItems: "center",
    gap: mobileSpacing.sm,
  },
  chips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: mobileSpacing.xs,
    marginTop: mobileSpacing.xs,
  },
  preview: {
    marginTop: mobileSpacing.xs,
    gap: mobileSpacing.xs,
  },
  button: {
    paddingHorizontal: mobileSpacing.md,
    paddingVertical: mobileSpacing.xs,
    borderRadius: radii.sm,
    minHeight: 36,
    justifyContent: "center",
  },
  confirmLabel: {
    fontWeight: "600",
  },
  question: {
    gap: mobileSpacing.xs,
    padding: mobileSpacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
  },
});
