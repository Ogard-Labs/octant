import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useEffect, useMemo, useRef, useState } from "react";
import { Text } from "../ui/Text";
import {
  executeMobileCodeOperation,
  readMobileThreadPlan,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  decodeCodeOperationId,
  type CodeOperationResult,
  type ThreadPlan,
} from "@octant/contracts";
import type { PendingRequest } from "@octant/contracts/pending-requests";
import { useTheme } from "../../design-system";
import { ApprovalDecisionButtons } from "../approvals/ApprovalDecisionButtons";
import { MOBILE_COPY } from "../copy";
import {
  decideWithConfirmation,
  type BiometricAuthenticator,
  type ConfirmedSendResult,
} from "../security/BiometricGate";
import { createExpoBiometricAuthenticator } from "../security/expoBiometricAuthenticator";
import { mobileTypography } from "../theme/tokens";
import { AskCard, AskCardHead, AskWell } from "./AskCard";
import { AskSlot } from "./AskSlot";
import { readThreadPendingRequests } from "./threadPendingRequests";
import { THREAD_ASKS_INTERVAL_MS, useThreadAsks } from "./useThreadAsks";
import { t, tShared } from "../language/translate";

/** A checkout thread provider approval the phone can answer in its thread. */
export type ThreadPendingCodeApproval = Extract<
  PendingRequest,
  { readonly mode: typeof THREAD_ROUTE.checkout; readonly kind: "approval" }
>;

/**
 * The checkout thread's waiting provider approvals, read from `/api/pending-requests`
 * narrowed to this thread (falling back to the full list on older hosts).
 */
export async function listThreadCodeApprovals(
  transport: MobileRemoteTransport,
  threadId: string,
): Promise<ReadonlyArray<ThreadPendingCodeApproval>> {
  return codeApprovalsOf((await readThreadPendingRequests(transport, threadId)).requests, threadId);
}

/** The thread's waiting provider approvals, oldest first, from a read of its asks. */
export function codeApprovalsOf(
  requests: ReadonlyArray<PendingRequest>,
  threadId: string,
): ReadonlyArray<ThreadPendingCodeApproval> {
  const approvals: ThreadPendingCodeApproval[] = [];
  for (const request of requests) {
    if (
      request.mode === THREAD_ROUTE.checkout &&
      request.kind === "approval" &&
      String(request.threadId) === threadId
    ) {
      approvals.push(request);
    }
  }
  return [...approvals].sort((left, right) => left.requestedAt.localeCompare(right.requestedAt));
}

function codeApprovalRefusal(result: CodeOperationResult): string | undefined {
  if (result.kind === "operation-failed") return result.failure.message;
  if (result.kind !== "provider-turn-state") return undefined;
  if (result.failure !== undefined) return result.failure.message;
  return result.state === "failed"
    ? t("The answer was not delivered. The turn changed since it asked.")
    : undefined;
}

/**
 * Answers a pending Code provider approval via `answer-provider-approval`.
 * The host enforces that `rememberForProject` is honored only for the host's
 * own person at Full access; below-Full, hub-introduced, and agent-grant
 * devices can only allow once or deny.
 */
export async function answerThreadCodeApproval(input: {
  readonly transport: MobileRemoteTransport;
  readonly request: ThreadPendingCodeApproval;
  readonly decision: "approved" | "denied";
  readonly rememberForProject?: boolean;
  /** Allow for this session, on an ask whose agent offers it. */
  readonly keepForSession?: boolean;
  /** Optional decline reason when the ask offers `answers.reason`. */
  readonly reason?: string;
}): Promise<string | undefined> {
  const trimmedReason = input.reason?.trim();
  const result = await executeMobileCodeOperation(input.transport, {
    kind: "answer-provider-approval",
    operationId: decodeCodeOperationId(globalThis.crypto.randomUUID()),
    threadId: input.request.answer.threadId,
    checkoutId: input.request.answer.checkoutId,
    approvalId: input.request.answer.approvalId,
    decision: input.decision,
    ...(input.decision === "approved" && input.rememberForProject === true
      ? { rememberForProject: true as const }
      : {}),
    ...(input.decision === "approved" && input.keepForSession === true
      ? { keepForSession: true as const }
      : {}),
    ...(input.decision === "denied" && trimmedReason !== undefined && trimmedReason.length > 0
      ? { reason: trimmedReason }
      : {}),
  });
  return codeApprovalRefusal(result);
}

