import { randomUUID } from "node:crypto";
import {
  decodeLiveVoiceSessionStartRequest,
  decodeLiveVoiceSessionStartResponse,
  decodeSpeechExpressiveRequest,
  decodeSpeechFailureResponse,
  decodeSpeechLocalEngineStatus,
  decodeSpeechStatusResponse,
  decodeSpeechStreamSessionStart,
  decodeSpeechStreamStartResponse,
  decodeSpeechSynthesisRequest,
  decodeSpeechTranscript,
  decodeSpeechTranscriptionLanguage,
  MISTRAL_VOXTRAL_VOICE_PRESETS,
  SPEECH_LOCAL_MAX_PCM_BYTES,
  SPEECH_LOCAL_WAV_HEADER_BYTES,
  SPEECH_STREAM_MAX_FRAME_BYTES,
  SPEECH_TRANSCRIPTION_MAX_AUDIO_BYTES,
  type ProviderFailure,
  type ProviderInstance,
  type SettingsDeepLink,
  type SpeechEndpointRef,
  type SpeechFailureResponse,
  type SpeechStreamEvent,
  type SpeechSynthesisEndpointRef,
  type SpeechTranscriptionLanguage,
  type VoiceCallTarget,
  type VoiceSettings,
} from "@octant/contracts";
import {
  admitRemoteSynthesis,
  admitRemoteTranscription,
  EXPRESSIVE_PLAYBACK_PAIRED_REASON,
  isElevenLabsApiBaseUrl,
  isMistralApiBaseUrl,
  LOCAL_SPEECH_PAIRED_REASON,
  localSpeechProblem,
  PAIRED_READ_ALOUD_REASON,
  pairedDeviceSpeechStatusOf,
  REMOTE_TRANSCRIPTION_MAX_AUDIO_BYTES,
  resolveExpressivePlaybackEndpoint,
  resolveSpeechEndpoint,
  resolveTranscriptionEndpoint,
  speechStatusOf,
  streamingTranscriptionRouteOf,
  subscriptionDescriptorIdOf,
  VOICE_EXPRESSIVE_PLAYBACK_TARGET,
  VOICE_SYNTHESIS_TARGET,
  VOICE_TRANSCRIPTION_TARGET,
  type CoordinatorVoiceEvidenceItem,
  type RemoteSynthesisEntry,
  type SpeechEndpointResolution,
} from "@octant/domain";
import { CoordinatorVoiceBriefingController } from "../coordinator/coordinatorVoiceBriefing";
import type { SubscriptionOAuthHost } from "@octant/provider-sdk/subscription-oauth";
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
import { listElevenLabsVoices } from "./elevenLabsSpeechAdapter";
import {
  makeOpenAiCompatibleSpeechAdapter,
  synthesizeExpressiveRealtime,
  transcriptionPreferencesOf,
  type ExpressiveRealtimeOptions,
  type SpeechAdapter,
  type SpeechSynthesisResult,
} from "./speechAdapter";
import {
  startLiveVoiceSession,
  type LiveVoiceSession,
  type LiveVoiceSessionEvent,
} from "./liveVoiceSessionAdapter";
import {
  startCloudSpeechStream,
  type SpeechStreamSession,
  type SpeechWebSocketFactory,
} from "./speechStreamAdapter";
import { readLocalSpeechPcm, sniffSpeechAudioMediaType } from "./speechAudio";
import type { SpeechGates } from "./speechGates";

const METHODS = "GET, POST, DELETE, OPTIONS";
const HEADERS =
  "content-type, x-octant-window-capability, x-octant-capture-revision, x-octant-frame-seq";
const STATUS_PATH = "/api/speech/status";
const TRANSCRIPTIONS_PATH = "/api/speech/transcriptions";
const TRANSCRIPTION_STREAMS_PATH = "/api/speech/transcriptions/streams";
const LIVE_SESSIONS_PATH = "/api/speech/live-sessions";
const VOICES_PATH = "/api/speech/voices";
const COORDINATOR_BRIEFING_PATH = "/api/speech/coordinator/briefing";
const COORDINATOR_FOLLOW_UP_PATH = "/api/speech/coordinator/follow-up";
const SYNTHESIS_PATH = "/api/speech/synthesis";
const EXPRESSIVE_PATH = "/api/speech/expressive";
const LOCAL_ENGINE_PATH = "/api/speech/local-engine";
// Multipart framing around a maximal clip: boundaries, part headers, model
// and language fields. Anything beyond this is refused before it is buffered.
const TRANSCRIPTION_BODY_LIMIT = SPEECH_TRANSCRIPTION_MAX_AUDIO_BYTES + 65_536;
const LOCAL_CLIP_LIMIT = SPEECH_LOCAL_MAX_PCM_BYTES + SPEECH_LOCAL_WAV_HEADER_BYTES;
const PAIRED_TRANSCRIPTION_BODY_LIMIT = REMOTE_TRANSCRIPTION_MAX_AUDIO_BYTES + 65_536;
const SYNTHESIS_BODY_LIMIT = 65_536;

export interface CoordinatorVoiceRoutePort {
  readonly readEvidence: (input: {
    readonly principal: ClientPrincipal;
    readonly mode: "checkout" | "folder";
    readonly coordinatorThreadId: string;
  }) => Promise<
    | { readonly ok: true; readonly items: ReadonlyArray<CoordinatorVoiceEvidenceItem> }
    | { readonly ok: false; readonly message: string; readonly status?: number }
  >;
  readonly sendToWorker: (input: {
    readonly principal: ClientPrincipal;
    readonly mode: "checkout" | "folder";
    readonly coordinatorThreadId: string;
    readonly workerId: string;
    readonly projectId: string;
    readonly text: string;
    readonly utteranceId: string;
  }) => Promise<
    | { readonly receiptId: string }
    | { readonly status: "uncertain" }
    | { readonly status: "refused"; readonly message: string }
  >;
}

