import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet } from "react-native";
import { MoreMenuSheet } from "./MoreMenuSheet";
import type { MobileIconName } from "./symbols";

export interface MoreMenuItem {
  readonly startsSection?: boolean | undefined;
  readonly id: string;
  readonly label: string;
  readonly icon?: MobileIconName | undefined;
  /** A choice among the section's items; the chosen one is checked. */
  readonly checked?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly onPress: () => void;
}

export interface MoreMenuSection {
  readonly id: string;
  readonly title?: string | undefined;
  /** Opens as a submenu under its title instead of listing its items in place. */
  readonly folded?: boolean | undefined;
  readonly icon?: MobileIconName | undefined;
  readonly items: ReadonlyArray<MoreMenuItem>;
}

export interface MoreMenuProps {
  readonly label: string;
  /** The sheet's name, where the button's spoken label says more than a name. */
  readonly title?: string | undefined;
  readonly sections: ReadonlyArray<MoreMenuSection>;
  /** What the person presses to open the menu. */
  readonly children: ReactNode;
  readonly testID: string;
}

/** Where the system has no pull-down menu, More lists its sections in a sheet. */
export function MoreMenu(props: MoreMenuProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityLabel={props.label}
        accessibilityRole="button"
        onPress={() => setOpen(true)}
        style={({ pressed }) => (pressed ? styles.pressed : null)}
        testID={props.testID}
      >
        {props.children}
      </Pressable>
      <MoreMenuSheet
        label={props.title ?? props.label}
        onClose={() => setOpen(false)}
        open={open}
        sections={props.sections}
        testID={props.testID}
      />
    </>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.6 },
});
