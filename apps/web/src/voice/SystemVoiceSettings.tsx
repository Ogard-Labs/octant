import {
  formatLanguageAndRegion,
  formatReadAloudSpeed,
  READ_ALOUD_SPEEDS,
  sampleTextForLanguage,
  type ReadAloudMode,
} from "@octant/domain";
import { useSyncExternalStore } from "react";
import { SettingRow } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField, type OctantSelectOption } from "../ui/base/OctantSelect";
import { RefreshCw, Stop, Volume2 } from "../ui/icons";
import {
  readReadAloudPreferences,
  subscribeReadAloudPreferences,
  writeReadAloudPreferences,
} from "./readAloudPreferences";
import { useSystemVoices } from "./systemVoices";
import { useReadAloud } from "./useReadAloud";

const AUTOMATIC_VOICE = "automatic";
const MISSING_VOICE = "missing";

const SPEED_OPTIONS: ReadonlyArray<OctantSelectOption> = READ_ALOUD_SPEEDS.map((speed) => ({
  id: String(speed),
  label: formatReadAloudSpeed(speed),
}));

const MODE_OPTIONS: ReadonlyArray<OctantSelectOption> = [
  {
    id: "full",
    label: "Full reply",
    choiceDetail: "Reads the reply's full text in order.",
  },
  {
    id: "brief",
    label: "Short version",
    choiceDetail: "Reads concise progress, skipping code blocks, diffs, raw links and secrets.",
  },
];

export interface SystemVoiceSettingsProps {
  /** True when no provider synthesis endpoint is configured (so system voices are active). */
  readonly usingSystemVoice: boolean;
  /** Optional preferred dictation/voice language tag from Voice settings. */
  readonly preferredLanguage?: string | undefined;
}

/**
 * Local playback rows for Voice settings: system voice choice (with explicit
 * local vs system-network labelling and manual sample), reading speed, and
 * full vs short spoken style. Never plays a sample automatically and never
 * silently switches to a cloud provider.
 */
