import { useEffect, useState } from "react";
import { readMobileSpeechStatus, type MobileRemoteTransport } from "@octant/client-runtime";
import type { SpeechCapabilityStatus, SpeechStatusResponse } from "@octant/contracts";
import { useAppearance } from "../appearance/AppearanceContext";
import { READING_SPEEDS } from "../appearance/AppearanceStore";
import { ChoiceRow } from "../ui/ChoiceRow";
import { ListRow, ListSection } from "../ui/NativeChrome";

interface VoiceComputer {
  readonly hostId: string;
  readonly label: string;
  readonly transport: MobileRemoteTransport | undefined;
}

const SPEEDS = READING_SPEEDS.map((speed) => ({
  id: String(speed),
  label: speed === 1 ? "Normal" : `${speed}×`,
}));

/** What one computer can do, in the row's own few words. */
export function voiceStateWords(status: SpeechCapabilityStatus | undefined): {
  readonly value: string;
  readonly detail?: string;
} {
  if (status === undefined) return { value: "Not connected" };
  if (status.status === "ready") return { value: "Ready" };
  if (status.status === "unconfigured") return { value: "Not set up" };
  return { value: "Not available", detail: status.reason };
}

/** Which computers turn speech into text or read a reply aloud for this phone. */
export function VoiceSettings(props: {
  readonly computers: ReadonlyArray<VoiceComputer>;
  readonly refreshKey: string;
}) {
  const { preferences, setGeneral } = useAppearance();
  const statuses = useVoiceStatuses(props.computers, props.refreshKey);
  const rows = (kind: keyof SpeechStatusResponse) =>
    props.computers.map(({ hostId, label }, index) => {
      const answered = statuses.has(hostId);
      const { detail, value } = answered
        ? voiceStateWords(statuses.get(hostId)?.[kind])
        : { detail: undefined, value: "Checking…" };
      return (
        <ListRow
          detail={detail}
          key={hostId}
          label={label}
          last={index === props.computers.length - 1}
          testID={`mobile-voice-${kind}-${hostId}`}
          value={value}
        />
      );
    });
  return (
    <>
      <ListSection
        title="Dictation"
        footer="Speak a message with the microphone beside the message box. Set it up on the computer, in Settings › Voice, images & video."
      >
        {rows("transcription")}
      </ListSection>
      <ListSection
        title="Read aloud"
        footer="Listen to a reply with Read aloud under it. The computer’s own voice speaks."
      >
        {rows("synthesis")}
      </ListSection>
      <ListSection>
        <ChoiceRow
          label="Reading speed"
          onSelect={(id) => {
            const readingSpeed = READING_SPEEDS.find((speed) => String(speed) === id);
            if (readingSpeed !== undefined) setGeneral({ readingSpeed });
          }}
          options={SPEEDS}
          selected={String(preferences.readingSpeed ?? 1)}
          testID="mobile-voice-speed"
          title="Reading speed on this device"
        />
      </ListSection>
    </>
  );
}

/** Each computer's answer by host id; a computer that gave none holds `undefined`. */
function useVoiceStatuses(computers: ReadonlyArray<VoiceComputer>, refreshKey: string) {
  const [statuses, setStatuses] = useState<ReadonlyMap<string, SpeechStatusResponse | undefined>>(
    new Map(),
  );
  useEffect(() => {
    const controller = new AbortController();
    for (const { hostId, transport } of computers) {
      const asked =
        transport === undefined
          ? Promise.resolve(undefined)
          : readMobileSpeechStatus({ transport, signal: controller.signal });
      void asked.then((status) => {
        if (controller.signal.aborted) return;
        setStatuses((current) => new Map(current).set(hostId, status));
      });
    }
    return () => controller.abort();
  }, [computers, refreshKey]);
  return statuses;
}
