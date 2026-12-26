import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import {
  Ground,
  radii,
  typography,
  type GroundEffect,
  type GroundPicture,
  type ThemeColors,
  type ThemeScheme,
} from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { Text } from "../ui/Text";

const TEXT_SCALE = 1.3;

/**
 * A corner of the app in a theme that is not on yet, drawn by the same ground,
 * veils and inks the app itself uses, so what it shows is what the person gets.
 */
export function ThemePreview(props: {
  readonly colors: ThemeColors;
  readonly scheme: ThemeScheme;
  readonly picture: GroundPicture;
  readonly effect: GroundEffect;
  readonly title: string;
  readonly testID?: string;
}) {
  const { colors, scheme, picture } = props;
  const look = useMemo(() => ({ colors, scheme }), [colors, scheme]);
  const pictured = picture !== "plain";
  const styles = useMemo(
    () =>
      StyleSheet.create({
        frame: {
          height: 176,
          borderRadius: radii.md,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          overflow: "hidden",
          backgroundColor: colors.canvas,
        },
        app: { flex: 1, flexDirection: "row" },
        sidebar: {
          width: "34%",
          padding: 12,
          gap: 9,
          backgroundColor: pictured ? colors.sidebarVeil : colors.sidebar,
          borderRightWidth: StyleSheet.hairlineWidth,
          borderRightColor: colors.hairline,
        },
        stage: {
          flex: 1,
          padding: 12,
          gap: 9,
          backgroundColor: pictured ? colors.stageVeil : colors.canvas,
        },
        name: {
          color: colors.textStrong,
          fontSize: typography.body.fontSize,
          fontWeight: "600",
        },
        row: { color: colors.textPrimary, fontSize: typography.caption.fontSize },
        chosen: {
          marginHorizontal: -6,
          paddingHorizontal: 6,
          paddingVertical: 4,
          borderRadius: radii.xs,
          backgroundColor: colors.selection,
        },
        meta: { color: colors.textTertiary, fontSize: typography.meta.fontSize },
        accent: { color: colors.accent, fontSize: typography.meta.fontSize, fontWeight: "500" },
        line: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
        card: {
          padding: 10,
          gap: 3,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          backgroundColor: colors.surface,
        },
      }),
    [colors, pictured],
  );
  const words = (text: string, style: object) => (
    <Text maxFontSizeMultiplier={TEXT_SCALE} numberOfLines={1} style={style}>
      {text}
    </Text>
  );
  return (
    <View
      accessibilityLabel={MOBILE_COPY.themePreviewLabel(props.title)}
      accessibilityRole="image"
      accessible
      style={styles.frame}
      testID={props.testID}
    >
      {pictured ? (
        <View style={StyleSheet.absoluteFill}>
          <Ground effect={props.effect} look={look} picture={picture} />
        </View>
      ) : null}
      <View style={styles.app}>
        <View style={styles.sidebar}>
          {words(MOBILE_COPY.themePreviewThreads, styles.name)}
          <View style={styles.chosen}>{words(MOBILE_COPY.themePreviewFirst, styles.row)}</View>
          {words(MOBILE_COPY.themePreviewSecond, styles.row)}
          {words(MOBILE_COPY.themePreviewTime, styles.meta)}
        </View>
        <View style={styles.stage}>
          {words(props.title, styles.name)}
          <View style={styles.line}>
            {words(MOBILE_COPY.themePreviewTime, styles.meta)}
            {words(MOBILE_COPY.themePreviewWorking, styles.accent)}
          </View>
          <View style={styles.card}>
            {words(MOBILE_COPY.themePreviewCard, styles.row)}
            {words(MOBILE_COPY.themePreviewCardMeta, styles.meta)}
          </View>
        </View>
      </View>
    </View>
  );
}