export function SystemVoiceSettings(props: SystemVoiceSettingsProps) {
  const prefs = useSyncExternalStore(
    subscribeReadAloudPreferences,
    readReadAloudPreferences,
    readReadAloudPreferences,
  );
  const systemVoices = useSystemVoices(props.preferredLanguage);
  const sampleReader = useReadAloud({
    sourceId: "voice-settings-sample",
    originLabel: "Voice sample",
  });

  const missing = systemVoices.loaded && systemVoices.resolution.status === "missing";

  const voiceOptions: Array<OctantSelectOption> = [
    {
      id: AUTOMATIC_VOICE,
      label: "Automatic",
      choiceDetail: "Prefers a verified voice on this computer for your language.",
    },
    ...systemVoices.voices.map((voice) => ({
      id: voice.voiceURI,
      label: voice.name,
      group: formatLanguageAndRegion(voice.lang),
      choiceDetail: voice.localService
        ? `${formatLanguageAndRegion(voice.lang)} · On this computer`
        : `${formatLanguageAndRegion(voice.lang)} · System network voice`,
    })),
    ...(missing && systemVoices.saved !== undefined
      ? [
          {
            id: MISSING_VOICE,
            label: `${systemVoices.saved.name} (unavailable)`,
            disabled: true,
          },
        ]
      : []),
  ];

  const selectedVoiceValue =
    systemVoices.saved === undefined
      ? AUTOMATIC_VOICE
      : missing
        ? MISSING_VOICE
        : systemVoices.saved.voiceURI;

  const activeSystemVoice =
    systemVoices.resolution.status === "matched"
      ? systemVoices.resolution.voice
      : systemVoices.resolution.status === "missing"
        ? systemVoices.resolution.fallback
        : systemVoices.resolution.voice;

  const voiceDescription =
    !systemVoices.loaded && systemVoices.voices.length === 0
      ? "Checking voices on this computer…"
      : systemVoices.resolution.status === "missing"
        ? systemVoices.resolution.notice
        : activeSystemVoice === undefined
          ? "No system voice is listed right now. Read aloud will use this computer's default if one becomes available."
          : activeSystemVoice.localService
            ? `Uses ${activeSystemVoice.name} (${formatLanguageAndRegion(activeSystemVoice.lang)}) on this computer; no text leaves it.`
            : `Uses ${activeSystemVoice.name} (${formatLanguageAndRegion(activeSystemVoice.lang)}), a system network voice provided by this operating system.`;

  const sampleLanguage = activeSystemVoice?.lang ?? props.preferredLanguage;

  return (
    <>
      {props.usingSystemVoice && systemVoices.supported ? (
        <SettingRow
          description={<span role="status">{voiceDescription}</span>}
          label="This computer's voice"
          scope="app"
          settingId="system-voice"
        >
          <div className="voice-settings__test-controls">
            <OctantButton
              aria-label="Refresh system voices"
              onClick={systemVoices.refresh}
              size="icon"
              title="Refresh system voices"
              type="button"
              variant="ghost"
            >
              <RefreshCw aria-hidden="true" size={16} />
            </OctantButton>
            <OctantSelectField
              aria-label="This computer's voice"
              className="settings-view__select window-no-drag"
              onValueChange={(value) => {
                if (value === MISSING_VOICE) return;
                if (value === AUTOMATIC_VOICE) {
                  systemVoices.selectVoice(undefined);
                  return;
                }
                const picked = systemVoices.voices.find((voice) => voice.voiceURI === value);
                if (picked !== undefined) systemVoices.selectVoice(picked);
              }}
              options={voiceOptions}
              value={selectedVoiceValue}
            />
            {sampleReader.active ? (
              <OctantButton onClick={sampleReader.stop} size="sm" type="button" variant="secondary">
                <Stop aria-hidden="true" size={16} weight="fill" />
                <span>Stop sample</span>
              </OctantButton>
            ) : (
              <OctantButton
                disabled={systemVoices.loaded && systemVoices.voices.length === 0}
                onClick={() => {
                  void sampleReader.speak(sampleTextForLanguage(sampleLanguage), {
                    mode: "full",
                    canSwitchMode: false,
                    originLabel: "Voice sample",
                    ...(activeSystemVoice === undefined
                      ? {}
                      : {
                          voiceOverride: {
                            voiceURI: activeSystemVoice.voiceURI,
                            name: activeSystemVoice.name,
                            lang: activeSystemVoice.lang,
                            localService: activeSystemVoice.localService,
                          },
                        }),
                  });
                }}
                size="sm"
                type="button"
                variant="secondary"
              >
                <Volume2 aria-hidden="true" size={16} />
                <span>Sample</span>
              </OctantButton>
            )}
          </div>
        </SettingRow>
      ) : null}

      <SettingRow
        description="How fast replies are read aloud on this computer."
        label="Reading speed"
        scope="app"
        settingId="read-aloud-speed"
      >
        <OctantSelectField
          aria-label="Reading speed"
          className="settings-view__select window-no-drag"
          onValueChange={(value) => {
            const parsed = Number(value);
            if (Number.isFinite(parsed)) writeReadAloudPreferences({ speed: parsed });
          }}
          options={SPEED_OPTIONS}
          value={String(prefs.speed)}
        />
      </SettingRow>

      <SettingRow
        description="Choose full text or a short spoken update that skips code, diffs, raw links and secrets without another agent turn."
        label="Read aloud style"
        scope="app"
        settingId="read-aloud-style"
      >
        <OctantSelectField
          aria-label="Read aloud style"
          className="settings-view__select window-no-drag"
          onValueChange={(value) => {
            const mode: ReadAloudMode = value === "brief" ? "brief" : "full";
            writeReadAloudPreferences({ mode });
          }}
          options={MODE_OPTIONS}
          value={prefs.mode}
        />
      </SettingRow>
    </>
  );
}
