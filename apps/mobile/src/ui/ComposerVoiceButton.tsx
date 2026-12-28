import { useMemo } from "react";
import { StyleSheet } from "react-native";
import { Text } from "./Text";
import { typography, useTheme } from "../../design-system";
import type { ComposerVoice } from "../voice/useVoiceDictation";
import { IconButton } from "./IconButton";
import { t } from "../language/translate";

/**
 * The composer's microphone. It is drawn only while the host can transcribe;
 * while a clip records it turns into a red stop control beside a "Recording"
 * label, so recording is never invisible.
 */
export function ComposerVoiceButton(props: {
  readonly voice: ComposerVoice;
  readonly size: number;
}) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        state: {
          flexShrink: 1,
          fontSize: typography.meta.fontSize,
          fontWeight: "600",
          marginRight: 4,
        },
      }),
    [],
  );
  const { state, onPress, source, onShowSource } = props.voice;
  if (props.voice.unavailable) return null;
  const action =
    state === "recording"
      ? t("Stop recording and transcribe")
      : state === "transcribing"
        ? t("Transcribing")
        : t("Dictate");
  return (
    <>
      {state === "idle" ? null : (
        <Text
          maxFontSizeMultiplier={1.3}
          style={[styles.state, { color: state === "recording" ? colors.danger : colors.accent }]}
          testID="mobile-composer-voice-state"
        >
          {state === "recording" ? t("Recording") : t("Transcribing")}
        </Text>
      )}
      <IconButton
        accessibilityLabel={source ? `${action} · ${source}` : action}
        {...(state === "recording" ? { color: colors.danger } : {})}
        disabled={state === "transcribing"}
        name={state === "recording" ? "stop-circle" : "mic-outline"}
        onLongPress={state === "idle" ? onShowSource : undefined}
        onPress={onPress}
        size={props.size}
        testID="mobile-composer-voice"
        variant="ghost"
      />
    </>
  );
}
