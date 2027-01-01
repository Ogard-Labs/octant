import {
  decodeSpeechFailureResponse,
  decodeSpeechLocalEngineStatus,
  decodeSpeechStatusResponse,
  decodeSpeechSynthesisRequest,
  decodeSpeechTranscript,
  decodeSpeechTranscriptionLanguage,
  SPEECH_LOCAL_MAX_PCM_BYTES,
  SPEECH_LOCAL_WAV_HEADER_BYTES,
  SPEECH_TRANSCRIPTION_MAX_AUDIO_BYTES,
  type ProviderFailure,
  type ProviderInstance,
  type SettingsDeepLink,
  type SpeechEndpointRef,
  type SpeechFailureResponse,
  type SpeechSynthesisEndpointRef,
  type SpeechTranscriptionLanguage,
  type VoiceSettings,
} from "@octant/contracts";
import {
  admitRemoteSynthesis,
  admitRemoteTranscription,
  LOCAL_SPEECH_PAIRED_REASON,
  localSpeechProblem,
  PAIRED_READ_ALOUD_REASON,
  pairedDeviceSpeechStatusOf,
  REMOTE_TRANSCRIPTION_MAX_AUDIO_BYTES,
  resolveSpeechEndpoint,
  resolveTranscriptionEndpoint,
  speechStatusOf,
  VOICE_SYNTHESIS_TARGET,
  VOICE_TRANSCRIPTION_TARGET,
  type RemoteSynthesisEntry,
  type SpeechEndpointResolution,
} from "@octant/domain";
import type { ProviderCredentialResolver } from "../providers/credentialBrokerClient";
import type { CompatibleFetch } from "../providers/openAiCompatibleEndpoint";
import {
  isAgentGrantSession,
  principalActsAsHostPerson,
  type ClientPrincipal,
} from "../clientPrincipal";
import { authenticateRoutePrincipal } from "../principalRouteContext";
import { isLoopbackHostname } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import { createAppleSpeechEngine, type AppleSpeechEngine } from "./appleSpeechEngine";
import {
  makeOpenAiCompatibleSpeechAdapter,
  transcriptionPreferencesOf,
  type SpeechAdapter,
} from "./speechAdapter";
import { readLocalSpeechPcm, sniffSpeechAudioMediaType } from "./speechAudio";
import type { SpeechGates } from "./speechGates";

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
const STATUS_PATH = "/api/speech/status";
const TRANSCRIPTIONS_PATH = "/api/speech/transcriptions";
const SYNTHESIS_PATH = "/api/speech/synthesis";
const LOCAL_ENGINE_PATH = "/api/speech/local-engine";
// Multipart framing around a maximal clip: boundaries, part headers, model
// and language fields. Anything beyond this is refused before it is buffered.
const TRANSCRIPTION_BODY_LIMIT = SPEECH_TRANSCRIPTION_MAX_AUDIO_BYTES + 65_536;
const LOCAL_CLIP_LIMIT = SPEECH_LOCAL_MAX_PCM_BYTES + SPEECH_LOCAL_WAV_HEADER_BYTES;
const PAIRED_TRANSCRIPTION_BODY_LIMIT = REMOTE_TRANSCRIPTION_MAX_AUDIO_BYTES + 65_536;
const SYNTHESIS_BODY_LIMIT = 65_536;

export interface SpeechRouteDependencies {
  readonly gates: SpeechGates;
  readonly readVoiceSettings: () => VoiceSettings;
  readonly listInstances: () => ReadonlyArray<ProviderInstance>;
  /** Strict for the host now: a voice request belongs to no thread or Project. */
  readonly readStrict: () => boolean;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly credentialResolver?: ProviderCredentialResolver;
  readonly fetch?: CompatibleFetch;
  /** Speech to text on this computer; absent where the host was started without it. */
  readonly localEngine?: AppleSpeechEngine;
  /** Test seam: replace the adapter the route would build for a ready endpoint. */
  readonly makeAdapter?: (
    resolution: SpeechEndpointResolution & { status: "ready" },
  ) => SpeechAdapter;
  readonly now?: () => number;
}

