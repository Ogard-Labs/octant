import { createContext, type ComponentType } from "react";
import { lazyOr } from "../lib/lazyOr";
import { OctantIconButton } from "../ui/base/OctantButton";
import { X } from "../ui/icons";

/**
 * One dictation a composer's microphone has under way, as the composer around
 * it needs it: what the pill shows, and that Send waits.
 */
export interface ComposerDictation {
  readonly phase: "starting" | "recording" | "transcribing";
  /** When the recording began, while one runs. */
  readonly startedAt?: number | undefined;
  /**
   * Hands over how loud the recording is, 0 to 1, until the returned function
   * is called; `undefined` where no level can be read.
   */
  readonly listen?: ((heard: (level: number) => void) => (() => void) | undefined) | undefined;
  /** True when live streaming dictation is active for this capture. */
  readonly streaming?: boolean | undefined;
  /** Confirmed words from live streaming (still separate from the editable draft until finish). */
  readonly confirmedText?: string | undefined;
  /** Changing provisional words currently being recognized; replaced in place. */
  readonly provisionalText?: string | undefined;
  /** Optional interrupted status when confirmed words can be kept explicitly. */
  readonly interruptedNotice?: string | undefined;
  /** Explicitly appends confirmed words to the captured draft after an interruption. */
  readonly keepConfirmed?: (() => void) | undefined;
  /** How many times a send was asked for and refused, so the pill can say why. */
  readonly refusedSends: number;
  readonly refuseSend: () => void;
  /** Ends it and drops what was said. */
  readonly cancel: () => void;
}

/** Where the microphone tells its composer about the dictation it runs. */
export const ComposerDictationContext = createContext<
  ((dictation: ComposerDictation | undefined) => void) | undefined
>(undefined);

/**
 * Why Send waits: words the person has not seen yet are never sent, and a send
 * now would leave them behind in the next, empty draft.
 */
export function dictationHoldsSend(dictation: ComposerDictation): string {
  return dictation.phase === "transcribing" ? "Turning speech into text…" : "Stop dictating first";
}

export interface DictationPillProps {
  readonly dictation: ComposerDictation;
}

const loadPill = async (): Promise<ComponentType<DictationPillProps>> =>
  (await import("./DictationPill")).DictationPill;

/** Asked for as the microphone is, so the pill is there by the time it records. */
export function preloadDictationPill(): void {
  loadPill().catch(() => undefined);
}

/** What the line says without its bars: why Send waits only once it was asked for. */
function dictationWords(dictation: ComposerDictation): string {
  if (dictation.phase === "transcribing" || dictation.refusedSends > 0)
    return dictationHoldsSend(dictation);
  return dictation.phase === "starting" ? "Starting microphone…" : "Recording";
}

/**
 * The recording's own line, in the pill's place. Its code loads with the first
 * dictation; until then, and where it cannot, the same shape still says that
 * the microphone is live and still ends it.
 */
export function PlainDictationPill({ dictation }: DictationPillProps) {
  return (
    <div className="thread-pill composer-notice dictation-pill">
      <span className="thread-pill__words" role="status">
        {dictationWords(dictation)}
      </span>
      <OctantIconButton label="Cancel dictating" onClick={dictation.cancel} type="button">
        <X aria-hidden="true" size={16} />
      </OctantIconButton>
    </div>
  );
}

export const DictationPill = lazyOr<DictationPillProps>(loadPill, PlainDictationPill);
