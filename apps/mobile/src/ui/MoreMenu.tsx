import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet } from "react-native";
import { space } from "../../design-system";
import { BottomSheet } from "./BottomSheet";
import { ListRow, ListSection } from "./NativeChrome";
import type { MobileIconName } from "./symbols";

export interface MoreMenuItem {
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
  readonly sections: ReadonlyArray<MoreMenuSection>;
  /** What the person presses to open the menu. */
  readonly children: ReactNode;
  readonly testID: string;
}

/** Where the system has no pull-down menu, More lists its sections in a sheet. */
export function MoreMenu(props: MoreMenuProps) {
  const [open, setOpen] = useState(false);
  const sections = props.sections.filter((section) => section.items.length > 0);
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
      <BottomSheet
        contentStyle={styles.sheet}
        onClose={() => setOpen(false)}
        size="fitted"
        testID={`${props.testID}-sheet`}
        title={props.label}
        visible={open}
      >
        {sections.map((section) => (
          <ListSection key={section.id} title={section.title}>
            {section.items.map((item, index) => (
              <ListRow
                accessory={item.checked === true ? "check" : "none"}
                {...(item.icon === undefined ? {} : { icon: item.icon })}
                key={item.id}
                label={item.label}
                last={index === section.items.length - 1}
                onPress={
                  item.disabled === true
                    ? undefined
                    : () => {
                        setOpen(false);
                        item.onPress();
                      }
                }
                testID={`${props.testID}-${section.id}-${item.id}`}
              />
            ))}
          </ListSection>
        ))}
      </BottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.6 },
  sheet: { paddingBottom: space.lg },
});
