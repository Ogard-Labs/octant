import { useIsFocused } from "@react-navigation/native";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useMemo, useRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { radii, space, typography, useTheme, withAlpha } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { Icon } from "../ui/Icon";
import { LiquidGlassSurface } from "../ui/LiquidGlassSurface";
import { PointerHover } from "../ui/PointerHover";
import type { MobileIconName } from "../ui/symbols";
import type { ScreenHeaderAction } from "./ScreenHeader";

/**
 * The open page's actions as the workbench's More menu shows them. The menu
 * reads them when it is drawn and again on a press, so a press always runs
 * the page's latest handler while the menu redraws only when an action's
 * label, icon or availability changes.
 */
export interface StagePageActions {
  readonly signature: string;
  readonly read: () => ReadonlyArray<ScreenHeaderAction>;
}

export interface StageBarControls {
  readonly sidebarOpen: boolean;
  readonly onToggleSidebar: () => void;
  /** Safe-area top inset above the bar (0 when the demo banner already cleared it). */
  readonly topInset?: number | undefined;
  /**
   * Hands the open page's actions to More at the workbench's trailing edge,
   * so the stage's own bar holds only the sidebar button and the title.
   */
  readonly showPageActions: (actions: StagePageActions | undefined) => void;
  /**
   * A thread opened beside the main one: its bar closes it instead of
   * toggling the sidebar, and its actions stay out of More, which serves the
   * main thread.
   */
  readonly onCloseBeside?: (() => void) | undefined;
}

/** Height of the stage bar below the top safe area. */
export const STAGE_BAR_HEIGHT = 64;

/** The round Liquid Glass sidebar button at the stage's leading top corner. */
export function StageSidebarToggle(props: { readonly controls: StageBarControls }) {
  const { colors } = useTheme();
  const { sidebarOpen, onToggleSidebar, onCloseBeside } = props.controls;
  const closes = onCloseBeside !== undefined;
  return (
    <PointerHover effect="highlight" radius={22}>
      <LiquidGlassSurface interactive radius={22}>
        <Pressable
          accessibilityLabel={
            closes
              ? MOBILE_COPY.closeBeside
              : sidebarOpen
                ? MOBILE_COPY.toggleSidebarHide
                : MOBILE_COPY.toggleSidebarShow
          }
          accessibilityRole="button"
          hitSlop={4}
          onPress={onCloseBeside ?? onToggleSidebar}
          style={({ pressed }) => [styles.toggle, pressed ? styles.pressed : null]}
          testID={closes ? "mobile-beside-close" : "mobile-sidebar-toggle"}
        >
          <Icon color={colors.textPrimary} name={closes ? "close" : "browsers-outline"} size={19} />
        </Pressable>
      </LiquidGlassSurface>
    </PointerHover>
  );
}

function actionsSignature(actions: ReadonlyArray<ScreenHeaderAction>): string {
  return actions
    .map(
      (action) =>
        `${action.testID ?? action.label}|${action.label}|${action.icon}|${action.disabled === true ? 1 : 0}`,
    )
    .join("\n");
}

/**
 * Bar for a root page inside the iPad/tablet workbench stage (an open thread
 * or pull request): the sidebar button, then the title and its second line.
 * The page's actions go to the workbench's More menu while the page is on top.
 * A floating bar lies over the page, which scrolls under it and fades out
 * beneath the title; the page then leaves `STAGE_BAR_HEIGHT` and the top inset
 * free at its head.
 */
