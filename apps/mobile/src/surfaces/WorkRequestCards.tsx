import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Text } from "../ui/Text";
import {
  answerMobileWorkQuestion,
  dismissMobileWorkQuestion,
  listMobileWorkRequests,
  resolveMobileWorkApproval,
  type MobileRemoteTransport,
  type MobileWorkRequestAnswer,
} from "@octant/client-runtime";
import type { WorkRequest } from "@octant/contracts";
import { useTheme } from "../../design-system";
import { ApprovalDecisionButtons } from "../approvals/ApprovalDecisionButtons";
import type { LevelChangePresentation } from "../approvals/levelChangePresentation";
import {
  forgetSettledQuestionnaireDrafts,
  questionnaireDraftKey,
} from "../approvals/questionnaireDraft";
import { pendingWorkRequestsInOrder, workRequestCard } from "../approvals/workRequestPresentation";
import { MOBILE_COPY } from "../copy";
import { useAskFollow } from "../runtime/hostNotices";
import { usePolledResource } from "../runtime/usePolledResource";
import {
  decideWithConfirmation,
  type BiometricAuthenticator,
  type ConfirmedSendResult,
} from "../security/BiometricGate";
import { createExpoBiometricAuthenticator } from "../security/expoBiometricAuthenticator";
import { mobileTypography } from "../theme/tokens";
import { AskCard, AskCardHead, AskWell } from "./AskCard";
import { QuestionnaireCard, type QuestionCardAsk } from "./QuestionnaireCard";
import { AskSlot } from "./AskSlot";
import { t, tShared } from "../language/translate";

/** The plan scrolls inside the card past this height so the answers stay in reach. */
const PLAN_MAX_HEIGHT = 288;

function folderDraftScope(transport: MobileRemoteTransport, threadId: string): string {
  return questionnaireDraftKey(transport.hostId, "work", threadId);
}

function folderDraftKey(
  transport: MobileRemoteTransport,
  request: Pick<WorkRequest, "threadId" | "requestId">,
): string {
  return questionnaireDraftKey(
    folderDraftScope(transport, String(request.threadId)),
    String(request.requestId),
  );
}

export interface WorkRequestCardsProps {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly projectId: string;
  readonly watchingOnly?: boolean;
  readonly refreshIntervalMs?: number;
  /** Confirms an approval on this phone; the device's own biometrics when absent. */
  readonly authenticator?: BiometricAuthenticator;
  /** Optional single requestId filter so coordinator pagers render one request at a time. */
  readonly onlyRequestId?: string;
  /** Called after a request settles so surrounding views refresh. */
  readonly onSettled?: () => void;
}

/**
 * Everything a folder thread's agent is waiting on a person for, as the desktop
 * draws it: the Plan block for a level change, the provider approval for a
 * tool call, and the provider question, one question or a questionnaire. The
 * phone reads the thread's pending requests from the host and sends only the
 * answer and the version it read; the host applies it and journals it as
 * this device. A text or checkout thread's questions come through
 * `PendingQuestionCards`.
 */
export function WorkRequestCards(props: WorkRequestCardsProps) {
  const { colors } = useTheme();
  const deviceAuthenticator = useMemo(() => createExpoBiometricAuthenticator(), []);
  const authenticator = props.authenticator ?? deviceAuthenticator;
  const load = useCallback(
    () =>
      listMobileWorkRequests(props.transport, {
        threadId: props.threadId,
        projectId: props.projectId,
      }),
    [props.transport, props.threadId, props.projectId],
  );
  // A waiting ask holds the turn, so it is read often while the screen is open
  // unless the computer's change stream says when to.
  const resource = usePolledResource(load, {
    intervalMs: props.refreshIntervalMs ?? 2_000,
    follow: useAskFollow(props.transport.hostId, { mode: THREAD_ROUTE.folder }),
  });
  const requests = pendingWorkRequestsInOrder(resource.value ?? []);
  const loaded = resource.value !== undefined;
  const waitingKeys = requests
    .map((request) => folderDraftKey(props.transport, request))
    .join("\n");
  // A request no longer waiting takes its unsent answers with it.
  useEffect(() => {
    if (!loaded) return;
    forgetSettledQuestionnaireDrafts(
      folderDraftScope(props.transport, props.threadId),
      waitingKeys === "" ? [] : waitingKeys.split("\n"),
    );
  }, [loaded, waitingKeys, props.transport, props.threadId]);
  const visibleRequests =
    props.onlyRequestId === undefined
      ? requests
      : requests.filter((request) => String(request.requestId) === props.onlyRequestId);
  if (visibleRequests.length === 0) return null;

  return (
    <>
      {visibleRequests.map((request) => (
        <AskSlot key={String(request.requestId)} requestId={String(request.requestId)}>
          <WorkRequestCard
            authenticator={authenticator}
            onSettled={() => {
              void resource.reload();
              props.onSettled?.();
            }}
            request={request}
            transport={props.transport}
            watchingOnly={props.watchingOnly === true}
          />
        </AskSlot>
      ))}
      {resource.error === undefined ? null : (
        <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
          {MOBILE_COPY.approvalReconnecting}
        </Text>
      )}
    </>
  );
}

