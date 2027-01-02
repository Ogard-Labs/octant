import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "./Text";
import type { ThreadFollowUp } from "@octant/contracts";
import { ToolButton } from "./ToolButton";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";

/**
 * A follow-up the thread asked for, under its newest reply. The action is left
 * out where the phone may not change the thread.
 */
export function ThreadFollowUpNotice(props: {
  readonly followUp?: ThreadFollowUp | undefined;
  readonly onComplete?: ((followUp: ThreadFollowUp) => void) | undefined;
}) {
  const { colors } = useTheme();
  const { followUp, onComplete } = props;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        notice: {
          borderRadius: radii.md,
          backgroundColor: colors.surfaceSolid,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.edge,
          overflow: "hidden",
          paddingHorizontal: 12,
          paddingVertical: space.sm,
        },
        title: {
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
          lineHeight: 20,
        },
      }),
    [colors],
  );

  if (followUp?.state !== "open") return null;

  return (
    <View style={styles.notice} testID="mobile-thread-follow-up">
      <Text style={styles.title}>
        {MOBILE_COPY.followUpRequired}: {followUp.reason}
      </Text>
      {onComplete === undefined ? null : (
        <ToolButton
          label={MOBILE_COPY.followUpComplete}
          onPress={() => onComplete(followUp)}
          testID="mobile-thread-follow-up-complete"
        />
      )}
    </View>
  );
}
