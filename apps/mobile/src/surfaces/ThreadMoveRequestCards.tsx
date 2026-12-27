import { useCallback, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { createMobileThreadMoveRequestClient } from "@octant/client-runtime/thread-move-request-client";
import type { MovedThreadReference } from "@octant/contracts";
import type { ThreadMoveRequestCommand } from "@octant/contracts/thread-move-requests";
import { useTheme } from "../../design-system";
import { ApprovalDecisionButtons } from "../approvals/ApprovalDecisionButtons";
import { UNANNOUNCED_ASKS_QUIET_MS, useAskFollow } from "../runtime/hostNotices";
import { usePolledResource } from "../runtime/usePolledResource";
import { decideWithConfirmation, type BiometricAuthenticator } from "../security/BiometricGate";
import { createExpoBiometricAuthenticator } from "../security/expoBiometricAuthenticator";
import { decodeMovePhoneCards, MOVE_PHONE_PATH } from "@octant/contracts/thread-move-requests";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { Text } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { AskCard, AskCardHead } from "./AskCard";
import { AskSlot } from "./AskSlot";
import { spokenLocale, t, tShared } from "../language/translate";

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
  const resource = usePolledResource(load, {
    intervalMs: props.refreshIntervalMs ?? 3_000,
    follow: useAskFollow(props.transport.hostId, { quietMs: UNANNOUNCED_ASKS_QUIET_MS }),
  });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();

  const answer = async (command: ThreadMoveRequestCommand) => {
    if (busy) return;
    setBusy(true);
    setNote(undefined);
    try {
      const value = await client.answer(command);
      if (value === "unavailable") setNote(t("Couldn't reach that computer. Try again."));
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
        <AskCardHead kind="proposal" label={t("Computer link")} />
        <Text style={title}>{t`The agent asks you to link ${link.memberName ?? link.name}.`}</Text>
        <Text style={text}>{link.reason}</Text>
        <Text style={text}>
          {link.joined.length === 0
            ? link.memberName
              ? t(
                  "Review and save this computer’s link in Settings › Computers & devices on the requesting computer.",
                )
              : t(
                  "On the requesting computer, pair the computer and review its link in Settings › Computers & devices. Then confirm it here.",
                )
            : t("Say which computer you linked.")}
        </Text>
        {note === undefined ? null : <Text style={text}>{tShared(note)}</Text>}
        {props.watchingOnly === true ? null : (
          <View style={[styles.answers, link.joined.length === 0 ? styles.pair : null]}>
            {(["declined", "failed"] as const).map((answerKind) => (
              <ToolButton
                busy={busy}
                key={answerKind}
                label={answerKind === "declined" ? t("Decline") : t("It did not link")}
                onPress={() =>
                  void answer({
                    kind: "link-answer",
                    thread: props.thread,
                    requestId: link.requestId,
                    answer: answerKind,
                  })
                }
              />
            ))}
            {link.joined.map((computer) => (
              <ToolButton
                busy={busy}
                key={computer.memberId}
                label={t`Linked ${computer.name}`}
                onPress={() =>
                  void answer({
                    kind: "link-answer",
                    thread: props.thread,
                    requestId: link.requestId,
                    answer: "linked",
                    memberId: computer.memberId,
                  })
                }
                primary
              />
            ))}
          </View>
        )}
      </AskCard>
    </AskSlot>
  );
}

/**
 * Each host shows only decisions assigned to this phone. They stand above the
 * threads on a phone and on the iPad's overview, neither of which has an inset
 * of its own.
 */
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
  const cards = usePolledResource(load, {
    intervalMs: 10_000,
    // Every tick reads: the timer already is the pace for an unannounced ask,
    // and a quiet time as long as it would drop each tick that ran a little early.
    follow: useAskFollow(transport.hostId, { quietMs: 0 }),
  });
  async function decide(requestId: string, approve: boolean) {
    if (busy) return;
    setBusy(true);
    setNotice(undefined);
    try {
      const send = () =>
        transport.authenticatedFetch({
          method: "POST",
          path: MOVE_PHONE_PATH,
          contentType: "application/json",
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
      if (!result.value.ok) setNotice(t("This request changed. Check the source computer."));
      void cards.reload();
    } catch {
      setNotice(t("Couldn’t confirm the answer. Check the move on the source computer."));
    } finally {
      setBusy(false);
    }
  }
  if (!cards.value?.length) return null;
  return (
    <View style={styles.place}>
      {cards.value.map((card) => (
        <AskCard key={card.requestId}>
          <AskCardHead kind="permission" label={t("Incoming thread")} />
          <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>
            {card.source} → {card.destination}
          </Text>
          <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>{card.title}</Text>
          <Text style={[mobileTypography.body, { color: colors.textSecondary }]}>
            {t`${card.mode} · ${card.threadId.slice(0, 8)} · Expires ${new Date(card.expiresAt).toLocaleTimeString(spokenLocale())}. Approval allows this transfer only. Confirm the move on ${card.source}.`}
          </Text>
          {notice && <Text style={{ color: colors.textSecondary }}>{tShared(notice)}</Text>}
          <ApprovalDecisionButtons
            allowLabel={t("Approve move")}
            busy={busy}
            denyLabel={t("Decline move")}
            onAllow={() => void decide(card.requestId, true)}
            onDeny={() => void decide(card.requestId, false)}
          />
        </AskCard>
      ))}
    </View>
  );
}

function refusalNote(reason: string): string {
  switch (reason) {
    case "no-such-request":
      return t("That request is no longer waiting.");
    case "not-joined":
      return t("Check that the link is active and was approved after the request.");
    default:
      return t("That computer refused the answer.");
  }
}

const styles = StyleSheet.create({
  place: { paddingHorizontal: mobileSpacing.md },
  answers: { gap: mobileSpacing.sm, marginTop: mobileSpacing.xs },
  pair: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end" },
});
