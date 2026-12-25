import { useIsFocused } from "@react-navigation/native";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { radii, space, typography, useTheme, withAlpha } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { Icon } from "../ui/Icon";
import { LiquidGlassSurface } from "../ui/LiquidGlassSurface";
import { PointerHover } from "../ui/PointerHover";
import type { MobileIconName } from "../ui/symbols";
import type { ScreenHeaderAction } from "./ScreenHeader";
import { BAR_TEXT_SCALE } from "./stageBar";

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
  readonly onExitConversation?: (() => void) | undefined;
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
  const { sidebarOpen, onToggleSidebar, onCloseBeside, onExitConversation } = props.controls;
  const closes = onCloseBeside !== undefined;
  return (
    <PointerHover effect="highlight" radius={22}>
      <LiquidGlassSurface interactive radius={22}>
        <Pressable
          accessibilityLabel={
            onExitConversation
              ? "Exit conversation only"
              : closes
                ? MOBILE_COPY.closeBeside
                : sidebarOpen
                  ? MOBILE_COPY.toggleSidebarHide
                  : MOBILE_COPY.toggleSidebarShow
          }
          accessibilityRole="button"
          hitSlop={4}
          onPress={onExitConversation ?? onCloseBeside ?? onToggleSidebar}
          style={({ pressed }) => [styles.toggle, pressed ? styles.pressed : null]}
          testID={
            onExitConversation
              ? "mobile-conversation-exit"
              : closes
                ? "mobile-beside-close"
                : "mobile-sidebar-toggle"
          }
        >
          <Icon
            color={colors.textPrimary}
            name={onExitConversation ? "contract-outline" : closes ? "close" : "browsers-outline"}
            size={19}
          />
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
 * Fades what scrolls under a bar over a few points, so a line of text is never
 * cut across. It is the page's own colour, so it needs a plain page or a bar
 * of that colour above it.
 */
export function UnderBarFade(props: { readonly top: 0 | "100%" }) {
  const { backgroundActive, colors, reduceTransparency } = useTheme();
  return (
    <LinearGradient
      colors={[
        backgroundActive
          ? reduceTransparency
            ? colors.stageVeilDense
            : withAlpha(colors.canvas, 0.72)
          : colors.canvas,
        withAlpha(colors.canvas, 0),
      ]}
      pointerEvents="none"
      style={[styles.fade, { top: props.top }]}
    />
  );
}

/**
 * Bar for a root page inside the iPad/tablet workbench stage (an open thread
 * or pull request): the sidebar button, then the title and its second line.
 * The page's actions go to the workbench's More menu while the page is on top.
 * A floating bar lies over the page, which scrolls under it and fades out
 * beneath the title. The page leaves room for the expanded bar, including
 * Next and Since last visit, at the start of its content.
 */
export function StageHeaderBar(props: {
  readonly controls: StageBarControls;
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly actions?: ReadonlyArray<ScreenHeaderAction> | undefined;
  readonly floating?: boolean | undefined;
  /**
   * While reading earlier turns the bar folds to one row: Next beside the
   * toggle, or the title when no other thread waits.
   */
  readonly reading?: boolean;
  readonly next?: ReactNode;
  /** Since last visit, at the bar's foot whether or not the bar is folded. */
  readonly catchUp?: ReactNode;
}) {
  const { backgroundActive: hasPicture, colors, reduceTransparency } = useTheme();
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
  const reading = props.reading === true;
  const barStyles = useMemo(
    () =>
      StyleSheet.create({
        bar: {
          paddingTop: topInset,
          paddingHorizontal: space.md,
          height: topInset + (reading ? 48 : STAGE_BAR_HEIGHT),
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm + 4,
        },
        floating: { position: "absolute", top: 0, left: 0, right: 0, zIndex: 5 },
        // The toggle alone over the transcript hid a table's first column
        // heading. Over a picture keep a translucent reading tint so the
        // ground flows behind the bar without a hard opaque band.
        solid: {
          backgroundColor: hasPicture
            ? floating
              ? reduceTransparency
                ? colors.stageVeilDense
                : withAlpha(colors.canvas, 0.72)
              : "transparent"
            : colors.canvas,
        },
        titles: { flex: 1, minWidth: 0, gap: 1 },
        // The phone bar's title and second line, so one thread reads the same in both.
        title: { ...typography.pageTitle, color: colors.textStrong },
        subtitle: { ...typography.meta, color: colors.textSecondary },
      }),
    [colors, floating, hasPicture, reading, reduceTransparency, topInset],
  );
  return (
    <View pointerEvents="box-none" style={[barStyles.solid, floating ? barStyles.floating : null]}>
      {floating ? <UnderBarFade top="100%" /> : null}
      <View pointerEvents="box-none" style={barStyles.bar}>
        <StageSidebarToggle controls={props.controls} />
        {reading && props.next ? (
          props.next
        ) : (
          <View style={barStyles.titles}>
            <Text
              accessibilityRole="header"
              maxFontSizeMultiplier={BAR_TEXT_SCALE}
              numberOfLines={1}
              style={barStyles.title}
            >
              {props.title}
            </Text>
            {!reading && props.subtitle !== undefined && props.subtitle.length > 0 ? (
              <Text
                maxFontSizeMultiplier={BAR_TEXT_SCALE}
                numberOfLines={1}
                style={barStyles.subtitle}
              >
                {props.subtitle}
              </Text>
            ) : null}
          </View>
        )}
      </View>
      {reading ? null : props.next}
      {props.catchUp}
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
  fade: { position: "absolute", left: 0, right: 0, height: space.md },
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
          color: colors.textStrong,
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
          color: colors.proceedLabel,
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
          <LiquidGlassSurface interactive radius={radii.pill} tintColor={colors.proceedFill}>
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