/**
 * The host's voice surface: honest status, speech to text, and text to speech.
 *
 * Every request needs a live window capability; the endpoint each direction
 * uses is resolved from Voice settings against the registry on every call, so
 * a removed or disabled instance refuses with the Settings link that fixes it
 * rather than falling back to another instance. Audio bytes and transcripts
 * pass through and are never journaled or stored: the caller decides what to
 * do with a transcript, and a composer that receives one still needs the
 * person to send it.
 *
 * A paired device reaches status and transcription, and a device the host's own
 * person paired at Full also reaches read-aloud; every other device is told
 * read-aloud is unavailable and refused it if it asks anyway. Each device sends
 * one clip or one reply piece at a time, and paired devices together leave one
 * host slot per direction for the computer's own windows, so phones cannot
 * crowd out local dictation or read-aloud. Dictation always has a per-device
 * budget; read-aloud has one only under Strict. A budget is counted in memory
 * from admission.
 *
 * With the on-device engine chosen in Voice settings, dictation in this
 * computer's own windows runs there and no endpoint is called for anyone: a
 * paired device is refused, and an engine that cannot answer fails the request.
 */
export function createSpeechRouteHandler(dependencies: SpeechRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  const { gates } = dependencies;
  const localEngine = dependencies.localEngine ?? createAppleSpeechEngine();
  // Admission times per paired device inside the budget window, and the
  // devices with a clip being transcribed now. Nothing here outlives the
  // process: a restart is the owner's act and starts every budget afresh.
  const pairedClipAdmissions = new Map<string, ReadonlyArray<number>>();
  const pairedClipsInFlight = new Set<string>();
  // The same for read-aloud, counted in characters because synthesis is billed
  // by them.
  const pairedSynthesisAdmissions = new Map<string, ReadonlyArray<RemoteSynthesisEntry>>();
  const pairedSynthesesInFlight = new Set<string>();
  const adapterFor =
    dependencies.makeAdapter ??
    ((resolution) =>
      makeOpenAiCompatibleSpeechAdapter({
        instance: resolution.instance,
        transcriptionPreferences: transcriptionPreferencesOf(dependencies.readVoiceSettings()),
        now,
        ...(dependencies.credentialResolver === undefined
          ? {}
          : { credentialResolver: dependencies.credentialResolver }),
        ...(dependencies.fetch === undefined ? {} : { fetch: dependencies.fetch }),
      }));

  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/speech/")) return undefined;

    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname)) {
      return refuse("Speech API requests must use loopback.", "invalid", 400, origin);
    }
    if (origin !== null && !isAllowedOrigin(origin)) {
      return refuse("Renderer origin is not allowed.", "invalid", 400, origin);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    let principal: ClientPrincipal;
    try {
      principal = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      }).principal;
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return refuse("Speech request is unauthorized.", "invalid", 401, origin);
      }
      return refuse("Speech request is invalid.", "invalid", 400, origin);
    }

    const pairedDeviceId =
      principal.kind === "remote-device" ? String(principal.deviceId) : undefined;

    // A device the host's own person paired at Full is judged as the person.
    // An agent grant never is: its session carries the person's level but not
    // the person's seat at the computer.
    const mayReadAloud = principalActsAsHostPerson(principal) && !isAgentGrantSession(principal);

    if (url.pathname === STATUS_PATH && request.method === "GET") {
      const settings = dependencies.readVoiceSettings();
      const clock = { now: now() };
      const status =
        pairedDeviceId !== undefined
          ? pairedDeviceSpeechStatusOf(
              settings,
              dependencies.listInstances(),
              { actsAsHostPerson: mayReadAloud },
              clock,
            )
          : speechStatusOf(
              settings,
              dependencies.listInstances(),
              settings.transcriptionEngine === undefined
                ? undefined
                : await localEngine.status(settings.language),
              clock,
            );
      return json(decodeSpeechStatusResponse(status), 200, origin);
    }

    if (url.pathname === LOCAL_ENGINE_PATH) {
      if (pairedDeviceId !== undefined) {
        return refuse(LOCAL_SPEECH_PAIRED_REASON, "unsupported", 403, origin);
      }
      let language: SpeechTranscriptionLanguage | undefined;
      const named = url.searchParams.get("language");
      if (named !== null) {
        try {
          language = decodeSpeechTranscriptionLanguage(named);
        } catch {
          return refuse("The language is not a language tag.", "invalid", 400, origin);
        }
      }
      if (request.method === "GET") {
        return json(decodeSpeechLocalEngineStatus(await localEngine.status(language)), 200, origin);
      }
      if (request.method === "POST") {
        return json(
          decodeSpeechLocalEngineStatus(await localEngine.download(language)),
          202,
          origin,
        );
      }
    }

    if (url.pathname === TRANSCRIPTIONS_PATH && request.method === "POST") {
      return transcribe(request, origin, pairedDeviceId);
    }

    if (url.pathname === SYNTHESIS_PATH && request.method === "POST") {
      if (!mayReadAloud) {
        return refuse(PAIRED_READ_ALOUD_REASON, "unsupported", 403, origin);
      }
      return synthesize(request, origin, pairedDeviceId);
    }

    return refuse("Speech request is invalid.", "invalid", 405, origin);
  };

  async function transcribe(
    request: Request,
    origin: string | null,
    pairedDeviceId: string | undefined,
  ): Promise<Response> {
    const settings = dependencies.readVoiceSettings();
    const local = settings.transcriptionEngine !== undefined;
    if (local && pairedDeviceId !== undefined) {
      return refuseTranscription(LOCAL_SPEECH_PAIRED_REASON, origin);
    }
    const resolution = resolveTranscriptionEndpoint(settings, dependencies.listInstances(), {
      now: now(),
    });
    if (!local && resolution.status !== "ready") {
      return refuseEndpoint(resolution, VOICE_TRANSCRIPTION_TARGET, origin);
    }
    const bounds = local
      ? {
          body: LOCAL_CLIP_LIMIT + 65_536,
          audio: LOCAL_CLIP_LIMIT,
          message: "The recording is longer than two minutes.",
        }
      : pairedDeviceId === undefined
        ? {
            body: TRANSCRIPTION_BODY_LIMIT,
            audio: SPEECH_TRANSCRIPTION_MAX_AUDIO_BYTES,
            message: "The recording is larger than 10 MB.",
          }
        : {
            body: PAIRED_TRANSCRIPTION_BODY_LIMIT,
            audio: REMOTE_TRANSCRIPTION_MAX_AUDIO_BYTES,
            message: "The recording is longer than a phone clip may be.",
          };
    if (exceedsDeclaredLength(request, bounds.body)) {
      return refuse(bounds.message, "invalid", 413, origin);
    }
    if (pairedDeviceId !== undefined && pairedClipsInFlight.has(pairedDeviceId)) {
      return refuse(
        "This device is already sending a recording. Try again when it finishes.",
        "unavailable",
        503,
        origin,
      );
    }
    // Checked before admission so a busy refusal spends none of the budget.
    const release = gates.transcription.tryAcquire(
      pairedDeviceId === undefined ? "local" : "shared",
    );
    if (release === null) return busy(origin);
    if (pairedDeviceId !== undefined) {
      const admission = admitRemoteTranscription({
        recent: pairedClipAdmissions.get(pairedDeviceId) ?? [],
        now: now(),
      });
      pairedClipAdmissions.set(pairedDeviceId, admission.recent);
      if (admission.kind === "over-budget") {
        release();
        return json(
          decodeSpeechFailureResponse({
            error: "This device has used its voice allowance for now. Try again later.",
            category: "rate-limited",
            retryAfterMs: admission.retryAfterMs,
          } satisfies SpeechFailureResponse),
          429,
          origin,
        );
      }
      pairedClipsInFlight.add(pairedDeviceId);
    }
    try {
      let form: FormData;
      try {
        form = await request.formData();
      } catch {
        return refuse("Speech request must be multipart form data.", "invalid", 400, origin);
      }
      const audioPart = form.get("audio");
      if (!isBlob(audioPart)) {
        return refuse("Speech request must carry an audio part.", "invalid", 400, origin);
      }
      if (audioPart.size === 0) {
        return refuse("The recording is empty.", "invalid", 400, origin);
      }
      if (audioPart.size > bounds.audio) {
        return refuse(bounds.message, "invalid", 413, origin);
      }
      const audio = new Uint8Array(await audioPart.arrayBuffer());
      let language: SpeechTranscriptionLanguage | undefined;
      const languagePart = form.get("language");
      if (typeof languagePart === "string" && languagePart.length > 0) {
        try {
          language = decodeSpeechTranscriptionLanguage(languagePart);
        } catch {
          return refuse("The language hint is not a language tag.", "invalid", 400, origin);
        }
      }
      const result = await (resolution.status === "ready"
        ? transcribeAtEndpoint(resolution, audio, language, request.signal)
        : transcribeLocally(settings, audio, language, request.signal));
      if (result === undefined) {
        return refuse("The recording is not a supported audio format.", "invalid", 400, origin);
      }
      if (result.status === "unavailable") {
        return refuseTranscription(
          localSpeechProblem(result.engine) ?? "Apple Speech did not answer on this Mac.",
          origin,
        );
      }
      if (result.status === "failed") {
        return providerFailure(result.providerFailure, origin);
      }
      // The transcript is the person's words; no cache between here and the
      // composer keeps a copy.
      return new Response(JSON.stringify(decodeSpeechTranscript({ text: result.text })), {
        status: 200,
        headers: {
          ...corsHeaders(origin),
          "content-type": "application/json",
          "cache-control": "private, max-age=0, no-store",
        },
      });
    } finally {
      release();
      if (pairedDeviceId !== undefined) pairedClipsInFlight.delete(pairedDeviceId);
    }
  }

  /** `undefined` when the bytes are no audio the endpoint takes. */
  async function transcribeAtEndpoint(
    resolution: SpeechEndpointResolution & { status: "ready" },
    audio: Uint8Array,
    language: SpeechTranscriptionLanguage | undefined,
    signal: AbortSignal,
  ) {
    const mediaType = sniffSpeechAudioMediaType(audio);
    if (mediaType === undefined) return undefined;
    return adapterFor(resolution).transcribe({
      audio,
      mediaType,
      modelId: resolution.modelId,
      ...(language === undefined ? {} : { language }),
      signal,
    });
  }

  /** `undefined` when the bytes are not a clip in the shape the engine takes. */
  async function transcribeLocally(
    settings: VoiceSettings,
    audio: Uint8Array,
    named: SpeechTranscriptionLanguage | undefined,
    signal: AbortSignal,
  ) {
    const pcm = readLocalSpeechPcm(audio);
    if (pcm === undefined) return undefined;
    const preferences = transcriptionPreferencesOf(settings);
    const language = named ?? preferences.language;
    return localEngine.transcribe({
      pcm,
      ...(language === undefined ? {} : { language }),
      ...(preferences.dictionary === undefined ? {} : { dictionary: preferences.dictionary }),
      signal,
    });
  }

  async function synthesize(
    request: Request,
    origin: string | null,
    pairedDeviceId: string | undefined,
  ): Promise<Response> {
    const resolution = resolve(dependencies.readVoiceSettings().synthesis);
    if (resolution.status !== "ready") {
      return refuseEndpoint(resolution, VOICE_SYNTHESIS_TARGET, origin);
    }
    if (resolution.voice === undefined) {
      return refuseEndpoint(
        { status: "unavailable", reason: "The chosen voice is missing." },
        VOICE_SYNTHESIS_TARGET,
        origin,
      );
    }
    if (pairedDeviceId !== undefined && pairedSynthesesInFlight.has(pairedDeviceId)) {
      return refuse(
        "This device is already reading a reply aloud. Try again when it finishes.",
        "unavailable",
        503,
        origin,
      );
    }
    // Checked before admission so a busy refusal spends none of the budget.
    const release = gates.synthesis.tryAcquire(pairedDeviceId === undefined ? "local" : "shared");
    if (release === null) return busy(origin);
    try {
      const decoded = await readJson(request, SYNTHESIS_BODY_LIMIT);
      if (decoded.kind === "too-large") {
        return refuse("Request body is too large.", "invalid", 413, origin);
      }
      if (decoded.kind === "invalid") {
        return refuse("Request body must be valid JSON.", "invalid", 400, origin);
      }
      let body;
      try {
        body = decodeSpeechSynthesisRequest(decoded.value);
      } catch {
        return refuse("Speech synthesis request is invalid.", "invalid", 400, origin);
      }
      if (pairedDeviceId !== undefined && dependencies.readStrict()) {
        const admission = admitRemoteSynthesis({
          recent: pairedSynthesisAdmissions.get(pairedDeviceId) ?? [],
          characters: body.text.length,
          now: now(),
        });
        pairedSynthesisAdmissions.set(pairedDeviceId, admission.recent);
        if (admission.kind === "over-budget") {
          return json(
            decodeSpeechFailureResponse({
              error: "This device has used its read-aloud allowance for now. Try again later.",
              category: "rate-limited",
              retryAfterMs: admission.retryAfterMs,
            } satisfies SpeechFailureResponse),
            429,
            origin,
          );
        }
      }
      if (pairedDeviceId !== undefined) pairedSynthesesInFlight.add(pairedDeviceId);
      const result = await adapterFor(resolution).synthesize({
        text: body.text,
        modelId: resolution.modelId,
        voice: resolution.voice,
        format: body.format ?? "mp3",
        signal: request.signal,
      });
      if (result.status === "failed") {
        return providerFailure(result.providerFailure, origin);
      }
      return new Response(Uint8Array.from(result.bytes), {
        status: 200,
        headers: {
          ...corsHeaders(origin),
          "content-type": result.mediaType,
          "cache-control": "private, max-age=0, no-store",
        },
      });
    } finally {
      release();
      if (pairedDeviceId !== undefined) pairedSynthesesInFlight.delete(pairedDeviceId);
    }
  }

  function resolve(
    ref: SpeechEndpointRef | SpeechSynthesisEndpointRef | undefined,
  ): SpeechEndpointResolution {
    return resolveSpeechEndpoint(ref, dependencies.listInstances(), { now: now() });
  }
}

