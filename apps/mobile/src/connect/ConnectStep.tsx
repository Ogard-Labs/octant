import { useMemo, type ComponentProps, type ReactNode } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from "react-native";
import { radii, space, typography, useTheme } from "../../design-system";
import { Text, TextInput } from "../ui/Text";
import { t, tShared } from "../language/translate";

/** Where the service is, who the person is, the code, and being accepted. */
export const CONNECT_STEPS = 4;

/**
 * One question of the way in: how far along it is, what is asked, and under it
 * the field, the button and any quieter way out. Each step stands alone on the
 * page, so what it asks and its button stay above the keyboard.
 */
export function ConnectStep(props: {
  readonly step: number;
  readonly title: string;
  readonly body: string;
  /** Something the person should know before they answer, such as why they are here again. */
  readonly note?: string | undefined;
  readonly children?: ReactNode;
  readonly testID?: string;
}) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        page: {
          alignSelf: "center",
          gap: space.md,
          maxWidth: 460 + space.md * 2,
          paddingBottom: space.lg,
          paddingHorizontal: space.md,
          paddingTop: space.xs,
          width: "100%",
        },
        bar: { flexDirection: "row", gap: 6 },
        part: { borderRadius: radii.pill, flex: 1, height: 4 },
        words: { gap: 6 },
        title: {
          color: colors.textStrong,
          fontSize: typography.heading.fontSize,
          fontWeight: "600",
          letterSpacing: -0.3,
        },
        body: {
          color: colors.textSecondary,
          fontSize: typography.body.fontSize,
          lineHeight: 22,
        },
        note: { color: colors.textStrong, fontSize: typography.detail.fontSize, lineHeight: 19 },
      }),
    [colors],
  );
  return (
    <View style={styles.page} testID={props.testID}>
      <View
        accessibilityLabel={t`Step ${String(props.step)} of ${String(CONNECT_STEPS)}`}
        accessible
        style={styles.bar}
      >
        {Array.from({ length: CONNECT_STEPS }, (_, index) => (
          <View
            key={index}
            style={[
              styles.part,
              { backgroundColor: index < props.step ? colors.accent : colors.controlPressed },
            ]}
          />
        ))}
      </View>
      {props.note === undefined ? null : <Text style={styles.note}>{tShared(props.note)}</Text>}
      <View style={styles.words}>
        <Text accessibilityRole="header" style={styles.title}>
          {props.title}
        </Text>
        <Text style={styles.body}>{props.body}</Text>
      </View>
      {props.children}
    </View>
  );
}

/** The step's one field and its button. Return on the keyboard does what the button does. */
export function StepField(props: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly action: string;
  readonly onSubmit: () => void;
  readonly problem: string | undefined;
  readonly busy: boolean;
  readonly testID: string;
  /** A code is typed large and spaced, as it is read. */
  readonly code?: boolean;
  readonly input: Partial<ComponentProps<typeof TextInput>>;
}) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        field: {
          backgroundColor: colors.surfaceElevatedSolid,
          borderColor: props.problem === undefined ? colors.hairlineStrong : colors.danger,
          borderRadius: radii.md,
          borderWidth: 1,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          minHeight: 52,
          paddingHorizontal: space.md,
          paddingVertical: 12,
        },
        code: {
          fontSize: typography.heading.fontSize,
          fontVariant: ["tabular-nums"],
          fontWeight: "600",
          letterSpacing: 1,
          textAlign: "center",
        },
        problem: {
          color: colors.danger,
          fontSize: typography.detail.fontSize,
          lineHeight: 19,
        },
      }),
    [colors, props.problem],
  );
  const ready = !props.busy && props.value.trim() !== "";
  return (
    <>
      <TextInput
        accessibilityLabel={props.label}
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={props.onChange}
        onSubmitEditing={() => {
          if (ready) props.onSubmit();
        }}
        placeholderTextColor={colors.textTertiary}
        spellCheck={false}
        style={[styles.field, props.code === true ? styles.code : null]}
        submitBehavior="submit"
        testID={props.testID}
        value={props.value}
        {...props.input}
      />
      {props.problem === undefined ? null : (
        <Text
          accessibilityLiveRegion="polite"
          style={styles.problem}
          testID="mobile-connect-problem"
        >
          {tShared(props.problem)}
        </Text>
      )}
      <StepButton
        busy={props.busy}
        disabled={!ready}
        label={props.action}
        onPress={props.onSubmit}
        testID={`${props.testID}-submit`}
      />
    </>
  );
}

export function StepButton(props: {
  readonly label: string;
  readonly onPress: () => void;
  readonly testID: string;
  readonly busy?: boolean;
  readonly disabled?: boolean;
  /** The step's other full answer, beside the one most people give. */
  readonly secondary?: boolean;
}) {
  const { colors } = useTheme();
  const { busy = false, disabled = busy, secondary = false } = props;
  const ink = secondary ? colors.textStrong : colors.sendLabel;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        button: {
          alignItems: "center",
          backgroundColor: secondary ? colors.control : colors.send,
          borderRadius: radii.md,
          justifyContent: "center",
          minHeight: 50,
          paddingHorizontal: space.md,
          paddingVertical: 13,
        },
        label: {
          color: ink,
          fontSize: typography.body.fontSize,
          fontWeight: "600",
          textAlign: "center",
        },
      }),
    [colors, ink, secondary],
  );
  return (
    <Pressable
      accessibilityLabel={props.label}
      accessibilityRole="button"
      accessibilityState={{ busy, disabled }}
      disabled={disabled}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.button,
        disabled && !busy ? { opacity: 0.4 } : pressed ? { opacity: 0.8 } : null,
      ]}
      testID={props.testID}
    >
      {busy ? <ActivityIndicator color={ink} /> : <Text style={styles.label}>{props.label}</Text>}
    </Pressable>
  );
}

/** The quieter ways out of a step, one under the other. */
export function StepLinks(props: {
  readonly links: ReadonlyArray<{
    readonly label: string;
    readonly onPress: () => void;
    readonly testID: string;
    readonly danger?: boolean;
  }>;
  readonly disabled?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View>
      {props.links.map((link) => (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: props.disabled === true }}
          disabled={props.disabled === true}
          key={link.testID}
          onPress={link.onPress}
          style={({ pressed }) => [
            {
              alignItems: "center",
              justifyContent: "center",
              minHeight: Platform.OS === "android" ? 48 : 44,
            },
            pressed || props.disabled === true ? { opacity: 0.5 } : null,
          ]}
          testID={link.testID}
        >
          <Text
            style={{
              color: link.danger === true ? colors.danger : colors.accent,
              fontSize: typography.body.fontSize,
              fontWeight: "500",
              textAlign: "center",
            }}
          >
            {link.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
