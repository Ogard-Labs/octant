import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { File, Paths } from "expo-file-system";
import { useVideoPlayer, VideoView } from "expo-video";
import { radii, typography, useTheme } from "../../design-system";
import { Text } from "../ui/Text";
import type { BrowserRecordingPlayerProps } from "./BrowserRecordingPlayer";
import { t, tShared } from "../language/translate";

function decodeBase64DataUrl(dataUrl: string): Uint8Array | undefined {
  const comma = dataUrl.indexOf(",");
  if (comma === -1) return undefined;
  const base64 = dataUrl.slice(comma + 1);
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return undefined;
  }
}

/** Plays a kept Browser WebM recording on iOS/Android using `expo-video`. */
export function BrowserRecordingPlayer(props: BrowserRecordingPlayerProps) {
  const { colors } = useTheme();
  const [uri, setUri] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    const bytes = decodeBase64DataUrl(props.dataUrl);
    if (bytes === undefined) {
      setError(t("Could not decode recording video."));
      return;
    }
    const ext = props.dataUrl.startsWith("data:video/mp4") ? "mp4" : "webm";
    const file = new File(
      Paths.cache,
      `octant-browser-rec-${globalThis.crypto.randomUUID()}.${ext}`,
    );
    try {
      file.create();
      file.write(bytes);
      setUri(file.uri);
      setError(undefined);
    } catch {
      setError(t("Could not cache recording for playback."));
    }
    return () => {
      try {
        if (file.exists) file.delete();
      } catch {
        // Ignore cache cleanup failure.
      }
    };
  }, [props.dataUrl]);

  const player = useVideoPlayer(uri ?? null, (instance) => {
    instance.loop = false;
  });

  if (error !== undefined) {
    return (
      <Text style={{ color: colors.textSecondary, fontSize: typography.caption.fontSize }}>
        {tShared(error)}
      </Text>
    );
  }
  if (uri === undefined) return null;

  return (
    <View
      style={[
        styles.wrap,
        { backgroundColor: colors.instrumentWell, borderColor: colors.hairlineStrong },
      ]}
      testID={props.testID}
    >
      <VideoView nativeControls player={player} style={styles.video} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    overflow: "hidden",
  },
  video: {
    width: "100%",
    height: 220,
  },
});
