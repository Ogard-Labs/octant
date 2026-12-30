import { useMemo, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Text";
import { markedText, type TextMark } from "./markedText";
import { Icon } from "./Icon";
import { radii, space, typography, useTheme } from "../../design-system";
import { STAGE_COLUMN_WIDTH } from "../navigation/columns";
import type { MobileIconName } from "./IconButton";
import { SIDEBAR_ROW } from "./sidebarRow";
import { useTextScale } from "./textSizes";
import { t, tShared } from "../language/translate";

/*
 * The phone's native chrome: the bars, titles, and grouped lists a person
 * already knows from the system's own apps. Screens compose these rather than
 * drawing page-like headings and free-floating text, which read as a web page
 * inside an app frame.
 */

/** A plain-glyph toolbar button in the accent, as system toolbars draw them. */
export function ToolbarButton(props: {
  readonly icon: MobileIconName;
  readonly accessibilityLabel: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
  readonly testID?: string;
}) {
  const { colors } = useTheme();
  const android = Platform.OS === "android";
  return (
    <Pressable
      accessibilityLabel={props.accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled === true }}
      {...(android
        ? { android_ripple: { color: colors.controlPressed, borderless: true, radius: 22 } }
        : {})}
      disabled={props.disabled === true}
      hitSlop={10}
      onPress={props.onPress}
      style={({ pressed }) => [
        android ? styles.toolbarButtonAndroid : styles.toolbarButton,
        pressed || props.disabled === true ? { opacity: 0.45 } : null,
      ]}
      testID={props.testID}
    >
      <Icon color={android ? colors.textPrimary : colors.accent} name={props.icon} size={23} />
    </Pressable>
  );
}

export interface ListSectionProps {
  readonly title?: string | undefined;
  readonly titleMarks?: ReadonlyArray<TextMark> | undefined;
  /** A trailing action on the header row, such as "See all". */
  readonly action?:
    | {
        readonly label: string;
        readonly onPress: () => void;
        readonly testID?: string;
      }
    | undefined;
  readonly footer?: string | undefined;
  readonly children: ReactNode;
  readonly testID?: string;
}

/** An inset grouped section: a quiet header over one rounded group of rows. */
export function ListSection(props: ListSectionProps) {
  const { backgroundActive: overPicture, colors, surfaceStyle } = useTheme();
  const glass = surfaceStyle === "glass";
  const styles = useMemo(
    () =>
      StyleSheet.create({
        section: {
          marginBottom: space.lg,
          width: "100%",
          maxWidth: STAGE_COLUMN_WIDTH,
          alignSelf: "center",
        },
        header: {
          flexDirection: "row",
          alignItems: "flex-end",
          justifyContent: "space-between",
          paddingHorizontal: space.md,
          marginBottom: 6,
        },
        title: {
          color: colors.textSecondary,
          fontSize: typography.section.fontSize,
          fontWeight: typography.section.fontWeight,
          letterSpacing: typography.section.letterSpacing,
          textTransform: typography.section.textTransform,
        },
        action: { color: colors.accent, fontSize: typography.detail.fontSize, fontWeight: "500" },
        group: {
          marginHorizontal: space.md,
          borderRadius: radii.md,
          overflow: "hidden",
          // On glass a grouped list lets the ground through like any panel.
          backgroundColor: glass ? colors.glassFillRegular : colors.surfaceElevatedSolid,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: glass ? colors.glassStroke : colors.hairline,
        },
        footer: {
          // Over a picture step up one tone so section notes remain crisp and effortless to read.
          color: overPicture ? colors.textSecondary : colors.textTertiary,
          fontSize: typography.meta.fontSize,
          lineHeight: 16,
          paddingHorizontal: space.md + space.md,
          marginTop: 6,
        },
      }),
    [colors, glass, overPicture],
  );
  return (
    <View style={styles.section} testID={props.testID}>
      {props.title === undefined && props.action === undefined ? null : (
        <View style={styles.header}>
          <Text
            {...(props.title === undefined ? {} : { accessibilityRole: "header" as const })}
            style={styles.title}
          >
            {markedText(props.title ?? "", props.titleMarks)}
          </Text>
          {props.action === undefined ? null : (
            <Pressable
              accessibilityRole="button"
              hitSlop={12}
              onPress={props.action.onPress}
              testID={props.action.testID}
            >
              <Text style={styles.action}>{props.action.label}</Text>
            </Pressable>
          )}
        </View>
      )}
      <View style={styles.group}>{props.children}</View>
      {props.footer === undefined ? null : <Text style={styles.footer}>{props.footer}</Text>}
    </View>
  );
}

