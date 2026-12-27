import { StyleSheet, View } from "react-native";
import type {
  ThreadFolderColour,
  ThreadFolderIcon,
  ThreadFolderIconName,
} from "@octant/contracts/thread-folders";
import { radii, useTheme, withAlpha, type ThemeColors } from "../../design-system";
import { t } from "../language/translate";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";
import type { MobileIconName } from "../ui/symbols";

/** The computer's folder icons, by the phone's name for each and what a screen reader says. */
export const FOLDER_ICONS: Readonly<
  Record<ThreadFolderIconName, { readonly icon: MobileIconName; readonly label: string }>
> = {
  folder: { icon: "folder-outline", label: t("Folder") },
  inbox: { icon: "file-tray-outline", label: t("Tray") },
  sparkles: { icon: "sparkles-outline", label: t("Sparkles") },
  bug: { icon: "bug-outline", label: t("Bug") },
  rocket: { icon: "rocket-outline", label: t("Rocket") },
  wrench: { icon: "construct-outline", label: t("Tools") },
  bookmark: { icon: "bookmark-outline", label: t("Bookmark") },
  flag: { icon: "flag-outline", label: t("Flag") },
  layers: { icon: "layers-outline", label: t("Layers") },
  shield: { icon: "shield-outline", label: t("Shield") },
  compass: { icon: "compass-outline", label: t("Compass") },
  code: { icon: "code-slash-outline", label: t("Code") },
  terminal: { icon: "terminal-outline", label: t("Terminal") },
  "file-text": { icon: "document-text-outline", label: t("Document") },
  "git-branch": { icon: "git-branch-outline", label: t("Branch") },
  star: { icon: "star-outline", label: t("Star") },
};

export const FOLDER_COLOUR_LABELS: Readonly<Record<ThreadFolderColour, string>> = {
  neutral: t("Neutral"),
  red: t("Red"),
  orange: t("Orange"),
  yellow: t("Yellow"),
  green: t("Green"),
  teal: t("Teal"),
  blue: t("Blue"),
  purple: t("Purple"),
  pink: t("Pink"),
};

export function folderHue(colour: ThreadFolderColour, colors: ThemeColors): string {
  switch (colour) {
    case "neutral":
      return colors.textSecondary;
    case "red":
      return colors.paletteRed;
    case "orange":
      return colors.paletteOrange;
    case "yellow":
      return colors.paletteYellow;
    case "green":
      return colors.paletteGreen;
    case "teal":
      return colors.paletteTeal;
    case "blue":
      return colors.paletteBlue;
    case "purple":
      return colors.palettePurple;
    case "pink":
      return colors.palettePink;
  }
}

/** A folder's own mark: its icon, emoji or letters on a square of its colour. */
export function FolderMark(props: {
  readonly icon: ThreadFolderIcon;
  readonly colour: ThreadFolderColour;
  readonly size: number;
}) {
  const { colors, scheme } = useTheme();
  const { icon, size } = props;
  const hue = folderHue(props.colour, colors);
  return (
    // The name beside it is what a screen reader says.
    <View
      accessibilityElementsHidden
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.mark,
        {
          width: size,
          height: size,
          borderRadius: size > 24 ? radii.sm : radii.xs,
          backgroundColor: withAlpha(hue, scheme === "light" ? 0.12 : 0.2),
        },
      ]}
    >
      {icon.kind === "icon" ? (
        <Icon color={hue} name={FOLDER_ICONS[icon.name].icon} size={Math.round(size * 0.62)} />
      ) : (
        <Text
          allowFontScaling={false}
          numberOfLines={1}
          style={{
            color: hue,
            fontSize: Math.round(size * (icon.kind === "emoji" ? 0.62 : 0.46)),
            fontWeight: "700",
          }}
        >
          {icon.kind === "emoji" ? icon.emoji : icon.text.toUpperCase()}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
});
