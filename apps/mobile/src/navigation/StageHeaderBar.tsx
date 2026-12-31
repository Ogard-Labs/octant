import { useIsFocused } from "@react-navigation/native";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { markedText, type TextMark } from "../ui/markedText";
import { radii, space, typography, useTheme, withAlpha } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { Icon } from "../ui/Icon";
import { LiquidGlassSurface } from "../ui/LiquidGlassSurface";
import { PointerHover } from "../ui/PointerHover";
import type { MobileIconName } from "../ui/symbols";
import { STAGE_BAR_HEIGHT } from "./columns";
import type { ScreenHeaderAction } from "./ScreenHeader";
import { BAR_TEXT_SCALE } from "./stageBar";
import { useCoversStageTop } from "./stageTop";
import { t } from "../language/translate";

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
  /** Where the columns' head line starts on the stage (0 when the demo's label already cleared it). */
  readonly topInset?: number | undefined;
  /** The same line from the window's top edge, for the inspector beside the stage. */
  readonly inspectorInset?: number | undefined;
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
              ? t("Exit conversation only")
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
 * cut across. It has the page's own tone, like the bar above it.
 */
export function UnderBarFade(props: { readonly top: 0 | "100%" }) {
  const { topTone } = useTheme();
  return (
    <LinearGradient
      colors={[topTone, withAlpha(topTone, 0)]}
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
 * Since last visit, at the start of its content.
 */
export function StageHeaderBar(props: {
  readonly controls: StageBarControls;
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly titleTone?: string | undefined;
  readonly onTitlePress?: (() => void) | undefined;
  readonly subtitleMarks?: ReadonlyArray<TextMark> | undefined;
  readonly actions?: ReadonlyArray<ScreenHeaderAction> | undefined;
  readonly floating?: boolean | undefined;
  /**
   * While reading earlier turns the bar folds to its title's one line.
   */
  readonly reading?: boolean;
  /** The next thread that waits, at the end of the title's row. */
  readonly next?: ReactNode;
  /** Since last visit, at the bar's foot whether or not the bar is folded. */
  readonly catchUp?: ReactNode;
}) {
  const { backgroundActive, colors, topTone } = useTheme();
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
  useCoversStageTop(floating && focused);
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
        // A floating bar hides the lines that run under it, in the tone the
        // background has there. The others stand above their page, and the
        // stage's background shows through them.
        solid: {
          backgroundColor: floating || !backgroundActive ? topTone : "transparent",
        },
        titles: { flex: 1, minWidth: 0, minHeight: 48, justifyContent: "center", gap: 1 },
        // The phone bar's title and second line, so one thread reads the same in both.
        title: { ...typography.pageTitle, color: colors.textStrong },
        subtitle: { ...typography.meta, color: colors.textSecondary },
      }),
    [backgroundActive, colors, floating, reading, topInset, topTone],
  );
  return (
    <View pointerEvents="box-none" style={[barStyles.solid, floating ? barStyles.floating : null]}>
      {floating ? <UnderBarFade top="100%" /> : null}
      <View pointerEvents="box-none" style={barStyles.bar}>
        <StageSidebarToggle controls={props.controls} />
        <Pressable
          disabled={!props.onTitlePress}
          accessible={!!props.onTitlePress}
          accessibilityRole={props.onTitlePress ? "button" : undefined}
          accessibilityLabel={
            props.onTitlePress
              ? [props.title, props.subtitle].filter(Boolean).join(", ")
              : undefined
          }
          accessibilityHint={props.onTitlePress ? t("Show full title and destination") : undefined}
          onPress={props.onTitlePress}
          style={barStyles.titles}
          testID={props.onTitlePress ? "mobile-title-details" : undefined}
        >
          <Text
            accessibilityRole="header"
            maxFontSizeMultiplier={BAR_TEXT_SCALE}
            numberOfLines={1}
            style={[
              barStyles.title,
              props.titleTone === undefined ? null : { color: props.titleTone },
            ]}
          >
            {props.title}
          </Text>
          {!reading && props.subtitle !== undefined && props.subtitle.length > 0 ? (
            <Text
              maxFontSizeMultiplier={BAR_TEXT_SCALE}
              numberOfLines={1}
              style={barStyles.subtitle}
            >
              {markedText(props.subtitle, props.subtitleMarks)}
            </Text>
          ) : null}
        </Pressable>
        {props.next}
      </View>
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