export interface SpeechRouteDependencies {
  readonly gates: SpeechGates;
  readonly readVoiceSettings: () => VoiceSettings;
  readonly listInstances: () => ReadonlyArray<ProviderInstance>;
  /** Strict for the host now: a voice request belongs to no thread or Project. */
  readonly readStrict: () => boolean;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly credentialResolver?: ProviderCredentialResolver;
  readonly subscriptionOAuthHost?: SubscriptionOAuthHost;
  readonly fetch?: CompatibleFetch;
  /** Speech to text on this computer; absent where the host was started without it. */
  readonly localEngine?: AppleSpeechEngine;
  /** Test seam: replace the adapter the route would build for a ready endpoint. */
  readonly makeAdapter?: (
    resolution: SpeechEndpointResolution & { status: "ready" },
  ) => SpeechAdapter;
  /** Test seam: replace expressive Realtime playback synthesis on a ready OpenAI endpoint. */
  readonly synthesizeExpressive?: (
    options: ExpressiveRealtimeOptions,
  ) => Promise<SpeechSynthesisResult>;
  /** Test seam: replace the WebSocket constructor for authorized cloud live STT. */
  readonly createWebSocket?: SpeechWebSocketFactory;
  /**
   * Authoritative admission check for live voice sessions (verifying window
   * access, thread existence, Project binding, active lifecycle, and not Done)
   * BEFORE opening any potentially billable provider WebSocket.
   */
  readonly verifyCallTarget?: (input: {
    readonly principal: ClientPrincipal;
    readonly target: VoiceCallTarget;
  }) =>
    | Promise<
        | { readonly ok: true }
        | { readonly ok: false; readonly message: string; readonly status?: number }
      >
    | { readonly ok: true }
    | { readonly ok: false; readonly message: string; readonly status?: number };
  /** Idle timeout for live voice sessions with no client activity (default 60s). */
  readonly liveSessionIdleTimeoutMs?: number;
  /** Authoritative Code and Work coordinator voice briefing & follow-up port. */
  readonly coordinatorVoice?: CoordinatorVoiceRoutePort;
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
  interface ManagedStream {
    readonly sessionId: string;
    readonly ownerKey: string;
    readonly captureRevision: number;
    readonly routeKey: string;
    lastFrameSeq: number;
    readonly session: SpeechStreamSession;
    readonly bufferedEvents: Array<SpeechStreamEvent>;
    unsubscribe: () => void;
    readonly release: () => void;
    ssePush: ((event: SpeechStreamEvent) => void) | undefined;
    sseClose: (() => void) | undefined;
    closed: boolean;
  }
  interface ManagedLiveSession {
    readonly sessionId: string;
    readonly ownerKey: string;
    readonly startedAtMs: number;
    readonly session: LiveVoiceSession;
    readonly bufferedEvents: Array<LiveVoiceSessionEvent>;
    unsubscribe: () => void;
    ssePush: ((event: LiveVoiceSessionEvent) => void) | undefined;
    sseClose: (() => void) | undefined;
    sseKeepaliveTimer: ReturnType<typeof setInterval> | undefined;
    idleTimer: ReturnType<typeof setTimeout> | undefined;
    lastAudioSeq: number;
    closed: boolean;
  }
  const activeStreams = new Map<string, ManagedStream>();
  const activeLiveSessions = new Map<string, ManagedLiveSession>();
  let liveSessionStarting = false;
  const liveIdleTimeoutMs = dependencies.liveSessionIdleTimeoutMs ?? 60_000;
  interface ManagedCoordinatorVoice {
    latestItems: ReadonlyArray<CoordinatorVoiceEvidenceItem>;
    latestPrincipal: ClientPrincipal;
    readonly controller: CoordinatorVoiceBriefingController;
  }
  const coordinatorControllers = new Map<string, ManagedCoordinatorVoice>();

  function getOrCreateCoordinatorVoice(input: {
    readonly ownerKey: string;
    readonly mode: "checkout" | "folder";
    readonly coordinatorThreadId: string;
    readonly principal: ClientPrincipal;
    readonly items: ReadonlyArray<CoordinatorVoiceEvidenceItem>;
  }): ManagedCoordinatorVoice {
    const key = `${input.ownerKey}:${input.mode}:${input.coordinatorThreadId}`;
    const existing = coordinatorControllers.get(key);
    if (existing !== undefined) {
      existing.latestItems = input.items;
      existing.latestPrincipal = input.principal;
      return existing;
    }
    const port = dependencies.coordinatorVoice;
    const entry: ManagedCoordinatorVoice = {
      latestItems: input.items,
      latestPrincipal: input.principal,
      controller: new CoordinatorVoiceBriefingController({
        readEvidence: () => entry.latestItems,
        sendToWorker: async (dispatch) => {
          if (port === undefined) return { status: "uncertain" };
          return port.sendToWorker({
            principal: entry.latestPrincipal,
            mode: dispatch.mode,
            coordinatorThreadId: input.coordinatorThreadId,
            workerId: dispatch.workerId,
            projectId: dispatch.projectId,
            text: dispatch.text,
            utteranceId: dispatch.utteranceId,
          });
        },
      }),
    };
    coordinatorControllers.set(key, entry);
    return entry;
  }

