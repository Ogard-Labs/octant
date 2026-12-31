import { useMemo, type ComponentProps, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { radii, space, typography, useTheme } from "../../design-system";
import { STAGE_COLUMN_WIDTH } from "../navigation/columns";
import type { AutomationOutcome } from "./useAutomationChange";
import { Icon } from "../ui/Icon";
import { Text, TextInput } from "../ui/Text";
import { tShared } from "../language/translate";

/** A named fact in a group, its words whole however long they are. */
export function Fact(props: {
  readonly label: string;
  readonly value: string;
  readonly last?: boolean;
  readonly testID?: string;
}) {
  const { colors } = useTheme();
  return (
    <View
      accessibilityLabel={`${props.label}, ${props.value}`}
      accessible
      style={[
        fieldStyles.fact,
        props.last === true
          ? null
          : { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.edge },
      ]}
      testID={props.testID}
    >
      <Text style={[typography.caption, { color: colors.textSecondary }]}>{props.label}</Text>
      <Text selectable style={[typography.body, { color: colors.textPrimary }]}>
        {props.value}
      </Text>
    </View>
  );
}

/** A note under a field, or under the group it belongs to. */
export function FieldNote(props: { readonly children: ReactNode; readonly tone?: string }) {
  const { colors } = useTheme();
  return (
    <Text style={[fieldStyles.note, { color: props.tone ?? colors.textSecondary }]}>
      {props.children}
    </Text>
  );
}

/** A labelled text field in a group, with what it means below it. */
export function TextField(
  props: Omit<ComponentProps<typeof TextInput>, "style"> & {
    readonly label: string;
    readonly note?: string | undefined;
    readonly last?: boolean;
  },
) {
  const { colors } = useTheme();
  const { label, last, note, ...input } = props;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        input: {
          minHeight: 44,
          marginTop: space.xs,
          paddingHorizontal: space.sm,
          paddingVertical: 10,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.edge,
          backgroundColor: colors.instrumentWell,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
        },
        tall: { minHeight: 112, textAlignVertical: "top" },
      }),
    [colors],
  );
  return (
    <View
      style={[
        fieldStyles.fact,
        last === true
          ? null
          : { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.edge },
      ]}
    >
      <Text style={[typography.caption, { color: colors.textSecondary }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.textTertiary}
        {...input}
        {...(note === undefined ? {} : { accessibilityHint: note })}
        style={[styles.input, input.multiline === true ? styles.tall : null]}
      />
      {note === undefined ? null : (
        <Text style={[typography.meta, { color: colors.textSecondary, marginTop: 6 }]}>
          {tShared(note)}
        </Text>
      )}
    </View>
  );
}

/** What the last change came to, over what it changed. */
export function OutcomeNote(props: { readonly outcome: AutomationOutcome | undefined }) {
  const { colors } = useTheme();
  if (props.outcome === undefined) return null;
  const done = props.outcome.tone === "done";
  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      style={fieldStyles.outcome}
      testID="mobile-automation-outcome"
    >
      <Icon
        color={done ? colors.success : colors.danger}
        name={done ? "checkmark-circle-outline" : "alert-circle-outline"}
        size={18}
      />
      <Text style={[typography.detail, fieldStyles.outcomeText, { color: colors.textPrimary }]}>
        {props.outcome.text}
      </Text>
    </View>
  );
}

const fieldStyles = StyleSheet.create({
  fact: { marginLeft: space.md, paddingRight: space.md, paddingVertical: 10, gap: 2 },
  note: {
    ...typography.meta,
    width: "100%",
    maxWidth: STAGE_COLUMN_WIDTH,
    alignSelf: "center",
    paddingHorizontal: space.md * 2,
    marginTop: -space.md,
    marginBottom: space.lg,
  },
  outcome: {
    width: "100%",
    maxWidth: STAGE_COLUMN_WIDTH,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    paddingHorizontal: space.md,
    marginBottom: space.md,
  },
  outcomeText: { flex: 1 },
});
