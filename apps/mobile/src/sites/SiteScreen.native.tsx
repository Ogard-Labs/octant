import { Modal, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTheme } from "../../design-system";
import { useReduceMotion } from "../ui/useReduceMotion";
import type { SiteScreenProps } from "./SiteScreen";

/** The whole screen, over whatever opened the site. */
export function SiteScreen(props: SiteScreenProps) {
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();
  return (
    <Modal
      animationType={reduceMotion ? "none" : "slide"}
      onRequestClose={props.onLeave}
      presentationStyle="fullScreen"
      visible
    >
      <SafeAreaView style={[styles.fill, { backgroundColor: colors.canvas }]}>
        {props.children}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
