import { useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { SIDEBAR_LINE_HEIGHT } from "../navigation/columns";
import { ActionMenu } from "../ui/ActionMenu";
import { ToolbarButton } from "../ui/NativeChrome";
import { SIDEBAR_ROW } from "../ui/sidebarRow";
import { Text } from "../ui/Text";
import { CustomSnoozeSheet } from "./CustomSnoozeTime";
import { MoveToFolderSheet } from "./MoveToFolderSheet";
import type { SelectionAction } from "./threadRowActions";
import { useThreadFolders } from "./useThreadFolders";
import type { ThreadSelection } from "./useThreadSelection";
import { t } from "../language/translate";

function Actions({ selection }: { readonly selection: ThreadSelection }) {
  const [askingTime, setAskingTime] = useState(false);
  // The threads as they were chosen: the list may leave Select mode under the sheet.
  const [filing, setFiling] = useState<ThreadSelection["rows"]>();
  const { canFile } = useThreadFolders();
  const files = selection.rows.length > 0 && selection.rows.every(canFile);
  const file = () => setFiling(selection.rows);
  const item = (action: SelectionAction) => ({
    id: action.id,
    label: action.value === undefined ? action.label : `${action.label} · ${action.value}`,
    icon: action.icon,
    onPress: () =>
      action.run.kind === "ask-wake-time" ? setAskingTime(true) : selection.perform(action.id),
  });
  const isTime = (action: SelectionAction) =>
    action.run.kind === "snooze" || action.run.kind === "ask-wake-time";
  const times = selection.actions.filter(isTime);
  const direct = selection.actions.filter(
    (action) => !isTime(action) && action.run.kind !== "archive",
  );
  const archive = selection.actions.filter((action) => action.run.kind === "archive");
  const android = Platform.OS === "android";
  const visible = android ? direct.slice(0, times.length > 0 ? 1 : 2) : direct;
  const more = [...direct.slice(visible.length), ...archive].map(item);
  if (android && files) {
    more.unshift({
      id: "move-to-folder",
      label: MOBILE_COPY.moveToFolder,
      icon: "folder-outline",
      onPress: file,
    });
  }
  if (android) {
    more.push({
      id: "select-all",
      label: MOBILE_COPY.selectAllThreads,
      icon: "checkbox-outline",
      onPress: selection.all,
    });
  }
  return (
    <>
      {visible.map((action) => (
        <ToolbarButton
          accessibilityLabel={action.label}
          icon={action.icon}
          key={action.id}
          onPress={() => selection.perform(action.id)}
          testID={`mobile-selection-${action.id}`}
        />
      ))}
      {files && !android ? (
        <ToolbarButton
          accessibilityLabel={MOBILE_COPY.moveToFolder}
          icon="folder-outline"
          onPress={file}
          testID="mobile-selection-move-to-folder"
        />
      ) : null}
      {times.length === 0 ? null : (
        <ActionMenu
          icon="time-outline"
          items={times.map(item)}
          label={t("Snooze")}
          testID="mobile-selection-snooze"
        />
      )}
      {more.length === 0 ? null : (
        <ActionMenu
          icon={android ? "ellipsis-vertical" : "ellipsis-horizontal"}
          items={more}
          label={MOBILE_COPY.screenMoreActions}
          testID="mobile-selection-more"
        />
      )}
      {filing === undefined ? null : (
        <MoveToFolderSheet
          onClose={() => setFiling(undefined)}
          onMoved={selection.end}
          rows={filing}
        />
      )}
      {askingTime && times.length > 0 ? (
        <CustomSnoozeSheet
          onClose={() => setAskingTime(false)}
          onSnooze={selection.snoozeUntil}
          subject={MOBILE_COPY.threadsSelected(selection.count)}
        />
      ) : null}
    </>
  );
}

/** Android's contextual top bar, or the workbench and mock's inline selection header. */
export function ThreadSelectionHeader(props: {
  readonly selection: ThreadSelection;
  readonly inset: boolean;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { selection } = props;
  const android = Platform.OS === "android";
  if (Platform.OS === "ios" && !props.inset) return null;
  return (
    <View
      style={[
        styles.header,
        {
          backgroundColor: android
            ? colors.selection
            : props.inset
              ? colors.sidebar
              : colors.canvas,
          paddingTop: props.inset ? 0 : insets.top,
        },
        props.inset ? styles.inSidebar : null,
      ]}
    >
      {android ? (
        <ToolbarButton
          accessibilityLabel={t("Close selection")}
          icon="close"
          onPress={selection.end}
          testID="mobile-selection-done"
        />
      ) : (
        <Pressable
          accessibilityRole="button"
          onPress={selection.all}
          style={styles.button}
          testID="mobile-selection-all"
        >
          <Text style={{ color: colors.accent, ...typography.body }}>
            {MOBILE_COPY.selectAllThreads}
          </Text>
        </Pressable>
      )}
      <Text
        accessibilityLiveRegion="polite"
        accessibilityRole="header"
        style={[styles.count, { color: colors.textStrong, textAlign: android ? "left" : "center" }]}
        testID="mobile-selection-count"
      >
        {MOBILE_COPY.threadsSelected(selection.count)}
      </Text>
      {android ? (
        <Actions selection={selection} />
      ) : (
        <Pressable
          accessibilityRole="button"
          onPress={selection.end}
          style={styles.button}
          testID="mobile-selection-done"
        >
          <Text style={{ color: colors.accent, ...typography.body, fontWeight: "600" }}>
            {t("Done")}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

export function ThreadSelectionFooter(props: {
  readonly selection: ThreadSelection;
  readonly inset: boolean;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  if (Platform.OS === "android" || props.selection.actions.length === 0) return null;
  return (
    <View
      style={[
        styles.footer,
        {
          borderTopColor: colors.hairline,
          backgroundColor: props.inset ? colors.sidebar : colors.canvas,
          paddingBottom: Platform.OS === "ios" || props.inset ? insets.bottom : 0,
        },
      ]}
      testID="mobile-selection-actions"
    >
      <Actions selection={props.selection} />
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: Platform.OS === "android" ? 64 : 48,
    paddingHorizontal: Platform.OS === "android" ? 4 : 12,
  },
  // It takes the place of the list's own line, so the list under it stays put.
  inSidebar: {
    minHeight: SIDEBAR_LINE_HEIGHT,
    ...(Platform.OS === "android" ? {} : { paddingHorizontal: SIDEBAR_ROW.edge }),
  },
  count: { flex: 1, ...typography.pageTitle, fontWeight: "600" },
  button: { minHeight: 44, minWidth: 44, justifyContent: "center" },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-evenly",
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: 4,
  },
});
