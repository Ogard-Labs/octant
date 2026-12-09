import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { createMobileThreadMoveRequestClient } from "@octant/client-runtime/thread-move-request-client";
import type { MovedThreadReference, WorkAccess } from "@octant/contracts";
import type { ThreadMoveRequestCommand } from "@octant/contracts/thread-move-requests";
import { radii, useTheme } from "../../design-system";
import { ApprovalDecisionButtons } from "../approvals/ApprovalDecisionButtons";
import { usePolledResource } from "../runtime/usePolledResource";
import { decideWithConfirmation, type BiometricAuthenticator } from "../security/BiometricGate";
import { createExpoBiometricAuthenticator } from "../security/expoBiometricAuthenticator";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { Text } from "../ui/Text";
import { AskSlot } from "./AskSlot";

const LEVEL: Readonly<Record<WorkAccess, string>> = {
  plan: "Plan",
  "ask-first": "Ask first",
  "auto-accept-edits": "Accept edits",
  auto: "Auto",
  "full-access": "Full access",
};

/**
 * A Work or Code thread's move cards, as the desktop draws them above its
 * composer: the move the thread's agent asks for, which moves nothing until
 * the person accepts it, and a thread that moved in limited to the computer
 * that sent it, which the person may make their own. Moving or taking the
 * thread is confirmed on this phone first.
 */
