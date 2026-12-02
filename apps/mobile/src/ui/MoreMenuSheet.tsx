import { ScrollView, StyleSheet } from "react-native";
import { space } from "../../design-system";
import { BottomSheet } from "./BottomSheet";
import type { MoreMenuSection } from "./MoreMenu";
import { ListRow, ListSection } from "./NativeChrome";

/**
 * A menu's sections as rows in a sheet, where the system has no pull-down
 * menu to list them: the workbench's More, and a screen's folded bar actions.
 */
export function MoreMenuSheet(props: {
  readonly label: string;
  readonly sections: ReadonlyArray<MoreMenuSection>;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly testID: string;
}) {
  const sections = props.sections.filter((section) => section.items.length > 0);
  return (
    <BottomSheet
      contentStyle={styles.sheet}
      onClose={props.onClose}
      size="fitted"
      testID={`${props.testID}-sheet`}
      title={props.label}
      visible={props.open}
    >
      <ScrollView bounces={false} contentContainerStyle={styles.scrollContent}>
        {sections.map((section) => (
          <ListSection key={section.id} title={section.title}>
            {section.items.map((item, index) => (
              <ListRow
                accessory={item.checked === true ? "check" : "none"}
                disabled={item.disabled === true}
                {...(item.icon === undefined ? {} : { icon: item.icon })}
                key={item.id}
                label={item.label}
                last={index === section.items.length - 1}
                onPress={
                  item.disabled === true
                    ? undefined
                    : () => {
                        props.onClose();
                        item.onPress();
                      }
                }
                testID={`${props.testID}-${section.id}-${item.id}`}
              />
            ))}
          </ListSection>
        ))}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  sheet: { paddingBottom: space.lg },
  scrollContent: { paddingBottom: space.sm },
});
