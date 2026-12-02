import { useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Text";
import { Icon } from "./Icon";
import { space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";

export interface ReasoningPartProps {
  readonly text: string;
  /** Default collapsed. */
  readonly defaultExpanded?: boolean;
  /**
   * The first line beside the title while the panel is shut (Reply detail
   * Medium). Hidden from assistive technology: the button's name stays the
   * title, and the same words are read from the body once it opens.
   */
  readonly preview?: string;
  readonly testID?: string;
}

function useThinkingStyles() {
  const { colors } = useTheme();
  return useMemo(
    () => ({
      colors,
      styles: StyleSheet.create({
        header: {
          minHeight: 32,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
        },
        markColumn: { width: 20, alignItems: "center" },
        title: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
        },
        preview: {
          flexShrink: 1,
          color: colors.textTertiary,
          fontSize: typography.caption.fontSize,
        },
        // Open thinking hangs off a hairline under its row, quieter than the reply.
        body: {
          marginLeft: 9,
          paddingLeft: space.md,
          paddingVertical: space.xs,
          borderLeftWidth: 2,
          borderLeftColor: colors.hairline,
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          lineHeight: 20,
        },
        wrap: { marginBottom: space.xs },
      }),
    }),
    [colors],
  );
}

/**
 * A turn's thinking where only its length was kept ("Thought for 12s"), or
 * while it runs: the same row as the open-able panel, opening nothing, so
 * Chat, Work and Code name thinking one way.
 */
export function ThinkingLine(props: { readonly label: string; readonly testID?: string }) {
  const { colors, styles } = useThinkingStyles();
  return (
    <View style={styles.header} testID={props.testID ?? "mobile-thinking-line"}>
      {/* The same 20pt column as the tool rail's marks, so the two rows start their text together. */}
      <View style={styles.markColumn}>
        <Icon color={colors.textTertiary} name="bulb-outline" size={15} />
      </View>
      <Text style={styles.title}>{props.label}</Text>
    </View>
  );
}

/** A reply's thinking, shut behind its row until opened. */
export function ReasoningPart(props: ReasoningPartProps) {
  const { colors, styles } = useThinkingStyles();
  const [expanded, setExpanded] = useState(props.defaultExpanded === true);
  const preview = expanded ? "" : (props.preview ?? "");

  return (
    <View style={styles.wrap} testID={props.testID ?? "mobile-reasoning-part"}>
      <View>
        <Pressable
          accessibilityLabel={MOBILE_COPY.thinking}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          hitSlop={6}
          onPress={() => setExpanded((value) => !value)}
          style={styles.header}
          testID="mobile-reasoning-toggle"
        >
          <View style={styles.markColumn}>
            <Icon color={colors.textTertiary} name="bulb-outline" size={15} />
          </View>
          <Text style={styles.title}>{MOBILE_COPY.thinking}</Text>
          {preview === "" ? null : (
            <Text
              aria-hidden
              numberOfLines={1}
              style={styles.preview}
              testID="mobile-reasoning-preview"
            >
              {preview}
            </Text>
          )}
          <Icon
            color={colors.textTertiary}
            name={expanded ? "chevron-down" : "chevron-forward"}
            size={14}
          />
        </Pressable>
        {expanded ? (
          <Text style={styles.body} testID="mobile-reasoning-body">
            {props.text}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
