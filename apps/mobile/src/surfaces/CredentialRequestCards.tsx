import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text, TextInput } from "../ui/Text";
import {
  answerMobileCredentialRequest,
  executeMobileCommandCredential,
  listMobileCredentialRequestActions,
  listMobileCredentialRequests,
  readMobileCommandCredentials,
  startMobileCredentialRequest,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type {
  CommandCredentialReceipt,
  CommandCredentialRequest,
  CommandCredentialView,
} from "@octant/contracts/command-credentials";
import type {
  CredentialRequestActionsView,
  CredentialRequestAnswer,
  CredentialRequestCard,
  CredentialRequestFailure,
} from "@octant/contracts/credential-request";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { accessLevelName } from "@octant/domain/access-level-names";
import { radii, useTheme } from "../../design-system";
import { ApprovalDecisionButtons } from "../approvals/ApprovalDecisionButtons";
import { MOBILE_COPY } from "../copy";
import { UNANNOUNCED_ASKS_QUIET_MS, useAskFollow } from "../runtime/hostNotices";
import { usePolledResource } from "../runtime/usePolledResource";
import { decideWithConfirmation, type BiometricAuthenticator } from "../security/BiometricGate";
import { createExpoBiometricAuthenticator } from "../security/expoBiometricAuthenticator";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { AskCard, AskCardHead, AskWell } from "./AskCard";
import { AskSlot } from "./AskSlot";
import { t, tShared } from "../language/translate";

const STATUS_TEXT: Readonly<Record<Exclude<CredentialRequestCard["state"], "pending">, string>> = {
  using: t("Sending request…"),
  used: t("Request completed · Token not saved"),
  declined: t("Declined"),
  cancelled: t("Request cancelled"),
  expired: t("Request expired"),
  failed: t("Request could not be completed"),
};

const FAILURE_TEXT: Readonly<Record<CredentialRequestFailure, string>> = {
  locked: t("Unlock 1Password on the computer, then request a new card."),
  missing: t("The selected field was not found. Check its reference, then request a new card."),
  "not-linked": t(
    "Link 1Password in Settings › Password manager on the computer, then request a new card.",
  ),
  changed: t(
    "The linked password manager changed during lookup. Review it, then request a new card.",
  ),
  unavailable: t(
    "1Password could not be reached on the computer. Request a new card to try again.",
  ),
  "invalid-reference": t(
    "Use a valid 1Password field reference containing a token, then request a new card.",
  ),
  "invalid-token": t(
    "The connected 1Password service account token was rejected or revoked on the computer. Replace it in Settings › Password manager, then request a new card.",
  ),
  "rate-limited": t("The request was rate-limited. Wait a moment, then request a new card."),
  "host-unlock-required": t(
    "Unlock the computer's credential storage before retrying, then request a new card.",
  ),
  "unverified-scope": t(
    "The connected 1Password vault scope could not be verified on the computer. Check Settings › Password manager, then request a new card.",
  ),
  "write-access-refused": t(
    "The connected 1Password service account has write access and was refused. Use a read-only dedicated vault, then request a new card.",
  ),
};

export interface CredentialRequestCardsProps {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly threadRoute?: ThreadRoute;
  /** When true (and threadRoute is provided), offers the on-demand 1Password action trigger. */
  readonly allowStartActions?: boolean;
  readonly refreshIntervalMs?: number;
  /** Confirms sending a credential on this phone; uses device biometrics when absent. */
  readonly authenticator?: BiometricAuthenticator;
}

/**
 * One-use credential cards waiting in any thread on a host this phone acts
 * as the person on. Submitted values are cleared immediately on send or error
 * and never retained in state, logs, or rendered results.
 */
export function CredentialRequestCards(props: CredentialRequestCardsProps) {
  const { transport, threadId } = props;
  const load = useCallback(
    () => listMobileCredentialRequests({ transport, threadId }),
    [transport, threadId],
  );
  const resource = usePolledResource(load, {
    intervalMs: props.refreshIntervalMs ?? 2_000,
    follow: useAskFollow(transport.hostId, { quietMs: UNANNOUNCED_ASKS_QUIET_MS }),
  });
  const { colors } = useTheme();
  return (
    <>
      {(resource.value ?? []).map((card) =>
        card.state === "pending" ? (
          <AskSlot key={card.id}>
            <PendingOneUseCredentialCard
              {...props}
              card={card}
              onAnswered={() => void resource.reload()}
              stale={resource.error !== undefined}
            />
          </AskSlot>
        ) : (
          <Text
            key={card.id}
            style={[mobileTypography.caption, styles.settled, { color: colors.textSecondary }]}
            testID="mobile-credential-request-result"
          >
            {`${card.label} · ${card.failure === undefined ? STATUS_TEXT[card.state] : FAILURE_TEXT[card.failure]}`}
          </Text>
        ),
      )}
      {props.threadRoute !== undefined && props.allowStartActions === true ? (
        <MobileOnePasswordAction
          onStarted={() => void resource.reload()}
          threadId={threadId}
          threadRoute={props.threadRoute}
          transport={transport}
        />
      ) : null}
    </>
  );
}

function MobileOnePasswordAction(props: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly threadRoute: ThreadRoute;
  readonly onStarted: () => void;
}) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [startingId, setStartingId] = useState<string>();
  const [view, setView] = useState<CredentialRequestActionsView>();
  const [note, setNote] = useState<string>();

  const loadActions = async () => {
    setLoading(true);
    setNote(undefined);
    try {
      setView(
        await listMobileCredentialRequestActions({
          transport: props.transport,
          threadId: props.threadId,
          threadRoute: props.threadRoute,
        }),
      );
    } catch {
      setNote(t("Could not load 1Password actions right now."));
    } finally {
      setLoading(false);
    }
  };

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    void loadActions();
  };

  const start = async (operationId: string) => {
    setStartingId(operationId);
    setNote(undefined);
    try {
      const result = await startMobileCredentialRequest({
        transport: props.transport,
        request: {
          threadId: props.threadId,
          threadRoute: props.threadRoute,
          operationId,
        },
      });
      if (result.status === "started") {
        setOpen(false);
        props.onStarted();
      } else {
        setNote(result.reason ?? t("That 1Password action could not be started."));
      }
    } catch {
      setNote(t("Could not start that 1Password action right now."));
    } finally {
      setStartingId(undefined);
    }
  };

  const safeHostLabel =
    view?.hostLabel === undefined
      ? t("the computer")
      : formatScreenshotSafeLabel(view.hostLabel, 80);

  return (
    <View style={styles.actionRow}>
      <Pressable
        accessibilityRole="button"
        hitSlop={8}
        onPress={toggle}
        style={styles.quiet}
        testID="mobile-onepassword-action-toggle"
      >
        <Text style={[mobileTypography.caption, { color: colors.accent }]}>{t("1Password")}</Text>
      </Pressable>
      {!open ? null : (
        <View
          style={[styles.actionPanel, { backgroundColor: colors.field }]}
          testID="mobile-onepassword-action-panel"
        >
          {loading ? (
            <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
              {t("Loading 1Password actions…")}
            </Text>
          ) : note !== undefined ? (
            <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
              {tShared(note)}
            </Text>
          ) : view === undefined ? null : !view.available ? (
            <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
              {tShared(view.unavailableReason ?? t("No 1Password actions are available here."))}
            </Text>
          ) : (
            view.operations.map((operation) => (
              <Pressable
                accessibilityRole="button"
                disabled={startingId !== undefined}
                key={operation.id}
                onPress={() => void start(operation.id)}
                style={styles.actionItem}
              >
                <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>
                  {operation.label}
                </Text>
                <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
                  {t`${operation.consumer} · on ${safeHostLabel}`}
                </Text>
              </Pressable>
            ))
          )}
        </View>
      )}
    </View>
  );
}

