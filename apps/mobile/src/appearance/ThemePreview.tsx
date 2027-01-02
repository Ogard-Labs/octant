import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  Ground,
  hasActiveGroundPicture,
  radii,
  space,
  typography,
  type GroundEffect,
  type GroundPicture,
  type ThemeScheme,
} from "../../design-system";
import { openRow } from "../../design-system/theme";
import { lightIn, sheetGround } from "../../design-system/landscape";
import type { PageGrounds } from "../../design-system/pageGrounds";
import { MOBILE_COPY } from "../copy";
import { threadRowInk } from "../inbox/threadRowPresentation";
import { t } from "../language/translate";
import { Text } from "../ui/Text";
import { LandscapePicture } from "./LandscapePicture";

const TEXT_SCALE = 1.3;
/** How much of its foot a landscape takes in a corner of the app this small. */
const SHORE = 52;

/**
 * A corner of the app in a theme that is not on yet, drawn by the same ground,
 * veils and inks the app itself uses, so what it shows is what the person gets.
 */
export function ThemePreview(props: {
  readonly grounds: PageGrounds;
  readonly scheme: ThemeScheme;
  readonly picture: GroundPicture;
  readonly effect: GroundEffect;
  readonly title: string;
  readonly wide: boolean;
  readonly reduceTransparency: boolean;
  readonly testID?: string;
}) {
  const { grounds, scheme, picture, reduceTransparency } = props;
  const { colors, landscape, sheet, sidebarSheet } = grounds;
  const [width, setWidth] = useState(0);
  const working = threadRowInk("working", colors);
  const open = useMemo(() => openRow({ ...grounds, scheme }), [grounds, scheme]);
  const openWorking = threadRowInk("working", open);
  const look = useMemo(() => ({ colors, scheme }), [colors, scheme]);
  const pictured = hasActiveGroundPicture({ picture });
  const styles = useMemo(
    () =>
      StyleSheet.create({
        frame: {
          minHeight: 164,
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
          ...(pictured
            ? {
                backgroundColor: reduceTransparency ? colors.sidebarVeilDense : colors.sidebarVeil,
              }
            : sheetGround(sidebarSheet)),
          borderRightWidth: StyleSheet.hairlineWidth,
          borderRightColor: colors.hairline,
        },
        stage: {
          flex: 1,
          padding: 12,
          gap: 9,
          ...(pictured
            ? { backgroundColor: reduceTransparency ? colors.stageVeilDense : colors.stageVeil }
            : sheetGround(sheet)),
          paddingBottom: landscape === undefined ? 12 : SHORE + 4,
        },
        shore: { position: "absolute", left: 0, right: 0, bottom: 0, height: SHORE },
        thread: {
          padding: space.sm,
          gap: space.xs,
          borderRadius: radii.sm,
          backgroundColor: open.selection,
        },
        subject: { ...typography.rowLabel, flex: 1, color: open.textStrong },
        age: { ...typography.detail, color: open.textTertiary },
        status: { flexDirection: "row", alignItems: "center", gap: space.xs },
        dot: { width: 8, height: 8, borderRadius: radii.pill, backgroundColor: openWorking },
        working: { ...typography.detail, flexShrink: 1, fontWeight: "600", color: openWorking },
        reply: { ...typography.body, color: colors.textPrimary, paddingHorizontal: space.xs },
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
          backgroundColor: open.selection,
        },
        meta: { color: colors.textTertiary, fontSize: typography.meta.fontSize },
        accent: { color: working, fontSize: typography.meta.fontSize, fontWeight: "500" },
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
    [
      colors,
      landscape,
      open,
      openWorking,
      pictured,
      reduceTransparency,
      sheet,
      sidebarSheet,
      working,
    ],
  );
  const scenery =
    landscape === undefined || width === 0 ? null : (
      <View pointerEvents="none" style={styles.shore}>
        <LandscapePicture
          frame={{
            ...lightIn(landscape.kind, width),
            pose: "low",
            width,
            height: SHORE,
            composed: SHORE,
          }}
          look={landscape}
        />
      </View>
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
      {props.wide ? (
        <View style={styles.app} testID="mobile-theme-preview-wide">
          <View style={styles.sidebar}>
            {words(MOBILE_COPY.themePreviewThreads, styles.name)}
            <View style={styles.chosen}>{words(MOBILE_COPY.themePreviewFirst, styles.row)}</View>
            {words(MOBILE_COPY.themePreviewSecond, styles.row)}
            {words(MOBILE_COPY.themePreviewTime, styles.meta)}
          </View>
          <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={styles.stage}>
            {scenery}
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
      ) : (
        <View
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          style={styles.stage}
          testID="mobile-theme-preview-phone"
        >
          {scenery}
          <View style={styles.thread}>
            <View style={styles.line}>
              {words(MOBILE_COPY.themePreviewFirst, styles.subject)}
              {words(MOBILE_COPY.themePreviewTime, styles.age)}
            </View>
            <View style={styles.status}>
              <View style={styles.dot} />
              {words(MOBILE_COPY.themePreviewWorking, styles.working)}
            </View>
          </View>
          <Text style={styles.reply} maxFontSizeMultiplier={TEXT_SCALE}>
            {t("I found three changes. I’ll add them to the release notes.")}
          </Text>
        </View>
      )}
    </View>
  );
}
