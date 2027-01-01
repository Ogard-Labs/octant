import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import {
  MAX_THREAD_FOLDER_NAME_LENGTH,
  THREAD_FOLDER_COLOURS,
  THREAD_FOLDER_ICON_NAMES,
} from "@octant/contracts/thread-folders";
import { radii, space, typography, useTheme } from "../../design-system";
import { t } from "../language/translate";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { askFirst } from "../ui/askFirst";
import { BottomSheet } from "../ui/BottomSheet";
import { fieldPaint } from "../ui/fieldPaint";
import { hapticFailure, hapticSuccess } from "../ui/haptics";
import { Icon } from "../ui/Icon";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { Text, TextInput } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { FOLDER_COLOUR_LABELS, FOLDER_ICONS, folderHue, FolderMark } from "./FolderMark";
import {
  threadFolderNameKey,
  type ThreadFolderPart,
  type JoinedThreadFolder,
} from "@octant/domain/thread-folder-catalog";
import { useThreadFolders, type FolderChange } from "./useThreadFolders";

const shareKey = ({ hostId, folder }: ThreadFolderPart) => `${hostId}:${folder.id}`;

/** A folder's name, icon and colour, whether it is pinned, and its deletion. */
export function FolderSheet(props: {
  readonly folder: JoinedThreadFolder;
  readonly onClose: () => void;
}) {
  const { colors } = useTheme("sheet");
  const { change, current } = useThreadFolders();
  const { folder } = props;
  const [visible, setVisible] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [name, setName] = useState(folder.name);
  const [icon, setIcon] = useState(folder.icon);
  const [colour, setColour] = useState(folder.colour);
  const typed = name.trim();
  // The folder's shares as they stand now. One computer may have taken a new
  // name, or let the folder go, while another refused, and the person tries again.
  const own = new Set(folder.parts.map(shareKey));
  const parts = current.folders
    .flatMap((entry) => entry.parts)
    .filter((part) => own.has(shareKey(part)));
  // Two folders of one name would show as one here and stay two on a computer.
  const taken = current.folders.some(
    (entry) =>
      threadFolderNameKey(entry.name) === threadFolderNameKey(typed) &&
      entry.parts.some((part) => !own.has(shareKey(part))),
  );
  const edited = typed !== folder.name || icon !== folder.icon || colour !== folder.colour;
  const label = formatScreenshotSafeLabel(folder.name);

  const run = async (wanted: FolderChange) => {
    if (busy) return;
    setBusy(true);
    setFailure(undefined);
    const failed = await change({ ...folder, parts }, wanted);
    setBusy(false);
    if (failed !== undefined) {
      hapticFailure();
      setFailure(failed);
      return;
    }
    hapticSuccess();
    setVisible(false);
  };
  const told = taken ? t("Another group has this name.") : failure;

  return (
    <BottomSheet
      dismissible={!busy}
      onClose={() => setVisible(false)}
      onGone={props.onClose}
      size="half"
      testID="mobile-folder"
      title={label}
      visible={visible}
    >
      <ScrollView
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <ListSection>
          <View style={styles.named}>
            <FolderMark colour={colour} icon={icon} size={30} />
            <TextInput
              accessibilityLabel={t("Group name")}
              editable={!busy}
              maxLength={MAX_THREAD_FOLDER_NAME_LENGTH}
              onChangeText={setName}
              placeholder={t("Name")}
              placeholderTextColor={colors.textTertiary}
              returnKeyType="done"
              style={[styles.input, fieldPaint(colors), { color: colors.textPrimary }]}
              testID="mobile-folder-name"
              value={name}
            />
          </View>
        </ListSection>
        {told === undefined ? null : (
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.failure, { color: colors.danger }]}
            testID="mobile-folder-failure"
          >
            {told}
          </Text>
        )}
        <ListSection title={t("Colour")}>
          <View accessibilityRole="radiogroup" style={styles.choices}>
            {THREAD_FOLDER_COLOURS.map((option) => {
              const chosen = option === colour;
              return (
                <Pressable
                  accessibilityLabel={FOLDER_COLOUR_LABELS[option]}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: chosen, disabled: busy }}
                  disabled={busy}
                  key={option}
                  onPress={() => setColour(option)}
                  style={styles.choice}
                  testID={`mobile-folder-colour-${option}`}
                >
                  <View
                    style={[
                      styles.swatch,
                      {
                        backgroundColor: folderHue(option, colors),
                        borderColor: chosen ? colors.textStrong : "transparent",
                      },
                    ]}
                  >
                    {chosen ? (
                      <Icon color={colors.surfaceElevatedSolid} name="checkmark" size={16} />
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        </ListSection>
        <ListSection title={t("Icon")}>
          <View accessibilityRole="radiogroup" style={styles.choices}>
            {THREAD_FOLDER_ICON_NAMES.map((option) => {
              const chosen = icon.kind === "icon" && icon.name === option;
              return (
                <Pressable
                  accessibilityLabel={FOLDER_ICONS[option].label}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: chosen, disabled: busy }}
                  disabled={busy}
                  key={option}
                  onPress={() => setIcon({ kind: "icon", name: option })}
                  style={[
                    styles.choice,
                    styles.glyph,
                    chosen ? { backgroundColor: colors.selection } : null,
                  ]}
                  testID={`mobile-folder-icon-${option}`}
                >
                  <Icon
                    color={chosen ? folderHue(colour, colors) : colors.textSecondary}
                    name={FOLDER_ICONS[option].icon}
                    size={20}
                  />
                </Pressable>
              );
            })}
          </View>
        </ListSection>
        <View style={styles.save}>
          <ToolButton
            disabled={busy || !edited || taken || typed === ""}
            label={t("Save")}
            onPress={() => void run({ kind: "edit", name: typed, icon, colour })}
            primary
            testID="mobile-folder-save"
          />
        </View>
        <ListSection footer={t("Deleting a group keeps its threads.")}>
          <ListRow
            accessory="none"
            disabled={busy}
            icon={folder.pinned ? "pin" : "pin-outline"}
            label={folder.pinned ? t("Unpin group") : t("Pin group to the top")}
            onPress={() => void run({ kind: "pin", pinned: !folder.pinned })}
            testID="mobile-folder-pin"
          />
          <ListRow
            accessory="none"
            disabled={busy}
            icon="trash-outline"
            label={t("Delete group")}
            labelTone={colors.danger}
            last
            onPress={() =>
              askFirst({
                title: t`Delete “${label}”?`,
                body: t("Its threads stay in the list, in no group."),
                cancel: t("Cancel"),
                confirm: t("Delete group"),
                onConfirm: () => void run({ kind: "delete" }),
              })
            }
            testID="mobile-folder-delete"
          />
        </ListSection>
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: space.sm, paddingBottom: space.lg },
  named: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 52,
    paddingHorizontal: space.md,
  },
  input: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: space.sm,
    fontSize: typography.rowLabel.fontSize,
  },
  failure: {
    fontSize: typography.detail.fontSize,
    paddingHorizontal: space.md,
    paddingBottom: space.md,
  },
  choices: {
    flexDirection: "row",
    flexWrap: "wrap",
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
  },
  // Seven to a row, spread over the card's width.
  choice: {
    width: `${100 / 7}%`,
    minWidth: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  glyph: { borderRadius: radii.sm },
  swatch: {
    width: 30,
    height: 30,
    borderRadius: radii.pill,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  save: { paddingHorizontal: space.md, paddingBottom: space.md },
});