type InputMode = "managed" | "manual" | "linked";

function PendingOneUseCredentialCard(
  props: CredentialRequestCardsProps & {
    readonly card: CredentialRequestCard;
    readonly onAnswered: () => void;
    readonly stale: boolean;
  },
) {
  const { card, transport } = props;
  const { colors } = useTheme();
  const deviceAuthenticator = useMemo(() => createExpoBiometricAuthenticator(), []);
  const authenticator = props.authenticator ?? deviceAuthenticator;
  const managedBindings = card.managedBindings ?? [];
  const hasManaged = managedBindings.length > 0;
  const [mode, setMode] = useState<InputMode>(hasManaged ? "managed" : "manual");
  const [selectedBinding, setSelectedBinding] = useState<
    { readonly bindingId: string; readonly bindingRevision: string } | undefined
  >(() => {
    const first = managedBindings[0];
    return first === undefined
      ? undefined
      : { bindingId: first.bindingId, bindingRevision: first.bindingRevision };
  });
  const [secret, setSecret] = useState("");
  const [reference, setReference] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();
  const inFlight = useRef(false);

  const effectiveMode: InputMode = mode === "managed" && !hasManaged ? "manual" : mode;
  const activeBinding =
    selectedBinding === undefined
      ? undefined
      : managedBindings.find(
          (binding) =>
            binding.bindingId === selectedBinding.bindingId &&
            binding.bindingRevision === selectedBinding.bindingRevision,
        );
  const bindingSelectionChanged =
    effectiveMode === "managed" && selectedBinding !== undefined && activeBinding === undefined;
  const canSubmit =
    effectiveMode === "managed"
      ? activeBinding !== undefined
      : (effectiveMode === "linked" ? reference : secret).trim().length > 0;

  const switchMode = (next: InputMode) => {
    setMode(next);
    if (next === "managed" && activeBinding === undefined && managedBindings.length === 1) {
      const only = managedBindings[0];
      if (only !== undefined) {
        setSelectedBinding({
          bindingId: only.bindingId,
          bindingRevision: only.bindingRevision,
        });
      }
    }
    setSecret("");
    setReference("");
    setRevealed(false);
    setNote(undefined);
  };

  const send = async (action: "allow" | "decline") => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNote(undefined);
    let answer: CredentialRequestAnswer;
    if (action === "decline") {
      answer = { id: card.id, action: "decline" };
    } else if (effectiveMode === "managed" && activeBinding !== undefined) {
      answer = {
        id: card.id,
        action: "allow-managed",
        bindingId: activeBinding.bindingId,
        bindingRevision: activeBinding.bindingRevision,
      };
    } else if (effectiveMode === "linked") {
      answer = { id: card.id, action: "allow-linked", store: "onepassword", reference };
    } else {
      answer = { id: card.id, action: "allow", secret };
    }
    // Clear entered material immediately before the network call so nothing is
    // kept in memory or retried automatically if the request fails.
    setSecret("");
    setReference("");
    setRevealed(false);
    try {
      const deliver = () => answerMobileCredentialRequest({ transport, answer });
      const outcome =
        action === "decline"
          ? { status: "sent" as const, value: await deliver() }
          : await decideWithConfirmation({ authenticator, reason: "approve", send: deliver });
      if (outcome.status === "blocked") {
        setNote(outcome.message);
      } else if (!outcome.value) {
        setNote(t("This request is no longer available. Wait for its status to update."));
      }
    } catch {
      setNote(
        t(
          "The result could not be confirmed. The token was cleared and will not be sent again automatically.",
        ),
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
      props.onAnswered();
    }
  };

  const caption = [mobileTypography.caption, { color: colors.textSecondary }];
  const safeHostLabel =
    card.hostLabel === undefined ? undefined : formatScreenshotSafeLabel(card.hostLabel, 80);
  const destinationLine =
    safeHostLabel === undefined
      ? t`${card.destination} · One use`
      : t`${card.destination} · on ${safeHostLabel} · One use`;

  return (
    <AskCard testID="mobile-credential-request-card">
      <AskCardHead kind="sign-in" label={card.label} />
      <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>{card.reason}</Text>
      <Text style={caption}>{destinationLine}</Text>
      {hasManaged ? (
        <View style={styles.modesRow}>
          {effectiveMode !== "managed" ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              hitSlop={8}
              onPress={() => switchMode("managed")}
              style={styles.quiet}
              testID="mobile-credential-request-mode-managed"
            >
              <Text style={[mobileTypography.caption, { color: colors.accent }]}>
                {t("Use connected 1Password account")}
              </Text>
            </Pressable>
          ) : null}
          {effectiveMode !== "manual" ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              hitSlop={8}
              onPress={() => switchMode("manual")}
              style={styles.quiet}
              testID="mobile-credential-request-mode-manual"
            >
              <Text style={[mobileTypography.caption, { color: colors.accent }]}>
                {t("Enter token manually")}
              </Text>
            </Pressable>
          ) : null}
          {effectiveMode !== "linked" ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              hitSlop={8}
              onPress={() => switchMode("linked")}
              style={styles.quiet}
              testID="mobile-credential-request-mode-linked"
            >
              <Text style={[mobileTypography.caption, { color: colors.accent }]}>
                {t("Use 1Password CLI (may require unlock)")}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          hitSlop={8}
          onPress={() => switchMode(effectiveMode === "linked" ? "manual" : "linked")}
          style={styles.quiet}
          testID="mobile-credential-request-toggle-linked"
        >
          <Text style={[mobileTypography.caption, { color: colors.accent }]}>
            {effectiveMode === "linked" ? t("Enter token manually") : t("Use 1Password reference")}
          </Text>
        </Pressable>
      )}
      {effectiveMode === "managed" && hasManaged ? (
        <View style={styles.managedList} testID="mobile-credential-request-managed-list">
          {managedBindings.map((binding) => {
            const checked =
              activeBinding !== undefined &&
              activeBinding.bindingId === binding.bindingId &&
              activeBinding.bindingRevision === binding.bindingRevision;
            const label = formatScreenshotSafeLabel(binding.displayName, 80);
            return (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ checked }}
                disabled={busy || props.stale}
                key={binding.bindingId}
                onPress={() => {
                  setSelectedBinding({
                    bindingId: binding.bindingId,
                    bindingRevision: binding.bindingRevision,
                  });
                  setNote(undefined);
                }}
                style={[
                  styles.managedOption,
                  {
                    backgroundColor: colors.field,
                    borderColor: checked ? colors.accent : "transparent",
                  },
                ]}
              >
                <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>
                  {checked ? `● ${label}` : `○ ${label}`}
                </Text>
              </Pressable>
            );
          })}
          <Text style={caption}>
            {bindingSelectionChanged
              ? t(
                  "The selected account changed or is no longer available. Choose an account again before approving.",
                )
              : t`Reads from the dedicated read-only 1Password vault on ${safeHostLabel ?? t("the computer")} without an on-screen 1Password prompt.`}
          </Text>
        </View>
      ) : (
        <View style={[styles.inputRow, { backgroundColor: colors.field }]}>
          <TextInput
            accessibilityLabel={
              effectiveMode === "linked" ? t("1Password field reference") : card.label
            }
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect={false}
            editable={!busy && !props.stale}
            maxLength={effectiveMode === "linked" ? 512 : 4096}
            onChangeText={(value) => {
              setNote(undefined);
              if (effectiveMode === "linked") setReference(value);
              else setSecret(value);
            }}
            placeholder={effectiveMode === "linked" ? "op://vault/item/field" : t("Paste token")}
            placeholderTextColor={colors.textSecondary}
            secureTextEntry={effectiveMode !== "linked" && !revealed}
            style={[mobileTypography.body, styles.input, { color: colors.textPrimary }]}
            value={effectiveMode === "linked" ? reference : secret}
          />
          {effectiveMode === "linked" ? null : (
            <Pressable
              accessibilityRole="button"
              disabled={busy || secret.length === 0}
              hitSlop={8}
              onPress={() => setRevealed((current) => !current)}
              style={styles.reveal}
            >
              <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
                {revealed ? t("Hide") : t("Show")}
              </Text>
            </Pressable>
          )}
        </View>
      )}
      <Text style={caption}>
        {t`Sent only to ${card.consumer} for this request, then discarded. Not saved or added to messages.`}
      </Text>
      <ApprovalDecisionButtons
        allowDisabled={!canSubmit}
        allowLabel={effectiveMode === "managed" ? t("Allow once") : card.actionLabel}
        busy={busy || props.stale}
        denyLabel={t("Decline")}
        onAllow={() => void send("allow")}
        onDeny={() => void send("decline")}
      />
      {props.stale || note !== undefined ? (
        <Text accessibilityLiveRegion="polite" style={caption}>
          {props.stale ? MOBILE_COPY.approvalReconnecting : tShared(note)}
        </Text>
      ) : null}
    </AskCard>
  );
}

