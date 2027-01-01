import { useMemo, useState } from "react";
import { Platform, Pressable, StyleSheet } from "react-native";
import { Text } from "./Text";
import { Icon } from "./Icon";
import type { MobileIconName } from "./symbols";
import { radii, space, typography, useTheme } from "../../design-system";
import { BottomSheet } from "./BottomSheet";
import { choicePillLabels } from "./choicePillLabels";
import { FILTER_WORD } from "./filterLine";
import { MIN_TAP_TARGET } from "./touchTarget";
import { ListRow, ListSection } from "./NativeChrome";

export interface ChoicePillAction {
  readonly label: string;
  readonly icon: MobileIconName;
  readonly onPress: () => void;
}

export interface ChoicePillProps<Id extends string> {
  readonly title: string;
  readonly options: ReadonlyArray<{
    readonly id: Id;
    readonly label: string;
    readonly detail?: string | undefined;
  }>;
  readonly selected: Id;
  readonly selectedLabel?: string | undefined;
  /** The choice that narrows nothing; any other lights the control. */
  readonly neutral?: Id | undefined;
  readonly onSelect: (id: Id) => void;
  /** Something else to do from the same menu, after the choices. */
  readonly action?: ChoicePillAction | undefined;
  /**
   * A form's own button; a word in a list's filter line; or a choice inside a
   * sentence, or under one.
   */
  readonly look?: "pill" | "filter" | "title" | "quiet" | "setting";
  readonly testID: string;
}

/** How tall a chip draws. Its press reaches the full target around it. */
export const PILL_HEIGHT = 34;
const PILL_SLOP = (MIN_TAP_TARGET - PILL_HEIGHT) / 2;

/** A control that names its choice; pressing it offers the others. */
export function ChoicePill<Id extends string>(props: ChoicePillProps<Id>) {
  const { colors, increasedContrast } = useTheme();
  const look = props.look ?? "pill";
  const [open, setOpen] = useState(false);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        pill: {
          minHeight: PILL_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          paddingHorizontal: 12,
          paddingVertical: 5,
          borderRadius: radii.sm,
          backgroundColor: colors.control,
          ...(increasedContrast
            ? { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.hairlineStrong }
            : null),
        },
        on: { backgroundColor: colors.selection },
        pressed: { backgroundColor: colors.controlPressed },
        label: { maxWidth: 180, color: colors.textSecondary, fontSize: typography.body.fontSize },
        bare: {
          minHeight: MIN_TAP_TARGET,
          backgroundColor: "transparent",
          borderWidth: 0,
          height: "auto",
          paddingHorizontal: 0,
        },
        setting: {
          minHeight: Platform.OS === "android" ? 48 : 44,
          paddingHorizontal: space.md,
          borderRadius: radii.sm,
        },
        settingName: {
          ...typography.rowLabel,
          color: colors.textPrimary,
          flexGrow: 1,
          flexShrink: 1,
        },
        title: {
          maxWidth: 300,
          color: colors.accent,
          fontSize: typography.large.fontSize,
          fontWeight: "600",
        },
        quiet: { fontSize: typography.detail.fontSize },
        filter: { minHeight: FILTER_WORD.height },
        filterLabel: { ...FILTER_WORD.text, maxWidth: FILTER_WORD.maxWidth },
        filterOn: { color: colors.accent },
        labelOn: { color: colors.textPrimary },
        sheet: { paddingBottom: space.lg },
      }),
    [colors, increasedContrast],
  );
  const { label, spoken } = choicePillLabels(props);
  const { action } = props;
  const on = props.neutral !== undefined && props.selected !== props.neutral;
  return (
    <>
      <Pressable
        accessibilityLabel={spoken}
        accessibilityRole="button"
        hitSlop={look === "pill" ? { top: PILL_SLOP, bottom: PILL_SLOP } : undefined}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.pill,
          look === "pill" ? null : styles.bare,
          look === "setting" ? styles.setting : null,
          look === "filter" ? styles.filter : null,
          on && look === "pill" ? styles.on : null,
          pressed ? (look === "filter" ? { opacity: 0.6 } : styles.pressed) : null,
        ]}
        testID={props.testID}
      >
        {look === "setting" ? <Text style={styles.settingName}>{props.title}</Text> : null}
        <Text
          numberOfLines={look === "setting" ? undefined : 1}
          style={[
            styles.label,
            look === "title"
              ? styles.title
              : look === "filter"
                ? styles.filterLabel
                : look === "quiet" || look === "setting"
                  ? styles.quiet
                  : null,
            look === "setting" ? { flexShrink: 1 } : null,
            on ? (look === "filter" ? styles.filterOn : styles.labelOn) : null,
          ]}
        >
          {label}
        </Text>
        <Icon
          color={look === "filter" && on ? colors.accent : colors.textTertiary}
          name="chevron-down"
          size={look === "filter" ? FILTER_WORD.chevron : 14}
        />
      </Pressable>
      <BottomSheet
        contentStyle={styles.sheet}
        onClose={() => setOpen(false)}
        size="fitted"
        testID={`${props.testID}-sheet`}
        title={props.title}
        visible={open}
      >
        <ListSection>
          {props.options.map((option, index) => (
            <ListRow
              accessory={option.id === props.selected ? "check" : "none"}
              key={option.id}
              label={option.label}
              detail={option.detail}
              last={action === undefined && index === props.options.length - 1}
              onPress={() => {
                setOpen(false);
                props.onSelect(option.id);
              }}
              testID={`${props.testID}-${option.id}`}
            />
          ))}
          {action === undefined ? null : (
            <ListRow
              icon={action.icon}
              label={action.label}
              labelTone={colors.accent}
              last
              onPress={() => {
                setOpen(false);
                action.onPress();
              }}
              testID={`${props.testID}-action`}
            />
          )}
        </ListSection>
      </BottomSheet>
    </>
  );
}
