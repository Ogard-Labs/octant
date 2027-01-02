import { StyleSheet, View } from "react-native";
import { LANDSCAPE_DOTS, landscapeDot, type LandscapeDot } from "../../design-system/landscape";
import type { GroundEffect } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { SegmentedControl } from "../ui/SegmentedControl";

const NAMES: Record<LandscapeDot, { readonly id: string; readonly label: string }> = {
  3: { id: "fine", label: MOBILE_COPY.backgroundDotsFine },
  4: { id: "medium", label: MOBILE_COPY.backgroundDotsMedium },
  6: { id: "coarse", label: MOBILE_COPY.backgroundDotsCoarse },
};

/** The size of a landscape's dots: the one thing to set about how it is drawn. */
export function DotControls(props: {
  readonly effect: GroundEffect;
  readonly onChange: (effect: GroundEffect) => void;
  /** Starts the test ID of every part, as in `<prefix>-dots-fine`. */
  readonly testIDPrefix: string;
}) {
  return (
    <View style={styles.row}>
      <SegmentedControl
        onSelect={(id) => {
          const cell = LANDSCAPE_DOTS.find((dot) => NAMES[dot].id === id);
          if (cell !== undefined) props.onChange({ ...props.effect, cell });
        }}
        optionTestID={(id) => `${props.testIDPrefix}-dots-${id}`}
        options={LANDSCAPE_DOTS.map((dot) => NAMES[dot])}
        selected={NAMES[landscapeDot(props.effect.cell)].id}
        testID={`${props.testIDPrefix}-dots-row`}
      />
    </View>
  );
}

const styles = StyleSheet.create({ row: { padding: 10 } });
