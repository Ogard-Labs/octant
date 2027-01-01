import { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { PUBLIC_OCTANT_CONNECT } from "@octant/domain/public-octant-connect";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { Icon } from "../ui/Icon";
import type { MobileIconName } from "../ui/IconButton";
import { Text } from "../ui/Text";

/**
 * The two ways to bring a computer to this phone. The first screen and a Home
 * with no computer offer the same two, in the same words, so going back never
 * shows another choice.
 */
export function StartChoices(props: {
  /** Absent where this phone cannot sign in, such as a sample workspace. */
  readonly onConnect: (() => void) | undefined;
  readonly onPair: () => void;
  readonly testIDs: { readonly connect: string; readonly pair: string };
}) {
  return (
    <View style={{ gap: space.sm }}>
      {props.onConnect === undefined ? null : (
        <Choice
          body={
            PUBLIC_OCTANT_CONNECT === undefined
              ? MOBILE_COPY.startConnectBody
              : MOBILE_COPY.startConnectHereBody
          }
          icon="cloud-outline"
          onPress={props.onConnect}
          testID={props.testIDs.connect}
          title={MOBILE_COPY.connectSignIn}
        />
      )}
      <Choice
        icon="qr-code-outline"
        onPress={props.onPair}
        testID={props.testIDs.pair}
        title={MOBILE_COPY.startPair}
      />
    </View>
  );
}

function Choice(props: {
  readonly title: string;
  readonly body?: string;
  readonly icon: MobileIconName;
  readonly onPress: () => void;
  readonly testID: string;
}) {
  const { colors, surfaceStyle } = useTheme();
  const glass = surfaceStyle === "glass";
  const styles = useMemo(
    () =>
      StyleSheet.create({
        card: {
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          paddingVertical: 12,
          paddingHorizontal: space.md,
          borderRadius: radii.md,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.edge,
          backgroundColor: glass ? colors.glassFillRegular : colors.surfaceElevatedSolid,
        },
        pressed: { backgroundColor: colors.controlPressed },
        mark: { width: 32, alignItems: "center" },
        words: { flex: 1, gap: 2 },
        title: {
          ...typography.rowLabel,
          color: colors.textStrong,
          fontWeight: "600",
        },
        body: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          lineHeight: typography.detail.lineHeight,
        },
      }),
    [colors, glass],
  );
  return (
    <Pressable
      {...(props.body === undefined ? {} : { accessibilityHint: props.body })}
      accessibilityLabel={props.title}
      accessibilityRole="button"
      onPress={props.onPress}
      style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
      testID={props.testID}
    >
      <View style={styles.mark}>
        <Icon color={colors.textPrimary} name={props.icon} size={22} />
      </View>
      <View style={styles.words}>
        <Text style={styles.title}>{props.title}</Text>
        {props.body === undefined ? null : <Text style={styles.body}>{props.body}</Text>}
      </View>
      <Icon color={colors.textTertiary} name="chevron-forward" size={17} />
    </Pressable>
  );
}
