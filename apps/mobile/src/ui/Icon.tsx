import type { StyleProp, ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { StateDots } from "./StateDots";
import { isStateDots } from "./dotMarks";
import type { DrawnIconName } from "./symbols";

export interface IconProps {
  readonly name: DrawnIconName;
  readonly size: number;
  readonly color: string;
  readonly style?: StyleProp<ViewStyle>;
}

export function Icon(props: IconProps) {
  const { name, ...drawn } = props;
  if (isStateDots(name)) return <StateDots {...drawn} name={name} />;
  return <Ionicons color={props.color} name={name} size={props.size} style={props.style} />;
}
