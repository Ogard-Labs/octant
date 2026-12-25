import { useContext, useEffect } from "react";
import { ComposerDictationContext } from "../voice/composerDictation";
import { MicrophoneButton } from "../voice/ComposerVoiceButton";

const noop = () => undefined;

/** What a sentence reads as, 0 to 1: three words, a breath, and three more. */
const SPOKEN = [
  0, 0, 0.05, 0.02, 0.2, 0.55, 0.8, 0.6, 0.35, 0.7, 0.9, 0.5, 0.25, 0.1, 0.45, 0.75, 1, 0.7, 0.4,
  0.2, 0.05, 0.02, 0, 0, 0.03, 0.15, 0.5, 0.85, 0.65, 0.3, 0.6, 0.95, 0.75, 0.45, 0.2, 0.08, 0.3,
  0.65, 0.9, 0.8, 0.5, 0.35, 0.6, 0.4, 0.2, 0.1, 0.3, 0.55,
];

/**
 * The microphone while a dictation runs, at a level and a time that hold
 * still: a scene has no microphone to read.
 */
export function SceneDictation(props: {
  readonly seconds: number;
  /** Nobody is heard, for long enough that the pill says so. */
  readonly silent?: boolean;
}) {
  const publish = useContext(ComposerDictationContext);
  const { seconds, silent = false } = props;
  useEffect(() => {
    publish?.({
      phase: "recording",
      startedAt: Date.now() - seconds * 1_000,
      listen: (heard) => {
        for (const level of silent ? SPOKEN.map(() => 0) : SPOKEN) heard(level);
        return noop;
      },
      refusedSends: 0,
      refuseSend: noop,
      cancel: noop,
    });
    return () => publish?.(undefined);
  }, [publish, seconds, silent]);
  return (
    <span className="composer-voice">
      <MicrophoneButton onPress={noop} phase="recording" />
    </span>
  );
}
