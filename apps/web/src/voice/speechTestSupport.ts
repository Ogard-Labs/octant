import { SpeechClientFailure, type SpeechClient } from "@octant/client-runtime/speech-client";
import type {
  ProviderInstance,
  SpeechCapabilityStatus,
  SpeechStatusResponse,
  VoiceSettings,
} from "@octant/contracts";
import { vi } from "vitest";

export const SPEECH_TEST_INSTANCE_ID = "00000000-0000-4000-8000-00000000c001";
const now = "2026-09-05T10:00:00.000Z";

/** One enabled OpenAI-compatible instance, the only kind voice resolves against. */
export function speechTestInstances(): ReadonlyArray<ProviderInstance> {
  return [
    {
      id: SPEECH_TEST_INSTANCE_ID as never,
      displayName: "Speech endpoint",
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1 as never,
      createdAt: now as never,
      updatedAt: now as never,
      driverKind: "openai-compatible",
      configuration: {
        kind: "openai-compatible-http",
        baseUrl: "https://speech.example/v1",
        authentication: "bearer",
        protocol: "auto",
        manualModelIds: [],
      },
    },
  ];
}

export function speechTestSettings(
  directions: {
    readonly transcription?: boolean;
    readonly synthesis?: boolean;
    readonly expressivePlayback?: boolean;
  } = {
    transcription: true,
  },
): VoiceSettings {
  return {
    ...(directions.transcription === true
      ? {
          transcription: {
            providerInstanceId: SPEECH_TEST_INSTANCE_ID as never,
            modelId: "whisper-1" as never,
          },
        }
      : {}),
    ...(directions.synthesis === true
      ? {
          synthesis: {
            providerInstanceId: SPEECH_TEST_INSTANCE_ID as never,
            modelId: "gpt-4o-mini-tts" as never,
            voice: "alloy" as never,
          },
        }
      : {}),
    ...(directions.expressivePlayback === true
      ? {
          expressivePlayback: {
            providerInstanceId: SPEECH_TEST_INSTANCE_ID as never,
            modelId: "gpt-realtime-2.1-mini" as never,
            voice: "marin" as never,
          },
        }
      : {}),
  };
}

export function fakeSpeechClient(
  behaviour: {
    readonly transcript?: string;
    readonly transcribeFailure?: SpeechClientFailure;
    readonly expressiveFailure?: SpeechClientFailure;
    readonly expressiveStatus?: SpeechCapabilityStatus;
    readonly status?: SpeechClient["status"];
  } = {},
) {
  const transcribe = vi.fn(async () => {
    if (behaviour.transcribeFailure !== undefined) throw behaviour.transcribeFailure;
    return { text: behaviour.transcript ?? "hello from the microphone" };
  });
  const synthesize = vi.fn(async () => ({
    bytes: new Blob([Uint8Array.from([1, 2, 3])], { type: "audio/mpeg" }),
    mediaType: "audio/mpeg",
  }));
  const synthesizeExpressive = vi.fn(async () => {
    if (behaviour.expressiveFailure !== undefined) throw behaviour.expressiveFailure;
    return {
      bytes: new Blob([Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4])], {
        type: "audio/wav",
      }),
      mediaType: "audio/wav",
    };
  });
  const status: SpeechClient["status"] =
    behaviour.status ??
    (behaviour.expressiveStatus !== undefined
      ? async (): Promise<SpeechStatusResponse> => ({
          transcription: {
            status: "unconfigured",
            settingsTarget: { section: "voice", setting: "transcription" as never },
          },
          synthesis: {
            status: "unconfigured",
            settingsTarget: { section: "voice", setting: "synthesis" as never },
          },
          expressivePlayback: behaviour.expressiveStatus,
        })
      : async () => {
          throw new Error("status is decided locally in these tests");
        });
  const client: SpeechClient = {
    status,
    transcribe: transcribe as unknown as SpeechClient["transcribe"],
    synthesize: synthesize as unknown as SpeechClient["synthesize"],
    synthesizeExpressive: synthesizeExpressive as unknown as NonNullable<
      SpeechClient["synthesizeExpressive"]
    >,
    localEngine: async () => ({ status: "unsupported", reason: "Not a Mac." }),
    downloadLocalModel: async () => ({ status: "unsupported", reason: "Not a Mac." }),
  };
  return { client, transcribe, synthesize, synthesizeExpressive };
}

/**
 * A MediaRecorder stand-in: `start` marks it live, `stop` hands one chunk to
 * `ondataavailable` and then fires `onstop`, the order the real API promises.
 */
export class FakeMediaRecorder {
  static instances: Array<FakeMediaRecorder> = [];
  static isTypeSupported = () => true;
  state: "inactive" | "recording" = "inactive";
  readonly mimeType = "audio/webm";
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  readonly stream: MediaStream;

  constructor(stream: MediaStream) {
    this.stream = stream;
    FakeMediaRecorder.instances.push(this);
  }

  start() {
    this.state = "recording";
  }

  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 7])]) });
    this.onstop?.();
  }
}

/** Installs a granting microphone and the fake recorder; returns the stop spy of the track. */
export function installFakeMicrophone(options: { readonly deny?: boolean } = {}) {
  FakeMediaRecorder.instances = [];
  const stopTrack = vi.fn();
  const stream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream;
  const getUserMedia = vi.fn(async () => {
    if (options.deny === true) {
      const error = new Error("denied");
      error.name = "NotAllowedError";
      throw error;
    }
    return stream;
  });
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia },
  });
  return { getUserMedia, stopTrack };
}

/** Every reader of a fake microphone's level, newest last, and how loud it hears each sample. */
export interface FakeVoiceLevel {
  /** Every sample's strength from here on, 0 (nothing) to 1 (full scale). */
  strength: number;
  readonly readers: Array<{ readonly stream: unknown; closed: boolean }>;
}

/** Stands in for the browser's audio graph; `uninstallFakeMicrophone` takes it away again. */
export function installFakeVoiceLevel(): FakeVoiceLevel {
  const level: FakeVoiceLevel = { strength: 0, readers: [] };
  class FakeAudioContext {
    state = "running";
    readonly #reader = { stream: undefined as unknown, closed: false };
    createAnalyser() {
      return {
        fftSize: 32,
        getFloatTimeDomainData: (samples: Float32Array) => samples.fill(level.strength),
      };
    }
    createMediaStreamSource(stream: unknown) {
      this.#reader.stream = stream;
      level.readers.push(this.#reader);
      return { connect: () => undefined };
    }
    async close() {
      if (this.state === "closed") throw new Error("The audio context is already closed.");
      this.state = "closed";
      this.#reader.closed = true;
    }
  }
  vi.stubGlobal("AudioContext", FakeAudioContext);
  return level;
}

export function uninstallFakeMicrophone() {
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined });
}
