import { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet } from "react-native";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { createMobileThreadMoveRequestClient } from "@octant/client-runtime/thread-move-request-client";
import type { MovedThreadReference } from "@octant/contracts";
import type { ThreadMoveRequestCommand } from "@octant/contracts/thread-move-requests";
import { radii, useTheme } from "../../design-system";
import { usePolledResource } from "../runtime/usePolledResource";
import { decideWithConfirmation, type BiometricAuthenticator } from "../security/BiometricGate";
import { createExpoBiometricAuthenticator } from "../security/expoBiometricAuthenticator";
import { decodeMovePhoneCards, MOVE_PHONE_PATH } from "@octant/contracts/thread-move-requests";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { Text } from "../ui/Text";
import { AskCard, AskCardHead } from "./AskCard";
import { AskSlot } from "./AskSlot";

/**
 * A Work or Code thread's computer-link card, as the desktop draws it above its
 * composer: the agent's request that the person link another computer, which
 * links nothing until the person answers it.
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
  const { mode, threadId } = props.thread;
  const load = useCallback(async () => {
    const read = await client.read({ mode, threadId });
    if (read === "unavailable") throw new Error("The computer link card could not be read.");
    return read;
  }, [client, mode, threadId]);
  const resource = usePolledResource(load, { intervalMs: props.refreshIntervalMs ?? 3_000 });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();

  const answer = async (command: ThreadMoveRequestCommand) => {
    if (busy) return;
    setBusy(true);
    setNote(undefined);
    try {
      const value = await client.answer(command);
      if (value === "unavailable") setNote("Couldn't reach that computer. Try again.");
      else if (value.status === "refused") setNote(refusalNote(value.reason));
    } finally {
      setBusy(false);
      void resource.reload();
    }
  };

  const link = resource.value?.link;
  if (link === undefined) return null;
  const text = [mobileTypography.body, { color: colors.textSecondary }];
  const title = [mobileTypography.body, { color: colors.textPrimary }];
  return (
    <AskSlot>
      <AskCard testID="mobile-computer-link-request">
        <AskCardHead kind="proposal" label="Computer link" />
        <Text style={title}>{`The agent asks you to link ${link.memberName ?? link.name}.`}</Text>
        <Text style={text}>{link.reason}</Text>
        <Text style={text}>
          {link.joined.length === 0
            ? link.memberName
              ? "Review and save this computer’s link in Settings › Remote access on the requesting computer."
              : "On the requesting computer, pair the computer and review its link in Settings › Remote access. Then confirm it here."
            : "Say which computer you linked."}
        </Text>
        {note === undefined ? null : <Text style={text}>{note}</Text>}
        {props.watchingOnly === true
          ? null
          : [
              ...link.joined.map((computer) => ({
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
                onPress={() => void answer(choice.command)}
                style={[styles.button, { borderColor: colors.border }, busy ? styles.busy : null]}
              >
                <Text style={title}>{choice.label}</Text>
              </Pressable>
            ))}
      </AskCard>
    </AskSlot>
  );
}

/** Each host shows only decisions assigned to this phone. */
export function IncomingMoveCards({
  transport,
  authenticator,
}: {
  readonly transport: MobileRemoteTransport;
  readonly authenticator?: BiometricAuthenticator;
}) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const load = useCallback(async () => {
    const response = await transport.authenticatedFetch({ method: "GET", path: MOVE_PHONE_PATH });
    return response.ok ? decodeMovePhoneCards(await response.json()) : [];
  }, [transport]);
  const cards = usePolledResource(load, { intervalMs: 10000 });
  async function decide(requestId: string, approve: boolean) {
    if (busy) return;
    setBusy(true);
    setNotice(undefined);
    try {
      const send = () =>
        transport.authenticatedFetch({
          method: "POST",
          path: MOVE_PHONE_PATH,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ requestId, approve }),
        });
      const result = approve
        ? await decideWithConfirmation({
            authenticator: authenticator ?? createExpoBiometricAuthenticator(),
            reason: "approve",
            send,
          })
        : { status: "sent" as const, value: await send() };
      if (result.status === "blocked") {
        setNotice(result.message);
        return;
      }
      if (!result.value.ok) setNotice("This request changed. Check the source computer.");
      void cards.reload();
    } catch {
      setNotice("Couldn’t confirm the answer. Check the move on the source computer.");
    } finally {
      setBusy(false);
    }
  }
  if (!cards.value?.length) return null;
  return (
    <AskSlot>
      {cards.value.map((card) => (
        <AskCard key={card.requestId}>
          <AskCardHead kind="permission" label="Incoming thread" />
          <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>
            {card.source} → {card.destination}
          </Text>
          <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>{card.title}</Text>
          <Text style={[mobileTypography.body, { color: colors.textSecondary }]}>
            {card.mode} · {card.threadId.slice(0, 8)} · Expires{" "}
            {new Date(card.expiresAt).toLocaleTimeString()}. Approval allows this transfer only.
            Confirm the move on {card.source}.
          </Text>
          {notice && <Text style={{ color: colors.textSecondary }}>{notice}</Text>}
          {[false, true].map((approve) => {
            const label = approve ? "Approve move" : "Decline move";
            return (
              <Pressable
                accessibilityLabel={label}
                accessibilityRole="button"
                disabled={busy}
                key={label}
                style={[styles.button, { borderColor: colors.border }, busy ? styles.busy : null]}
                onPress={() => void decide(card.requestId, approve)}
              >
                <Text style={{ color: colors.textPrimary }}>{label}</Text>
              </Pressable>
            );
          })}
        </AskCard>
      ))}
    </AskSlot>
  );
}

function refusalNote(reason: string): string {
  switch (reason) {
    case "no-such-request":
      return "That request is no longer waiting.";
    case "not-joined":
      return "Check that the link is active and was approved after the request.";
    default:
      return "That computer refused the answer.";
  }
}

const styles = StyleSheet.create({
  button: {
    minHeight: 44,
    alignSelf: "stretch",
    alignItems: "center",
    justifyContent: "center",
    marginTop: mobileSpacing.xs,
    paddingHorizontal: mobileSpacing.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
  },
  busy: { opacity: 0.5 },
});
