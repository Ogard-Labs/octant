import { useCallback, useMemo, useRef, useState } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import { Text, TextInput } from "../ui/Text";
import {
  answerMobileThreadSecretCard,
  listMobileThreadSecretCards,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type {
  ThreadSecretAnswer,
  ThreadSecretFailure,
  ThreadSecretLifetime,
  ThreadSecretRequestCard,
} from "@octant/contracts/thread-secrets";
import {
  secretAnswerCover,
  secretAnswerWord,
  type SecretAnswerCover,
  type SecretAnswerWord,
} from "@octant/domain/secret-guard-policy";
import { radii, useTheme } from "../../design-system";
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
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { AskCard, AskCardHead } from "./AskCard";
import { AskSlot } from "./AskSlot";
import { t, tShared } from "../language/translate";

type Card = ThreadSecretRequestCard;
type CardField = Card["fields"][number];

const LIFETIMES: Readonly<Record<ThreadSecretLifetime, string>> = {
  "this-command": t("This command"),
  "this-turn": t("This turn"),
  "1-hour": "1 hour",
  "24-hours": "24 hours",
  "until-archived": t("Until archived"),
  remember: t("Remember"),
};

/** What an empty field says goes in it, where the agent sent no hint of its own. */
const EMPTY_HINTS: Readonly<Record<SecretAnswerWord, string>> = {
  "Account password": t("Enter password"),
  Token: t("Paste token"),
  Password: t("Enter password"),
  Key: t("Paste key"),
  Code: t("Enter code"),
  Secret: t("Enter value"),
};

const FAILURES: Readonly<Partial<Record<ThreadSecretFailure, string>>> = {
  "not-linked": t("1Password answers work only on the computer. Enter the value here instead."),
  "refused-by-strict": t("Strict does not allow that. Choose a shorter time."),
  "lifetime-not-offered": t("That time is not offered for this secret. Choose another."),
  missing: t("Nothing was found there. Enter the value."),
  "origin-mismatch": t("That secret is bound to another site."),
};

export interface ThreadSecretCardsProps {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly refreshIntervalMs?: number;
  /** Confirms Save on this phone; the device's own biometrics when absent. */
  readonly authenticator?: BiometricAuthenticator;
}

/**
 * The secrets a thread's agent waits for, answered from a phone the person
 * paired. What is typed stays in the card until it is sent to the computer.
 * A linked store stays with its person there, so a card offers none here.
 */
export function ThreadSecretCards(props: ThreadSecretCardsProps) {
  const { transport, threadId } = props;
  const load = useCallback(
    () => listMobileThreadSecretCards({ transport, threadId }),
    [transport, threadId],
  );
  const resource = usePolledResource(load, {
    intervalMs: props.refreshIntervalMs ?? 2_000,
    follow: useAskFollow(props.transport.hostId),
  });
  const { colors } = useTheme();
  return (
    <>
      {(resource.value ?? []).map((card) =>
        card.state === "pending" || card.state === "saving" ? (
          <AskSlot key={card.id}>
            <SecretCard
              {...props}
              card={card}
              onAnswered={() => void resource.reload()}
              stale={resource.error !== undefined}
            />
          </AskSlot>
        ) : (
          <Text
            key={card.id}
            style={[mobileTypography.caption, styles.answered, { color: colors.textSecondary }]}
          >
            {`${card.label} · ${card.state === "saved" ? t("Saved securely") : card.state === "declined" ? t("Declined") : t("Closed")}`}
          </Text>
        ),
      )}
    </>
  );
}

function SecretCard(
  props: ThreadSecretCardsProps & {
    readonly card: Card;
    readonly onAnswered: () => void;
    readonly stale: boolean;
  },
) {
  const { card, transport, threadId } = props;
  const { colors } = useTheme();
  const deviceAuthenticator = useMemo(() => createExpoBiometricAuthenticator(), []);
  const authenticator = props.authenticator ?? deviceAuthenticator;
  const [values, setValues] = useState<Readonly<Record<string, string>>>({});
  const [remembered, setRemembered] = useState<Readonly<Record<string, string>>>({});
  const [shown, setShown] = useState<Readonly<Record<string, boolean>>>({});
  const [lifetime, setLifetime] = useState(card.defaultLifetime);
  const [sending, setSending] = useState(false);
  // What was known of the answers sent, whose fields stand empty until the card leaves.
  const [sent, setSent] = useState<ReadonlyArray<SecretAnswerCover>>();
  const inFlight = useRef(false);
  const [note, setNote] = useState<string>();
  const busy = sending || card.state === "saving";
  const multiple = card.fields.length > 1 || card.fields[0]?.name !== card.name;

  const complete = card.fields.every(
    ({ name }) => remembered[name] !== undefined || (values[name] ?? "").trim() !== "",
  );
  const hidden =
    sent ??
    card.fields
      .filter(({ secret }) => secret)
      .map(({ name, label }) =>
        // Nothing can be seen of a remembered value.
        secretAnswerCover(label, remembered[name] === undefined ? (values[name] ?? "") : undefined),
      );

  const send = async (answer: ThreadSecretAnswer) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setSent(hidden);
    setNote(undefined);
    try {
      const deliver = () => answerMobileThreadSecretCard({ transport, threadId, answer });
      // Declining is the safe direction, so only Save asks for confirmation.
      const outcome: ConfirmedSendResult<Awaited<ReturnType<typeof deliver>>> =
        answer.action === "decline"
          ? { status: "sent", value: await deliver() }
          : await decideWithConfirmation({ authenticator, reason: "approve", send: deliver });
      if (outcome.status === "blocked") {
        setNote(outcome.message);
        return;
      }
      const reply = outcome.value;
      if (reply.status === "refused") {
        setNote(FAILURES[reply.failure] ?? t("The computer could not save it. Try again."));
      } else if (reply.status === "not-taken") {
        setNote(t("The computer did not take that. Try again."));
      } else {
        setValues({});
      }
    } catch {
      // It may have arrived: what was typed is not sent a second time.
      setValues({});
      setNote(t("The result is not known. What you entered was cleared and is not sent again."));
    } finally {
      inFlight.current = false;
      setSending(false);
      props.onAnswered();
    }
  };

  const save = () =>
    void send({
      id: card.id,
      action: "save",
      lifetime,
      fields: card.fields.map(({ name }) => {
        const rememberedId = remembered[name];
        return rememberedId === undefined
          ? // Exactly as typed: spaces in a password matter.
            { name, source: "pasted", value: values[name] ?? "" }
          : { name, source: "remembered", rememberedId };
      }),
    });

  const caption = [mobileTypography.caption, { color: colors.textSecondary }];
  const { url } = card;
  return (
    <AskCard testID="mobile-thread-secret-card">
      <AskCardHead kind="sign-in" label={card.label} />
      <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>{card.reason}</Text>
      {card.purpose === "webhook-signing-secret" ? (
        // The host's words, not the agent's.
        <Text style={caption}>{MOBILE_COPY.webhookSigningPurpose}</Text>
      ) : card.purpose === "browser-type-secret" ? (
        <Text style={caption}>
          {card.targetOrigin === undefined
            ? t("Octant types this only into a page in Octant Browser.")
            : t`Octant types this only into ${card.targetOrigin}.`}
        </Text>
      ) : card.purpose === "computer-type-secret" ? (
        <Text style={caption}>
          {t("Octant types this only into a password field on the computer.")}
        </Text>
      ) : null}
      {url === undefined ? null : (
        <Pressable
          accessibilityRole="link"
          hitSlop={8}
          onPress={() => void Linking.openURL(url).catch(() => undefined)}
          style={styles.choice}
        >
          <Text style={[mobileTypography.body, { color: colors.accent }]}>
            {t`Open ${new URL(url).host}`}
          </Text>
          <Text style={caption}>{url}</Text>
        </Pressable>
      )}
      {card.fields.map((field) => {
        const offered = rememberedFor(card, field);
        const chosen = remembered[field.name];
        const visible = !field.secret || shown[field.name] === true;
        return (
          <View key={field.name} style={styles.field}>
            {multiple ? <Text style={caption}>{field.label}</Text> : null}
            {offered.length === 0 ? null : (
              <View accessibilityRole="radiogroup" style={styles.choices}>
                <Choice
                  disabled={busy}
                  label={t("Enter it")}
                  onPress={() => {
                    setSent(undefined);
                    setRemembered((now) => without(now, field.name));
                  }}
                  selected={chosen === undefined}
                />
                {offered.map((entry) => (
                  <Choice
                    disabled={busy}
                    key={entry.id}
                    label={t`Remembered ${entry.name}`}
                    onPress={() => {
                      setSent(undefined);
                      setValues((now) => without(now, field.name));
                      setRemembered((now) => ({ ...now, [field.name]: entry.id }));
                    }}
                    selected={chosen === entry.id}
                  />
                ))}
              </View>
            )}
            {chosen === undefined ? (
              <View style={[styles.row, { backgroundColor: colors.instrumentWell }]}>
                <TextInput
                  accessibilityLabel={field.label}
                  autoCapitalize="none"
                  autoComplete="off"
                  autoCorrect={false}
                  editable={!busy}
                  maxLength={4096}
                  onChangeText={(value) => {
                    setNote(undefined);
                    setSent(undefined);
                    setValues((now) => ({ ...now, [field.name]: value }));
                  }}
                  placeholder={hintFor(card, field)}
                  placeholderTextColor={colors.textSecondary}
                  secureTextEntry={!visible}
                  spellCheck={false}
                  style={[styles.input, mobileTypography.body, { color: colors.textPrimary }]}
                  textContentType="none"
                  value={values[field.name] ?? ""}
                />
                {field.secret ? (
                  <Pressable
                    accessibilityLabel={t`Show ${field.label}`}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: visible, disabled: busy }}
                    disabled={busy}
                    hitSlop={8}
                    onPress={() =>
                      setShown((now) => ({ ...now, [field.name]: now[field.name] !== true }))
                    }
                    style={styles.show}
                  >
                    <Text style={caption}>{visible ? t("Hide") : t("Show")}</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        );
      })}
      {card.kind === "account-password" ? (
        <Text style={[mobileTypography.caption, { color: colors.textPrimary }]}>
          {t("An account password unlocks that whole computer, not only what the agent asked for.")}
        </Text>
      ) : null}
      <Text style={caption}>{t("Keep for")}</Text>
      <View accessibilityRole="radiogroup" style={styles.choices}>
        {card.lifetimes.map((value) => (
          <Choice
            disabled={busy}
            key={value}
            label={LIFETIMES[value]}
            onPress={() => setLifetime(value)}
            selected={lifetime === value}
          />
        ))}
      </View>
      <Text style={caption}>{privacyNote(card, hidden)}</Text>
      <ApprovalDecisionButtons
        allowDisabled={!complete}
        allowLabel={t("Save securely")}
        busy={busy}
        denyLabel={t("Decline")}
        onAllow={save}
        onDeny={() => void send({ id: card.id, action: "decline" })}
      />
      {props.stale || note !== undefined ? (
        <Text accessibilityLiveRegion="polite" style={caption}>
          {tShared(note) ?? MOBILE_COPY.approvalReconnecting}
        </Text>
      ) : null}
    </AskCard>
  );
}

function Choice(props: {
  readonly label: string;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: props.selected, disabled: props.disabled }}
      disabled={props.disabled}
      hitSlop={4}
      onPress={props.onPress}
      style={[
        styles.chip,
        { backgroundColor: props.selected ? colors.controlPressed : colors.control },
      ]}
    >
      <Text
        style={[
          mobileTypography.caption,
          props.selected ? styles.chosen : null,
          { color: props.selected ? colors.textStrong : colors.textSecondary },
        ]}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

/**
 * What the card can promise to keep out of messages, then who can use it. A
 * field that shows what is typed is promised nothing: if a command prints it,
 * the thread shows it. Nor is a hidden answer the host may not hide, and the
 * warning for one too short to hide takes the promise's place.
 */
function privacyNote(card: Card, hidden: ReadonlyArray<SecretAnswerCover>): string {
  const use =
    card.delivery === "handle"
      ? t("Only an Octant tool can use it.")
      : card.delivery === "environment"
        ? t("Octant passes it only as a variable to commands in this thread, with no file on disk.")
        : t("Commands in this thread can read it while it lasts.");
  if (hidden.includes("too-short")) return `${t("Too short to hide.")} ${use}`;
  if (hidden.length === 0 || hidden.includes("unknown")) return use;
  const kept =
    hidden.length === card.fields.length
      ? t("Kept out of messages.")
      : t("Hidden fields are kept out of messages.");
  return `${kept} ${use}`;
}

function hintFor(card: Card, field: CardField): string {
  const word = field.secret
    ? secretAnswerWord(card.kind === "account-password", field.label)
    : "Secret";
  return field.placeholder || EMPTY_HINTS[word];
}

/** The names a card's fields were saved under carry the request's, unless it has one unnamed value. */
function rememberedFor(card: Card, field: CardField): Card["remembered"] {
  const name = field.name === card.name ? card.name : `${card.name}_${field.name}`;
  return card.remembered.filter((entry) => entry.name === name);
}

function without<T>(record: Readonly<Record<string, T>>, key: string): Readonly<Record<string, T>> {
  const { [key]: _removed, ...rest } = record;
  return rest;
}

const styles = StyleSheet.create({
  answered: { marginBottom: mobileSpacing.sm },
  choice: { minHeight: 44, justifyContent: "center" },
  field: { gap: mobileSpacing.xs },
  row: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: radii.sm,
  },
  input: { flex: 1, minHeight: 44, paddingHorizontal: mobileSpacing.sm },
  show: {
    minHeight: 44,
    minWidth: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: mobileSpacing.sm,
  },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: mobileSpacing.xs },
  chip: {
    minHeight: 36,
    justifyContent: "center",
    paddingHorizontal: mobileSpacing.sm,
    borderRadius: radii.sm,
  },
  chosen: { fontWeight: "600" },
});