export interface ListRowProps {
  readonly label: string;
  readonly detail?: string | undefined;
  readonly detailTone?: string | undefined;
  readonly detailMarks?: ReadonlyArray<TextMark> | undefined;
  /** How far the detail may wrap at ordinary text sizes; one line unless told. */
  readonly detailLines?: number | undefined;
  readonly icon?: MobileIconName;
  /** Reserve room for a thumbnail without moving the label when it loads. */
  readonly iconWidth?: number | undefined;
  /** Colour of a bare status glyph, without changing its size or adding a badge. */
  readonly iconColor?: string | undefined;
  /** The icon's badge hue; without one the glyph sits bare in the secondary ink. */
  readonly iconTone?: string | undefined;
  /** Trailing text, such as a status or a count. */
  readonly value?: string | undefined;
  readonly valueTone?: string | undefined;
  readonly valueMarks?: ReadonlyArray<TextMark> | undefined;
  readonly accessory?: "chevron" | "check" | "none";
  readonly expanded?: boolean;
  readonly ellipsizeMode?: "middle" | "tail";
  readonly labelTone?: string | undefined;
  readonly last?: boolean;
  /** Among the thread rows of the workbench's sidebar, on their edges. */
  readonly inset?: boolean | undefined;
  readonly disabled?: boolean;
  readonly onPress?: (() => void) | undefined;
  /** A long press opens the row's actions, as a desktop row's context menu does. */
  readonly onLongPress?: (() => void) | undefined;
  /** What a screen reader calls the long press; thread rows open their actions with it. */
  readonly longPressLabel?: string | undefined;
  readonly testID?: string | undefined;
  readonly accessibilityLabel?: string | undefined;
}

/**
 * From this text size a row's words wrap rather than cut: at the accessibility
 * sizes one line held "Sample worksp…" and "Stale · Read-only…".
 */
const LIST_ROW_WRAPS = 1.35;

