import {
  decodeHostAnswer,
  type SpeechFailureCategory,
  SpeechFailureResponse,
  SPEECH_SYNTHESIS_MAX_AUDIO_BYTES,
  SpeechStatusResponse,
  SpeechTranscript,
} from "@octant/contracts";
import type { MobileRemoteTransport } from "./mobileInboxClient";

const STATUS_PATH = "/api/speech/status";
const TRANSCRIPTIONS_PATH = "/api/speech/transcriptions";
const SYNTHESIS_PATH = "/api/speech/synthesis";

export type MobileTranscriptionReadiness = "ready" | "unconfigured" | "unavailable";

export interface MobileSpeechReadiness {
  readonly transcription: MobileTranscriptionReadiness;
  readonly synthesis: MobileTranscriptionReadiness;
}

/** What the computer says of its own Voice, or `undefined` when it gave no answer to read. */
export async function readMobileSpeechStatus(input: {
  readonly transport: MobileRemoteTransport;
  readonly signal?: AbortSignal;
}): Promise<SpeechStatusResponse | undefined> {
  try {
    const response = await input.transport.authenticatedFetch({
      method: "GET",
      path: STATUS_PATH,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    if (!response.ok) return undefined;
    return decodeHostAnswer(SpeechStatusResponse)(await response.json());
  } catch {
    return undefined;
  }
}

/**
 * Whether the paired computer will transcribe a clip from this phone, and read
 * a reply aloud to it, right now. Anything but the host's own `ready` reads as
 * not ready, so the phone never offers a control the host would refuse; a host
 * that has no read-aloud for this device says `unavailable`, as an older one
 * does for every device.
 */
export async function readMobileSpeechReadiness(input: {
  readonly transport: MobileRemoteTransport;
  readonly signal?: AbortSignal;
}): Promise<MobileSpeechReadiness> {
  const status = await readMobileSpeechStatus(input);
  return {
    transcription: status?.transcription.status ?? "unavailable",
    synthesis: status?.synthesis.status ?? "unavailable",
  };
}

/** Whether the paired computer will transcribe a clip from this phone right now. */
export async function readMobileTranscriptionReadiness(input: {
  readonly transport: MobileRemoteTransport;
  readonly signal?: AbortSignal;
}): Promise<MobileTranscriptionReadiness> {
  return (await readMobileSpeechReadiness(input)).transcription;
}

export type MobileTranscriptionResult =
  | { readonly status: "transcribed"; readonly text: string }
  | {
      readonly status: "refused";
      readonly category: SpeechFailureCategory;
      readonly message: string;
      readonly retryAfterMs?: number;
    };

/**
 * Sends one recorded clip to the paired computer's Voice endpoint and returns
 * the text. The clip goes as the same multipart upload the desktop sends, so
 * the host applies one set of sniffing and bounds to both. The caller owns the
 * audio and discards it whatever this returns.
 */
export async function transcribeMobileClip(input: {
  readonly transport: MobileRemoteTransport;
  readonly audio: Uint8Array;
  readonly mediaType: string;
  readonly signal?: AbortSignal;
}): Promise<MobileTranscriptionResult> {
  const boundary = `octant-voice-${globalThis.crypto.randomUUID()}`;
  let response: Response;
  try {
    response = await input.transport.authenticatedFetch({
      method: "POST",
      path: TRANSCRIPTIONS_PATH,
      body: multipartClip(boundary, input.audio, input.mediaType),
      contentType: `multipart/form-data; boundary=${boundary}`,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
  } catch {
    return {
      status: "refused",
      category: input.signal?.aborted === true ? "interrupted" : "unavailable",
      message: "Could not reach the computer to transcribe the recording.",
    };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  if (response.ok) {
    try {
      return { status: "transcribed", text: decodeHostAnswer(SpeechTranscript)(body).text };
    } catch {
      return {
        status: "refused",
        category: "protocol",
        message: "The computer returned a transcript this app cannot read.",
      };
    }
  }
  try {
    const failure = decodeHostAnswer(SpeechFailureResponse)(body);
    return {
      status: "refused",
      category: failure.category,
      message: failure.error,
      ...(failure.retryAfterMs === undefined ? {} : { retryAfterMs: failure.retryAfterMs }),
    };
  } catch {
    return {
      status: "refused",
      category: "unavailable",
      message: "The computer did not transcribe the recording.",
    };
  }
}

export type MobileSynthesisResult =
  | { readonly status: "audio"; readonly audio: Uint8Array; readonly mediaType: string }
  | {
      readonly status: "refused";
      readonly category: SpeechFailureCategory;
      readonly message: string;
      readonly retryAfterMs?: number;
    };

/**
 * Asks the paired computer to read one piece of a reply aloud on its own Voice
 * endpoint and returns the audio. The caller keeps the bytes only while they
 * play, and sends a piece the host accepts (at most 4,096 characters).
 */
export async function synthesizeMobileReply(input: {
  readonly transport: MobileRemoteTransport;
  readonly text: string;
  readonly signal?: AbortSignal;
}): Promise<MobileSynthesisResult> {
  let response: Response;
  try {
    response = await input.transport.authenticatedFetch({
      method: "POST",
      path: SYNTHESIS_PATH,
      contentType: "application/json",
      body: JSON.stringify({ text: input.text, format: "mp3" }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
  } catch {
    return {
      status: "refused",
      category: input.signal?.aborted === true ? "interrupted" : "unavailable",
      message: "Could not reach the computer to read the reply aloud.",
    };
  }
  if (response.ok) {
    const mediaType = response.headers.get("content-type") ?? "";
    try {
      const audio = new Uint8Array(await response.arrayBuffer());
      if (
        mediaType.startsWith("audio/") &&
        audio.byteLength > 0 &&
        audio.byteLength <= SPEECH_SYNTHESIS_MAX_AUDIO_BYTES
      ) {
        return { status: "audio", audio, mediaType };
      }
    } catch {
      // Falls through to the protocol refusal below.
    }
    return {
      status: "refused",
      category: "protocol",
      message: "The computer returned audio this app cannot play.",
    };
  }
  try {
    const failure = decodeHostAnswer(SpeechFailureResponse)(await response.json());
    return {
      status: "refused",
      category: failure.category,
      message: failure.error,
      ...(failure.retryAfterMs === undefined ? {} : { retryAfterMs: failure.retryAfterMs }),
    };
  } catch {
    return {
      status: "refused",
      category: "unavailable",
      message: "The computer did not read the reply aloud.",
    };
  }
}

function multipartClip(boundary: string, audio: Uint8Array, mediaType: string): Uint8Array {
  const encoder = new TextEncoder();
  const head = encoder.encode(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="audio"; filename="recording"\r\n` +
      `Content-Type: ${mediaType}\r\n\r\n`,
  );
  const tail = encoder.encode(`\r\n--${boundary}--\r\n`);
  const body = new Uint8Array(head.byteLength + audio.byteLength + tail.byteLength);
  body.set(head, 0);
  body.set(audio, head.byteLength);
  body.set(tail, head.byteLength + audio.byteLength);
  return body;
}