interface CardProps {
  readonly transport: MobileRemoteTransport;
  readonly request: WorkRequest;
  readonly authenticator: BiometricAuthenticator;
  readonly onSettled: () => void;
  readonly watchingOnly: boolean;
}

/**
 * One answer in flight at a time per card. A refusal shows the host's own
 * sentence and keeps the card, so the person reads why their answer did not
 * go; a lost reply says to check the connection.
 */
function useWorkAnswer(onSettled: () => void, watchingOnly: boolean) {
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [note, setNote] = useState<string>();
  const run = async (send: () => Promise<ConfirmedSendResult<MobileWorkRequestAnswer>>) => {
    if (watchingOnly || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const outcome = await send();
      setNote(
        outcome.status === "blocked"
          ? outcome.message
          : outcome.value.status === "refused"
            ? outcome.value.message
            : undefined,
      );
    } catch {
      setNote(MOBILE_COPY.approvalSendFailed);
    } finally {
      busyRef.current = false;
      setBusy(false);
      onSettled();
    }
  };
  return { busy, note, run };
}

const unconfirmed = async (
  send: () => Promise<MobileWorkRequestAnswer>,
): Promise<ConfirmedSendResult<MobileWorkRequestAnswer>> => ({
  status: "sent",
  value: await send(),
});

function WorkRequestCard(props: CardProps) {
  const card = workRequestCard(props.request);
  if (card === undefined) return null;
  switch (card.kind) {
    case "level-change":
      return <LevelChangeCard {...props} shown={card.shown} />;
    case "tool-approval":
      return <ToolApprovalCard {...props} label={card.label} summary={tShared(card.summary)} />;
    case "question":
      return (
        <WorkQuestionCard
          {...props}
          ask={{ kind: "plain", prompt: card.prompt, options: card.options }}
          prompt={card.prompt}
        />
      );
    case "questionnaire":
      return (
        <WorkQuestionCard
          {...props}
          ask={{ kind: "questionnaire", questionnaire: card.questionnaire }}
          prompt={card.prompt}
        />
      );
  }
}

function CardNote(props: { readonly note: string | undefined }) {
  const { colors } = useTheme();
  if (props.note === undefined) return null;
  return (
    <Text
      accessibilityLiveRegion="polite"
      style={[mobileTypography.caption, { color: colors.textSecondary }]}
      testID="mobile-work-request-note"
    >
      {tShared(props.note)}
    </Text>
  );
}

function LevelChangeCard(props: CardProps & { readonly shown: LevelChangePresentation }) {
  const { colors } = useTheme();
  const { busy, note, run } = useWorkAnswer(props.onSettled, props.watchingOnly);
  const { shown } = props;
  const detail = props.request.detail;
  // Asking to plan first takes no reason, as in the window: there is no plan to change.
  const acceptsReason =
    !shown.entering && detail.kind === "approval" && detail.answers?.reason === true;
  const decide = (approved: boolean, declineReason?: string) => {
    const send = () =>
      resolveMobileWorkApproval({
        transport: props.transport,
        request: props.request,
        approved,
        ...(!approved && declineReason !== undefined ? { declineReason } : {}),
      });
    // Leaving Plan widens what the next turn may do, so only that answer asks
    // for the phone's confirmation; entering Plan and keeping the level are
    // the safe direction.
    void run(() =>
      approved && !shown.entering
        ? decideWithConfirmation({ authenticator: props.authenticator, reason: "approve", send })
        : unconfirmed(send),
    );
  };

  return (
    <AskCard accessibilityLabel={shown.label} testID="mobile-work-plan-request">
      <AskCardHead kind="proposal" label={shown.label} />
      <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>
        {tShared(shown.summary)}
      </Text>
      {shown.plan === undefined ? null : (
        <AskWell
          accessibilityLabel={t("Proposed plan")}
          prose
          copyable
          maxHeight={PLAN_MAX_HEIGHT}
          scrollable
          scrollTestID="mobile-work-plan-request-plan"
          value={shown.plan}
        />
      )}
      <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
        {tShared(shown.detail)}
      </Text>
      {props.watchingOnly ? null : (
        <ApprovalDecisionButtons
          allowLabel={shown.approveLabel}
          busy={busy}
          denyLabel={shown.keepLabel}
          onAllow={() => decide(true)}
          onDeny={() => decide(false)}
          {...(acceptsReason
            ? {
                denyReasonLabel: t("Request changes"),
                onDenyWithReason: (reason: string) => decide(false, reason),
              }
            : {})}
        />
      )}
      <CardNote note={tShared(note)} />
    </AskCard>
  );
}

