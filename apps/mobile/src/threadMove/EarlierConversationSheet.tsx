import { ScrollView, StyleSheet, View } from "react-native";
import { space, typography, useTheme } from "../../design-system";
import { BottomSheet } from "../ui/BottomSheet";
import { ListSection } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import { MOVE_COPY } from "./moveCopy";
import type { MoveState } from "./moveState";

/**
 * What was said before the thread came to this computer: the note its old
 * computer wrote for the agent, then each message. The files stay behind the
 * computer's own window, so they are named here and not opened.
 */
export function EarlierConversationSheet(props: {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly host: string;
  readonly history: NonNullable<MoveState["history"]>;
  readonly note?: string | undefined;
}) {
  const { colors } = useTheme("sheet");
  const entries = [
    ...(props.note === undefined ? [] : [{ title: MOVE_COPY.earlierNote, text: props.note }]),
    ...props.history.map((entry) => ({
      title: entry.role === "user" ? MOVE_COPY.you : MOVE_COPY.assistant,
      text: entry.text,
      files: entry.attachments?.map((file) => file.name).join(", "),
    })),
  ];
  return (
    <BottomSheet
      onClose={props.onClose}
      size="full"
      testID="mobile-earlier-conversation"
      title={MOVE_COPY.earlierTitle}
      visible={props.visible}
    >
      <ScrollView contentContainerStyle={styles.content}>
        <ListSection>
          {entries.map((entry, index) => (
            <View
              key={index}
              style={[
                styles.entry,
                index === entries.length - 1
                  ? null
                  : {
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: colors.edge,
                    },
              ]}
            >
              <Text
                accessibilityRole="header"
                style={[styles.title, { color: colors.textSecondary }]}
              >
                {entry.title}
              </Text>
              <Text selectable style={[styles.text, { color: colors.textPrimary }]}>
                {entry.text}
              </Text>
              {"files" in entry && entry.files !== undefined && entry.files !== "" ? (
                <Text style={[styles.files, { color: colors.textTertiary }]}>
                  {MOVE_COPY.earlierFiles(entry.files, props.host)}
                </Text>
              ) : null}
            </View>
          ))}
        </ListSection>
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: space.sm, paddingBottom: space.xl },
  entry: { padding: space.md, gap: 4 },
  title: { ...typography.detail, fontWeight: "600" },
  text: { ...typography.body },
  files: { ...typography.meta },
});
