import { useCallback, useMemo, useRef, useState } from "react";
import type { GoogleToolApprovalChoice } from "@octant/contracts/extension-rpc";
import { Pressable } from "react-native";
import { Text } from "../ui/Text";
import {
  decideMobileExtensionToolApproval,
  listMobileExtensionToolApprovals,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { useTheme } from "../../design-system";
import { ApprovalDecisionButtons } from "../approvals/ApprovalDecisionButtons";
import { MOBILE_COPY } from "../copy";
import { useAskFollow } from "../runtime/hostNotices";
import { usePolledResource } from "../runtime/usePolledResource";
import {
  decideWithConfirmation,
  type BiometricAuthenticator,
  type ConfirmedSendResult,
} from "../security/BiometricGate";
import { createExpoBiometricAuthenticator } from "../security/expoBiometricAuthenticator";
import { OutsideContentNote } from "./OutsideContentNote";
import { mobileTypography } from "../theme/tokens";
import { AskCard, AskCardHead, AskWell } from "./AskCard";
import { AskSlot } from "./AskSlot";
import { t, tShared } from "../language/translate";

export interface ExtensionToolApprovalCardProps {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  /** What the host said of this session; absent reads as restricted. */
  readonly actsAsHostPerson?: boolean;
  readonly watchingOnly?: boolean;
  readonly refreshIntervalMs?: number;
  /** Confirms Allow on this phone; the device's own biometrics when absent. */
  readonly authenticator?: BiometricAuthenticator;
}

/**
 * An MCP tool call this phone's turn made waits on the host until someone
 * answers it, here or at a local window that may drive the thread. The host
 * says what approving covers, and the card offers exactly that, as the
 * desktop card does: every tool of the server (or this tool alone), the
 * server for the rest of a thread that has read outside content, or this one
 * call. The phone never decides what is kept; a host that keeps nothing for
 * this turn says `call`, and the card is then Allow and Deny.
 */
export function ExtensionToolApprovalCard(props: ExtensionToolApprovalCardProps) {
  const load = useCallback(
    () =>
      listMobileExtensionToolApprovals({ transport: props.transport, threadId: props.threadId }),
    [props.transport, props.threadId],
  );
  // A waiting call holds the turn, so the prompt is read often while the
  // phone is in front of someone and not at all from a pocket.
  const resource = usePolledResource(load, {
    intervalMs: props.refreshIntervalMs ?? 2_000,
    follow: useAskFollow(props.transport.hostId),
  });
  const pendingList = resource.value ?? [];
  if (pendingList.length === 0) return null;

  return (
    <>
      {pendingList.map((pending) => (
        <ExtensionToolApprovalItem
          key={String(pending.approvalId)}
          actsAsHostPerson={props.actsAsHostPerson}
          authenticator={props.authenticator}
          pending={pending}
          reload={resource.reload}
          stale={resource.error !== undefined}
          transport={props.transport}
          watchingOnly={props.watchingOnly}
        />
      ))}
    </>
  );
}

function ExtensionToolApprovalItem(props: {
  readonly transport: MobileRemoteTransport;
  readonly pending: NonNullable<
    Awaited<ReturnType<typeof listMobileExtensionToolApprovals>>
  >[number];
  readonly actsAsHostPerson?: boolean | undefined;
  readonly watchingOnly?: boolean | undefined;
  readonly authenticator?: BiometricAuthenticator | undefined;
  readonly stale: boolean;
  readonly reload: () => Promise<void>;
}) {
  const { pending } = props;
  const { colors } = useTheme();
  const deviceAuthenticator = useMemo(() => createExpoBiometricAuthenticator(), []);
  const authenticator = props.authenticator ?? deviceAuthenticator;
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [note, setNote] = useState<string>();

  const decide = async (
    decision: "approved" | "denied",
    narrowToTool = false,
    googleChoice?: GoogleToolApprovalChoice,
  ) => {
    if (props.watchingOnly === true || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const send = () =>
        decideMobileExtensionToolApproval({
          transport: props.transport,
          approvalId: String(pending.approvalId),
          decision,
          ...(narrowToTool ? { remember: true } : {}),
          ...(googleChoice === undefined ? {} : { googleChoice }),
        });
      // Denying is the safe direction, so only Allow asks for confirmation.
      const outcome: ConfirmedSendResult<Awaited<ReturnType<typeof send>>> =
        decision === "denied"
          ? { status: "sent", value: await send() }
          : await decideWithConfirmation({ authenticator, reason: "approve", send });
      // A refusal means the prompt was answered elsewhere, ran out, or the
      // thread no longer stands; the next read shows which prompts remain.
      setNote(
        outcome.status === "blocked"
          ? outcome.message
          : outcome.value === "accepted"
            ? undefined
            : t("The host did not take that answer."),
      );
    } catch {
      setNote(MOBILE_COPY.approvalSendFailed);
    } finally {
      busyRef.current = false;
      setBusy(false);
      void props.reload();
    }
  };

  if ("kind" in pending) {
    if (props.actsAsHostPerson !== true) return null;
    return (
      <AskSlot requestId={String(pending.approvalId)}>
        <AskCard>
          <AskCardHead kind="permission" />
          <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>
            {t`Share earlier connector data with ${pending.providerLabel}?`}
          </Text>
          <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
            {t("Earlier messages can include results from connected services.")}
          </Text>
          {props.watchingOnly === true ? null : (
            <ApprovalDecisionButtons
              allowLabel={t("Share once")}
              busy={busy}
              denyLabel={t("Keep private")}
              onAllow={() => void decide("approved")}
              onDeny={() => void decide("denied")}
            />
          )}
          {note === undefined ? null : (
            <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
              {tShared(note)}
            </Text>
          )}
        </AskCard>
      </AskSlot>
    );
  }

  // A connector app's page asked, not the model. The host cannot tell a
  // person's tap in the page from the page's own script, so the answer covers
  // this call and is never kept, as on the desktop card.
  if (pending.askedByApp === true) {
    const appInput = pending.inputJson === "" ? t("(empty input)") : pending.inputJson;
    const appTitle =
      pending.appAsks === "message"
        ? t("Send the app's message as yours?")
        : pending.appAsks === "save-files"
          ? t("Save the app's files?")
          : t`The app asks to run ${pending.mcpToolName}`;
    const appDetail =
      pending.appAsks === "message"
        ? t`Server: ${pending.serverName}. Allowing sends this as your message, once.`
        : pending.appAsks === "save-files"
          ? t`Server: ${pending.serverName}. Allowing saves these files once.`
          : t`Server: ${pending.serverName}. The app in this thread asked for this call, not the model. Allowing runs it once.`;
    return (
      <AskSlot requestId={String(pending.approvalId)}>
        <AskCard testID="mobile-extension-tool-approval">
          <AskCardHead kind="permission" />
          <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>{appTitle}</Text>
          <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
            {appDetail}
          </Text>
          <AskWell
            copyable
            showAllTestID="mobile-extension-tool-approval-show-all"
            textTestID="mobile-extension-tool-approval-input"
            value={appInput}
          />
          {props.watchingOnly === true ? null : (
            <ApprovalDecisionButtons
              allowLabel={t("Allow once")}
              busy={busy}
              denyLabel={t("Decline")}
              onAllow={() => void decide("approved")}
              onDeny={() => void decide("denied")}
            />
          )}
          {note === undefined ? null : (
            <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
              {tShared(note)}
            </Text>
          )}
        </AskCard>
      </AskSlot>
    );
  }

  const covers = pending.answerCovers ?? "call";
  const googleApproval = pending.googleApproval;
  // Narrowing to one tool is recorded as a grant, which the host takes only
  // from a session acting as its own person, so it is offered to no other.
  const canNarrow = covers === "server" && props.actsAsHostPerson === true;
  const input =
    googleApproval?.message ?? (pending.inputJson === "" ? t("(empty input)") : pending.inputJson);

  return (
    <AskSlot requestId={String(pending.approvalId)}>
      <AskCard testID="mobile-extension-tool-approval">
        <AskCardHead kind="permission" />
        <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>
          {googleApproval?.title ?? t`Allow ${pending.mcpToolName}?`}
        </Text>
        <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
          {googleApproval === undefined
            ? t`Server: ${pending.serverName}.`
            : t("Google Workspace is asking for confirmation.")}
        </Text>
        <AskWell
          copyable
          showAllTestID="mobile-extension-tool-approval-show-all"
          textTestID="mobile-extension-tool-approval-input"
          value={input}
        />
        {pending.outsideContent === undefined ? null : (
          <OutsideContentNote outsideContent={pending.outsideContent} />
        )}
        {covers === "call" ? null : (
          <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
            {covers === "server"
              ? MOBILE_COPY.toolApprovalServerDetail
              : MOBILE_COPY.toolApprovalServerOnThreadDetail}
          </Text>
        )}
        {props.watchingOnly === true ? null : (
          <ApprovalDecisionButtons
            persistentGrant={covers !== "call"}
            allowLabel={
              googleApproval?.choices.find(({ choice }) => choice === "ALLOW_ONCE")?.label ??
              (covers === "server"
                ? MOBILE_COPY.toolApprovalAllowServer
                : covers === "server-on-thread"
                  ? MOBILE_COPY.toolApprovalAllowServerOnThread
                  : undefined)
            }
            busy={busy}
            narrower={
              canNarrow
                ? {
                    label: MOBILE_COPY.toolApprovalAllowToolOnly,
                    onPress: () => void decide("approved", true),
                  }
                : undefined
            }
            onAllow={() => void decide("approved")}
            onDeny={() => void decide("denied")}
          />
        )}
        {props.watchingOnly === true || props.actsAsHostPerson !== true
          ? null
          : googleApproval?.choices
              .filter(({ choice }) => choice !== "ALLOW_ONCE" && choice !== "DENY_ONCE")
              .map(({ choice, label }) => (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  hitSlop={8}
                  key={choice}
                  onPress={() => void decide("approved", false, choice)}
                >
                  <Text style={[mobileTypography.caption, { color: colors.textPrimary }]}>
                    {label}
                  </Text>
                </Pressable>
              ))}
        {!props.stale ? null : (
          <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
            {MOBILE_COPY.approvalReconnecting}
          </Text>
        )}
        {note === undefined ? null : (
          <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
            {tShared(note)}
          </Text>
        )}
      </AskCard>
    </AskSlot>
  );
}