function refuseTranscription(reason: string, origin: string | null): Response {
  return json(
    decodeSpeechFailureResponse({
      error: reason,
      category: "unavailable",
      settingsTarget: VOICE_TRANSCRIPTION_TARGET,
    } satisfies SpeechFailureResponse),
    412,
    origin,
  );
}

function refuseEndpoint(
  resolution: Exclude<SpeechEndpointResolution, { status: "ready" }>,
  settingsTarget: SettingsDeepLink,
  origin: string | null,
): Response {
  const direction = settingsTarget.setting === "synthesis" ? "Text to speech" : "Transcription";
  return json(
    decodeSpeechFailureResponse({
      error:
        resolution.status === "unconfigured"
          ? `${direction} is not configured.`
          : `${direction} is unavailable: ${resolution.reason}`,
      // A removed or disabled instance is not the same problem as an empty
      // Voice setting, and a surface offers a different next step for each.
      category: resolution.status === "unconfigured" ? "unconfigured" : "unavailable",
      settingsTarget,
    } satisfies SpeechFailureResponse),
    412,
    origin,
  );
}

function providerFailure(failure: ProviderFailure, origin: string | null): Response {
  const status =
    failure.category === "rate-limited"
      ? 429
      : failure.category === "interrupted"
        ? 499
        : failure.category === "unsupported"
          ? 501
          : // A provider credential failure is not a window authority failure:
            // 401 here would start local session renewal instead of surfacing
            // the speech error.
            502;
  return json(
    decodeSpeechFailureResponse({
      error: failure.message,
      category: failure.category,
      ...(failure.retryAfterMs === undefined ? {} : { retryAfterMs: failure.retryAfterMs }),
    } satisfies SpeechFailureResponse),
    status,
    origin,
  );
}

