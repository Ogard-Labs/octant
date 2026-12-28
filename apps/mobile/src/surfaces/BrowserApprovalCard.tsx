import { useCallback, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import {
  decideMobileBrowserApproval,
  listMobileBrowserApprovals,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { radii, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { useAskFollow } from "../runtime/hostNotices";
import { usePolledResource } from "../runtime/usePolledResource";
import {
  decideWithConfirmation,
  type BiometricAuthenticator,
  type ConfirmedSendResult,
} from "../security/BiometricGate";
import { createExpoBiometricAuthenticator } from "../security/expoBiometricAuthenticator";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import {
  browserApprovalNote,
  browserApprovalView,
  type BrowserApprovalAnswer,
} from "./browserApprovalPresentation";
import { AskCard, AskCardHead, AskWell } from "./AskCard";
import { AskSlot } from "./AskSlot";
import { t, tShared } from "../language/translate";

export interface BrowserApprovalCardProps {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  /** What the host said of this session; absent reads as restricted. */
  readonly actsAsHostPerson?: boolean;
  /** A session that may only watch is not let read these prompts, so none is asked for. */
  readonly watchingOnly?: boolean;
  /** The thread's title, which names the thread a terminal's request came from. */
  readonly threadTitle?: string;
  readonly refreshIntervalMs?: number;
  /** Confirms an approving answer on this phone; the device's own biometrics when absent. */
  readonly authenticator?: BiometricAuthenticator;
}

/**
 * A Browser prompt the agent's turn raised waits on the host until someone
 * answers it, here or at a window or another device that may drive the thread:
 * a site, an upload or a download, a sign-in, a secret, a script, or a page's
 * own tool.
 * The first answer settles it. The card shows what the desktop card shows (the
 * site, the profile, the direction and the files, the agent's reason) and
 * offers the answers the host keeps for this session, so a restricted session
 * is never offered "Always allow". When another client answered first, or the
 * prompt ran out, or the host refuses, the card says so plainly.
 */
export function BrowserApprovalCard(props: BrowserApprovalCardProps) {
  const { colors } = useTheme();
  const [note, setNote] = useState<string>();
  // Prompts this phone's own accepted answer settled, hidden at once so the
  // buttons never come back for a prompt that is already gone.
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set());

  const load = useCallback(
    () => listMobileBrowserApprovals({ transport: props.transport, threadId: props.threadId }),
    [props.transport, props.threadId],
  );
  // A waiting prompt holds the turn, so it is read often while the phone is in
  // front of someone and not at all from a pocket.
  // The host refuses a read-only session these prompts, so it does not ask.
  const resource = usePolledResource(load, {
    intervalMs: props.refreshIntervalMs ?? 2_000,
    enabled: props.watchingOnly !== true,
    follow: useAskFollow(props.transport.hostId),
  });

  const pendingList = (resource.value ?? []).filter(
    (entry) => !settled.has(String(entry.approvalId)),
  );
  if (pendingList.length === 0) {
    return note === undefined ? null : (
      <Text
        accessibilityLiveRegion="polite"
        style={[mobileTypography.caption, { color: colors.textSecondary }]}
        testID="mobile-browser-approval-note"
      >
        {tShared(note)}
      </Text>
    );
  }

  return (
    <>
      {pendingList.map((pending) => (
        <BrowserApprovalItem
          key={String(pending.approvalId)}
          actsAsHostPerson={props.actsAsHostPerson}
          authenticator={props.authenticator}
          onNote={setNote}
          onSettled={(id) => setSettled((current) => new Set(current).add(id))}
          pending={pending}
          reload={resource.reload}
          stale={resource.error !== undefined}
          threadTitle={props.threadTitle}
          transport={props.transport}
          watchingOnly={props.watchingOnly}
        />
      ))}
    </>
  );
}

function BrowserApprovalItem(props: {
  readonly transport: MobileRemoteTransport;
  readonly pending: NonNullable<Awaited<ReturnType<typeof listMobileBrowserApprovals>>>[number];
  readonly actsAsHostPerson?: boolean | undefined;
  readonly watchingOnly?: boolean | undefined;
  readonly threadTitle?: string | undefined;
  readonly authenticator?: BiometricAuthenticator | undefined;
  readonly stale: boolean;
  readonly reload: () => Promise<void>;
  readonly onSettled: (approvalId: string) => void;
  readonly onNote: (note: string | undefined) => void;
}) {
  const { pending } = props;
  const { colors } = useTheme();
  const deviceAuthenticator = useMemo(() => createExpoBiometricAuthenticator(), []);
  const authenticator = props.authenticator ?? deviceAuthenticator;
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [note, setNote] = useState<string>();

  const view = browserApprovalView(pending, {
    actsAsHostPerson: props.actsAsHostPerson === true,
    ...(props.threadTitle === undefined ? {} : { threadTitle: props.threadTitle }),
  });
  const decide = async (answer: BrowserApprovalAnswer) => {
    if (props.watchingOnly === true || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setNote(undefined);
    props.onNote(undefined);
    try {
      const send = () =>
        decideMobileBrowserApproval({
          transport: props.transport,
          decision: { approvalId: pending.approvalId, ...answer.decision },
        });
      // Denying is the safe direction, so only an approving answer asks the
      // phone for confirmation.
      const outcome: ConfirmedSendResult<Awaited<ReturnType<typeof send>>> =
        answer.decision.decision === "denied"
          ? { status: "sent", value: await send() }
          : await decideWithConfirmation({ authenticator, reason: "approve", send });
      if (outcome.status === "sent" && outcome.value === "accepted") {
        props.onSettled(String(pending.approvalId));
      }
      const nextNote =
        outcome.status === "blocked" ? outcome.message : browserApprovalNote(outcome.value, view);
      setNote(nextNote);
      props.onNote(nextNote);
    } catch {
      setNote(MOBILE_COPY.approvalSendFailed);
      props.onNote(MOBILE_COPY.approvalSendFailed);
    } finally {
      // The buttons stay settled until the host's list shows what is left, so a
      // second tap never meets a prompt this phone already answered.
      await props.reload();
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <AskSlot requestId={String(pending.approvalId)}>
      <AskCard testID="mobile-browser-approval">
        {/* A sign-in or a secret hands the page to the person for one entry; the
            rest ask permission for something the agent or a program would do. */}
        <AskCardHead
          kind={view.kind === "sign-in" || view.kind === "secret" ? "sign-in" : "permission"}
          label={view.label}
        />
        <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>
          {tShared(view.summary)}
        </Text>
        <Text
          style={[mobileTypography.caption, { color: colors.textSecondary }]}
          testID="mobile-browser-approval-facts"
        >
          {view.direction === undefined
            ? t`Site: ${view.site}. Profile: ${view.profile}.`
            : view.direction === "upload"
              ? t`Site: ${view.site}. Profile: ${view.profile}. Upload.`
              : t`Site: ${view.site}. Profile: ${view.profile}. Download.`}
        </Text>
        {view.files.map((file) => (
          <Text
            key={file}
            style={[mobileTypography.caption, { color: colors.textSecondary }]}
            testID="mobile-browser-approval-file"
          >
            {file}
          </Text>
        ))}
        {view.reason === undefined ? null : (
          <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
            {t`Reason: ${tShared(view.reason)}`}
          </Text>
        )}
        {view.context === undefined ? null : (
          // A script or a page tool's arguments is approved only as seen, so it is
          // shown whole: scrolled when long, never cut off.
          <AskWell
            accessibilityLabel={t("Full text of what would run")}
            copyable
            maxHeight={240}
            scrollable
            scrollTestID="mobile-browser-approval-context-scroll"
            textTestID="mobile-browser-approval-context"
            value={view.context}
          />
        )}
        <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
          {tShared(view.detail)}
        </Text>
        {props.watchingOnly === true ? null : (
          <View
            style={[
              styles.answers,
              view.answers.length === 2 && view.answers.some((answer) => answer.id === "once")
                ? styles.pair
                : null,
            ]}
            testID="mobile-browser-approval-answers"
          >
            {view.answers.map((answer) => {
              const isPrimary = answer.id === "once";
              const isDeny = answer.decision.decision === "denied";
              return (
                <Pressable
                  accessibilityLabel={answer.label}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: busy, busy }}
                  disabled={busy}
                  key={answer.id}
                  onPress={() => void decide(answer)}
                  style={[
                    styles.button,
                    isPrimary
                      ? { backgroundColor: colors.proceedFill }
                      : isDeny
                        ? { borderColor: colors.hairlineStrong, borderWidth: 1 }
                        : { backgroundColor: colors.control },
                    busy ? styles.busy : null,
                  ]}
                  testID={`mobile-browser-approval-${answer.id}`}
                >
                  <Text
                    style={[
                      mobileTypography.detail,
                      isPrimary ? styles.primaryLabel : styles.answerLabel,
                      { color: isPrimary ? colors.proceedLabel : colors.textPrimary },
                    ]}
                  >
                    {answer.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
        {!props.stale ? null : (
          <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
            {MOBILE_COPY.approvalReconnecting}
          </Text>
        )}
        {note === undefined ? null : (
          <Text
            accessibilityLiveRegion="polite"
            style={[mobileTypography.caption, { color: colors.textSecondary }]}
            testID="mobile-browser-approval-note"
          >
            {tShared(note)}
          </Text>
        )}
      </AskCard>
    </AskSlot>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: "row", flexWrap: "wrap" },
  answers: { gap: mobileSpacing.sm, marginTop: mobileSpacing.xs },
  button: {
    minWidth: 96,
    flexGrow: 1,
    maxWidth: "100%",
    minHeight: 44,
    borderRadius: radii.sm,
    paddingVertical: mobileSpacing.sm,
    paddingHorizontal: mobileSpacing.md,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryLabel: { fontWeight: "600" },
  answerLabel: { fontWeight: "500" },
  busy: { opacity: 0.45 },
});