/**
 * The action labels the card. Copy takes just the description. Approving
 * lets the agent act, so it asks for the phone's own confirmation (Face ID,
 * Touch ID or passcode) first; denying never does.
 */
function ToolApprovalCard(props: CardProps & { readonly label: string; readonly summary: string }) {
  const { busy, note, run } = useWorkAnswer(props.onSettled, props.watchingOnly);
  const detail = props.request.detail;
  const sessionAnswer = detail.kind === "approval" ? detail.answers?.session : undefined;
  const acceptsReason = detail.kind === "approval" && detail.answers?.reason === true;
  const decide = (approved: boolean, keepForSession = false, declineReason?: string) => {
    const send = () =>
      resolveMobileWorkApproval({
        transport: props.transport,
        request: props.request,
        approved,
        ...(keepForSession ? { keepForSession: true } : {}),
        ...(!approved && declineReason !== undefined ? { declineReason } : {}),
      });
    void run(() =>
      approved
        ? decideWithConfirmation({ authenticator: props.authenticator, reason: "approve", send })
        : unconfirmed(send),
    );
  };
  return (
    <AskCard accessibilityLabel={props.label} testID="mobile-work-tool-approval">
      <AskCardHead kind="permission" label={props.label} />
      <AskWell copyable value={tShared(props.summary)} />
      {props.watchingOnly ? null : (
        <ApprovalDecisionButtons
          allowLabel={sessionAnswer === "only" ? MOBILE_COPY.approvalAllowForSession : undefined}
          persistentGrant={sessionAnswer === "only"}
          busy={busy}
          // Where the agent offers only a session answer, that is the allow.
          onAllow={() => decide(true, sessionAnswer === "only")}
          allowSessionLabel={MOBILE_COPY.approvalAllowForSession}
          {...(sessionAnswer === "offered" ? { onAllowSession: () => decide(true, true) } : {})}
          onDeny={() => decide(false)}
          {...(acceptsReason
            ? {
                onDenyWithReason: (reason: string) => decide(false, false, reason),
              }
            : {})}
        />
      )}
      <CardNote note={tShared(note)} />
    </AskCard>
  );
}

/**
 * The provider's question, one or a questionnaire, on the shared card. The
 * unsent draft is held per request in memory, so leaving the thread and
 * coming back keeps it. Answering grants nothing, so it asks for no
 * confirmation; Dismiss ends a questionnaire's ask without an answer.
 */
function WorkQuestionCard(
  props: CardProps & { readonly prompt: string; readonly ask: QuestionCardAsk },
) {
  const settle = async (send: () => Promise<MobileWorkRequestAnswer>) => {
    try {
      const outcome = await send();
      return outcome.status === "refused" ? outcome.message : undefined;
    } finally {
      props.onSettled();
    }
  };
  return (
    <QuestionnaireCard
      ask={props.ask}
      draftKey={folderDraftKey(props.transport, props.request)}
      onDismiss={
        props.ask.kind === "questionnaire"
          ? () =>
              settle(() =>
                dismissMobileWorkQuestion({ transport: props.transport, request: props.request }),
              )
          : undefined
      }
      onSend={(answer) =>
        settle(() =>
          answerMobileWorkQuestion({
            transport: props.transport,
            request: props.request,
            answer: answer.kind === "plain" ? answer.words : answer.response,
          }),
        )
      }
      testID={props.ask.kind === "plain" ? "mobile-work-question" : "mobile-work-questionnaire"}
      title={props.prompt}
      watchingOnly={props.watchingOnly}
    />
  );
}