export interface CommandCredentialCardsProps {
  readonly transport: MobileRemoteTransport;
  readonly projectId: string;
  readonly threadId: string;
  /** The thread is at Auto: a reviewer answers its prompts. */
  readonly reviewed?: boolean;
  readonly refreshIntervalMs?: number;
  /** Confirms approving a saved command run on this phone; uses device biometrics when absent. */
  readonly authenticator?: BiometricAuthenticator;
}

interface CachedCommandReceipt {
  readonly receipt: CommandCredentialReceipt;
  /** Latest polled receipt id when `receipt` was recorded, so newer server receipts supersede it. */
  readonly baselinePolledRequestId: string | undefined;
}

function isSupersededByPolled(
  cached: CachedCommandReceipt,
  polledReceipts: ReadonlyArray<CommandCredentialReceipt>,
): boolean {
  const polledLatest = polledReceipts.at(-1);
  if (polledLatest === undefined) return false;
  if (polledLatest.requestId === cached.receipt.requestId) return true;
  if (polledReceipts.some((entry) => entry.requestId === cached.receipt.requestId)) return true;
  return polledLatest.requestId !== cached.baselinePolledRequestId;
}

/**
 * Saved-command credential run requests waiting in a checkout thread on a host this
 * phone acts as the person on. Approving requires biometric confirmation on the
 * phone; secret values never leave the host.
 */
