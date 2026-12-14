import { Platform } from "react-native";
import { MOBILE_COPY } from "../../copy";
import { IconButton } from "../../ui/IconButton";

/**
 * Offered at the foot of the transcript while the reader has scrolled away
 * from its end: one tap returns to the newest turn and follows it again
 * (docs/design/thread-view.md › Streaming and earlier messages). It was
 * offered only while a turn ran, so a long finished thread had no way down
 * but the thumb.
 */
export function JumpToLatest(props: { readonly onPress: () => void }) {
  return (
    <IconButton
      accessibilityLabel={MOBILE_COPY.threadJumpToLatest}
      iconSize={18}
      name="chevron-down"
      onPress={props.onPress}
      size={Platform.OS === "android" ? 48 : 44}
      testID="mobile-thread-jump-to-latest"
    />
  );
}
