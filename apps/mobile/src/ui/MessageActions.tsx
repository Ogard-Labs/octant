import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { Text } from "./Text";
import type { MobileIconName } from "./symbols";
import { Icon } from "./Icon";
import { messageTime } from "./turnTime";
import { typography, useTheme } from "../../design-system";

export interface MessageActionItem {
  readonly id: string;
  readonly label: string;
  readonly icon: MobileIconName;
  readonly onPress: () => void | Promise<void>;
}

/** The smallest target a finger can hit without aiming. */
const TARGET = 44;

/**
 * The row of action glyphs under a message, with its time. Only the newest
 * reply and a message the person long-pressed show it; every action also
 * stays in the message's long-press menu and in its screen-reader actions.
 */
export function MessageActions(props: {
  readonly actions: ReadonlyArray<MessageActionItem>;
  /** When the message was sent or the reply finished. */
  readonly at?: string | undefined;
  /** A person's message is at the trailing edge, with its time first. */
  readonly trailing?: boolean;
  readonly testID?: string;
}) {
  const { colors } = useTheme();
  // The glyphs stand for words, so they follow the text size as words would.
  const { fontScale } = useWindowDimensions();
  const iconSize = Math.round(16 * Math.min(Math.max(fontScale, 1), 2));
  const [activeId, setActiveId] = useState<string | undefined>();
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mountedRef = useRef(true);
  useEffect(
    () => () => {
      mountedRef.current = false;
      if (resetTimerRef.current !== undefined) clearTimeout(resetTimerRef.current);
    },
    [],
  );
  const styles = useMemo(
    () =>
      StyleSheet.create({
        // The outer targets reach past the row's ends so the glyphs line up
        // with the message's edge while each target keeps its full size.
        row: {
          flexDirection: "row",
          alignItems: "center",
          marginHorizontal: -(TARGET - iconSize) / 2,
          marginTop: -4,
        },
        // Plain glyphs in the muted ink, each with its name spoken, on a whole
        // 44pt target: a slop around an 18pt glyph was easy to miss.
        chip: {
          minWidth: TARGET,
          minHeight: TARGET,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 4,
        },
        label: {
          color: colors.textTertiary,
          fontSize: typography.meta.fontSize,
          fontWeight: "500",
        },
        time: {
          color: colors.textTertiary,
          fontSize: typography.meta.fontSize,
          fontVariant: ["tabular-nums"],
          paddingHorizontal: (TARGET - iconSize) / 2,
        },
        labelActive: {
          color: colors.accent,
        },
      }),
    [colors, iconSize],
  );

  const time = props.at === undefined ? "" : messageTime(props.at, new Date());
  if (props.actions.length === 0 && time === "") return null;
  const clock =
    time === "" ? null : (
      <Text key="time" style={styles.time}>
        {time}
      </Text>
    );

  return (
    <View style={styles.row} testID={props.testID ?? "mobile-message-actions"}>
      {props.trailing === true ? clock : null}
      {props.actions.map((action) => {
        const active = activeId === action.id;
        return (
          <Pressable
            accessibilityLabel={action.label}
            accessibilityRole="button"
            key={action.id}
            onPress={() => {
              void (async () => {
                try {
                  await action.onPress();
                } catch {
                  return;
                }
                if (!mountedRef.current) return;
                setActiveId(action.id);
                if (resetTimerRef.current !== undefined) clearTimeout(resetTimerRef.current);
                resetTimerRef.current = setTimeout(() => {
                  resetTimerRef.current = undefined;
                  if (mountedRef.current) setActiveId(undefined);
                }, 1200);
              })();
            }}
            style={({ pressed }) => [styles.chip, pressed ? { opacity: 0.5 } : null]}
            testID={`mobile-message-action-${action.id}`}
          >
            <Icon
              color={active ? colors.accent : colors.textTertiary}
              name={active && action.id === "copy" ? "checkmark" : action.icon}
              size={iconSize}
            />
            {active && action.id === "copy" ? (
              <Text style={[styles.label, styles.labelActive]}>Copied</Text>
            ) : null}
          </Pressable>
        );
      })}
      {props.trailing === true ? null : clock}
    </View>
  );
}
