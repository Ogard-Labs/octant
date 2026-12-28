import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet } from "react-native";
import {
  createBrowserAutomationClient,
  createMobilePullRequest,
  readMobilePushTarget,
  sameMobilePushTarget,
  type MobilePushTarget,
  type MobilePushTargetRead,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  decodeBrowserThreadId,
  type CodeOperationCommand,
  type ThreadWithCheckout,
} from "@octant/contracts";
import { browserProofPullRequestSection } from "@octant/domain";
import { radii, useTheme } from "../../design-system";
import { CODE_GIT_COPY } from "../git/codeGitCopy";
import { confirmGit, pushTarget } from "../git/gitTarget";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { BottomSheet } from "../ui/BottomSheet";
import { MIN_TAP_TARGET } from "../ui/touchTarget";
import { Icon } from "../ui/Icon";
import { Text, TextInput } from "../ui/Text";
import { t, tShared } from "../language/translate";

export interface CreatePullRequestSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly transport: MobileRemoteTransport;
  readonly thread: ThreadWithCheckout;
  readonly justPushed?: MobilePushTarget | undefined;
  readonly confirmOperation?:
    | ((command: CodeOperationCommand) => Promise<string | undefined>)
    | undefined;
  readonly onCreated: (result: { readonly number: number; readonly url: string }) => void;
}

/**
 * Lets the person open a pull request for a checkout thread's delivery branch from
 * the phone: title, body, base branch, draft toggle, push-before-open toggle,
 * and optional Browser check summary.
 */
export function CreatePullRequestSheet(props: CreatePullRequestSheetProps) {
  const scope = JSON.stringify([
    props.transport.hostId,
    props.thread.id,
    props.thread.checkoutId,
    props.thread.repositoryId,
  ]);
  return <CreateForCheckout key={scope} {...props} />;
}