export function StageHeaderBar(props: {
  readonly controls: StageBarControls;
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly actions?: ReadonlyArray<ScreenHeaderAction> | undefined;
  readonly floating?: boolean | undefined;
}) {
  const { colors } = useTheme();
  const topInset = props.controls.topInset ?? 0;
  const focused = useIsFocused();
  const actions = props.actions ?? [];
  const latest = useRef(actions);
  latest.current = actions;
  const signature = actionsSignature(actions);
  const { showPageActions } = props.controls;
  const beside = props.controls.onCloseBeside !== undefined;
  // A page pushed over the stage (Settings, To-dos) covers this one, so its
  // actions leave More until it is on top again.
  useEffect(() => {
    if (!focused || beside) return;
    showPageActions({ signature, read: () => latest.current });
    return () => showPageActions(undefined);
  }, [beside, focused, showPageActions, signature]);
  const floating = props.floating === true;
  const barStyles = useMemo(
    () =>
      StyleSheet.create({
        bar: {
          paddingTop: topInset + 8,
          paddingBottom: 8,
          paddingHorizontal: space.md,
          height: topInset + STAGE_BAR_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm + 4,
          backgroundColor: floating ? "transparent" : colors.canvas,
        },
        floating: { position: "absolute", top: 0, left: 0, right: 0, zIndex: 5 },
        // Solid behind the title, then gone well below it, so the page
        // scrolling under reads as passing beneath the bar, never cut by it.
        fade: { position: "absolute", top: 0, left: 0, right: 0, height: topInset + 96 },
        titles: { flex: 1, minWidth: 0, gap: 1 },
        title: {
          color: colors.textPrimary,
          fontSize: typography.title.fontSize,
          fontWeight: "700",
          letterSpacing: -0.3,
        },
        subtitle: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
        },
      }),
    [colors, floating, topInset],
  );
  return (
    <View pointerEvents="box-none" style={[barStyles.bar, floating ? barStyles.floating : null]}>
      {floating ? (
        <LinearGradient
          colors={[colors.canvas, withAlpha(colors.canvas, 0.92), withAlpha(colors.canvas, 0)]}
          locations={[0, 0.55, 1]}
          pointerEvents="none"
          style={barStyles.fade}
        />
      ) : null}
      <StageSidebarToggle controls={props.controls} />
      <View style={barStyles.titles}>
        <Text accessibilityRole="header" numberOfLines={1} style={barStyles.title}>
          {props.title}
        </Text>
        {props.subtitle !== undefined && props.subtitle.length > 0 ? (
          <Text numberOfLines={1} style={barStyles.subtitle}>
            {props.subtitle}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  toggle: {
    width: 44,
    height: 44,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.6 },
});

/** Calm centered empty state for an open stage with no selected thread or pull request. */
export function StageEmptyState(props: {
  readonly icon: MobileIconName;
  readonly title: string;
  readonly body: string;
  readonly actionLabel?: string | undefined;
  readonly onAction?: (() => void) | undefined;
  readonly actionDisabled?: boolean | undefined;
  readonly actionTestID?: string | undefined;
  readonly testID?: string | undefined;
}) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        empty: {
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: space.xl,
          gap: space.sm,
        },
        iconWrap: {
          marginBottom: space.xs,
          opacity: 0.85,
        },
        title: {
          color: colors.textPrimary,
          fontSize: typography.title.fontSize,
          fontWeight: "600",
          letterSpacing: -0.3,
          textAlign: "center",
        },
        body: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          lineHeight: 20,
          textAlign: "center",
          maxWidth: 320,
        },
        ctaWrap: {
          marginTop: space.md,
        },
        cta: {
          minHeight: 44,
          paddingHorizontal: 22,
          paddingVertical: 10,
          borderRadius: radii.pill,
          alignItems: "center",
          justifyContent: "center",
        },
        ctaPressed: { opacity: 0.82 },
        ctaDisabled: { opacity: 0.4 },
        ctaLabel: {
          color: colors.canvas,
          fontSize: typography.body.fontSize,
          fontWeight: "600",
        },
      }),
    [colors],
  );
  return (
    <View style={styles.empty} testID={props.testID ?? "mobile-place-columns-empty"}>
      <View style={styles.iconWrap}>
        <Icon color={colors.textTertiary} name={props.icon} size={30} />
      </View>
      <Text accessibilityRole="header" style={styles.title}>
        {props.title}
      </Text>
      <Text style={styles.body}>{props.body}</Text>
      {props.actionLabel !== undefined && props.onAction !== undefined ? (
        <View style={styles.ctaWrap}>
          <LiquidGlassSurface interactive radius={radii.pill} tintColor={colors.ink}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: props.actionDisabled === true }}
              disabled={props.actionDisabled === true}
              onPress={props.onAction}
              style={({ pressed }) => [
                styles.cta,
                props.actionDisabled === true ? styles.ctaDisabled : null,
                pressed ? styles.ctaPressed : null,
              ]}
              testID={props.actionTestID}
            >
              <Text style={styles.ctaLabel}>{props.actionLabel}</Text>
            </Pressable>
          </LiquidGlassSurface>
        </View>
      ) : null}
    </View>
  );
}
