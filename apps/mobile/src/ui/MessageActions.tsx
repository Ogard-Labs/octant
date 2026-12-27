import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Text";
import type { MobileIconName } from "./symbols";
import { Icon } from "./Icon";
import { messageTime } from "./turnTime";
import { transcriptTarget } from "./transcriptLayout";
import { space, typography, useTheme } from "../../design-system";
import { useTextScale } from "./textSizes";
import { t } from "../language/translate";

export interface MessageActionItem {
  readonly id: string;
  readonly label: string;
  readonly icon: MobileIconName;
  readonly onPress: () => void | Promise<void>;
}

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
  const fontScale = useTextScale();
  const iconSize = Math.round(16 * Math.min(Math.max(fontScale, 1), 2));
  // The room a target keeps on either side of its glyph.
  const inset = (transcriptTarget - iconSize) / 2;
  // Under a reply the first glyph starts where its prose does. The target keeps
  // its size and reaches into the page's margin.
  const leading = props.trailing !== true && props.actions.length > 0;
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
        row: {
          alignSelf: "stretch",
          flexDirection: "row",
          alignItems: "center",
          justifyContent: props.trailing ? "flex-end" : "flex-start",
          flexWrap: "wrap",
          marginStart: leading ? -inset : 0,
        },
        chip: {
          minWidth: transcriptTarget,
          minHeight: transcriptTarget,
          maxWidth: "100%",
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: inset,
          gap: space.xs,
        },
        label: {
          flexShrink: 1,
          color: colors.accent,
          fontSize: typography.meta.fontSize,
          fontWeight: "500",
        },
        time: {
          maxWidth: "100%",
          color: colors.textTertiary,
          fontSize: typography.meta.fontSize,
          fontVariant: ["tabular-nums"],
          paddingHorizontal: space.xs,
        },
      }),
    [colors, inset, leading, props.trailing],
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
              <Text style={styles.label}>{t("Copied")}</Text>
            ) : null}
          </Pressable>
        );
      })}
      {props.trailing === true ? null : clock}
    </View>
  );
}