export interface CodeApprovalCardsProps {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  /** True only for a device the host's own person paired at Full. */
  readonly actsAsHostPerson?: boolean;
  /** True when the session is read-only or watching outside its Act scope. */
  readonly watchingOnly?: boolean;
  readonly refreshIntervalMs?: number;
  /** Confirms approving decisions on this phone; the device's own biometrics when absent. */
  readonly authenticator?: BiometricAuthenticator;
  /** Optional single approvalId filter so coordinator pagers render one request at a time. */
  readonly onlyRequestId?: string;
  /** Called after an answer settles or is accepted so surrounding views refresh. */
  readonly onSettled?: () => void;
}

/**
 * Interactive Code provider tool approvals for the active checkout thread:
 * Allow once, Always allow (only for a Full host-person paired phone on an
 * ask the host allows remembering for the Project), and Deny.
 */
export function CodeApprovalCards(props: CodeApprovalCardsProps) {
  const { colors } = useTheme();
  const deviceAuthenticator = useMemo(() => createExpoBiometricAuthenticator(), []);
  const authenticator = props.authenticator ?? deviceAuthenticator;
  const resource = useThreadAsks(
    props.transport,
    THREAD_ROUTE.checkout,
    props.threadId,
    props.refreshIntervalMs ?? THREAD_ASKS_INTERVAL_MS,
  );
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set());
  const waiting = useMemo(
    () => codeApprovalsOf(resource.value?.requests ?? [], props.threadId),
    [resource.value, props.threadId],
  );
  const approvals = waiting.filter(
    (entry) =>
      !settled.has(String(entry.answer.approvalId)) &&
      (props.onlyRequestId === undefined ||
        String(entry.answer.approvalId) === props.onlyRequestId),
  );
  if (approvals.length === 0) return null;

  return (
    <>
      {approvals.map((request) => (
        <AskSlot
          key={String(request.answer.approvalId)}
          requestId={String(request.answer.approvalId)}
        >
          <CodeApprovalCard
            actsAsHostPerson={props.actsAsHostPerson === true}
            authenticator={authenticator}
            onAccepted={(approvalId) => {
              setSettled((previous) => {
                const next = new Set(previous);
                next.add(approvalId);
                return next;
              });
              void resource.reload();
              props.onSettled?.();
            }}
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

function CodeApprovalCard(props: {
  readonly transport: MobileRemoteTransport;
  readonly request: ThreadPendingCodeApproval;
  readonly actsAsHostPerson: boolean;
  readonly watchingOnly: boolean;
  readonly authenticator: BiometricAuthenticator;
  readonly onAccepted: (approvalId: string) => void;
  readonly onSettled: () => void;
}) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [note, setNote] = useState<string>();
  const [linkedPlan, setLinkedPlan] = useState<ThreadPlan | undefined>();

  const isLevelChange = props.request.approves === "level-change";
  useEffect(() => {
    if (!isLevelChange) {
      setLinkedPlan(undefined);
      return;
    }
    let active = true;
    void readMobileThreadPlan(props.transport, String(props.request.threadId))
      .then((read) => {
        if (active && read.status === "ready" && read.projection.plan !== null) {
          setLinkedPlan(read.projection.plan);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isLevelChange, props.request.threadId, props.transport]);

  // Below-Full, hub-introduced, and agent-grant devices only get Allow once or
  // Deny, never Always allow. Level changes are always one-shot.
  const canAlwaysAllow =
    props.actsAsHostPerson &&
    props.request.canRememberForProject === true &&
    props.request.approves !== "level-change";

  // Any device that may allow may keep the answer for the session: it lasts
  // no longer than the agent's runtime, and the host refuses it on an ask
  // whose runtime offered none.
  const sessionAnswer = props.request.answers?.session;
  const acceptsReason = props.request.answers?.reason === true;

  const decide = async (
    decision: "approved" | "denied",
    keep: "once" | "project" | "session" = "once",
    reason?: string,
  ) => {
    if (props.watchingOnly || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const send = () =>
        answerThreadCodeApproval({
          transport: props.transport,
          request: props.request,
          decision,
          ...(keep === "project" && canAlwaysAllow ? { rememberForProject: true } : {}),
          ...(keep === "session" && sessionAnswer !== undefined ? { keepForSession: true } : {}),
          ...(decision === "denied" && reason !== undefined ? { reason } : {}),
        });
      const outcome: ConfirmedSendResult<string | undefined> =
        decision === "denied"
          ? { status: "sent", value: await send() }
          : await decideWithConfirmation({
              authenticator: props.authenticator,
              reason: "approve",
              send,
            });
      if (outcome.status === "blocked") {
        setNote(outcome.message);
      } else if (outcome.value !== undefined) {
        setNote(outcome.value);
      } else {
        setNote(undefined);
        props.onAccepted(String(props.request.answer.approvalId));
        return;
      }
    } catch {
      setNote(MOBILE_COPY.approvalSendFailed);
    } finally {
      busyRef.current = false;
      setBusy(false);
      props.onSettled();
    }
  };

  const title = isLevelChange
    ? linkedPlan !== undefined
      ? t("Approve plan and access level")
      : t("Change access level")
    : t("Approval needed");
  const wellBody =
    isLevelChange && linkedPlan !== undefined
      ? t`${props.request.text}\n\nPlan: ${linkedPlan.title}\n${linkedPlan.steps
          .map((step, index) => `${String(index + 1)}. ${step.title}`)
          .join("\n")}`
      : props.request.text;

  return (
    <AskCard accessibilityLabel={title} testID="mobile-code-approval-card">
      <AskCardHead kind="permission" label={title} />
      <AskWell copyable value={wellBody} />
      {props.request.browserOrigin === undefined ? null : (
        <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
          {t`Site: ${props.request.browserOrigin}`}
        </Text>
      )}
      {canAlwaysAllow ? (
        <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
          {t("Always allow remembers this choice for this Project.")}
        </Text>
      ) : null}
      {props.watchingOnly ? null : (
        <ApprovalDecisionButtons
          allowLabel={sessionAnswer === "only" ? MOBILE_COPY.approvalAllowForSession : undefined}
          persistentGrant={sessionAnswer === "only"}
          // An app-managed ask may be remembered for the Project; a provider
          // runtime's ask may be kept for its session. No ask offers both.
          allowSessionLabel={
            canAlwaysAllow ? t("Always allow") : MOBILE_COPY.approvalAllowForSession
          }
          busy={busy}
          // Where the agent offers only a session answer, that is the allow.
          onAllow={() => void decide("approved", sessionAnswer === "only" ? "session" : "once")}
          {...(canAlwaysAllow
            ? { onAllowSession: () => void decide("approved", "project") }
            : sessionAnswer === "offered"
              ? { onAllowSession: () => void decide("approved", "session") }
              : {})}
          onDeny={() => void decide("denied")}
          {...(acceptsReason
            ? {
                denyReasonLabel:
                  props.request.approves === "level-change"
                    ? t("Request changes")
                    : t("Decline with a reason"),
                onDenyWithReason: (reason: string) => void decide("denied", "once", reason),
              }
            : {})}
        />
      )}
      {note === undefined ? null : (
        <Text
          accessibilityLiveRegion="polite"
          style={[mobileTypography.caption, { color: colors.textSecondary }]}
          testID="mobile-code-approval-note"
        >
          {tShared(note)}
        </Text>
      )}
    </AskCard>
  );
}
