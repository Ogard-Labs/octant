import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import {
  manageMobileBrowserCredentialUse,
  MobileInboxFailure,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  decodeBrowserCredentialCommand,
  type BrowserCredentialCandidate,
  type BrowserCredentialGrant,
  type BrowserCredentialItem,
  type BrowserCredentialResult,
  type BrowserCredentialTarget,
} from "@octant/contracts/browser-credential-use";
import { useTheme } from "../../design-system/theme";
import { BottomSheet } from "../ui/BottomSheet";
import { Text } from "../ui/Text";
import { radii, space, typography } from "../../design-system/tokens";
import { t, tShared } from "../language/translate";

type Review = Extract<BrowserCredentialResult, { readonly kind: "browser-credential-review" }>;
type FillReview = Extract<
  BrowserCredentialResult,
  { readonly kind: "browser-credential-fill-review" }
>;
type Candidates = Extract<
  BrowserCredentialResult,
  { readonly kind: "browser-credential-candidates" }
>;

export interface BrowserSavedLoginSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly transport: MobileRemoteTransport;
  /** The page this phone holds. The host answers only while the lease is this phone's. */
  readonly page: {
    readonly contextId: string;
    readonly threadId: string;
    readonly mode: FolderBoundRoute;
  };
}

const PROFILE_WORDS = {
  private: t("Private"),
  project: t("Project"),
  personal: t("Personal"),
} as const;

function profileWords(profile: BrowserCredentialTarget["profile"]): string {
  return profile.kind === "account" ? t("Account") : PROFILE_WORDS[profile.kind];
}

const sameItem = (left: BrowserCredentialItem, right: BrowserCredentialItem) =>
  left.accountId === right.accountId &&
  left.vaultId === right.vaultId &&
  left.itemId === right.itemId;

/**
 * "Sign in with a saved login" on the page the phone holds: the saved logins
 * 1Password lists for the page's exact site, a review that names the site,
 * profile and item before Allow, and then the host's own fill and submit,
 * each on its own tap. The host types the value into the page; nothing the
 * item holds comes to the phone, and the live frame is paused while it fills.
 */