function CreateForCheckout(props: CreatePullRequestSheetProps) {
  const { colors } = useTheme();
  const [title, setTitle] = useState(props.thread.title);
  const [body, setBody] = useState("");
  const [baseBranch, setBaseBranch] = useState(props.thread.deliveryTarget.proposedBaseBranch);
  const [draft, setDraft] = useState(false);
  const [pushChoice, setPushChoice] = useState<boolean>();
  const submitting = useRef(false);
  const [includeBrowserProof, setIncludeBrowserProof] = useState(false);
  const [browserProofText, setBrowserProofText] = useState<string | undefined>();
  const [browserProofNote, setBrowserProofNote] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [checkout, setCheckout] = useState<MobilePushTargetRead>();
  const [attempt, setAttempt] = useState(0);
  const reload = () => {
    setCheckout(undefined);
    setAttempt((value) => value + 1);
  };

  useEffect(() => {
    if (!props.visible) {
      setCheckout(undefined);
      return;
    }
    let current = true;
    void readMobilePushTarget(props.transport, props.thread)
      .then((result) => {
        if (current) setCheckout(result);
      })
      .catch(() => {
        if (current) setCheckout({ status: "failed" });
      });
    return () => {
      current = false;
    };
  }, [attempt, props.visible, props.transport, props.thread.id, props.thread.checkoutId]);

  const delivery = props.thread.deliveryTarget;
  const destination = baseBranch.trim() || delivery.proposedBaseBranch;
  const local = checkout?.status === "ready" ? checkout.value : undefined;
  // A base checkout has no work branch to push. Opening the host's existing
  // delivery branch is still possible when explicitly skipping a local push.
  const usable = local !== undefined && local.branch !== destination ? local : undefined;
  const pushBeforeOpen =
    pushChoice ?? !(props.justPushed && usable && sameMobilePushTarget(props.justPushed, usable));
  const from = usable?.branch ?? delivery.branchIntent;
  const repository = formatScreenshotSafeLabel(delivery.proposedBaseRepository);
  const summary = [
    pushBeforeOpen && local
      ? pushTarget(props.thread, local)
      : t`Remote branch ${formatScreenshotSafeLabel(from)}`,
    `→ ${repository} · ${formatScreenshotSafeLabel(destination)}`,
  ].join(" ");
  const disabled =
    busy ||
    title.trim().length === 0 ||
    !checkout ||
    (pushBeforeOpen && !usable) ||
    (!pushBeforeOpen && from === destination);

  useEffect(() => {
    if (!props.visible || !includeBrowserProof) {
      setBrowserProofText(undefined);
      setBrowserProofNote(undefined);
      return;
    }
    let cancelled = false;
    const browserClient = createBrowserAutomationClient({
      baseUrl: "https://paired-host.invalid",
      windowCapability: "",
      fetch: async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        const reqBody = typeof init?.body === "string" ? init.body : undefined;
        return props.transport.authenticatedFetch({
          method: init?.method ?? "GET",
          path: url.pathname,
          ...(url.search.length > 0 ? { query: url.search } : {}),
          ...(reqBody === undefined ? {} : { body: reqBody, contentType: "application/json" }),
        });
      },
    });
    const listSteps = browserClient.listSteps;
    const listCaptures = browserClient.listCaptures;
    if (listSteps === undefined || listCaptures === undefined) {
      setBrowserProofNote(t("Browser check summary is unavailable on this computer."));
      return;
    }
    setBrowserProofNote(t("Reading browser check steps…"));
    const threadId = decodeBrowserThreadId(String(props.thread.id));
    void Promise.all([listSteps({ threadId }), listCaptures({ threadId })])
      .then(([stepsRes, capturesRes]) => {
        if (cancelled) return;
        const section = browserProofPullRequestSection(stepsRes.steps, capturesRes.captures);
        if (section === undefined) {
          setBrowserProofText(undefined);
          setBrowserProofNote(t("No recorded browser steps or captures for this thread."));
        } else {
          setBrowserProofText(section);
          setBrowserProofNote(
            t`Will append a "Browser check" section (${String(stepsRes.steps.length)} steps).`,
          );
        }
      })
      .catch(() => {
        if (!cancelled) {
          setBrowserProofText(undefined);
          setBrowserProofNote(t("Could not read browser steps from this computer."));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [includeBrowserProof, props.thread.id, props.transport, props.visible]);

  const submit = async () => {
    if (disabled || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const trimmedBody = body.trim();
      const finalBody =
        includeBrowserProof && browserProofText !== undefined
          ? trimmedBody.length === 0
            ? browserProofText
            : `${trimmedBody}\n\n${browserProofText}`
          : trimmedBody;
      const result = await createMobilePullRequest({
        transport: props.transport,
        thread: props.thread,
        title: title.trim(),
        body: finalBody,
        ...(baseBranch.trim().length > 0 ? { baseBranch: baseBranch.trim() } : {}),
        draft,
        pushBeforeOpen,
        shownTarget: usable ?? "delivery",
        ...confirmGit(props.confirmOperation, summary),
      });
      if (result.status === "created") {
        setTitle(props.thread.title);
        setBody("");
        setBaseBranch(delivery.proposedBaseBranch);
        setDraft(false);
        setIncludeBrowserProof(false);
        setPushChoice(undefined);
        props.onCreated({ number: result.number, url: result.url });
        props.onClose();
      } else if (result.targetChanged) {
        if (result.pushed) setPushChoice(false);
        setError(
          result.pushed
            ? t(
                "Push completed. The checkout changed before the pull request opened. Check the remote branch and revision again. Your draft is here.",
              )
            : t(
                "The checkout changed. Review the updated branch and revision before opening. Your draft is here.",
              ),
        );
        reload();
      } else if (result.pushed && usable) {
        setPushChoice(false);
        setError(
          [CODE_GIT_COPY.pushed(usable.branch, usable.remote), tShared(result.message)].join(" "),
        );
      } else {
        setError(result.message);
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        body: {
          paddingHorizontal: mobileSpacing.md,
          paddingBottom: mobileSpacing.lg,
          gap: mobileSpacing.sm,
        },
        label: {
          ...mobileTypography.caption,
          color: colors.textSecondary,
          fontWeight: "600",
        },
        input: {
          minHeight: 40,
          paddingHorizontal: mobileSpacing.sm,
          paddingVertical: mobileSpacing.xs,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.instrumentWell,
          color: colors.textPrimary,
          ...mobileTypography.detail,
        },
        multiline: {
          minHeight: 110,
          textAlignVertical: "top",
        },
        toggleRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: mobileSpacing.sm,
          minHeight: 38,
        },
        toggleLabel: {
          ...mobileTypography.detail,
          color: colors.textPrimary,
          flex: 1,
        },
        note: {
          ...mobileTypography.caption,
          color: colors.textSecondary,
        },
        error: {
          ...mobileTypography.caption,
          color: colors.danger,
        },
        submit: {
          minHeight: MIN_TAP_TARGET,
          borderRadius: radii.sm,
          backgroundColor: colors.proceedFill,
          alignItems: "center",
          justifyContent: "center",
          marginTop: mobileSpacing.xs,
        },
        submitDisabled: { opacity: 0.5 },
        submitLabel: {
          ...mobileTypography.detail,
          fontWeight: "600",
          color: colors.proceedLabel,
        },
      }),
    [colors],
  );

  const Toggle = (toggleProps: {
    readonly checked: boolean;
    readonly label: string;
    readonly onToggle: () => void;
    readonly testID: string;
  }) => (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: toggleProps.checked }}
      disabled={busy}
      onPress={toggleProps.onToggle}
      style={styles.toggleRow}
      testID={toggleProps.testID}
    >
      <Icon
        color={toggleProps.checked ? colors.accent : colors.textTertiary}
        name={toggleProps.checked ? "checkbox-outline" : "square-outline"}
        size={18}
      />
      <Text style={styles.toggleLabel}>{toggleProps.label}</Text>
    </Pressable>
  );

  return (
    <BottomSheet
      dismissible={!busy}
      onClose={props.onClose}
      size="full"
      testID="mobile-create-pr-sheet"
      title={t("Create pull request")}
      visible={props.visible}
    >
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Text style={styles.label}>{t("Title")}</Text>
        <TextInput
          accessibilityLabel={t("Pull request title")}
          editable={!busy}
          onChangeText={setTitle}
          placeholder={t("Short summary of your changes")}
          placeholderTextColor={colors.textTertiary}
          style={styles.input}
          testID="mobile-create-pr-title"
          value={title}
        />
        <Text style={styles.label}>{t("Base branch")}</Text>
        <TextInput
          accessibilityLabel={t("Base branch")}
          autoCapitalize="none"
          autoCorrect={false}
          editable={!busy}
          onChangeText={setBaseBranch}
          placeholder="main"
          placeholderTextColor={colors.textTertiary}
          style={styles.input}
          testID="mobile-create-pr-base"
          value={baseBranch}
        />
        <Text style={styles.label}>{t("Description")}</Text>
        <TextInput
          accessibilityLabel={t("Pull request description")}
          editable={!busy}
          multiline
          onChangeText={setBody}
          placeholder={t("What changed and how it was verified…")}
          placeholderTextColor={colors.textTertiary}
          style={[styles.input, styles.multiline]}
          testID="mobile-create-pr-body"
          value={body}
        />
        <Toggle
          checked={draft}
          label={t("Open as draft")}
          onToggle={() => setDraft((current) => !current)}
          testID="mobile-create-pr-draft"
        />
        <Toggle
          checked={pushBeforeOpen}
          label={t("Push local commits before opening")}
          onToggle={() => setPushChoice(!pushBeforeOpen)}
          testID="mobile-create-pr-push"
        />
        <Toggle
          checked={includeBrowserProof}
          label={t("Include Browser check summary")}
          onToggle={() => setIncludeBrowserProof((current) => !current)}
          testID="mobile-create-pr-browser-proof"
        />
        {browserProofNote === undefined ? null : (
          <Text style={styles.note} testID="mobile-create-pr-browser-proof-note">
            {tShared(browserProofNote)}
          </Text>
        )}
        {error === undefined ? null : (
          <Text accessibilityRole="alert" style={styles.error} testID="mobile-create-pr-error">
            {tShared(error)}
          </Text>
        )}
        <Text style={styles.note} testID="mobile-create-pr-target">
          {!checkout ? t("Checking the branch and revision…") : summary}
        </Text>
        {checkout && !pushBeforeOpen ? (
          <Text style={styles.note}>
            {usable
              ? t`Local revision ${usable.headOid.slice(0, 7)} won’t be pushed. The remote revision may differ.`
              : t(
                  "This uses the thread’s existing delivery branch. Its remote revision is unknown.",
                )}
          </Text>
        ) : null}
        {checkout && !usable && pushBeforeOpen ? (
          <>
            <Text style={styles.error}>
              {local
                ? t(
                    "The checkout is on the base branch. Choose a different base or turn off pushing to use the delivery branch.",
                  )
                : t(
                    "Can’t verify a branch to push. Reload or turn off pushing to use the delivery branch.",
                  )}
            </Text>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              style={{ minHeight: MIN_TAP_TARGET, justifyContent: "center" }}
              onPress={reload}
              testID="mobile-create-pr-read-again"
            >
              <Text style={{ color: colors.accent }}>{t("Reload checkout")}</Text>
            </Pressable>
          </>
        ) : null}
        {!pushBeforeOpen && from === destination ? (
          <Text style={styles.error}>{t("Choose a base other than the delivery branch.")}</Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          disabled={disabled}
          onPress={() => void submit()}
          style={[styles.submit, disabled ? styles.submitDisabled : null]}
          testID="mobile-create-pr-submit"
        >
          {busy ? (
            <ActivityIndicator color={colors.proceedLabel} size="small" />
          ) : (
            <Text style={styles.submitLabel}>
              {draft ? t("Create draft pull request") : t("Create pull request")}
            </Text>
          )}
        </Pressable>
      </ScrollView>
    </BottomSheet>
  );
}