export function CommandCredentialCards(props: CommandCredentialCardsProps) {
  const { transport, projectId, threadId } = props;
  const load = useCallback(
    () => readMobileCommandCredentials({ transport, projectId, threadId }),
    [transport, projectId, threadId],
  );
  const resource = usePolledResource(load, {
    intervalMs: props.refreshIntervalMs ?? 2_000,
    follow: useAskFollow(transport.hostId, { quietMs: UNANNOUNCED_ASKS_QUIET_MS }),
  });
  const deviceAuthenticator = useMemo(() => createExpoBiometricAuthenticator(), []);
  const authenticator = props.authenticator ?? deviceAuthenticator;
  const { colors } = useTheme();
  const [busyId, setBusyId] = useState<string>();
  const [cancellingId, setCancellingId] = useState<string>();
  const [note, setNote] = useState<string>();
  const [cachedReceipt, setCachedReceipt] = useState<CachedCommandReceipt>();
  const decisionInFlight = useRef(false);
  const cancelInFlight = useRef(false);
  const scopeRef = useRef({ transport, projectId, threadId });
  if (
    scopeRef.current.transport !== transport ||
    scopeRef.current.projectId !== projectId ||
    scopeRef.current.threadId !== threadId
  ) {
    scopeRef.current = { transport, projectId, threadId };
  }

  useEffect(() => {
    setCachedReceipt(undefined);
    setNote(undefined);
    setBusyId(undefined);
    setCancellingId(undefined);
    decisionInFlight.current = false;
    cancelInFlight.current = false;
  }, [transport, projectId, threadId]);

  const view: CommandCredentialView | undefined =
    resource.value?.kind === "command-credential-view" ? resource.value : undefined;
  const requests = (view?.requests ?? []).filter(
    (request) => String(request.threadId) === threadId,
  );
  const polledReceipts = view?.receipts ?? [];
  const polledLatest = polledReceipts.at(-1);
  const polledLatestRef = useRef(polledLatest);
  polledLatestRef.current = polledLatest;

  const cachedSuperseded =
    cachedReceipt !== undefined && isSupersededByPolled(cachedReceipt, polledReceipts);
  useEffect(() => {
    if (cachedSuperseded) setCachedReceipt(undefined);
  }, [cachedSuperseded]);

  const latestReceipt =
    cachedReceipt !== undefined && !cachedSuperseded ? cachedReceipt.receipt : polledLatest;

  const act = async (
    requestId: CommandCredentialRequest["requestId"],
    kind: "approve" | "deny" | "cancel",
  ) => {
    const capturedScope = scopeRef.current;
    if (kind === "cancel") {
      // Cancel runs independently of an in-flight approval so the person can
      // stop a long-running command while the approve request is awaiting exit.
      if (cancelInFlight.current) return;
      cancelInFlight.current = true;
      setCancellingId(requestId);
    } else {
      if (decisionInFlight.current) return;
      decisionInFlight.current = true;
      setBusyId(requestId);
      setCachedReceipt(undefined);
    }
    setNote(undefined);
    try {
      const deliver = () =>
        executeMobileCommandCredential({
          transport,
          command: { kind, requestId },
        });
      const outcome =
        kind === "approve"
          ? await decideWithConfirmation({ authenticator, reason: "approve", send: deliver })
          : { status: "sent" as const, value: await deliver() };
      if (scopeRef.current !== capturedScope) return;
      if (outcome.status === "blocked") {
        setNote(outcome.message);
      } else if (outcome.value.kind === "command-credential-receipt") {
        setCachedReceipt({
          receipt: outcome.value,
          baselinePolledRequestId: polledLatestRef.current?.requestId,
        });
      } else if (outcome.value.kind === "command-credential-refused") {
        setNote(outcome.value.message);
      }
    } catch {
      if (scopeRef.current !== capturedScope) return;
      setCachedReceipt(undefined);
      setNote(
        t(
          "The result could not be confirmed. Wait for status to refresh before requesting another run.",
        ),
      );
    } finally {
      if (scopeRef.current === capturedScope) {
        if (kind === "cancel") {
          cancelInFlight.current = false;
          setCancellingId(undefined);
        } else {
          decisionInFlight.current = false;
          setBusyId(undefined);
        }
        void resource.reload();
      }
    }
  };

  if (requests.length === 0 && latestReceipt === undefined) return null;
  const stale = resource.error !== undefined;
  return (
    <>
      {requests.map((request) => (
        <AskSlot key={request.requestId}>
          <PendingCommandCredentialCard
            busy={busyId === request.requestId}
            cancelling={cancellingId === request.requestId}
            note={tShared(note)}
            onAct={(kind) => void act(request.requestId, kind)}
            request={request}
            reviewed={props.reviewed === true}
            stale={stale}
          />
        </AskSlot>
      ))}
      {latestReceipt === undefined ? null : (
        <Text
          style={[mobileTypography.caption, styles.settled, { color: colors.textSecondary }]}
          testID="mobile-command-credential-receipt"
        >
          {latestReceipt.exitCode === undefined
            ? t`${latestReceipt.status} · Effect: ${latestReceipt.effect}`
            : t`${latestReceipt.status} · Exit ${latestReceipt.exitCode} · Effect: ${latestReceipt.effect}`}
        </Text>
      )}
    </>
  );
}