export function ThreadMoveRequestCards(props: {
  readonly transport: MobileRemoteTransport;
  readonly thread: MovedThreadReference;
  readonly watchingOnly?: boolean;
  readonly authenticator?: BiometricAuthenticator;
  readonly refreshIntervalMs?: number;
}) {
  const { colors } = useTheme();
  const client = useMemo(
    () => createMobileThreadMoveRequestClient(props.transport),
    [props.transport],
  );
  const deviceAuthenticator = useMemo(() => createExpoBiometricAuthenticator(), []);
  const { mode, threadId } = props.thread;
  const load = useCallback(async () => {
    const read = await client.read({ mode, threadId });
    if (read === "unavailable") throw new Error("The move cards could not be read.");
    return read;
  }, [client, mode, threadId]);
  const resource = usePolledResource(load, { intervalMs: props.refreshIntervalMs ?? 3_000 });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();

  const answer = async (command: ThreadMoveRequestCommand, confirm: boolean) => {
    if (busy) return;
    setBusy(true);
    setNote(undefined);
    try {
      const send = () => client.answer(command);
      const result = confirm
        ? await decideWithConfirmation({
            authenticator: props.authenticator ?? deviceAuthenticator,
            reason: "approve",
            send,
          })
        : { status: "sent" as const, value: await send() };
      if (result.status === "blocked") setNote(result.message);
      else if (result.value === "unavailable") setNote("Couldn't reach that computer. Try again.");
      else if (result.value.status === "refused") setNote(refusalNote(result.value.reason));
    } finally {
      setBusy(false);
      void resource.reload();
    }
  };

  const request = resource.value?.requests[0];
  const limited = resource.value?.limited;
  const continuation = resource.value?.continuation;
  const link = resource.value?.link;
  const text = [mobileTypography.body, { color: colors.textSecondary }];
  const title = [mobileTypography.body, { color: colors.textPrimary }];
  // The Project there by the name that computer gave it, or else its id.
  const project = request?.projectName ?? request?.projectId;
  const canAccept =
    request?.memberId !== undefined && (mode === "chat" || request.projectId !== undefined);
  return (
    <>
      {request === undefined ? null : (
        <AskSlot>
          <View
            style={[styles.card, { borderColor: colors.border }]}
            testID="mobile-thread-move-request"
          >
            <Text style={title}>
              {request.memberName === undefined
                ? "The agent asks to move this thread to another computer."
                : `Move this thread to ${project === undefined ? "" : `${project} on `}${request.memberName}?`}
            </Text>
            <Text style={text}>
              {canAccept
                ? "It moves when this turn ends. A message you write here keeps it here."
                : "Choose where it goes from Move on your computer."}
            </Text>
            {request.continuation === undefined ? null : (
              // The person reads all of what the agent carries on with before
              // moving it, so the text scrolls rather than being cut.
              <ScrollView
                accessibilityLabel="What the agent continues with there"
                nestedScrollEnabled
                style={[styles.continuation, { borderColor: colors.border }]}
              >
                <Text selectable style={text}>
                  {request.continuation}
                </Text>
              </ScrollView>
            )}
            {note === undefined ? null : <Text style={text}>{note}</Text>}
            {props.watchingOnly === true ? null : (
              <ApprovalDecisionButtons
                allowDisabled={!canAccept}
                allowLabel="Move"
                busy={busy}
                denyLabel="Keep here"
                onAllow={() =>
                  void answer(
                    { kind: "accept", thread: props.thread, requestId: request.requestId },
                    true,
                  )
                }
                onDeny={() =>
                  void answer(
                    { kind: "decline", thread: props.thread, requestId: request.requestId },
                    false,
                  )
                }
              />
            )}
          </View>
        </AskSlot>
      )}
      {limited === undefined ? null : (
        // Not an ask in the one-at-a-time stack: it stands for as long as the
        // thread stays limited, and the asks behind it must still show.
        <View
          style={[styles.card, { borderColor: colors.border }]}
          testID="mobile-thread-move-limited"
        >
          <Text style={title}>{`This thread moved here from ${limited.memberName}.`}</Text>
          <Text style={text}>
            {`Only ${limited.memberName}'s agents act on it, at ${LEVEL[limited.level]} at most, until you make it your own.`}
          </Text>
          {request === undefined && note !== undefined ? <Text style={text}>{note}</Text> : null}
          {props.watchingOnly === true ? null : (
            <Pressable
              accessibilityLabel="Make it mine"
              accessibilityRole="button"
              accessibilityState={{ disabled: busy, busy }}
              disabled={busy}
              onPress={() => void answer({ kind: "adopt", thread: props.thread }, true)}
              style={[styles.button, { backgroundColor: colors.send }, busy ? styles.busy : null]}
            >
              <Text style={[mobileTypography.section, { color: colors.sendLabel }]}>
                Make it mine
              </Text>
            </Pressable>
          )}
        </View>
      )}
      {continuation === undefined ? null : (
        // The note the agent wrote on the computer the thread moved from,
        // kept here while its turn waits or after this computer refused it.
        <View
          style={[styles.card, { borderColor: colors.border }]}
          testID="mobile-thread-move-continuation"
        >
          <Text style={title}>
            {continuation.status === "waiting"
              ? `The agent's next step from ${continuation.memberName} waits for this thread.`
              : `This computer did not start the agent's next step from ${continuation.memberName}.`}
          </Text>
          {continuation.text === undefined ? null : (
            <ScrollView
              accessibilityLabel="What the agent wrote is left to do"
              nestedScrollEnabled
              style={[styles.continuation, { borderColor: colors.border }]}
            >
              <Text selectable style={text}>
                {continuation.text}
              </Text>
            </ScrollView>
          )}
          {continuation.status === "refused" && props.watchingOnly !== true ? (
            <Pressable
              accessibilityLabel="Dismiss"
              accessibilityRole="button"
              accessibilityState={{ disabled: busy, busy }}
              disabled={busy}
              onPress={() =>
                void answer({ kind: "dismiss-continuation", thread: props.thread }, false)
              }
              style={[styles.button, { borderColor: colors.border }, busy ? styles.busy : null]}
            >
              <Text style={title}>Dismiss</Text>
            </Pressable>
          ) : null}
        </View>
      )}
      {link === undefined ? null : (
        // The person links a computer on a computer, in Settings; this phone
        // declines or says which computer they linked.
        <AskSlot>
          <View
            style={[styles.card, { borderColor: colors.border }]}
            testID="mobile-computer-link-request"
          >
            <Text
              style={title}
            >{`The agent asks you to link ${link.memberName ?? link.name}.`}</Text>
            <Text style={text}>{link.reason}</Text>
            <Text style={text}>
              {link.joined.length === 0
                ? "Link it with a hub join code in Settings › Remote access on your computer, then say which it was here."
                : "Say which computer you linked."}
            </Text>
            {note === undefined ? null : <Text style={text}>{note}</Text>}
            {props.watchingOnly === true
              ? null
              : [
                  ...link.joined.slice(0, 3).map((computer) => ({
                    key: computer.memberId,
                    label: `Linked ${computer.name}`,
                    command: {
                      kind: "link-answer",
                      thread: props.thread,
                      requestId: link.requestId,
                      answer: "linked",
                      memberId: computer.memberId,
                    } satisfies ThreadMoveRequestCommand,
                  })),
                  ...(["declined", "failed"] as const).map((answerKind) => ({
                    key: answerKind,
                    label: answerKind === "declined" ? "Decline" : "It did not link",
                    command: {
                      kind: "link-answer",
                      thread: props.thread,
                      requestId: link.requestId,
                      answer: answerKind,
                    } satisfies ThreadMoveRequestCommand,
                  })),
                ].map((choice) => (
                  <Pressable
                    accessibilityLabel={choice.label}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: busy, busy }}
                    disabled={busy}
                    key={choice.key}
                    onPress={() => void answer(choice.command, false)}
                    style={[
                      styles.button,
                      { borderColor: colors.border },
                      busy ? styles.busy : null,
                    ]}
                  >
                    <Text style={title}>{choice.label}</Text>
                  </Pressable>
                ))}
          </View>
        </AskSlot>
      )}
    </>
  );
}

function refusalNote(reason: string): string {
  switch (reason) {
    case "no-such-request":
      return "That request is no longer waiting.";
    case "not-joined":
      return "That computer was linked before the agent asked.";
    case "no-suggestion":
      return "The agent named no computer and Project. Choose them from Move on your computer.";
    case "unlock-required":
      return "That computer asks for its owner's unlock. Move it from your computer.";
    case "busy":
      return "The thread is busy with another move.";
    default:
      return "That computer refused the move.";
  }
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
  button: {
    minHeight: 44,
    alignSelf: "stretch",
    alignItems: "center",
    justifyContent: "center",
    marginTop: mobileSpacing.xs,
    paddingHorizontal: mobileSpacing.md,
    borderRadius: radii.sm,
  },
  continuation: {
    maxHeight: 288,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    padding: mobileSpacing.sm,
  },
  busy: { opacity: 0.5 },
});
