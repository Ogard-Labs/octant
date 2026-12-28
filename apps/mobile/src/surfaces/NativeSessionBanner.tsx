import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import {
  adoptMobileCodeNativeSession,
  adoptMobileWorkNativeSession,
  loadMobileCodeNativeSessions,
  loadMobileWorkNativeSessions,
  type CodeNativeSessions,
  type MobileRemoteTransport,
  type WorkNativeSessions,
} from "@octant/client-runtime";
import { radii, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { ResumeBar } from "../inbox/thread/ResumeBar";
import { usePolledResource } from "../runtime/usePolledResource";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { BottomSheet } from "../ui/BottomSheet";
import { Text } from "../ui/Text";
import { transcriptTarget } from "../ui/transcriptLayout";
import { spokenLocale, t, tShared } from "../language/translate";

export interface NativeSessionBannerProps {
  readonly transport: MobileRemoteTransport | undefined;
  readonly mode: FolderBoundRoute;
  readonly threadId: string;
  readonly emptyThread: boolean;
  readonly actsAsHostPerson: boolean;
  readonly watchingOnly: boolean;
  readonly onAdopted: () => void;
}

/**
 * Says that a thread continues a session started outside Octant, with the
 * conversation it brought along, and on an empty folder or checkout thread lets the
 * host's own person pick such a session to continue.
 */
export function NativeSessionBanner(props: NativeSessionBannerProps) {
  const { colors } = useTheme();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();

  const load = useCallback(async (): Promise<
    CodeNativeSessions | WorkNativeSessions | undefined
  > => {
    if (props.transport === undefined) return undefined;
    return props.mode === THREAD_ROUTE.checkout
      ? loadMobileCodeNativeSessions({ transport: props.transport, threadId: props.threadId })
      : loadMobileWorkNativeSessions({ transport: props.transport, threadId: props.threadId });
  }, [props.mode, props.threadId, props.transport]);

  const resource = usePolledResource(load, {
    intervalMs: 30_000,
    enabled: props.transport !== undefined,
  });
  const data = resource.value;

  const styles = useMemo(
    () =>
      StyleSheet.create({
        message: {
          marginBottom: mobileSpacing.xs,
          gap: 2,
        },
        role: {
          ...mobileTypography.meta,
          color: colors.textSecondary,
          fontWeight: "600",
        },
        messageText: {
          ...mobileTypography.caption,
          color: colors.textPrimary,
        },
        sheetBody: {
          paddingHorizontal: mobileSpacing.md,
          paddingBottom: mobileSpacing.lg,
          gap: mobileSpacing.xs,
        },
        sessionRow: {
          minHeight: transcriptTarget,
          justifyContent: "center",
          paddingVertical: mobileSpacing.sm,
          paddingHorizontal: mobileSpacing.sm,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          backgroundColor: colors.surfaceSolid,
          gap: 2,
        },
        sessionTitle: {
          ...mobileTypography.body,
          color: colors.textPrimary,
          fontWeight: "500",
        },
        sessionMeta: {
          ...mobileTypography.caption,
          color: colors.textSecondary,
        },
      }),
    [colors],
  );

  if (data === undefined) return null;

  const adopt = async (nativeSessionId: string) => {
    if (props.transport === undefined || busy) return;
    setBusy(true);
    setNote(undefined);
    try {
      const outcome =
        props.mode === THREAD_ROUTE.checkout
          ? await adoptMobileCodeNativeSession({
              transport: props.transport,
              threadId: props.threadId,
              nativeSessionId,
            })
          : await adoptMobileWorkNativeSession({
              transport: props.transport,
              threadId: props.threadId,
              nativeSessionId,
            });
      if (
        outcome.kind === "code-native-session-adopted" ||
        outcome.kind === "work-native-session-adopted"
      ) {
        setPickerOpen(false);
        await resource.reload();
        props.onAdopted();
      } else {
        setNote(outcome.message);
      }
    } catch {
      setNote(MOBILE_COPY.nativeSessionFailed);
    } finally {
      setBusy(false);
    }
  };

  if (data.adopted !== undefined) {
    const imported = data.adopted.history?.status === "imported" ? data.adopted.history : undefined;
    return (
      <>
        <ResumeBar
          icon="time-outline"
          label={MOBILE_COPY.nativeSessionAdopted}
          testID="mobile-native-session-adopted"
          {...(imported === undefined
            ? {}
            : {
                action: {
                  label: MOBILE_COPY.nativeSessionHistory,
                  onPress: () => setHistoryOpen(true),
                },
              })}
        />
        <BottomSheet
          onClose={() => setHistoryOpen(false)}
          title={MOBILE_COPY.nativeSessionHistoryTitle}
          visible={historyOpen && imported !== undefined}
        >
          <ScrollView contentContainerStyle={styles.sheetBody}>
            {imported?.omittedMessages !== undefined && imported.omittedMessages > 0 ? (
              <Text style={styles.sessionMeta}>
                {imported.omittedMessages === 1
                  ? t`${String(imported.omittedMessages)} earlier message omitted`
                  : t`${String(imported.omittedMessages)} earlier messages omitted`}
              </Text>
            ) : null}
            {imported?.messages.map((entry, index) => (
              <View key={index} style={styles.message}>
                <Text style={styles.role}>
                  {entry.role === "person" ? t("You") : t("Agent")}
                  {entry.tools !== undefined && entry.tools.length > 0
                    ? ` · ${entry.tools.join(", ")}`
                    : ""}
                </Text>
                <Text style={styles.messageText}>
                  {entry.text}
                  {entry.clipped === true ? "…" : ""}
                </Text>
              </View>
            ))}
          </ScrollView>
        </BottomSheet>
      </>
    );
  }

  // One begun in another worktree is not this folder's to continue.
  const sessions = data.sessions.filter((session) => session.worktreeBranch === undefined);

  if (
    !props.emptyThread ||
    !props.actsAsHostPerson ||
    props.watchingOnly ||
    sessions.length === 0
  ) {
    return null;
  }

  return (
    <>
      <ResumeBar
        action={{
          label: MOBILE_COPY.nativeSessionContinue,
          onPress: () => {
            setNote(undefined);
            setPickerOpen(true);
          },
        }}
        icon="time-outline"
        label={MOBILE_COPY.nativeSessionOffer(
          sessions.length,
          "more" in data && data.more === true,
        )}
        testID="mobile-native-session-offer"
      />
      <BottomSheet
        onClose={() => setPickerOpen(false)}
        title={MOBILE_COPY.nativeSessionPick}
        visible={pickerOpen}
      >
        <ScrollView contentContainerStyle={styles.sheetBody}>
          {sessions.map((session) => (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              key={String(session.nativeSessionId)}
              onPress={() => void adopt(String(session.nativeSessionId))}
              style={styles.sessionRow}
              testID={`mobile-native-session-${String(session.nativeSessionId)}`}
            >
              <Text numberOfLines={2} style={styles.sessionTitle}>
                {session.title ?? String(session.nativeSessionId).slice(0, 12)}
              </Text>
              <Text style={styles.sessionMeta}>
                {new Date(session.lastModified).toLocaleString(spokenLocale())}
                {session.gitBranch === undefined ? "" : ` · ${session.gitBranch}`}
              </Text>
            </Pressable>
          ))}
          {note === undefined ? null : (
            <Text accessibilityLiveRegion="polite" style={styles.sessionMeta}>
              {tShared(note)}
            </Text>
          )}
        </ScrollView>
      </BottomSheet>
    </>
  );
}
