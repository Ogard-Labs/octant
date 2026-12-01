import { useCallback, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { executeMobileCodeOperation, type MobileRemoteTransport } from "@octant/client-runtime";
import {
  decodeCodeOperationId,
  decodeHostAnswer,
  type CodeOperationResult,
} from "@octant/contracts";
import {
  PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE,
  PendingRequest,
} from "@octant/contracts/pending-requests";
import { useTheme } from "../../design-system";
import { ApprovalDecisionButtons } from "../approvals/ApprovalDecisionButtons";
import { MOBILE_COPY } from "../copy";
import { usePolledResource } from "../runtime/usePolledResource";
import {
  decideWithConfirmation,
  type BiometricAuthenticator,
  type ConfirmedSendResult,
} from "../security/BiometricGate";
import { createExpoBiometricAuthenticator } from "../security/expoBiometricAuthenticator";
import { mobileRadii, mobileSpacing, mobileTypography } from "../theme/tokens";
import { AskSlot } from "./AskSlot";

/** A Code thread provider approval the phone can answer in its thread. */
export type ThreadPendingCodeApproval = Extract<
  PendingRequest,
  { readonly mode: "code"; readonly kind: "approval" }
>;

const decodePendingRequest = decodeHostAnswer(PendingRequest);

/**
 * The Code thread's waiting provider approvals, read from `/api/pending-requests`
 * narrowed to this thread (falling back to the full list on older hosts).
 */
export async function listThreadCodeApprovals(
  transport: MobileRemoteTransport,
  threadId: string,
): Promise<ReadonlyArray<ThreadPendingCodeApproval>> {
  const read = (path: string) =>
    transport.authenticatedFetch({
      method: "GET",
      path,
      headers: { accept: PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE },
    });
  let response = await read(`/api/pending-requests?threadId=${encodeURIComponent(threadId)}`);
  if (response.status === 400 || response.status === 404) {
    response = await read("/api/pending-requests");
  }
  if (!response.ok) throw new Error("The host's waiting approvals could not be read.");
  const body: unknown = await response.json();
  const items =
    typeof body === "object" && body !== null && "requests" in body && Array.isArray(body.requests)
      ? (body.requests as ReadonlyArray<unknown>)
      : [];
  const approvals: ThreadPendingCodeApproval[] = [];
  for (const item of items) {
    let request: PendingRequest;
    try {
      request = decodePendingRequest(item);
    } catch {
      continue;
    }
    if (
      request.mode === "code" &&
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
    ? "The answer was not delivered. The turn changed since it asked."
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
}): Promise<string | undefined> {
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
}

/**
 * Interactive Code provider tool approvals for the active Code thread:
 * Allow once, Always allow (only for a Full host-person paired phone on an
 * ask the host allows remembering for the Project), and Deny.
 */
export function CodeApprovalCards(props: CodeApprovalCardsProps) {
  const { colors } = useTheme();
  const deviceAuthenticator = useMemo(() => createExpoBiometricAuthenticator(), []);
  const authenticator = props.authenticator ?? deviceAuthenticator;
  const load = useCallback(
    () => listThreadCodeApprovals(props.transport, props.threadId),
    [props.transport, props.threadId],
  );
  const resource = usePolledResource(load, { intervalMs: props.refreshIntervalMs ?? 2_000 });
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set());
  const approvals = (resource.value ?? []).filter(
    (entry) => !settled.has(String(entry.answer.approvalId)),
  );
  if (approvals.length === 0) return null;

  return (
    <>
      {approvals.map((request) => (
        <AskSlot key={String(request.answer.approvalId)}>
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
            }}
            onSettled={() => void resource.reload()}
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

  // Below-Full, hub-introduced, and agent-grant devices only get Allow once or
  // Deny, never Always allow. Level changes are always one-shot.
  const canAlwaysAllow =
    props.actsAsHostPerson &&
    props.request.canRememberForProject === true &&
    props.request.approves !== "level-change";

  const decide = async (decision: "approved" | "denied", rememberForProject = false) => {
    if (props.watchingOnly || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const send = () =>
        answerThreadCodeApproval({
          transport: props.transport,
          request: props.request,
          decision,
          ...(rememberForProject && canAlwaysAllow ? { rememberForProject: true } : {}),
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

  const title =
    props.request.approves === "level-change" ? "Change access level" : "Approval needed";

  return (
    <View
      accessibilityLabel={title}
      style={[styles.card, { borderColor: colors.border }]}
      testID="mobile-code-approval-card"
    >
      <Text style={[mobileTypography.section, { color: colors.textPrimary }]}>{title}</Text>
      <Text selectable style={[mobileTypography.body, { color: colors.textPrimary }]}>
        {props.request.text}
      </Text>
      {props.request.browserOrigin === undefined ? null : (
        <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
          Site: {props.request.browserOrigin}
        </Text>
      )}
      {canAlwaysAllow ? (
        <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
          Always allow remembers this choice for this Project.
        </Text>
      ) : null}
      {props.watchingOnly ? null : (
        <ApprovalDecisionButtons
          allowLabel="Allow once"
          allowSessionLabel="Always allow"
          busy={busy}
          onAllow={() => void decide("approved")}
          {...(canAlwaysAllow ? { onAllowSession: () => void decide("approved", true) } : {})}
          onDeny={() => void decide("denied")}
        />
      )}
      {note === undefined ? null : (
        <Text
          accessibilityLiveRegion="polite"
          style={[mobileTypography.caption, { color: colors.textSecondary }]}
          testID="mobile-code-approval-note"
        >
          {note}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: mobileRadii.md,
    padding: mobileSpacing.md,
    gap: mobileSpacing.xs,
    marginHorizontal: mobileSpacing.md,
    marginVertical: mobileSpacing.xs,
  },
});
