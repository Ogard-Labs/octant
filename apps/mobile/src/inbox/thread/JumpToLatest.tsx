import { useEffect, useRef } from "react";
import { Animated, Easing, Platform, StyleSheet } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { withAlpha } from "../../../design-system";
import { MOBILE_COPY } from "../../copy";
import { IconButton } from "../../ui/IconButton";
import { useFootSheet, type FootSize } from "../../navigation/pageScenery";
import { useReduceMotion } from "../../ui/useReduceMotion";

const FADE = 24;
/** The fade, some room clear of text, the button's 36-point face and the gap under it. */
const FADE_WITH_JUMP = 72;
const FACE = 36;
const GAP = ((Platform.OS === "android" ? 48 : 44) - FACE) / 2;

/**
 * The transcript's text goes out over the last points before the foot, so no
 * line is cut across, and higher up while Jump to latest shows, so the button
 * lies on no line of text. It goes over into what the foot stands on, so it is
 * not for a page with a photo or a pattern.
 */
export function TranscriptFootFade(props: {
  readonly foot: FootSize;
  readonly underJump: boolean;
}) {
  const [tone = "transparent"] = useFootSheet(props.foot);
  const height = props.underJump ? FADE_WITH_JUMP : FADE;
  return (
    <LinearGradient
      colors={[withAlpha(tone, 0), tone, tone]}
      locations={[0, FADE / height, 1]}
      pointerEvents="none"
      style={[styles.fade, { height }]}
      testID="mobile-thread-foot-fade"
    />
  );
}

/**
 * Offered at the foot of the transcript while the reader has scrolled away
 * from its end: one tap returns to the newest turn and follows it again
 * (docs/design/thread-view.md › Streaming and earlier messages). It was
 * offered only while a turn ran, so a long finished thread had no way down
 * but the thumb.
 */
export function JumpToLatest(props: { readonly onPress: () => void }) {
  const reduceMotion = useReduceMotion();
  const shown = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  useEffect(() => {
    if (reduceMotion) {
      shown.setValue(1);
      return;
    }
    const arriving = Animated.timing(shown, {
      toValue: 1,
      duration: 160,
      easing: Easing.out(Easing.quad),
      useNativeDriver: Platform.OS !== "web",
    });
    arriving.start();
    return () => arriving.stop();
  }, [reduceMotion, shown]);
  return (
    <Animated.View style={{ opacity: shown }}>
      <IconButton
        accessibilityLabel={MOBILE_COPY.threadJumpToLatest}
        iconSize={18}
        name="chevron-down"
        onPress={props.onPress}
        size={FACE}
        style={styles.button}
        testID="mobile-thread-jump-to-latest"
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fade: { position: "absolute", left: 0, right: 0, bottom: 0 },
  button: { marginBottom: GAP },
});
