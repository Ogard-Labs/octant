import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet } from "react-native";
import {
  createBrowserAutomationClient,
  createMobilePullRequest,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  decodeBrowserThreadId,
  type CodeOperationCommand,
  type ThreadWithCheckout,
} from "@octant/contracts";
import { browserProofPullRequestSection } from "@octant/domain";
import { radii, useTheme } from "../../design-system";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { BottomSheet } from "../ui/BottomSheet";
import { Icon } from "../ui/Icon";
import { Text, TextInput } from "../ui/Text";
import { t, tShared } from "../language/translate";

export interface CreatePullRequestSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly transport: MobileRemoteTransport;
  readonly thread: ThreadWithCheckout;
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
  const { colors } = useTheme();
  const [title, setTitle] = useState(props.thread.title);
  const [body, setBody] = useState("");
  const [baseBranch, setBaseBranch] = useState(props.thread.deliveryTarget.proposedBaseBranch);
  const [draft, setDraft] = useState(false);
  const [pushBeforeOpen, setPushBeforeOpen] = useState(true);
  const [includeBrowserProof, setIncludeBrowserProof] = useState(false);
  const [browserProofText, setBrowserProofText] = useState<string | undefined>();
  const [browserProofNote, setBrowserProofNote] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    if (!props.visible) return;
    setTitle(props.thread.title);
    setBaseBranch(props.thread.deliveryTarget.proposedBaseBranch);
    setError(undefined);
  }, [props.thread.deliveryTarget.proposedBaseBranch, props.thread.title, props.visible]);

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
    if (busy || title.trim().length === 0) return;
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
        ...(props.confirmOperation === undefined
          ? {}
          : { confirmOperation: props.confirmOperation }),
      });
      if (result.status === "created") {
        props.onCreated({ number: result.number, url: result.url });
        props.onClose();
      } else {
        setError(result.message);
      }
    } finally {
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
          minHeight: 44,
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
          onToggle={() => setPushBeforeOpen((current) => !current)}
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
        <Pressable
          accessibilityRole="button"
          disabled={busy || title.trim().length === 0}
          onPress={() => void submit()}
          style={[styles.submit, busy || title.trim().length === 0 ? styles.submitDisabled : null]}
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
