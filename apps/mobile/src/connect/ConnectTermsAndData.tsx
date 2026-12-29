import { useCallback, useEffect, useState } from "react";
import { Alert, Linking } from "react-native";
import type { ConnectDevice, ConnectDeviceStatus } from "@octant/client-runtime/connect-device";
import {
  connectAddressName,
  connectDeletionWords,
  connectLinkedWords,
  connectTermsWords,
} from "@octant/client-runtime/connect-words";
import type {
  ConnectLeaving,
  ConnectNotices,
  ConnectTerms,
} from "@octant/contracts/octant-connect";
import { typography, useTheme } from "../../design-system";
import { useMinute } from "../inbox/useMinute";
import { spokenLocale, t, tShared } from "../language/translate";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import { messageTime } from "../ui/turnTime";
import { Problem, Waiting } from "./ConnectAcceptance";
import { ConnectStep, StepField, StepLinks, StepNote } from "./ConnectStep";
import { refusalWords, useStep } from "./useStep";

// What a person is told and can do about themselves on an Octant Connect, as
// far as a phone goes. The copy of what is kept is on a computer.
// Rules: docs/design/connect-terms-and-data.md.

type SignedIn = NonNullable<ConnectDeviceStatus["signedIn"]>;

const openPage = (url: string): void => void Linking.openURL(url).catch(() => undefined);

/** Said above whatever asks who the person is, with both pages to open. */
export function ConnectTermsSentence(props: {
  readonly address: string;
  readonly pages: Pick<ConnectTerms, "privacy" | "terms">;
}) {
  const { colors } = useTheme();
  const { privacy, terms } = props.pages;
  return (
    <Text
      style={{ color: colors.textSecondary, fontSize: typography.detail.fontSize, lineHeight: 19 }}
      testID="mobile-connect-terms-sentence"
    >
      {connectLinkedWords(tShared(connectTermsWords(props.address)), [terms, privacy]).map(
        ({ opens, text }) =>
          opens === undefined ? (
            text
          ) : (
            <Text
              accessibilityRole="link"
              key={opens}
              onPress={() => openPage(opens)}
              style={{ color: colors.link }}
            >
              {text}
            </Text>
          ),
      )}
    </Text>
  );
}

/**
 * What the service says of the account itself. Nothing tells a phone of a change,
 * so it is read again every minute, when the person comes back to the app and
 * after each answer to it.
 */
export function useConnectNotices(
  connect: Pick<ConnectDevice, "notices">,
  entryId: SignedIn["entryId"] | undefined,
): { readonly notices: ConnectNotices | undefined; readonly refresh: () => Promise<void> } {
  const [read, setRead] = useState<{ readonly of: string; readonly notices: ConnectNotices }>();
  const refresh = useCallback(async () => {
    if (entryId === undefined) return;
    const reply = await connect.notices();
    if (reply.status === "ok") setRead({ of: entryId, notices: reply.value });
  }, [connect, entryId]);
  const minute = useMinute();
  useEffect(() => void refresh(), [minute, refresh]);
  return { notices: read?.of === entryId ? read?.notices : undefined, refresh };
}

/** That the account was asked to be deleted, first on the page until it is kept or gone. */
export function ConnectGoesSection(props: {
  readonly connect: Pick<ConnectDevice, "keepAccount">;
  readonly address: string;
  readonly goesAt: string;
  readonly onAnswered: () => Promise<void>;
}) {
  const { colors } = useTheme();
  const { busy, problem, run } = useStep();
  return (
    <ListSection
      footer={t`Everything ${connectAddressName(props.address)} keeps for you goes then. This phone and each of your computers can stop it.`}
      testID="mobile-connect-goes"
    >
      <ListRow
        detail={messageTime(props.goesAt, new Date())}
        label={t("Your account will be deleted")}
      />
      {problem === undefined ? null : <ListNote text={problem} tone={colors.danger} />}
      <ListRow
        accessory="none"
        disabled={busy}
        label={t("Keep my account")}
        labelTone={colors.accent}
        last
        onPress={() =>
          void run(async () => {
            const refusal = refusalWords(await props.connect.keepAccount());
            await props.onAnswered();
            return refusal;
          })
        }
        testID="mobile-connect-keep-account"
      />
    </ListSection>
  );
}