  function teardownLiveSession(managed: ManagedLiveSession, endReason?: string): void {
    if (managed.closed) return;
    managed.closed = true;
    if (managed.idleTimer !== undefined) {
      clearTimeout(managed.idleTimer);
      managed.idleTimer = undefined;
    }
    if (managed.sseKeepaliveTimer !== undefined) {
      clearInterval(managed.sseKeepaliveTimer);
      managed.sseKeepaliveTimer = undefined;
    }
    activeLiveSessions.delete(managed.sessionId);
    // Notify any attached SSE listener of the terminal "ended" event BEFORE
    // unsubscribing and closing the stream so the client immediately stops capture.
    if (endReason !== undefined && managed.ssePush !== undefined) {
      managed.ssePush({
        kind: "ended",
        reason: endReason,
        connectedSeconds: Math.max(0, Math.round((now() - managed.startedAtMs) / 1_000)),
        mediaUsageKnown: false,
      });
    }
    managed.unsubscribe();
    if (endReason !== undefined) {
      managed.session.end(endReason);
    }
    managed.sseClose?.();
    managed.sseClose = undefined;
    managed.ssePush = undefined;
  }

  function bumpLiveSessionIdle(managed: ManagedLiveSession): void {
    if (managed.closed) return;
    if (managed.idleTimer !== undefined) clearTimeout(managed.idleTimer);
    managed.idleTimer = setTimeout(() => {
      teardownLiveSession(managed, "Live voice session closed after client inactivity.");
    }, liveIdleTimeoutMs);
  }

  function principalOwnerKey(principal: ClientPrincipal): string {
    if (principal.kind === "remote-device") return `device:${String(principal.deviceId)}`;
    return "local-window";
  }

  function routeKeyOf(settings: VoiceSettings, instances: ReadonlyArray<ProviderInstance>): string {
    if (settings.transcriptionEngine !== undefined) {
      return `local:${settings.transcriptionEngine}:${settings.language ?? ""}`;
    }
    if (settings.transcription !== undefined) {
      const id = String(settings.transcription.providerInstanceId);
      const instance = instances.find((candidate) => String(candidate.id) === id);
      if (instance === undefined || instance.driverKind !== "openai-compatible") {
        return `cloud:${id}:missing`;
      }
      const config = instance.configuration;
      return [
        "cloud",
        id,
        instance.enabled ? "enabled" : "disabled",
        config.baseUrl.trim(),
        config.authentication,
        subscriptionDescriptorIdOf(config) ?? "",
        String(settings.transcription.modelId),
        settings.language ?? "",
      ].join(":");
    }
    return "none";
  }

  function teardownStream(managed: ManagedStream, cancelReason?: string): void {
    if (managed.closed) return;
    managed.closed = true;
    activeStreams.delete(managed.sessionId);
    managed.unsubscribe();
    if (cancelReason !== undefined) {
      managed.session.cancel(cancelReason);
    }
    managed.sseClose?.();
    managed.sseClose = undefined;
    managed.ssePush = undefined;
    managed.release();
  }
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
        ...(dependencies.subscriptionOAuthHost === undefined
          ? {}
          : { subscriptionOAuthHost: dependencies.subscriptionOAuthHost }),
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

    if (url.pathname === VOICES_PATH && request.method === "GET") {
      if (pairedDeviceId !== undefined) {
        return refuse(
          "Provider voice discovery runs from this computer's windows.",
          "unsupported",
          403,
          origin,
        );
      }
      const instanceId = url.searchParams.get("providerInstanceId")?.trim() ?? "";
      if (instanceId.length === 0) {
        return refuse("A providerInstanceId query parameter is required.", "invalid", 400, origin);
      }
      const instance = dependencies
        .listInstances()
        .find((candidate) => String(candidate.id) === instanceId);
      if (
        instance === undefined ||
        instance.driverKind !== "openai-compatible" ||
        !instance.enabled
      ) {
        return refuse("The requested speech provider is unavailable.", "unavailable", 412, origin);
      }
      if (isElevenLabsApiBaseUrl(instance.configuration.baseUrl)) {
        const listed = await listElevenLabsVoices({
          instance,
          credentialResolver: dependencies.credentialResolver,
          fetch: dependencies.fetch,
          signal: request.signal,
        });
        if (listed.status === "failed") {
          return providerFailure(listed.providerFailure, origin);
        }
        return json({ voices: listed.voices }, 200, origin);
      }
      if (isMistralApiBaseUrl(instance.configuration.baseUrl)) {
        return json(
          {
            voices: MISTRAL_VOXTRAL_VOICE_PRESETS.map((preset) => ({
              id: preset.id,
              name: preset.label,
              language: preset.language,
              accent: "curated",
              requiresSampleConfirmation: true,
            })),
          },
          200,
          origin,
        );
      }
      return json({ voices: [] }, 200, origin);
    }

    if (url.pathname === TRANSCRIPTIONS_PATH && request.method === "POST") {
      return transcribe(request, origin, pairedDeviceId);
    }

    if (url.pathname === TRANSCRIPTION_STREAMS_PATH && request.method === "POST") {
      return startTranscriptionStream(request, origin, principal, pairedDeviceId);
    }

    if (url.pathname.startsWith(`${TRANSCRIPTION_STREAMS_PATH}/`)) {
      return handleTranscriptionStreamSubroute(url.pathname, request, origin, principal);
    }

    if (url.pathname === LIVE_SESSIONS_PATH && request.method === "POST") {
      return startLiveCallSessionRoute(request, origin, principal, pairedDeviceId);
    }

