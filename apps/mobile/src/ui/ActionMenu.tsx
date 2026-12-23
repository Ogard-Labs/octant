import { View } from "react-native";
import { useTheme } from "../../design-system";
import { Icon } from "./Icon";
import { MoreMenu, type MoreMenuItem } from "./MoreMenu";
import type { MobileIconName } from "./symbols";

export interface ActionMenuProps {
  readonly label: string;
  readonly icon: MobileIconName;
  readonly items: ReadonlyArray<MoreMenuItem>;
  readonly testID: string;
  /** Beside other controls, their size and ink instead of the bar's own. */
  readonly iconSize?: number;
  readonly color?: string;
}

/** A bar item that opens a single group of actions. */
export function ActionMenu(props: ActionMenuProps) {
  const { colors } = useTheme();
  return (
    <MoreMenu
      label={props.label}
      sections={[{ id: "list", items: props.items }]}
      testID={props.testID}
    >
      <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
        <Icon color={props.color ?? colors.accent} name={props.icon} size={props.iconSize ?? 23} />
      </View>
    </MoreMenu>
  );
}
