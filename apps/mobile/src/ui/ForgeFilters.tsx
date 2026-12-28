import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { space, useTheme } from "../../design-system";
import { t } from "../language/translate";
import { FILTER_WORD } from "./filterLine";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";
import { SIDEBAR_ROW } from "./sidebarRow";
import { Text } from "./Text";

/** Keep the state and one way into every filter in reach on a narrow sidebar. */
export function ForgeFilters(props: {
  readonly prefix: "mobile-prs" | "mobile-issues";
  readonly embedded: boolean;
  readonly summary: string;
  readonly count: number;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onReset: (() => void) | undefined;
  readonly leading: ReactNode;
  readonly trailing?: ReactNode;
  readonly children: ReactNode;
}) {
  const { colors } = useTheme();
  const { prefix, summary, open, count } = props;
  const label = count === 0 ? t("Filters") : t`Filters · ${count}`;
  const paddingHorizontal = props.embedded ? SIDEBAR_ROW.edge - space.sm : space.sm;
  return (
    <>
      <View style={[styles.row, { paddingHorizontal }]}>
        {props.leading}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}, ${summary}`}
          accessibilityState={{ expanded: open }}
          onPress={props.onToggle}
          style={styles.filters}
          testID={`${prefix}-filters`}
        >
          <Text
            style={[styles.summary, { color: colors.textPrimary }]}
            numberOfLines={1}
            testID={`${prefix}-filter-value`}
          >
            {summary}
          </Text>
          <Text
            style={[styles.name, { color: props.onReset ? colors.accent : colors.textSecondary }]}
          >
            {label}
          </Text>
          <Icon
            name={open ? "chevron-up" : "chevron-down"}
            color={colors.textSecondary}
            size={FILTER_WORD.chevron}
          />
        </Pressable>
        {props.onReset && (
          <IconButton
            variant="ghost"
            name="close-circle-outline"
            size={FILTER_WORD.height}
            iconSize={19}
            color={colors.textSecondary}
            accessibilityLabel={t("Reset filters and search")}
            onPress={props.onReset}
            testID={`${prefix}-filter-reset`}
          />
        )}
        {props.trailing}
      </View>
      {open && (
        <View
          style={{ paddingHorizontal, paddingBottom: space.sm }}
          testID={`${prefix}-filter-choices`}
        >
          {props.children}
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  filters: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    minHeight: FILTER_WORD.height,
    alignItems: "center",
    gap: FILTER_WORD.gap,
  },
  summary: { flex: 1, ...FILTER_WORD.text },
  name: { flexShrink: 1, ...FILTER_WORD.text },
});
