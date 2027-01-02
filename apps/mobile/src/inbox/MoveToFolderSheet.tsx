import { useState } from "react";
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, View } from "react-native";
import type { MobileInboxRow } from "@octant/client-runtime";
import { MAX_THREAD_FOLDER_NAME_LENGTH } from "@octant/contracts/thread-folders";
import { space, typography, useTheme } from "../../design-system";
import { t } from "../language/translate";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import { fieldPaint } from "../ui/fieldPaint";
import { hapticFailure, hapticSuccess } from "../ui/haptics";
import { Icon } from "../ui/Icon";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { Text, TextInput } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { FolderMark } from "./FolderMark";
import type { ThreadFolderChoice } from "@octant/domain/thread-folder-catalog";
import { useThreadFolders } from "./useThreadFolders";

/**
 * Files one thread or several: into a folder, into a new one, or out of the
 * one they are in. A folder with no share on a thread's computer, or for its
 * kind, gets one as the thread moves in.
 */
export function MoveToFolderSheet(props: {
  readonly rows: ReadonlyArray<MobileInboxRow>;
  readonly onClose: () => void;
  readonly onMoved?: (() => void) | undefined;
}) {
  const { colors } = useTheme("sheet");
  const { current, file } = useThreadFolders();
  const [visible, setVisible] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [name, setName] = useState<string>();
  const { rows } = props;
  const [only] = rows;
  const held = rows.map((row) => current.folderOf(row));
  const shared = held.every((folder) => folder === held[0]) ? held[0] : undefined;
  const filed = held.some((folder) => folder !== undefined);
  const naming = name !== undefined || current.folders.length === 0;
  const typed = (name ?? "").trim();

  const move = async (choice: ThreadFolderChoice, said: string) => {
    if (busy) return;
    setBusy(true);
    setFailure(undefined);
    const failed = await file(rows, choice);
    setBusy(false);
    if (failed !== undefined) {
      hapticFailure();
      setFailure(failed);
      return;
    }
    hapticSuccess();
    AccessibilityInfo.announceForAccessibility(said);
    props.onMoved?.();
    setVisible(false);
  };
  const create = () => {
    if (typed === "") return;
    void move({ kind: "new", name: typed }, t`Moved into ${typed}`);
  };

  return (
    <BottomSheet
      dismissible={!busy}
      onClose={() => setVisible(false)}
      onGone={props.onClose}
      size={current.folders.length > 5 ? "half" : "fitted"}
      testID="mobile-move-to-folder"
      title={
        only !== undefined && rows.length === 1
          ? t("Move to group")
          : t`Move ${rows.length} threads to group`
      }
      visible={visible}
    >
      <ScrollView
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        {failure === undefined ? null : (
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.failure, { color: colors.danger }]}
            testID="mobile-move-to-folder-failure"
          >
            {failure}
          </Text>
        )}
        {current.folders.length === 0 ? null : (
          <ListSection>
            {current.folders.map((folder, index) => {
              const label = formatScreenshotSafeLabel(folder.name);
              const here = folder === shared;
              return (
                <Pressable
                  accessibilityLabel={label}
                  accessibilityRole="button"
                  accessibilityState={{ selected: here, disabled: busy }}
                  disabled={busy}
                  key={folder.key}
                  onPress={() =>
                    here
                      ? setVisible(false)
                      : void move({ kind: "folder", folder }, t`Moved into ${label}`)
                  }
                  style={({ pressed }) => [
                    styles.folder,
                    pressed ? { backgroundColor: colors.controlHover } : null,
                    index === current.folders.length - 1
                      ? null
                      : {
                          borderBottomWidth: StyleSheet.hairlineWidth,
                          borderBottomColor: colors.edge,
                        },
                  ]}
                  testID={`mobile-move-to-${folder.key}`}
                >
                  <FolderMark colour={folder.colour} icon={folder.icon} size={30} />
                  <Text
                    numberOfLines={2}
                    style={[styles.name, typography.rowLabel, { color: colors.textPrimary }]}
                  >
                    {label}
                  </Text>
                  {here ? <Icon color={colors.accent} name="checkmark" size={18} /> : null}
                </Pressable>
              );
            })}
          </ListSection>
        )}
        {naming ? (
          <ListSection
            footer={
              current.folders.length === 0
                ? t("A group holds threads of any kind, from any Project and computer.")
                : undefined
            }
            title={t("New group")}
          >
            <TextInput
              accessibilityLabel={t("Group name")}
              autoFocus={name !== undefined}
              editable={!busy}
              maxLength={MAX_THREAD_FOLDER_NAME_LENGTH}
              onChangeText={setName}
              onSubmitEditing={create}
              placeholder={t("Name")}
              placeholderTextColor={colors.textTertiary}
              returnKeyType="done"
              style={[styles.input, fieldPaint(colors), { color: colors.textPrimary }]}
              testID="mobile-new-folder-name"
              value={name ?? ""}
            />
          </ListSection>
        ) : null}
        {naming ? (
          <View style={styles.create}>
            <ToolButton
              disabled={busy || typed === ""}
              label={t("Create and move")}
              onPress={create}
              primary
              testID="mobile-new-folder-create"
            />
          </View>
        ) : null}
        {naming && !filed ? null : (
          <ListSection>
            {naming ? null : (
              <ListRow
                accessory="none"
                icon="add"
                label={t("New group")}
                last={!filed}
                onPress={() => setName("")}
                testID="mobile-move-to-new-folder"
              />
            )}
            {filed ? (
              <ListRow
                accessory="none"
                disabled={busy}
                icon="close"
                label={t("Take out of group")}
                last
                onPress={() => void move({ kind: "none" }, t("Taken out of the group"))}
                testID="mobile-move-out-of-folder"
              />
            ) : null}
          </ListSection>
        )}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: space.sm, paddingBottom: space.lg },
  failure: {
    fontSize: typography.detail.fontSize,
    paddingHorizontal: space.md,
    paddingBottom: space.sm,
  },
  folder: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  name: { flex: 1 },
  input: {
    minHeight: 44,
    marginHorizontal: space.md,
    marginBottom: space.sm,
    paddingHorizontal: space.sm,
    fontSize: typography.rowLabel.fontSize,
  },
  create: { paddingHorizontal: space.md, paddingBottom: space.md },
});
