import { Pressable, StyleSheet, View } from "react-native";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { t } from "../language/translate";
import { Icon } from "../ui/Icon";
import { IconButton } from "../ui/IconButton";
import { MIN_TAP_TARGET } from "../ui/touchTarget";
import { Text } from "../ui/Text";

export interface MissingDraftFilesProps {
  readonly names: ReadonlyArray<string>;
  readonly onReattach: (() => void) | undefined;
  readonly onForget: (index: number) => void;
}

/** In the normal attachment strip, next to any files that are still available. */
export function MissingDraftFiles({ names, onReattach, onForget }: MissingDraftFilesProps) {
  const { colors } = useTheme();
  return names.map((name, index) => {
    const label = name || t`File ${index + 1}`;
    return (
      <View
        key={index}
        style={[styles.file, { backgroundColor: colors.surfaceSolid, borderColor: colors.border }]}
      >
        <Icon name="alert-circle-outline" color={colors.danger} size={16} />
        <Text
          numberOfLines={1}
          ellipsizeMode="middle"
          style={[styles.name, { color: colors.textPrimary }]}
        >
          {t`Missing · ${label}`}
        </Text>
        {onReattach === undefined ? null : (
          <Pressable
            accessibilityLabel={t`Reattach ${label}`}
            accessibilityRole="button"
            style={styles.reattach}
            onPress={onReattach}
            testID={`mobile-draft-reattach-${index}`}
          >
            <Text style={[typography.meta, { color: colors.accent }]}>{t("Reattach")}</Text>
          </Pressable>
        )}
        <IconButton
          accessibilityLabel={MOBILE_COPY.attachRemove(label)}
          iconSize={14}
          name="close"
          onPress={() => onForget(index)}
          size={26}
          testID={`mobile-draft-forget-${index}`}
          variant="ghost"
        />
      </View>
    );
  });
}

const styles = StyleSheet.create({
  file: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingLeft: space.sm,
    paddingRight: space.xs,
    minHeight: MIN_TAP_TARGET,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.pill,
  },
  name: { ...typography.meta, flexShrink: 1, maxWidth: 146 },
  reattach: { minHeight: MIN_TAP_TARGET, minWidth: MIN_TAP_TARGET, justifyContent: "center" },
});
