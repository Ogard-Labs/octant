import { View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SymbolView } from "expo-symbols";
import type { IconProps } from "./Icon";
import { StateDots } from "./StateDots";
import { isStateDots } from "./dotMarks";
import { systemSymbol } from "./symbols";

/** The system's symbol, which matches the weight and size of the text beside it. */
export function Icon(props: IconProps) {
  const { name, ...drawn } = props;
  if (isStateDots(name)) return <StateDots {...drawn} name={name} />;
  const fallback = (
    <Ionicons color={props.color} name={name} size={props.size} style={props.style} />
  );
  const symbol = systemSymbol(name);
  if (symbol === undefined) return fallback;
  const box = props.size * 1.15;
  return (
    // The control that draws it has the spoken name; a symbol announces its own.
    <View
      accessibilityElementsHidden
      accessible={false}
      style={[{ width: box, height: box }, props.style]}
    >
      <SymbolView
        fallback={fallback}
        name={symbol}
        resizeMode="scaleAspectFit"
        size={props.size}
        style={{ width: box, height: box }}
        tintColor={props.color}
        weight="medium"
      />
    </View>
  );
}