function busy(origin: string | null): Response {
  return refuse(
    "Too many voice requests are already in progress. Try again shortly.",
    "unavailable",
    503,
    origin,
  );
}

function refuse(
  message: string,
  category: SpeechFailureResponse["category"],
  status: number,
  origin: string | null,
): Response {
  return json(
    decodeSpeechFailureResponse({ error: message, category } satisfies SpeechFailureResponse),
    status,
    origin,
  );
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "content-type": "application/json" },
  });
}

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    ...(origin === null ? {} : { "access-control-allow-origin": origin }),
    "access-control-allow-methods": METHODS,
    "access-control-allow-headers": HEADERS,
  };
}

function isAllowedOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.hostname === "127.0.0.1" || url.hostname === "localhost"
      : false;
  } catch {
    return false;
  }
}

function exceedsDeclaredLength(request: Request, limit: number): boolean {
  const header = request.headers.get("content-length");
  if (header === null) return false;
  const length = Number(header);
  return Number.isFinite(length) && length > limit;
}

function isBlob(value: unknown): value is Blob {
  return typeof value === "object" && value !== null && "arrayBuffer" in value && "size" in value;
}

async function readJson(
  request: Request,
  limit: number,
): Promise<
  | { readonly kind: "ok"; readonly value: unknown }
  | { readonly kind: "too-large" }
  | { readonly kind: "invalid" }
> {
  if (exceedsDeclaredLength(request, limit)) return { kind: "too-large" };
  try {
    const buffer = await request.arrayBuffer();
    if (buffer.byteLength > limit) return { kind: "too-large" };
    return { kind: "ok", value: JSON.parse(new TextDecoder().decode(buffer)) as unknown };
  } catch {
    return { kind: "invalid" };
  }
}
