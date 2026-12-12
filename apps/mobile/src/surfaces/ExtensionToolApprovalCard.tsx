import { useCallback, useMemo, useRef, useState } from "react";
import type { GoogleToolApprovalChoice } from "@octant/contracts/extension-rpc";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import {
  decideMobileExtensionToolApproval,
  listMobileExtensionToolApprovals,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { radii, useTheme } from "../../design-system";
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
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { AskSlot } from "./AskSlot";

const INPUT_LINES = 6;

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
  const resource = usePolledResource(load, { intervalMs: props.refreshIntervalMs ?? 2_000 });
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
  const [expanded, setExpanded] = useState(false);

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
            : "The host did not take that answer.",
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
      <AskSlot>
        <View style={[styles.card, { borderColor: colors.border }]}>
          <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>
            {"Share earlier connector data with " + pending.providerLabel + "?"}
          </Text>
          <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
            Earlier messages can include results from connected services.
          </Text>
          {props.watchingOnly === true ? null : (
            <ApprovalDecisionButtons
              allowLabel="Share once"
              busy={busy}
              denyLabel="Keep private"
              onAllow={() => void decide("approved")}
              onDeny={() => void decide("denied")}
            />
          )}
          {note === undefined ? null : (
            <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>{note}</Text>
          )}
        </View>
      </AskSlot>
    );
  }

  // A connector app's page asked, not the model. The host cannot tell a
  // person's tap in the page from the page's own script, so the answer covers
  // this call and is never kept, as on the desktop card.
  if (pending.askedByApp === true) {
    const appInput = pending.inputJson === "" ? "(empty input)" : pending.inputJson;
    const appInputClamped =
      appInput.split("\n").length > INPUT_LINES || appInput.length > INPUT_LINES * 40;
    const appTitle =
      pending.appAsks === "message"
        ? "Send the app's message as yours?"
        : pending.appAsks === "save-files"
          ? "Save the app's files?"
          : `The app asks to run ${pending.mcpToolName}`;
    const appDetail =
      pending.appAsks === "message"
        ? `Server: ${pending.serverName}. Allowing sends this as your message, once.`
        : pending.appAsks === "save-files"
          ? `Server: ${pending.serverName}. Allowing saves these files once.`
          : `Server: ${pending.serverName}. The app in this thread asked for this call, not the model. Allowing runs it once.`;
    return (
      <AskSlot>
        <View
          style={[styles.card, { borderColor: colors.border }]}
          testID="mobile-extension-tool-approval"
        >
          <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>{appTitle}</Text>
          <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
            {appDetail}
          </Text>
          <Text
            numberOfLines={expanded ? undefined : INPUT_LINES}
            style={[mobileTypography.caption, { color: colors.textSecondary }]}
            testID="mobile-extension-tool-approval-input"
          >
            {appInput}
          </Text>
          {appInputClamped ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={12}
              onPress={() => setExpanded((open) => !open)}
              testID="mobile-extension-tool-approval-show-all"
            >
              <Text style={[mobileTypography.caption, { color: colors.textPrimary }]}>
                {expanded ? MOBILE_COPY.approvalShowLess : MOBILE_COPY.approvalShowAll}
              </Text>
            </Pressable>
          ) : null}
          {props.watchingOnly === true ? null : (
            <ApprovalDecisionButtons
              allowLabel="Allow once"
              busy={busy}
              denyLabel="Decline"
              onAllow={() => void decide("approved")}
              onDeny={() => void decide("denied")}
            />
          )}
          {note === undefined ? null : (
            <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>{note}</Text>
          )}
        </View>
      </AskSlot>
    );
  }

  const covers = pending.answerCovers ?? "call";
  const googleApproval = pending.googleApproval;
  // Narrowing to one tool is recorded as a grant, which the host takes only
  // from a session acting as its own person, so it is offered to no other.
  const canNarrow = covers === "server" && props.actsAsHostPerson === true;
  const input =
    googleApproval?.message ?? (pending.inputJson === "" ? "(empty input)" : pending.inputJson);
  // The clamp hides lines the host sent; offer the rest only when there is a rest.
  const clamped = input.split("\n").length > INPUT_LINES || input.length > INPUT_LINES * 40;

  return (
    <AskSlot>
      <View
        style={[styles.card, { borderColor: colors.border }]}
        testID="mobile-extension-tool-approval"
      >
        <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>
          {googleApproval?.title ?? `Allow ${pending.mcpToolName}?`}
        </Text>
        <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
          {googleApproval === undefined
            ? `Server: ${pending.serverName}.`
            : "Google Workspace is asking for confirmation."}
        </Text>
        <Text
          numberOfLines={expanded ? undefined : INPUT_LINES}
          style={[mobileTypography.caption, { color: colors.textSecondary }]}
          testID="mobile-extension-tool-approval-input"
        >
          {input}
        </Text>
        {clamped ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={12}
            onPress={() => setExpanded((open) => !open)}
            testID="mobile-extension-tool-approval-show-all"
          >
            <Text style={[mobileTypography.caption, { color: colors.textPrimary }]}>
              {expanded ? MOBILE_COPY.approvalShowLess : MOBILE_COPY.approvalShowAll}
            </Text>
          </Pressable>
        ) : null}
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
          <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>{note}</Text>
        )}
      </View>
    </AskSlot>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: mobileSpacing.md,
    marginBottom: mobileSpacing.sm,
    padding: mobileSpacing.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    gap: mobileSpacing.xs,
  },
});