export function BrowserSavedLoginSheet(props: BrowserSavedLoginSheetProps) {
  const { colors } = useTheme("sheet");
  const { transport } = props;
  // The panel builds the page anew with every streamed frame; keyed on its ids,
  // a frame never restarts the listing or clears a review the person is reading.
  const { contextId, threadId, mode } = props.page;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [candidates, setCandidates] = useState<Candidates>();
  const [grants, setGrants] = useState<ReadonlyArray<BrowserCredentialGrant>>([]);
  const [review, setReview] = useState<Review>();
  const [plan, setPlan] = useState<FillReview>();
  const [planState, setPlanState] = useState<"review" | "filled" | "done">("review");
  const pendingPlan = useRef<string | undefined>(undefined);

  const send = useCallback(
    async (command: object): Promise<BrowserCredentialResult | undefined> => {
      setBusy(true);
      setMessage(undefined);
      try {
        const result = await manageMobileBrowserCredentialUse({
          transport,
          command: decodeBrowserCredentialCommand({ contextId, threadId, mode, ...command }),
        });
        if (result.kind === "browser-credential-refused") setMessage(result.message);
        return result;
      } catch (cause) {
        setMessage(
          cause instanceof MobileInboxFailure ? cause.message : t("The request could not finish."),
        );
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [contextId, threadId, mode, transport],
  );

  const load = useCallback(async () => {
    setReview(undefined);
    setPlan(undefined);
    const listed = await send({ kind: "list-browser-credential-grants" });
    setGrants(listed?.kind === "browser-credential-grants" ? listed.grants : []);
    const found = await send({ kind: "list-browser-credential-candidates" });
    setCandidates(found?.kind === "browser-credential-candidates" ? found : undefined);
  }, [send]);

  useEffect(() => {
    if (props.visible) void load();
  }, [load, props.visible]);

  const close = () => {
    // A prepared fill holds the page on the host until it is cancelled or expires.
    const planId = pendingPlan.current;
    pendingPlan.current = undefined;
    if (planId !== undefined)
      void manageMobileBrowserCredentialUse({
        transport,
        command: decodeBrowserCredentialCommand({
          contextId,
          threadId,
          mode,
          kind: "cancel-browser-credential-fill",
          planId,
        }),
      }).catch(() => undefined);
    props.onClose();
  };

  const reviewItem = async (candidate: BrowserCredentialCandidate) => {
    const result = await send({ kind: "review-browser-credential", item: candidate.item });
    if (result?.kind === "browser-credential-review") setReview(result);
  };
  const allow = async (scope: "task" | "project") => {
    if (review === undefined) return;
    const result = await send({
      kind: "allow-browser-credential",
      reviewId: review.reviewId,
      scope,
    });
    if (result?.kind !== "browser-credential-grants") return;
    setGrants(result.grants);
    setReview(undefined);
    setMessage(t("Login permission recorded. Review the login form to fill it."));
  };
  const revoke = async (grantId: string) => {
    const result = await send({ kind: "revoke-browser-credential", grantId });
    if (result?.kind !== "browser-credential-grants") return;
    setGrants(result.grants);
    setMessage(t("Login permission revoked."));
  };
  const prepare = async (grantId: string) => {
    const result = await send({ kind: "prepare-browser-credential-fill", grantId });
    if (result?.kind !== "browser-credential-fill-review") return;
    pendingPlan.current = result.planId;
    setPlan(result);
    setPlanState("review");
  };
  const runFill = async () => {
    if (plan === undefined) return;
    const result = await send({
      kind:
        planState === "review"
          ? "confirm-browser-credential-fill"
          : "submit-browser-credential-fill",
      planId: plan.planId,
    });
    if (result?.kind !== "browser-credential-fill-outcome") {
      pendingPlan.current = undefined;
      setPlanState("done");
      return;
    }
    setMessage(result.message);
    const filled = result.status === "filled" && result.effect === "completed";
    if (!filled || planState === "filled") pendingPlan.current = undefined;
    setPlanState(filled && planState === "review" ? "filled" : "done");
  };

  const namesOf = (item: BrowserCredentialItem) =>
    candidates?.candidates.find((candidate) => sameItem(candidate.item, item));

  const styles = useMemo(
    () =>
      StyleSheet.create({
        body: { gap: space.sm, paddingHorizontal: space.md },
        line: { ...typography.body, color: colors.textPrimary },
        note: { ...typography.caption, color: colors.textSecondary },
        message: { ...typography.caption, color: colors.textSecondary },
        heading: { ...typography.caption, color: colors.textTertiary },
        row: {
          borderWidth: 1,
          borderColor: colors.edge,
          borderRadius: radii.md,
          padding: space.sm,
          gap: 2,
          backgroundColor: colors.surface,
        },
        actions: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
        action: {
          ...typography.body,
          color: colors.accent,
          paddingVertical: space.xs,
        },
      }),
    [colors],
  );

  const action = (label: string, testID: string, onPress: () => void, disabled = busy) => (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} testID={testID}>
      <Text style={styles.action}>{label}</Text>
    </Pressable>
  );

  const itemLines = (metadata: Review["metadata"]) => {
    const names = namesOf(metadata.item);
    return (
      <>
        <Text style={styles.line}>{t`Item: ${metadata.title}`}</Text>
        {names === undefined ? null : (
          <>
            <Text style={styles.line}>{t`Vault: ${names.vaultName}`}</Text>
            <Text style={styles.line}>{t`Account: ${names.accountName}`}</Text>
          </>
        )}
      </>
    );
  };

  let content;
  if (plan !== undefined) {
    content = (
      <>
        {itemLines(plan.metadata)}
        <Text style={styles.line}>{t`Exact site: ${plan.target.topOrigin}`}</Text>
        <Text style={styles.line}>
          {t`Fields: ${plan.usernameLabel} and ${plan.passwordLabel}`}
        </Text>
        <Text style={styles.line}>{t`Submit to: ${plan.submissionOrigin}`}</Text>
        <Text style={styles.note}>
          {t(
            "The computer types the login into the page; it never comes to this phone, and the live picture pauses while it does. The website receives the login and can keep or show it. Filling does not confirm sign-in: finish MFA or CAPTCHA yourself.",
          )}
        </Text>
        <View style={styles.actions}>
          {planState === "review"
            ? action(t("Fill selected fields"), "mobile-saved-login-fill", () => void runFill())
            : planState === "filled"
              ? action(t("Submit sign-in form"), "mobile-saved-login-submit", () => void runFill())
              : action(t("Done"), "mobile-saved-login-done", close, false)}
        </View>
      </>
    );
  } else if (review !== undefined) {
    content = (
      <>
        {itemLines(review.metadata)}
        <Text style={styles.line}>{t`Exact site: ${review.target.topOrigin}`}</Text>
        <Text style={styles.line}>{t`Profile: ${profileWords(review.target.profile)}`}</Text>
        <Text style={styles.note}>{t("Top frame only. Iframes are not included.")}</Text>
        <Text style={styles.note}>
          {t("Ends eight hours after you allow it, or when Octant restarts.")}
        </Text>
        <View style={styles.actions}>
          {action(
            t("Allow for this task"),
            "mobile-saved-login-allow-task",
            () => void allow("task"),
          )}
          {review.target.profile.kind === "private"
            ? null
            : action(
                t("Allow for this Project"),
                "mobile-saved-login-allow-project",
                () => void allow("project"),
              )}
          {action(t("Choose another"), "mobile-saved-login-back", () => setReview(undefined))}
        </View>
      </>
    );
  } else {
    content = (
      <>
        {grants.length === 0 ? null : (
          <Text style={styles.heading}>{t("Allowed on this page")}</Text>
        )}
        {grants.map((grant, index) => (
          <View key={grant.grantId} style={styles.row}>
            <Text style={styles.line}>{grant.metadata.title}</Text>
            <Text style={styles.note}>
              {grant.target.topOrigin} ·{" "}
              {grant.scope.kind === "project" ? t("This Project") : t("This task")}
            </Text>
            <View style={styles.actions}>
              {action(
                t("Review login form"),
                `mobile-saved-login-fill-review-${index}`,
                () => void prepare(grant.grantId),
              )}
              {action(
                t("Revoke"),
                `mobile-saved-login-revoke-${index}`,
                () => void revoke(grant.grantId),
              )}
            </View>
          </View>
        ))}
        {candidates === undefined ? null : candidates.candidates.length === 0 ? (
          <Text
            style={styles.note}
          >{t`No saved login in 1Password lists ${candidates.topOrigin}. Add this exact site to an item's saved websites on the computer, then look again.`}</Text>
        ) : (
          <>
            <Text style={styles.heading}>{t`Saved logins for ${candidates.topOrigin}`}</Text>
            {candidates.candidates.map((candidate, index) => (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                key={`${candidate.item.accountId}/${candidate.item.vaultId}/${candidate.item.itemId}`}
                onPress={() => void reviewItem(candidate)}
                style={styles.row}
                testID={`mobile-saved-login-candidate-${index}`}
              >
                <Text style={styles.line}>{candidate.title}</Text>
                <Text style={styles.note}>
                  {candidate.vaultName} · {candidate.accountName}
                </Text>
              </Pressable>
            ))}
            {candidates.truncated ? (
              <Text style={styles.note}>
                {t("More saved logins exist for this site than are listed.")}
              </Text>
            ) : null}
          </>
        )}
      </>
    );
  }

  return (
    <BottomSheet
      onClose={close}
      size="full"
      testID="mobile-saved-login"
      title={t("Sign in with a saved login")}
      visible={props.visible}
    >
      {/* Twenty logins and their permissions outgrow a phone, more so at large text. */}
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {busy ? <ActivityIndicator color={colors.accent} /> : null}
        {message === undefined ? null : <Text style={styles.message}>{tShared(message)}</Text>}
        {content}
      </ScrollView>
    </BottomSheet>
  );
}
