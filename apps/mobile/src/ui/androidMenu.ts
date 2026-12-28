import type { MenuAction } from "@expo/ui/community/menu";
import type { ImageSourcePropType } from "react-native";
import type { MobileIconName } from "./symbols";

export interface AndroidMenuItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: MobileIconName | undefined;
  readonly checked?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly startsSection?: boolean | undefined;
  readonly items?: ReadonlyArray<AndroidMenuItem>;
}

/** Compose handles the checkmark, disabled state and destructive text and icon colors. */
export function androidMenuActions(
  entries: ReadonlyArray<AndroidMenuItem>,
  images: ReadonlyMap<MobileIconName, ImageSourcePropType | null>,
): MenuAction[] {
  const groups: AndroidMenuItem[][] = [];
  for (const entry of entries) {
    const current = groups.at(-1);
    if (current === undefined || entry.startsSection) groups.push([entry]);
    else current.push(entry);
  }
  const action = (entry: AndroidMenuItem): MenuAction => {
    const image = entry.icon === undefined ? undefined : images.get(entry.icon);
    return {
      id: entry.id,
      title: entry.label,
      attributes: {
        disabled: entry.disabled === true,
        destructive:
          entry.checked === undefined && (entry.id === "archive" || entry.id === "rewind"),
      },
      ...(entry.checked === undefined ? {} : { state: entry.checked ? "on" : "off" }),
      ...(image == null ? {} : { image }),
      ...(entry.items === undefined ? {} : { subactions: androidMenuActions(entry.items, images) }),
    };
  };
  if (groups.length <= 1) return entries.map(action);
  // Expo turns inline submenus into separate native Material menu groups.
  return groups.map((group, index) => ({
    id: "section-" + index,
    title: "",
    displayInline: true,
    subactions: group.map(action),
  }));
}