/** One row of a grouped list; its separator starts where its text does. */
export function ListRow(props: ListRowProps) {
  const { colors } = useTheme();
  const lines = useTextScale() >= LIST_ROW_WRAPS ? 3 : 1;
  const hasBadge = props.icon !== undefined && props.iconTone !== undefined;
  const inset = props.inset === true;
  const android = Platform.OS === "android";
  const rowMinHeight = props.detail === undefined ? (android ? 48 : 44) : android ? 56 : 52;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: {
          minHeight: rowMinHeight,
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: inset ? SIDEBAR_ROW.edge : space.md,
        },
        disabled: { opacity: 0.45 },
        pressed: { backgroundColor: colors.controlHover },
        badge: {
          width: 30,
          height: 30,
          borderRadius: radii.sm,
          alignItems: "center",
          justifyContent: "center",
          marginRight: 12,
        },
        bareIcon: {
          width: inset ? SIDEBAR_ROW.mark : 26,
          marginRight: inset ? SIDEBAR_ROW.gap : 12,
          alignItems: "center",
        },
        main: {
          flex: 1,
          minHeight: rowMinHeight,
          flexDirection: "row",
          alignItems: "center",
          paddingRight: inset ? SIDEBAR_ROW.edge : space.md,
          gap: space.sm,
        },
        separator: {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        },
        text: { flex: 1, paddingVertical: 6, gap: 1 },
        label: {
          color: colors.textPrimary,
          fontSize: typography.rowLabel.fontSize,
          lineHeight: typography.rowLabel.lineHeight,
          fontWeight: typography.rowLabel.fontWeight,
        },
        detail: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          lineHeight: typography.detail.lineHeight,
        },
        value: {
          color: colors.textTertiary,
          fontSize: typography.detail.fontSize,
          lineHeight: typography.detail.lineHeight,
          fontVariant: ["tabular-nums"],
        },
      }),
    [colors, inset, rowMinHeight],
  );

  const body = (
    <>
      {props.icon === undefined ? null : hasBadge ? (
        <View style={[styles.badge, { backgroundColor: props.iconTone }]}>
          <Icon color={colors.statusForeground} name={props.icon} size={17} />
        </View>
      ) : (
        <View
          style={[styles.bareIcon, props.iconWidth !== undefined && { width: props.iconWidth }]}
        >
          <Icon color={props.iconColor ?? colors.textSecondary} name={props.icon} size={20} />
        </View>
      )}
      <View style={[styles.main, props.last === true ? null : styles.separator]}>
        <View style={styles.text}>
          <Text
            numberOfLines={lines}
            ellipsizeMode={props.ellipsizeMode}
            style={[
              styles.label,
              props.labelTone === undefined ? null : { color: props.labelTone },
            ]}
          >
            {props.label}
          </Text>
          {props.detail === undefined ? null : (
            <Text
              numberOfLines={Math.max(lines, props.detailLines ?? 1)}
              style={[
                styles.detail,
                props.detailTone === undefined ? null : { color: props.detailTone },
              ]}
            >
              {markedText(tShared(props.detail), props.detailMarks)}
            </Text>
          )}
        </View>
        {props.value === undefined ? null : (
          <Text
            style={[
              styles.value,
              props.valueTone === undefined ? null : { color: props.valueTone },
            ]}
          >
            {markedText(props.value, props.valueMarks)}
          </Text>
        )}
        {props.accessory === "check" ? (
          <Icon color={colors.accent} name="checkmark" size={20} />
        ) : props.accessory === "none" || props.onPress === undefined ? null : (
          <Icon
            color={colors.textTertiary}
            name={
              props.expanded === undefined
                ? "chevron-forward"
                : props.expanded
                  ? "chevron-up"
                  : "chevron-down"
            }
            size={17}
          />
        )}
      </View>
    </>
  );

  const accessibilityState = {
    ...(props.expanded === undefined ? {} : { expanded: props.expanded }),
    ...(props.disabled === true ? { disabled: true } : {}),
    ...(props.accessory === "check" ? { checked: true } : {}),
  };

  if (props.onPress === undefined || props.disabled === true) {
    return (
      <View
        accessibilityLabel={props.accessibilityLabel}
        accessibilityState={accessibilityState}
        style={[styles.row, props.disabled === true ? styles.disabled : null]}
        testID={props.testID}
      >
        {body}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityLabel={props.accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={accessibilityState}
      {...(android ? { android_ripple: { color: colors.controlPressed } } : {})}
      {...(props.onLongPress === undefined
        ? {}
        : {
            onLongPress: props.onLongPress,
            accessibilityActions: [
              { name: "longpress", label: props.longPressLabel ?? t("Thread actions") },
            ],
            onAccessibilityAction: (event: { nativeEvent: { actionName: string } }) => {
              if (event.nativeEvent.actionName === "longpress") props.onLongPress?.();
            },
          })}
      onPress={props.onPress}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
      testID={props.testID}
    >
      {body}
    </Pressable>
  );
}

/** A sentence inside a group, for a state that needs more than a row's label. */
export function ListNote(props: {
  readonly text: string;
  readonly tone?: string | undefined;
  /**
   * A mark ahead of the words, in the strong ink: a caution that asks nothing
   * of the person is neutral, and its glyph, not amber, sets it apart.
   */
  readonly icon?: MobileIconName;
  readonly last?: boolean;
  readonly testID?: string;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        noteStyles.note,
        props.icon === undefined ? null : noteStyles.marked,
        props.last === true
          ? null
          : { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
      ]}
      testID={props.testID}
    >
      {props.icon === undefined ? null : (
        <Icon color={colors.textStrong} name={props.icon} size={16} style={noteStyles.mark} />
      )}
      <Text
        style={[
          noteStyles.text,
          props.icon === undefined ? null : noteStyles.markedText,
          { color: props.tone ?? colors.textPrimary },
        ]}
      >
        {tShared(props.text)}
      </Text>
    </View>
  );
}

const noteStyles = StyleSheet.create({
  note: { marginLeft: space.md, paddingRight: space.md, paddingVertical: 12 },
  marked: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
  // The mark sits on the first line's centre: 20pt of line, a 16pt glyph.
  mark: { marginTop: 2 },
  markedText: { flex: 1 },
  text: { fontSize: typography.detail.fontSize, lineHeight: 20 },
});

const styles = StyleSheet.create({
  toolbarButton: {
    minWidth: 32,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  toolbarButtonAndroid: {
    minWidth: 48,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
  },
});