/** A day of the calendar, or the day of a time, as a row has room for. */
function shortDay(day: string, now: Date): string {
  const at = new Date(day.length === 10 ? `${day}T12:00:00` : day);
  return at.toLocaleDateString(spokenLocale(), {
    day: "numeric",
    month: "short",
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** The terms and the privacy notice of the service, for as long as it has any. */
export function ConnectTermsRows(props: {
  readonly connect: Pick<ConnectDevice, "acceptTerms">;
  readonly terms: NonNullable<ConnectNotices["terms"]>;
  readonly onAnswered: () => Promise<void>;
}) {
  const { colors } = useTheme();
  const { acceptedAt, from, privacy, terms } = props.terms;
  const { busy, problem, run } = useStep();
  const now = new Date();
  const since =
    acceptedAt === undefined
      ? t`New from ${shortDay(from, now)}`
      : t`Accepted ${shortDay(acceptedAt, now)}`;
  return (
    <>
      <ListRow
        accessibilityLabel={t`Terms, ${since}, opens in your browser`}
        detail={since}
        label={t("Terms")}
        onPress={() => openPage(terms)}
        testID="mobile-connect-terms"
      />
      <ListRow
        accessibilityLabel={t("Privacy notice, opens in your browser")}
        label={t("Privacy notice")}
        onPress={() => openPage(privacy)}
        testID="mobile-connect-privacy"
      />
      {acceptedAt !== undefined ? null : (
        <ListRow
          accessory="none"
          disabled={busy}
          label={t("Accept the terms")}
          labelTone={colors.accent}
          onPress={() =>
            void run(async () => {
              const refusal = refusalWords(await props.connect.acceptTerms(from));
              await props.onAnswered();
              return refusal;
            })
          }
          testID="mobile-connect-accept-terms"
        />
      )}
      {problem === undefined ? null : <ListNote text={problem} tone={colors.danger} />}
    </>
  );
}

/**
 * Says what goes, what stays and when. The person types their address, since
 * nothing brings it back. A phone holds no artifacts, so it cannot tell which
 * of them a computer still has.
 */
export function ConnectDeleteAccount(props: {
  readonly connect: Pick<ConnectDevice, "deleteAccount" | "leaving">;
  readonly signedIn: Pick<SignedIn, "address" | "email">;
  readonly onClose: () => void;
}) {
  const { connect, signedIn } = props;
  const { address, email } = signedIn;
  const [may, setMay] = useState<ConnectLeaving>();
  const [typed, setTyped] = useState("");
  const { busy, problem, run, setProblem } = useStep();
  useEffect(
    () =>
      void run(async () => {
        const reply = await connect.leaving();
        if (reply.status === "refused") return refusalWords(reply.kind);
        setMay(reply.value);
        return undefined;
      }),
    [connect, run],
  );
  const where = connectAddressName(address);
  const remove = (when: "later" | "now") =>
    void run(async () => {
      if (typed.trim().toLowerCase() !== email.toLowerCase()) {
        return t`Type ${email} to delete it.`;
      }
      const refusal = refusalWords(await connect.deleteAccount(when));
      if (refusal !== undefined) return refusal;
      if (when === "now") {
        Alert.alert(
          t("Your account is deleted"),
          t`This phone is signed out of ${where}. What you paired with a code stays.`,
        );
      }
      props.onClose();
      return undefined;
    });
  return (
    <ConnectStep
      body={[
        tShared(connectDeletionWords(address)),
        t("Whatever is on none of your computers is lost."),
      ].join(" ")}
      testID="mobile-connect-delete"
      title={t("Delete your Octant Connect account")}
    >
      {may === undefined ? (
        problem === undefined ? (
          <Waiting words={t`Asking ${where}…`} />
        ) : (
          <Problem words={problem} />
        )
      ) : may === "no" ? (
        <StepNote
          words={t`This phone may not delete the account. Accept it on one of your computers first, or sign in here again with a passkey. Whoever runs ${where} can delete it for you too.`}
        />
      ) : (
        <>
          {may === "now" ? null : (
            <StepNote
              words={t(
                "It goes in seven days, and you can stop it until then. Your computers go on accepting each other on networks they share, until you sign out on each of them.",
              )}
            />
          )}
          <StepNote words={t`Type ${email} to delete it.`} />
          <StepField
            action={may === "now" ? t("Delete account") : t("Delete in seven days")}
            busy={busy}
            danger
            input={{
              autoComplete: "off",
              enterKeyHint: "done",
              keyboardType: "email-address",
              placeholder: email,
              textContentType: "none",
            }}
            label={t`Type ${email} to delete it.`}
            onChange={(value) => {
              setTyped(value);
              setProblem(undefined);
            }}
            onSubmit={() => remove(may)}
            problem={problem}
            testID="mobile-connect-delete-address"
            value={typed}
          />
        </>
      )}
      <StepLinks
        disabled={busy && may !== undefined}
        links={[
          {
            label: may === "no" ? t("Close") : t("Cancel"),
            onPress: props.onClose,
            testID: "mobile-connect-delete-cancel",
          },
        ]}
      />
    </ConnectStep>
  );
}
