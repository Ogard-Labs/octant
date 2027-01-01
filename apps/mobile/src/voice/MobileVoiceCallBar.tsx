import { Pressable, StyleSheet, View } from "react-native";
import { radii, typography } from "../../design-system";
import { t, tShared } from "../language/translate";
import { Text } from "../ui/Text";
import type { MobileThreadVoiceCall } from "./useMobileVoiceCall";

export interface MobileVoiceCallBarColors {
  readonly surface: string;
  readonly border: string;
  readonly text: string;
  readonly muted: string;
  readonly accent: string;
  readonly danger: string;
}

function phaseLabel(kind: string): string {
  switch (kind) {
    case "idle":
      return t("Ready");
    case "listening":
      return t("Listening");
    case "transcribing":
      return t("Transcribing");
    case "working":
      return t("Working");
    case "speaking":
      return t("Speaking");
    case "muted":
      return t("Muted");
    case "needs-you":
      return t("Needs you");
    default:
      return kind;
  }
}

/**
 * Compact foreground voice call bar for paired phones and tablets.
 * Displays exact target thread, paired host, speech route, live captions,
 * remaining hourly clip warning, and Mute / Hold-to-talk / Finish / End
 * controls without touching the keyboard draft.
 */
export function MobileVoiceCallBar(props: {
  readonly call: MobileThreadVoiceCall | undefined;
  readonly colors: MobileVoiceCallBarColors;
}) {
  const { call, colors } = props;
  if (call === undefined) return null;
  const { view } = call;

  if (!view.active) {
    if (view.kind === "hidden" && view.notice === undefined) return null;
    return (
      <View
        style={[styles.bar, { backgroundColor: colors.surface, borderColor: colors.border }]}
        testID="mobile-voice-call-bar"
      >
        <View style={styles.row}>
          <View style={styles.identity}>
            <Text numberOfLines={1} style={[styles.title, { color: colors.text }]}>
              {call.threadTitle}
            </Text>
            <Text numberOfLines={1} style={[styles.meta, { color: colors.muted }]}>
              {call.hostLabel}
              {call.sourceLabel ? ` · ${call.sourceLabel}` : ""}
            </Text>
          </View>
          {view.kind === "idle" ? (
            <Pressable
              accessibilityLabel={t("Start voice call")}
              accessibilityRole="button"
              onPress={call.startCall}
              style={[styles.button, { borderColor: colors.accent }]}
            >
              <Text style={[styles.buttonLabel, { color: colors.accent }]}>{t("Call")}</Text>
            </Pressable>
          ) : null}
        </View>
        {view.notice ? (
          <Text style={[styles.meta, { color: colors.muted }]} testID="mobile-voice-call-notice">
            {tShared(view.notice)}
          </Text>
        ) : null}
      </View>
    );
  }

  return (
    <View
      accessibilityLabel={t("Active mobile voice call")}
      style={[styles.bar, { backgroundColor: colors.surface, borderColor: colors.border }]}
      testID="mobile-voice-call-bar"
    >
      <View style={styles.row}>
        <View style={styles.identity}>
          <Text numberOfLines={1} style={[styles.title, { color: colors.text }]}>
            {call.threadTitle} · {phaseLabel(view.kind)}
          </Text>
          <Text numberOfLines={1} style={[styles.meta, { color: colors.muted }]}>
            {call.hostLabel}
            {call.sourceLabel ? ` · ${call.sourceLabel}` : ""}
          </Text>
        </View>
        <Pressable
          accessibilityLabel={t("End voice call")}
          accessibilityRole="button"
          onPress={call.endCall}
          style={[styles.button, { borderColor: colors.danger }]}
        >
          <Text style={[styles.buttonLabel, { color: colors.danger }]}>{t("End")}</Text>
        </Pressable>
      </View>

      {view.allowanceWarning ? (
        <Text style={[styles.meta, { color: colors.danger }]} testID="mobile-voice-call-allowance">
          {tShared(view.allowanceWarning)}
        </Text>
      ) : null}

      {view.captions.length > 0 ? (
        <View style={styles.captions}>
          {view.captions.slice(-3).map((cap) => (
            <Text key={cap.id} style={[styles.caption, { color: colors.text }]}>
              {cap.speaker === "person" ? `${t("You")}: ` : `${t("Agent")}: `}
              {cap.text}
            </Text>
          ))}
        </View>
      ) : null}

      {view.notice ? (
        <Text style={[styles.meta, { color: colors.muted }]} testID="mobile-voice-call-notice">
          {tShared(view.notice)}
        </Text>
      ) : null}

      <View style={styles.controls}>
        {view.kind === "listening" ? (
          <Pressable
            accessibilityLabel={t("Finish speaking turn")}
            accessibilityRole="button"
            onPress={call.finishTurn}
            style={[styles.button, { borderColor: colors.accent }]}
          >
            <Text style={[styles.buttonLabel, { color: colors.accent }]}>{t("Finish")}</Text>
          </Pressable>
        ) : (
          <Pressable
            accessibilityLabel={view.holdToTalk ? t("Hold to talk") : t("Start speaking turn")}
            accessibilityRole="button"
            disabled={view.muted || view.kind === "needs-you" || view.kind === "transcribing"}
            onPress={view.holdToTalk ? undefined : call.startTurn}
            onPressIn={view.holdToTalk ? call.startTurn : undefined}
            onPressOut={view.holdToTalk ? call.finishTurn : undefined}
            onTouchCancel={view.holdToTalk ? call.finishTurn : undefined}
            style={[styles.button, { borderColor: colors.accent }]}
          >
            <Text style={[styles.buttonLabel, { color: colors.accent }]}>
              {view.holdToTalk ? t("Hold to talk") : t("Talk")}
            </Text>
          </Pressable>
        )}

        {view.kind === "speaking" ? (
          <Pressable
            accessibilityLabel={t("Interrupt agent playback")}
            accessibilityRole="button"
            onPress={call.interruptPlayback}
            style={[styles.button, { borderColor: colors.border }]}
          >
            <Text style={[styles.buttonLabel, { color: colors.text }]}>{t("Interrupt")}</Text>
          </Pressable>
        ) : null}

        <Pressable
          accessibilityLabel={view.muted ? t("Unmute microphone") : t("Mute microphone")}
          accessibilityRole="button"
          onPress={call.toggleMute}
          style={[styles.button, { borderColor: colors.border }]}
        >
          <Text style={[styles.buttonLabel, { color: colors.text }]}>
            {view.muted ? t("Unmute") : t("Mute")}
          </Text>
        </Pressable>

        <Pressable
          accessibilityLabel={t("Toggle hold to talk")}
          accessibilityRole="button"
          onPress={call.toggleHoldToTalk}
          style={[styles.button, { borderColor: colors.border }]}
        >
          <Text style={[styles.buttonLabel, { color: colors.muted }]}>
            {view.holdToTalk ? t("Tap mode") : t("Hold mode")}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 6,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  identity: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    ...typography.section,
  },
  meta: {
    ...typography.meta,
  },
  captions: {
    gap: 2,
  },
  caption: {
    ...typography.meta,
  },
  controls: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  button: {
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  buttonLabel: {
    ...typography.meta,
    fontWeight: "600",
  },
});
