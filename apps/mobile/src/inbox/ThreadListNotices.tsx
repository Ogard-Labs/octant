import { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { space, typography, useTheme } from "../../design-system";
import { SIDEBAR_ROW } from "../ui/sidebarRow";
import { useMobileThreads } from "./MobileThreadsContext";
import { useNewThread } from "./NewThreadContext";
import { t, tShared } from "../language/translate";

/** Why New is off and what could not be read, with a Retry, above a place's list. */
export function ThreadListNotices(props?: { readonly inset?: boolean | undefined }) {
  const { colors } = useTheme();
  const inset = props?.inset === true;
  const edge = inset ? SIDEBAR_ROW.edge : space.md;
  const { error, failures, hostLabel, refresh } = useMobileThreads();
  const { accessReason, staleReason } = useNewThread();
  const reason = accessReason ?? staleReason;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: { paddingBottom: space.sm },
        message: {
          color: colors.danger,
          fontSize: typography.detail.fontSize,
          lineHeight: typography.detail.lineHeight,
          paddingHorizontal: edge,
          marginBottom: space.sm,
        },
        reason: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          lineHeight: typography.detail.lineHeight,
          paddingHorizontal: edge,
          marginBottom: space.md,
        },
        retryButton: {
          minHeight: 44,
          justifyContent: "center",
          alignSelf: "flex-start",
          paddingHorizontal: edge,
        },
        retryPressed: { opacity: 0.6 },
        retry: {
          color: colors.accent,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
        },
      }),
    [colors, edge],
  );
  return (
    <>
      {reason === undefined ? null : (
        <Text
          accessibilityLiveRegion="polite"
          style={styles.reason}
          testID="mobile-new-thread-reason"
        >
          {tShared(reason)}
        </Text>
      )}
      {error === undefined ? null : (
        <Text style={styles.message} testID="mobile-inbox-error">
          {tShared(error)}
        </Text>
      )}
      {failures.map((failure) => {
        const label = hostLabel(failure.hostId);
        return (
          <View
            key={failure.hostId}
            style={styles.row}
            testID={`mobile-inbox-failure-${failure.hostId}`}
          >
            <Text style={styles.message}>
              {failure.category === "incompatible"
                ? t`${label} sent thread data this app version can't read. Update Octant here or on that computer.`
                : `${label}: ${tShared(failure.message)}`}
            </Text>
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => void refresh()}
              style={({ pressed }) => [styles.retryButton, pressed ? styles.retryPressed : null]}
              testID={`mobile-inbox-retry-${failure.hostId}`}
            >
              <Text style={styles.retry}>{t("Retry")}</Text>
            </Pressable>
          </View>
        );
      })}
    </>
  );
}