function PendingCommandCredentialCard(props: {
  readonly request: CommandCredentialRequest;
  readonly busy: boolean;
  readonly cancelling: boolean;
  readonly stale: boolean;
  readonly note: string | undefined;
  readonly onAct: (kind: "approve" | "deny" | "cancel") => void;
  readonly reviewed: boolean;
}) {
  const { request } = props;
  const { colors } = useTheme();
  const caption = [mobileTypography.caption, { color: colors.textSecondary }];
  const commandLine = [
    request.binding.definition.executable,
    ...request.binding.definition.args.map((arg) => JSON.stringify(arg)),
  ].join(" ");
  const postureNote =
    request.legacySandbox === true
      ? t(
          "Legacy sandbox: the credential tool authenticates on the host; this executable keeps the thread's file and network boundary.",
        )
      : request.strict === true
        ? t(
            "Strict: this executable stays confined under the thread's file and network rules, including at Full access.",
          )
        : request.executionPolicy === "full-access"
          ? t(
              "Full access: this executable receives the credentials on the host with ordinary Full access.",
            )
          : t`${tShared(accessLevelName(request.executionPolicy, props.reviewed))}: this executable stays OS-confined under the thread's file and network rules.`;

  return (
    <AskCard testID="mobile-command-credential-card">
      <AskCardHead kind="permission" label={request.binding.definition.label} />
      <AskWell copyable value={commandLine} />
      <Text style={caption}>
        {t`Directory: ${request.binding.definition.directory || t("Project root")} · Limit ${request.binding.definition.timeoutMs / 1000}s`}
      </Text>
      <Text style={caption}>
        {t`Account ${request.binding.definition.accountId} · ${request.binding.credentialExecutable} (${request.binding.credentialVersion})`}
      </Text>
      {request.binding.definition.environment.map((field) => (
        <Text key={field.name} style={caption}>
          {`${field.name}=op://${field.vaultId}/${field.itemId}/${field.sectionId === undefined ? "" : `${field.sectionId}/`}${field.fieldId}`}
        </Text>
      ))}
      <Text style={caption}>{tShared(postureNote)}</Text>
      {request.state === "pending" ? (
        <ApprovalDecisionButtons
          allowLabel={t("Approve one run")}
          busy={props.busy || props.stale}
          denyLabel={t("Deny")}
          onAllow={() => props.onAct("approve")}
          onDeny={() => props.onAct("deny")}
        />
      ) : (
        <Text style={caption}>{t("Running on host…")}</Text>
      )}
      <Pressable
        accessibilityRole="button"
        disabled={props.cancelling || props.stale}
        hitSlop={8}
        onPress={() => props.onAct("cancel")}
        style={styles.quiet}
        testID="mobile-command-credential-cancel"
      >
        <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
          {t("Cancel command")}
        </Text>
      </Pressable>
      {props.stale || props.note !== undefined ? (
        <Text accessibilityLiveRegion="polite" style={caption}>
          {props.stale ? MOBILE_COPY.approvalReconnecting : tShared(props.note)}
        </Text>
      ) : null}
    </AskCard>
  );
}

const styles = StyleSheet.create({
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: radii.sm,
    paddingHorizontal: mobileSpacing.sm,
  },
  input: {
    flex: 1,
    minHeight: 40,
  },
  reveal: {
    minHeight: 40,
    justifyContent: "center",
    paddingLeft: mobileSpacing.sm,
  },
  quiet: {
    minHeight: 36,
    justifyContent: "center",
  },
  modesRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: mobileSpacing.sm,
  },
  managedList: {
    gap: mobileSpacing.xs,
  },
  managedOption: {
    borderRadius: radii.sm,
    borderWidth: 1,
    paddingHorizontal: mobileSpacing.sm,
    paddingVertical: mobileSpacing.xs,
    minHeight: 40,
    justifyContent: "center",
  },
  actionRow: {
    gap: mobileSpacing.xs,
  },
  actionPanel: {
    borderRadius: radii.sm,
    padding: mobileSpacing.sm,
    gap: mobileSpacing.xs,
  },
  actionItem: {
    paddingVertical: mobileSpacing.xs,
    gap: 2,
  },
  settled: {
    marginBottom: mobileSpacing.xs,
  },
});