    if (url.pathname.startsWith(`${LIVE_SESSIONS_PATH}/`)) {
      return handleLiveSessionSubroute(url.pathname, request, origin, principal);
    }

    if (url.pathname === COORDINATOR_BRIEFING_PATH && request.method === "POST") {
      return handleCoordinatorBriefingRoute(request, origin, principal, pairedDeviceId);
    }

    if (url.pathname === COORDINATOR_FOLLOW_UP_PATH && request.method === "POST") {
      return handleCoordinatorFollowUpRoute(request, origin, principal, pairedDeviceId);
    }

    if (url.pathname === SYNTHESIS_PATH && request.method === "POST") {
      if (!mayReadAloud) {
        return refuse(PAIRED_READ_ALOUD_REASON, "unsupported", 403, origin);
      }
      return synthesize(request, origin, pairedDeviceId);
    }

    if (url.pathname === EXPRESSIVE_PATH && request.method === "POST") {
      if (pairedDeviceId !== undefined || isAgentGrantSession(principal)) {
        return refuse(EXPRESSIVE_PLAYBACK_PAIRED_REASON, "unsupported", 403, origin);
      }
      return synthesizeExpressive(request, origin);
    }

    return refuse("Speech request is invalid.", "invalid", 405, origin);
  };

  async function handleCoordinatorBriefingRoute(
    request: Request,
    origin: string | null,
    principal: ClientPrincipal,
    pairedDeviceId: string | undefined,
  ): Promise<Response> {
    if (pairedDeviceId !== undefined) {
      return refuse(
        "Coordinator voice briefings run from this computer's windows.",
        "unsupported",
        403,
        origin,
      );
    }
    if (dependencies.coordinatorVoice === undefined) {
      return refuse(
        "Coordinator voice briefings are unavailable on this host.",
        "unsupported",
        501,
        origin,
      );
    }
    const decoded = await readJson(request, 32_768);
    if (decoded.kind !== "ok" || typeof decoded.value !== "object" || decoded.value === null) {
      return refuse("Coordinator briefing request must be valid JSON.", "invalid", 400, origin);
    }
    const body = decoded.value as {
      readonly mode?: unknown;
      readonly coordinatorThreadId?: unknown;
      readonly announcedEvidenceKeys?: unknown;
    };
    if (
      (body.mode !== "checkout" && body.mode !== "folder") ||
      typeof body.coordinatorThreadId !== "string" ||
      body.coordinatorThreadId.trim().length === 0
    ) {
      return refuse(
        "Coordinator briefing requires mode ('checkout' or 'folder') and coordinatorThreadId.",
        "invalid",
        400,
        origin,
      );
    }
    const evidence = await dependencies.coordinatorVoice.readEvidence({
      principal,
      mode: body.mode,
      coordinatorThreadId: body.coordinatorThreadId.trim(),
    });
    if (!evidence.ok) {
      return refuse(evidence.message, "unsupported", evidence.status ?? 403, origin);
    }
    const managed = getOrCreateCoordinatorVoice({
      ownerKey: principalOwnerKey(principal),
      mode: body.mode,
      coordinatorThreadId: body.coordinatorThreadId.trim(),
      principal,
      items: evidence.items,
    });
    const extraAnnouncedKeys = Array.isArray(body.announcedEvidenceKeys)
      ? body.announcedEvidenceKeys.filter((item): item is string => typeof item === "string")
      : [];
    const briefing = managed.controller.brief({
      nowMs: now(),
      callerAnnouncedKeys: extraAnnouncedKeys,
    });
    return json(
      {
        spokenText: briefing.spokenText,
        evidenceKeys: briefing.newlyAnnouncedKeys,
        sources: briefing.sources.map((src) => ({
          id: `${src.mode}:${src.workerId}`,
          mode: src.mode === "folder" ? "work" : "code",
          threadId: src.workerId,
          label: src.workerTitle,
          projectName: src.projectName,
          freshnessLabel: src.freshnessLabel,
          needsCardAction: src.needsCardAction,
          evidenceKey: src.evidenceKey,
        })),
      },
      200,
      origin,
    );
  }

  async function handleCoordinatorFollowUpRoute(
    request: Request,
    origin: string | null,
    principal: ClientPrincipal,
    pairedDeviceId: string | undefined,
  ): Promise<Response> {
    if (pairedDeviceId !== undefined) {
      return refuse(
        "Coordinator voice follow-ups run from this computer's windows.",
        "unsupported",
        403,
        origin,
      );
    }
    if (dependencies.coordinatorVoice === undefined) {
      return refuse(
        "Coordinator voice follow-ups are unavailable on this host.",
        "unsupported",
        501,
        origin,
      );
    }
    const decoded = await readJson(request, 32_768);
    if (decoded.kind !== "ok" || typeof decoded.value !== "object" || decoded.value === null) {
      return refuse("Coordinator follow-up request must be valid JSON.", "invalid", 400, origin);
    }
    const body = decoded.value as {
      readonly mode?: unknown;
      readonly coordinatorThreadId?: unknown;
      readonly utteranceId?: unknown;
      readonly spokenTarget?: unknown;
      readonly spokenText?: unknown;
    };
    if (
      (body.mode !== "checkout" && body.mode !== "folder") ||
      typeof body.coordinatorThreadId !== "string" ||
      body.coordinatorThreadId.trim().length === 0 ||
      typeof body.utteranceId !== "string" ||
      body.utteranceId.trim().length === 0 ||
      typeof body.spokenText !== "string" ||
      body.spokenText.trim().length === 0
    ) {
      return refuse(
        "Coordinator follow-up requires mode, coordinatorThreadId, utteranceId, and spokenText.",
        "invalid",
        400,
        origin,
      );
    }
    const evidence = await dependencies.coordinatorVoice.readEvidence({
      principal,
      mode: body.mode,
      coordinatorThreadId: body.coordinatorThreadId.trim(),
    });
    if (!evidence.ok) {
      return refuse(evidence.message, "unsupported", evidence.status ?? 403, origin);
    }
    const managed = getOrCreateCoordinatorVoice({
      ownerKey: principalOwnerKey(principal),
      mode: body.mode,
      coordinatorThreadId: body.coordinatorThreadId.trim(),
      principal,
      items: evidence.items,
    });
    const spokenTarget =
      typeof body.spokenTarget === "string" && body.spokenTarget.trim().length > 0
        ? body.spokenTarget.trim()
        : body.spokenText.trim();
    const outcome = await managed.controller.followUp({
      spokenTarget,
      instruction: body.spokenText.trim(),
      utteranceId: body.utteranceId.trim(),
    });
    if (outcome.status === "dispatch") {
      if (outcome.delivery.status === "delivered") {
        return json(
          {
            status: "dispatch",
            spokenReply: `Sent to ${outcome.target.workerTitle} in ${outcome.target.projectName}.`,
            receiptId: outcome.delivery.receiptId,
          },
          200,
          origin,
        );
      }
      return json(
        {
          status: "unknown-receipt",
          spokenReply:
            "Delivery receipt was uncertain. Check the worker thread before trying again.",
        },
        200,
        origin,
      );
    }
    if (outcome.status === "duplicate") {
      return json(
        {
          status: "duplicate-ignored",
          spokenReply: "That request was already sent.",
          receiptId: outcome.receiptId,
        },
        200,
        origin,
      );
    }
    if (outcome.status === "needs-clarification") {
      return json(
        {
          status: "confirm-dispatch",
          spokenReply: outcome.message,
        },
        200,
        origin,
      );
    }
    return json(
      {
        status:
          outcome.reason === "approval-card-required"
            ? "needs-on-screen-card"
            : outcome.reason === "unknown-receipt"
              ? "unknown-receipt"
              : "refused",
        spokenReply: outcome.message,
      },
      200,
      origin,
    );
  }

  async function startLiveCallSessionRoute(
    request: Request,
    origin: string | null,
    principal: ClientPrincipal,
    pairedDeviceId: string | undefined,
  ): Promise<Response> {
    if (pairedDeviceId !== undefined) {
      return refuse(
        "Paired devices use bounded turn-by-turn call clips rather than direct live sessions.",
        "unsupported",
        403,
        origin,
      );
    }
    const decoded = await readJson(request, 32_768);
    if (decoded.kind === "too-large") {
      return refuse("Live voice session request is too large.", "invalid", 413, origin);
    }
    if (decoded.kind === "invalid") {
      return refuse("Live voice session request must be valid JSON.", "invalid", 400, origin);
    }
    let body;
    try {
      body = decodeLiveVoiceSessionStartRequest(decoded.value);
    } catch {
      return refuse("Live voice session request is invalid.", "invalid", 400, origin);
    }

    if (activeLiveSessions.size >= 1 || liveSessionStarting) {
      return refuse(
        "Another live voice session is already active on this host. End it before starting a new one.",
        "unavailable",
        409,
        origin,
      );
    }

    // Reserve the single host slot synchronously BEFORE any await so concurrent
    // start requests cannot race past the one-session limit.
    liveSessionStarting = true;
    try {
      if (dependencies.verifyCallTarget !== undefined) {
        const admitted = await dependencies.verifyCallTarget({ principal, target: body.target });
        if (!admitted.ok) {
          return refuse(admitted.message, "unsupported", admitted.status ?? 403, origin);
        }
      }

      const instance = dependencies
        .listInstances()
        .find((candidate) => String(candidate.id) === String(body.providerInstanceId));
      if (instance === undefined || instance.driverKind !== "openai-compatible") {
        return refuse(
          "The requested live voice endpoint was not found.",
          "unavailable",
          412,
          origin,
        );
      }

      const sessionId = randomUUID();
      const started = await startLiveVoiceSession({
        callId: sessionId,
        backend: body.backend,
        instance,
        modelId: body.modelId,
        target: body.target,
        billingConsentAccepted: body.billingConsentAccepted,
        ...(body.holdToTalk === undefined ? {} : { holdToTalk: body.holdToTalk }),
        ...(body.language === undefined ? {} : { language: body.language }),
        ...(body.maxDurationMs === undefined ? {} : { maxDurationMs: body.maxDurationMs }),
        ...(dependencies.credentialResolver === undefined
          ? {}
          : { credentialResolver: dependencies.credentialResolver }),
        ...(dependencies.createWebSocket === undefined
          ? {}
          : { createWebSocket: dependencies.createWebSocket }),
        now,
      });

      if (started.status !== "ready") {
        return providerFailure(started.providerFailure, origin);
      }

      const managed: ManagedLiveSession = {
        sessionId,
        ownerKey: principalOwnerKey(principal),
        startedAtMs: now(),
        session: started.session,
        bufferedEvents: [],
        unsubscribe: () => undefined,
        ssePush: undefined,
        sseClose: undefined,
        sseKeepaliveTimer: undefined,
        idleTimer: undefined,
        lastAudioSeq: 0,
        closed: false,
      };
      managed.unsubscribe = started.session.subscribe((event) => {
        if (managed.closed) return;
        bumpLiveSessionIdle(managed);
        if (managed.ssePush !== undefined) {
          managed.ssePush(event);
        } else if (managed.bufferedEvents.length < 128) {
          managed.bufferedEvents.push(event);
        }
        if (event.kind === "ended" || event.kind === "failed") {
          teardownLiveSession(managed);
        }
      });
      activeLiveSessions.set(sessionId, managed);
      bumpLiveSessionIdle(managed);

      return json(
        decodeLiveVoiceSessionStartResponse({
          sessionId,
          backend: started.session.backend,
          modelId: started.session.modelId,
          expiresAtMs: started.session.expiresAtMs,
          billingDisclosure: started.session.billingDisclosure,
        }),
        201,
        origin,
      );
    } finally {
      liveSessionStarting = false;
    }
  }

  async function handleLiveSessionSubroute(
    pathname: string,
    request: Request,
    origin: string | null,
    principal: ClientPrincipal,
  ): Promise<Response> {
    const rest = pathname.slice(`${LIVE_SESSIONS_PATH}/`.length);
    const [sessionId, action, extra] = rest.split("/");
    if (sessionId === undefined || sessionId.length === 0 || extra !== undefined) {
      return refuse("Live voice session path is invalid.", "invalid", 404, origin);
    }
    const managed = activeLiveSessions.get(sessionId);
    if (managed === undefined) {
      return refuse("Live voice session was not found.", "invalid", 404, origin);
    }
    if (managed.ownerKey !== principalOwnerKey(principal)) {
      return refuse("Live voice session belongs to another owner.", "invalid", 403, origin);
    }

    if (action === undefined && request.method === "DELETE") {
      teardownLiveSession(managed, "Ended by client.");
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (action === "events" && request.method === "GET") {
      bumpLiveSessionIdle(managed);
      const encoder = new TextEncoder();
      const keepaliveMs = Math.max(5_000, Math.floor(liveIdleTimeoutMs / 3));
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const push = (event: LiveVoiceSessionEvent) => {
            try {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
            } catch {
              // Ignore enqueue errors on closed streams.
            }
          };
          for (const queued of managed.bufferedEvents) push(queued);
          managed.bufferedEvents.length = 0;
          managed.ssePush = push;
          managed.sseClose = () => {
            try {
              controller.close();
            } catch {
              // Already closed.
            }
          };
          // Keep an attached SSE call (including while muted) alive up to its
          // session expiry while still tearing down immediately on disconnect.
          if (managed.sseKeepaliveTimer !== undefined) {
            clearInterval(managed.sseKeepaliveTimer);
          }
          managed.sseKeepaliveTimer = setInterval(() => {
            if (managed.closed) return;
            try {
              controller.enqueue(encoder.encode(": keepalive\n\n"));
              bumpLiveSessionIdle(managed);
            } catch {
              teardownLiveSession(managed, "Live voice event client disconnected.");
            }
          }, keepaliveMs);
          if (managed.closed) managed.sseClose();
        },
        cancel() {
          teardownLiveSession(managed, "Live voice event client disconnected.");
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          ...corsHeaders(origin),
          "content-type": "text/event-stream",
          "cache-control": "private, max-age=0, no-store",
        },
      });
    }

    if (action === "audio" && request.method === "POST") {
      bumpLiveSessionIdle(managed);
      const rawSeq = request.headers.get("x-octant-frame-seq");
      if (rawSeq !== null) {
        const seq = Number(rawSeq);
        if (!Number.isInteger(seq) || seq <= managed.lastAudioSeq) {
          return refuse("Out-of-order live audio frame rejected.", "invalid", 409, origin);
        }
        managed.lastAudioSeq = seq;
      }
      if (exceedsDeclaredLength(request, SPEECH_STREAM_MAX_FRAME_BYTES)) {
        return refuse("Live audio frame exceeds the maximum frame size.", "invalid", 413, origin);
      }
      const bytes = new Uint8Array(await request.arrayBuffer());
      const accepted = managed.session.sendAudioPcm(bytes);
      if (!accepted.accepted) {
        return refuse(
          accepted.reason ?? "Live audio frame was rejected.",
          "unavailable",
          400,
          origin,
        );
      }
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (action === "interrupt" && request.method === "POST") {
      bumpLiveSessionIdle(managed);
      managed.session.bargeIn();
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (action === "commit" && request.method === "POST") {
      bumpLiveSessionIdle(managed);
      managed.session.commitTurn();
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (action === "mode" && request.method === "POST") {
      bumpLiveSessionIdle(managed);
      if (managed.session.backend === "gemini-live") {
        return refuse(
          "Gemini Live locks Hold to talk for the duration of a session; start a new call to switch.",
          "unsupported",
          409,
          origin,
        );
      }
      const decoded = await readJson(request, 1_024);
      if (
        decoded.kind !== "ok" ||
        typeof decoded.value !== "object" ||
        decoded.value === null ||
        typeof (decoded.value as { readonly holdToTalk?: unknown }).holdToTalk !== "boolean"
      ) {
        return refuse(
          "Live voice mode requires a boolean holdToTalk flag.",
          "invalid",
          400,
          origin,
        );
      }
      managed.session.setHoldToTalk((decoded.value as { readonly holdToTalk: boolean }).holdToTalk);
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (action === "tool-result" && request.method === "POST") {
      bumpLiveSessionIdle(managed);
      const decoded = await readJson(request, 16_384);
      if (decoded.kind !== "ok" || typeof decoded.value !== "object" || decoded.value === null) {
        return refuse("Tool result payload must be valid JSON.", "invalid", 400, origin);
      }
      const body = decoded.value as {
        readonly callUtteranceId?: unknown;
        readonly summary?: unknown;
      };
      if (
        typeof body.callUtteranceId !== "string" ||
        body.callUtteranceId.trim().length === 0 ||
        typeof body.summary !== "string"
      ) {
        return refuse("Tool result requires callUtteranceId and summary.", "invalid", 400, origin);
      }
      managed.session.reportAgentProgress(body.callUtteranceId.trim(), body.summary);
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    return refuse("Live voice session request is invalid.", "invalid", 405, origin);
  }

  async function startTranscriptionStream(
    request: Request,
    origin: string | null,
    principal: ClientPrincipal,
    pairedDeviceId: string | undefined,
  ): Promise<Response> {
    if (pairedDeviceId !== undefined) {
      return refuse(
        "Paired devices use bounded clip dictation rather than live streaming.",
        "unsupported",
        403,
        origin,
      );
    }
    const decoded = await readJson(request, 16_384);
    if (decoded.kind === "too-large") {
      return refuse("Streaming dictation request is too large.", "invalid", 413, origin);
    }
    if (decoded.kind === "invalid") {
      return refuse("Streaming dictation request must be valid JSON.", "invalid", 400, origin);
    }
    let body;
    try {
      body = decodeSpeechStreamSessionStart(decoded.value);
    } catch {
      return refuse("Streaming dictation request is invalid.", "invalid", 400, origin);
    }

    const settings = dependencies.readVoiceSettings();
    const localStatus =
      settings.transcriptionEngine === undefined
        ? undefined
        : await localEngine.status(body.language ?? settings.language);
    const route = streamingTranscriptionRouteOf(
      settings,
      dependencies.listInstances(),
      localStatus,
    );
    if (!route.supported) {
      return refuse(route.reason, "unsupported", 409, origin);
    }

    const release = gates.transcription.tryAcquire("local");
    if (release === null) return busy(origin);

    const preferences = transcriptionPreferencesOf(settings);
    const effectiveLanguage = body.language ?? preferences.language;
    let started:
      | { readonly status: "ready"; readonly session: SpeechStreamSession }
      | {
          readonly status: "unavailable";
          readonly engine: ReturnType<typeof decodeSpeechLocalEngineStatus>;
        }
      | { readonly status: "failed"; readonly providerFailure: ProviderFailure };

    if (route.route === "local") {
      if (localEngine.startStream === undefined) {
        release();
        return refuse(
          "On-device live streaming is not supported by this host's speech engine.",
          "unsupported",
          501,
          origin,
        );
      }
      started = await localEngine.startStream({
        ...(effectiveLanguage === undefined ? {} : { language: effectiveLanguage }),
        ...(preferences.dictionary === undefined ? {} : { dictionary: preferences.dictionary }),
        signal: request.signal,
      });
    } else {
      started = await startCloudSpeechStream({
        provider: route.provider,
        instance: route.instance,
        modelId: route.modelId,
        ...(effectiveLanguage === undefined ? {} : { language: effectiveLanguage }),
        ...(preferences.dictionary === undefined ? {} : { dictionary: preferences.dictionary }),
        ...(dependencies.credentialResolver === undefined
          ? {}
          : { credentialResolver: dependencies.credentialResolver }),
        ...(dependencies.createWebSocket === undefined
          ? {}
          : { createWebSocket: dependencies.createWebSocket }),
        now,
      });
    }

    if (started.status !== "ready") {
      release();
      if (started.status === "unavailable") {
        return refuseTranscription(
          localSpeechProblem(started.engine) ?? "Apple Speech did not answer on this Mac.",
          origin,
        );
      }
      return providerFailure(started.providerFailure, origin);
    }

    const sessionId = randomUUID();
    const managed: ManagedStream = {
      sessionId,
      ownerKey: principalOwnerKey(principal),
      captureRevision: body.captureRevision,
      routeKey: routeKeyOf(settings, dependencies.listInstances()),
      lastFrameSeq: 0,
      session: started.session,
      bufferedEvents: [
        {
          kind: "ready",
          sessionId,
          route: started.session.route,
          ...(started.session.language === undefined ? {} : { language: started.session.language }),
          ...(started.session.modelId === undefined ? {} : { modelId: started.session.modelId }),
        },
      ],
      unsubscribe: () => undefined,
      release,
      ssePush: undefined,
      sseClose: undefined,
      closed: false,
    };

    managed.unsubscribe = started.session.subscribe((event) => {
      if (managed.closed) return;
      if (managed.ssePush !== undefined) {
        managed.ssePush(event);
      } else {
        managed.bufferedEvents.push(event);
      }
      if (event.kind === "completed" || event.kind === "interrupted" || event.kind === "failed") {
        teardownStream(managed);
      }
    });
    activeStreams.set(sessionId, managed);

    return json(
      decodeSpeechStreamStartResponse({
        sessionId,
        route: started.session.route,
        captureRevision: body.captureRevision,
        ...(started.session.language === undefined ? {} : { language: started.session.language }),
        ...(started.session.modelId === undefined ? {} : { modelId: started.session.modelId }),
      }),
      201,
      origin,
    );
  }

  async function handleTranscriptionStreamSubroute(
    pathname: string,
    request: Request,
    origin: string | null,
    principal: ClientPrincipal,
  ): Promise<Response> {
    const rest = pathname.slice(`${TRANSCRIPTION_STREAMS_PATH}/`.length);
    const [sessionId, action, extra] = rest.split("/");
    if (sessionId === undefined || sessionId.length === 0 || extra !== undefined) {
      return refuse("Streaming dictation path is invalid.", "invalid", 404, origin);
    }
    const managed = activeStreams.get(sessionId);
    if (managed === undefined) {
      return refuse("Streaming dictation session was not found.", "invalid", 404, origin);
    }
    if (managed.ownerKey !== principalOwnerKey(principal)) {
      return refuse(
        "Streaming dictation session belongs to another owner.",
        "invalid",
        403,
        origin,
      );
    }

    if (action === undefined && request.method === "DELETE") {
      teardownStream(managed, "The dictation was cancelled.");
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (action === "events" && request.method === "GET") {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const push = (event: SpeechStreamEvent) => {
            try {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
            } catch {
              // Ignore enqueue errors on closed streams.
            }
          };
          for (const queued of managed.bufferedEvents) push(queued);
          managed.bufferedEvents.length = 0;
          managed.ssePush = push;
          managed.sseClose = () => {
            try {
              controller.close();
            } catch {
              // Already closed.
            }
          };
          if (managed.closed) {
            managed.sseClose();
          }
        },
        cancel() {
          teardownStream(managed, "Live dictation event stream closed.");
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          ...corsHeaders(origin),
          "content-type": "text/event-stream",
          "cache-control": "private, max-age=0, no-store",
        },
      });
    }

    // Recheck that Voice settings and endpoint authorization did not change mid-stream.
    const currentSettings = dependencies.readVoiceSettings();
    const currentInstances = dependencies.listInstances();
    if (routeKeyOf(currentSettings, currentInstances) !== managed.routeKey) {
      teardownStream(managed, "Voice settings or provider authorization changed while dictating.");
      return refuse(
        "Voice settings or provider authorization changed while dictating. Start again to use the new route.",
        "unavailable",
        409,
        origin,
      );
    }

    if (action === "frames" && request.method === "POST") {
      const revHeader = request.headers.get("x-octant-capture-revision");
      if (revHeader !== null && Number(revHeader) !== managed.captureRevision) {
        return refuse("Capture revision mismatch.", "invalid", 409, origin);
      }
      const seqHeader = request.headers.get("x-octant-frame-seq");
      if (seqHeader !== null) {
        const seq = Number(seqHeader);
        if (!Number.isInteger(seq) || seq <= managed.lastFrameSeq) {
          return refuse("Audio frame arrived out of order.", "invalid", 409, origin);
        }
        managed.lastFrameSeq = seq;
      }
      if (exceedsDeclaredLength(request, SPEECH_STREAM_MAX_FRAME_BYTES)) {
        return refuse("Audio frame exceeds the maximum frame size.", "invalid", 413, origin);
      }
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > SPEECH_STREAM_MAX_FRAME_BYTES) {
        return refuse("Audio frame size is invalid.", "invalid", 400, origin);
      }
      const accepted = await managed.session.sendFrame(bytes);
      if (accepted.status === "rejected") {
        const status =
          accepted.category === "rate-limited" ? 429 : accepted.category === "invalid" ? 400 : 502;
        return refuse(accepted.message, accepted.category, status, origin);
      }
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (action === "finish" && request.method === "POST") {
      const result = await managed.session.finish();
      teardownStream(managed);
      if (result.status === "failed") {
        return providerFailure(result.providerFailure, origin);
      }
      return new Response(JSON.stringify(decodeSpeechTranscript({ text: result.text })), {
        status: 200,
        headers: {
          ...corsHeaders(origin),
          "content-type": "application/json",
          "cache-control": "private, max-age=0, no-store",
        },
      });
    }

    return refuse("Streaming dictation request is invalid.", "invalid", 405, origin);
  }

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
    if (
      !local &&
      pairedDeviceId !== undefined &&
      resolution.status === "ready" &&
      isElevenLabsApiBaseUrl(resolution.instance.configuration.baseUrl)
    ) {
      return refuseTranscription(
        "ElevenLabs paired-device transcription stays off until separately verified.",
        origin,
      );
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
    if (
      pairedDeviceId !== undefined &&
      isElevenLabsApiBaseUrl(resolution.instance.configuration.baseUrl)
    ) {
      return refuseEndpoint(
        {
          status: "unavailable",
          reason: "ElevenLabs paired-device read-aloud stays off until separately verified.",
        },
        VOICE_SYNTHESIS_TARGET,
        origin,
      );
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

  async function synthesizeExpressive(
    request: Request,
    origin: string | null,
  ): Promise<Response> {
    const resolution = resolveExpressivePlaybackEndpoint(
      dependencies.readVoiceSettings().expressivePlayback,
      dependencies.listInstances(),
    );
    if (resolution.status !== "ready") {
      return refuseEndpoint(resolution, VOICE_EXPRESSIVE_PLAYBACK_TARGET, origin);
    }
    if (resolution.voice === undefined) {
      return refuseEndpoint(
        { status: "unavailable", reason: "The chosen voice is missing." },
        VOICE_EXPRESSIVE_PLAYBACK_TARGET,
        origin,
      );
    }
    const release = gates.synthesis.tryAcquire("local");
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
        body = decodeSpeechExpressiveRequest(decoded.value);
      } catch {
        return refuse("Expressive playback request is invalid.", "invalid", 400, origin);
      }
      const runExpressive = dependencies.synthesizeExpressive ?? synthesizeExpressiveRealtime;
      const result = await runExpressive({
        instance: resolution.instance,
        modelId: resolution.modelId,
        voice: resolution.voice,
        text: body.text,
        credentialResolver: dependencies.credentialResolver,
        createWebSocket: dependencies.createWebSocket,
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
  const direction =
    settingsTarget.setting === "synthesis"
      ? "Text to speech"
      : settingsTarget.setting === "expressive-playback"
        ? "Expressive playback"
        : "Transcription";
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
