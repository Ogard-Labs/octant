import {
  decodeProviderInstance,
  decodeSpeechFailureResponse,
  decodeSpeechLocalEngineStatus,
  decodeSpeechStatusResponse,
  SPEECH_LOCAL_MAX_PCM_BYTES,
  decodeSpeechTranscript,
  type ProviderInstance,
  type VoiceSettings,
} from "@octant/contracts";
import {
  EXPRESSIVE_PLAYBACK_PAIRED_REASON,
  LOCAL_SPEECH_PAIRED_REASON,
  PAIRED_READ_ALOUD_REASON,
  REMOTE_SYNTHESIS_BUDGET,
  REMOTE_TRANSCRIPTION_BUDGET,
} from "@octant/domain";
import { describe, expect, it, vi } from "vitest";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { AGENT_ACCESS_ORIGIN } from "../clientPrincipal";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import type { AppleSpeechEngine } from "./appleSpeechEngine";
import type {
  ExpressiveRealtimeOptions,
  SpeechAdapter,
  SpeechSynthesisResult,
} from "./speechAdapter";
import { createSpeechRouteHandler } from "./speechRoutes";

const nowMs = Date.parse("2026-09-05T10:00:00.000Z");
const now = "2026-09-05T10:00:00.000Z";
const windowId = "70000000-0000-4000-8000-000000000001";
const capability = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop0";
const compatibleId = "00000000-0000-4000-8000-00000000c001";
const origin = "http://127.0.0.1:5173";

const wav = Uint8Array.from([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WAVEfmt ")]);

function compatible(enabled = true): ProviderInstance {
  return decodeProviderInstance({
    id: compatibleId,
    displayName: "OpenAI",
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "https://api.openai.com/v1",
      authentication: "bearer",
      protocol: "auto",
      manualModelIds: [],
    },
    enabled,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

const configured: VoiceSettings = {
  transcription: { providerInstanceId: compatibleId as never, modelId: "whisper-1" as never },
  synthesis: {
    providerInstanceId: compatibleId as never,
    modelId: "gpt-4o-mini-tts" as never,
    voice: "alloy" as never,
  },
};

import { createSpeechGates } from "./speechGates";

function fakeEngine(engine: Partial<AppleSpeechEngine>): AppleSpeechEngine {
  return {
    status: async () => ({ status: "ready", language: "nb-NO" as never }),
    download: async () => ({ status: "downloading", language: "nb-NO" as never, fraction: 0 }),
    transcribe: async () => ({ status: "completed", text: "hei" }),
    dispose: () => undefined,
    ...engine,
  };
}

function setup(
  options: {
    readonly settings?: VoiceSettings;
    readonly instances?: ReadonlyArray<ProviderInstance>;
    readonly adapter?: Partial<SpeechAdapter>;
    readonly synthesizeExpressive?: (
      input: ExpressiveRealtimeOptions,
    ) => Promise<SpeechSynthesisResult>;
    readonly now?: () => number;
    readonly engine?: Partial<AppleSpeechEngine>;
    readonly strict?: boolean;
  } = {},
) {
  const windowAuthorityStore = new WindowAuthorityStore();
  windowAuthorityStore.register({
    windowId: windowId as never,
    capability,
    now: options.now?.() ?? nowMs,
  });
  const transcribe = vi.fn(
    options.adapter?.transcribe ?? (async () => ({ status: "completed" as const, text: "hi" })),
  );
  const synthesize = vi.fn(
    options.adapter?.synthesize ??
      (async () => ({
        status: "completed" as const,
        bytes: Uint8Array.from([9, 8, 7]),
        mediaType: "audio/mpeg",
      })),
  );
  const synthesizeExpressive = vi.fn(
    options.synthesizeExpressive ??
      (async () => ({
        status: "completed" as const,
        bytes: wav,
        mediaType: "audio/wav",
      })),
  );
  const gates = createSpeechGates();
  const handler = createSpeechRouteHandler({
    gates,
    readVoiceSettings: () => options.settings ?? configured,
    listInstances: () => options.instances ?? [compatible()],
    windowAuthorityStore,
    makeAdapter: () => ({ transcribe, synthesize }),
    synthesizeExpressive,
    readStrict: () => options.strict ?? false,
    ...(options.engine === undefined ? {} : { localEngine: fakeEngine(options.engine) }),
    now: options.now ?? (() => nowMs),
  });
  return { handler, transcribe, synthesize, synthesizeExpressive, gates };
}

it("reserves a dictation slot even while an agent is transcribing", async () => {
  const { handler, gates } = setup();
  const agent = gates.transcription.tryAcquire("shared");
  expect(agent).toBeTypeOf("function");
  expect(gates.transcription.tryAcquire("shared")).toBeNull();
  const local = gates.transcription.tryAcquire("local");
  const dictate = () =>
    handler(request("/api/speech/transcriptions", { method: "POST", body: clip() }));
  expect((await dictate())?.status).toBe(503);
  local?.();
  expect((await dictate())?.status).toBe(200);
  agent?.();
});

function request(
  path: string,
  options: {
    readonly method?: string;
    readonly body?: BodyInit;
    readonly headers?: Record<string, string>;
    readonly capability?: string;
  } = {},
): Request {
  const headers: Record<string, string> = { origin, ...options.headers };
  if (options.capability !== "omit") {
    headers["x-octant-window-capability"] = options.capability ?? capability;
  }
  return new Request(`http://127.0.0.1:3100${path}`, {
    method: options.method ?? "GET",
    headers,
    ...(options.body === undefined ? {} : { body: options.body }),
  });
}

function clip(audio: Uint8Array = wav, language?: string): FormData {
  const form = new FormData();
  form.set("audio", new Blob([Uint8Array.from(audio)], { type: "audio/wav" }), "clip.wav");
  if (language !== undefined) form.set("language", language);
  return form;
}

const pairedDeviceId = "55000000-0000-4000-8000-000000000001";
const otherDeviceId = "55000000-0000-4000-8000-000000000002";

/**
 * The request a paired device's clip becomes after the private listener has
 * authenticated it: loopback-shaped, with the device bound as the principal
 * and no window capability.
 */
function pairedRequest(
  path: string,
  options: {
    readonly method?: string;
    readonly body?: BodyInit;
    readonly headers?: Record<string, string>;
    readonly deviceId?: string;
    readonly admittedBy?: "host-person" | "hub-roster";
    readonly accessLevel?: "full" | "approve-and-steer" | "read-only";
    readonly agentGrant?: boolean;
  } = {},
): Request {
  const deviceId = options.deviceId ?? pairedDeviceId;
  const remote = new Request(`http://127.0.0.1${path}`, {
    method: options.method ?? "GET",
    headers: { origin: "http://127.0.0.1", ...options.headers },
    ...(options.body === undefined ? {} : { body: options.body }),
  });
  bindPrincipalRouteContext(remote, {
    principal: {
      kind: "remote-device",
      hostId: "11111111-1111-4111-8111-111111111111",
      deviceId,
      credentialGeneration: 1,
      origin: options.agentGrant === true ? AGENT_ACCESS_ORIGIN : "https://remote.example",
      protocolVersion: 1,
      capabilityDigest: "a".repeat(64),
      sessionId: "55000000-0000-4000-8000-0000000000aa",
      ...(options.admittedBy === undefined ? {} : { admittedBy: options.admittedBy }),
      ...(options.accessLevel === undefined ? {} : { accessLevel: options.accessLevel }),
    } as never,
    scopeId: deviceId as never,
  });
  return remote;
}

describe("speech routes for a paired device", () => {
  it("reports read-aloud ready to a device the person paired at Full and unavailable to every other device", async () => {
    const { handler } = setup();
    const full = await handler(
      pairedRequest("/api/speech/status", { admittedBy: "host-person", accessLevel: "full" }),
    );
    expect(decodeSpeechStatusResponse(await full!.json())).toEqual({
      transcription: { status: "ready", providerInstanceId: compatibleId, modelId: "whisper-1" },
      synthesis: {
        status: "ready",
        providerInstanceId: compatibleId,
        modelId: "gpt-4o-mini-tts",
        voice: "alloy",
      },
    });
    for (const device of [
      { admittedBy: "host-person", accessLevel: "approve-and-steer" },
      { admittedBy: "host-person", accessLevel: "read-only" },
      { admittedBy: "hub-roster" },
      { admittedBy: "host-person", agentGrant: true },
      {},
    ] as const) {
      const response = await handler(pairedRequest("/api/speech/status", device));
      expect(response?.status).toBe(200);
      expect(decodeSpeechStatusResponse(await response!.json())).toEqual({
        transcription: { status: "ready", providerInstanceId: compatibleId, modelId: "whisper-1" },
        synthesis: {
          status: "unavailable",
          reason: PAIRED_READ_ALOUD_REASON,
          settingsTarget: { section: "voice", setting: "synthesis" },
        },
      });
    }
  });

  it("transcribes a sniffed clip on the host's endpoint and returns only the text, uncached", async () => {
    const { handler, transcribe } = setup();
    const response = await handler(
      pairedRequest("/api/speech/transcriptions", { method: "POST", body: clip() }),
    );
    expect(response?.status).toBe(200);
    expect(response?.headers.get("cache-control")).toBe("private, max-age=0, no-store");
    expect(decodeSpeechTranscript(await response!.json())).toEqual({ text: "hi" });
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(transcribe.mock.calls[0]![0].mediaType).toBe("audio/wav");

    const notAudio = await handler(
      pairedRequest("/api/speech/transcriptions", {
        method: "POST",
        body: clip(Uint8Array.from(Buffer.from('{"text":"pretend audio"}'))),
      }),
    );
    expect(notAudio?.status).toBe(400);
    expect(transcribe).toHaveBeenCalledTimes(1);
  });

  it("refuses a clip while transcription is unconfigured or unavailable", async () => {
    const unconfigured = setup({ settings: {} });
    const refused = await unconfigured.handler(
      pairedRequest("/api/speech/transcriptions", { method: "POST", body: clip() }),
    );
    expect(refused?.status).toBe(412);
    expect(decodeSpeechFailureResponse(await refused!.json()).category).toBe("unconfigured");

    const disabled = setup({ instances: [compatible(false)] });
    const unavailable = await disabled.handler(
      pairedRequest("/api/speech/transcriptions", { method: "POST", body: clip() }),
    );
    expect(unavailable?.status).toBe(412);
    expect(decodeSpeechFailureResponse(await unavailable!.json()).category).toBe("unavailable");
    expect(unconfigured.transcribe).not.toHaveBeenCalled();
    expect(disabled.transcribe).not.toHaveBeenCalled();
  });

  const fullDevice = { admittedBy: "host-person", accessLevel: "full" } as const;
  const speak = (text: string) => ({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, format: "mp3" }),
  });

  it("reads a reply aloud for a device the person paired at Full and returns the audio uncached", async () => {
    const { handler, synthesize } = setup();
    const response = await handler(
      pairedRequest("/api/speech/synthesis", { ...speak("Read this aloud"), ...fullDevice }),
    );
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("audio/mpeg");
    expect(response?.headers.get("cache-control")).toBe("private, max-age=0, no-store");
    expect([...new Uint8Array(await response!.arrayBuffer())]).toEqual([9, 8, 7]);
    expect(synthesize).toHaveBeenCalledWith(
      expect.objectContaining({ text: "Read this aloud", voice: "alloy", format: "mp3" }),
    );
  });

  it("refuses read-aloud to a device paired below Full, an unproved one, and an agent grant before the provider is called", async () => {
    const { handler, synthesize } = setup();
    for (const device of [
      { admittedBy: "host-person", accessLevel: "approve-and-steer" },
      { admittedBy: "host-person", accessLevel: "read-only" },
      { admittedBy: "hub-roster" },
      { admittedBy: "host-person", agentGrant: true },
      {},
    ] as const) {
      const response = await handler(
        pairedRequest("/api/speech/synthesis", { ...speak("Read this aloud"), ...device }),
      );
      expect(response?.status).toBe(403);
      expect(decodeSpeechFailureResponse(await response!.json()).error).toBe(
        PAIRED_READ_ALOUD_REASON,
      );
    }
    expect(synthesize).not.toHaveBeenCalled();
  });

  it("under Strict, refuses read-aloud to a device past its hourly characters with the time until room frees, and leaves the computer's own read-aloud alone", async () => {
    let clock = nowMs;
    const { handler, synthesize } = setup({ strict: true, now: () => clock });
    const text = "a".repeat(4_000);
    const requests = REMOTE_SYNTHESIS_BUDGET.maxCharacters / 4_000;
    for (let index = 0; index < requests; index += 1) {
      const admitted = await handler(
        pairedRequest("/api/speech/synthesis", { ...speak(text), ...fullDevice }),
      );
      expect(admitted?.status).toBe(200);
      clock += 1_000;
    }
    const refused = await handler(
      pairedRequest("/api/speech/synthesis", { ...speak("one more"), ...fullDevice }),
    );
    expect(refused?.status).toBe(429);
    expect(decodeSpeechFailureResponse(await refused!.json())).toEqual({
      error: "This device has used its read-aloud allowance for now. Try again later.",
      category: "rate-limited",
      retryAfterMs: REMOTE_SYNTHESIS_BUDGET.windowMs - requests * 1_000,
    });
    expect(synthesize).toHaveBeenCalledTimes(requests);

    const computer = await handler(request("/api/speech/synthesis", speak(text)));
    expect(computer?.status).toBe(200);
    const otherDevice = await handler(
      pairedRequest("/api/speech/synthesis", {
        ...speak(text),
        ...fullDevice,
        deviceId: otherDeviceId,
      }),
    );
    expect(otherDevice?.status).toBe(200);
  });

  it("outside Strict, keeps reading aloud to a device past 120,000 characters in an hour", async () => {
    const { handler, synthesize } = setup({ strict: false });
    const text = "a".repeat(4_000);
    const requests = REMOTE_SYNTHESIS_BUDGET.maxCharacters / 4_000 + 1;
    for (let index = 0; index < requests; index += 1) {
      const admitted = await handler(
        pairedRequest("/api/speech/synthesis", { ...speak(text), ...fullDevice }),
      );
      expect(admitted?.status).toBe(200);
    }
    expect(synthesize).toHaveBeenCalledTimes(requests);
  });

  it("reads one piece at a time per device and keeps a synthesis slot for the computer's own windows", async () => {
    let release: () => void = () => undefined;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { handler, synthesize } = setup({
      adapter: {
        synthesize: async () => {
          await blocked;
          return { status: "completed", bytes: Uint8Array.from([1]), mediaType: "audio/mpeg" };
        },
      },
    });
    const first = handler(
      pairedRequest("/api/speech/synthesis", { ...speak("first"), ...fullDevice }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = await handler(
      pairedRequest("/api/speech/synthesis", { ...speak("second"), ...fullDevice }),
    );
    expect(second?.status).toBe(503);
    const otherDeviceRequest = pairedRequest("/api/speech/synthesis", {
      ...speak("other"),
      ...fullDevice,
      deviceId: otherDeviceId,
    });
    const otherDevice = await handler(otherDeviceRequest);
    expect(otherDevice?.status).toBe(503);
    expect(otherDeviceRequest.bodyUsed).toBe(false);
    const computer = handler(request("/api/speech/synthesis", speak("computer")));
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    expect((await first)?.status).toBe(200);
    expect((await computer)?.status).toBe(200);
    expect(synthesize).toHaveBeenCalledTimes(2);

    // The busy refusal spent none of the other device's budget.
    const retried = await handler(
      pairedRequest("/api/speech/synthesis", {
        ...speak("a".repeat(4_000)),
        ...fullDevice,
        deviceId: otherDeviceId,
      }),
    );
    expect(retried?.status).toBe(200);
  });

  it("refuses a clip larger than a phone clip may be", async () => {
    const { handler, transcribe } = setup();
    const large = new Uint8Array(1_000_001);
    large.set(wav);
    const response = await handler(
      pairedRequest("/api/speech/transcriptions", { method: "POST", body: clip(large) }),
    );
    expect(response?.status).toBe(413);
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("holds each device to its own budget and leaves the computer's own dictation alone", async () => {
    let clock = nowMs;
    const { handler, transcribe } = setup({ now: () => clock });
    for (let index = 0; index < REMOTE_TRANSCRIPTION_BUDGET.maximum; index += 1) {
      const admitted = await handler(
        pairedRequest("/api/speech/transcriptions", { method: "POST", body: clip() }),
      );
      expect(admitted?.status).toBe(200);
      clock += 1_000;
    }
    const overBudget = pairedRequest("/api/speech/transcriptions", {
      method: "POST",
      body: clip(),
    });
    const refused = await handler(overBudget);
    expect(refused?.status).toBe(429);
    expect(decodeSpeechFailureResponse(await refused!.json())).toEqual({
      error: "This device has used its voice allowance for now. Try again later.",
      category: "rate-limited",
      retryAfterMs:
        REMOTE_TRANSCRIPTION_BUDGET.windowMs - REMOTE_TRANSCRIPTION_BUDGET.maximum * 1_000,
    });
    // Refused before the route parses the clip. The listener has already read
    // the bytes in memory to check the device proof; nothing reaches disk.
    expect(overBudget.bodyUsed).toBe(false);
    expect(transcribe).toHaveBeenCalledTimes(REMOTE_TRANSCRIPTION_BUDGET.maximum);

    const otherDevice = await handler(
      pairedRequest("/api/speech/transcriptions", {
        method: "POST",
        body: clip(),
        deviceId: otherDeviceId,
      }),
    );
    expect(otherDevice?.status).toBe(200);
    const computer = await handler(
      request("/api/speech/transcriptions", { method: "POST", body: clip() }),
    );
    expect(computer?.status).toBe(200);

    clock = nowMs + REMOTE_TRANSCRIPTION_BUDGET.windowMs;
    const afterWindow = await handler(
      pairedRequest("/api/speech/transcriptions", { method: "POST", body: clip() }),
    );
    expect(afterWindow?.status).toBe(200);
  });

  it("transcribes one clip at a time per device, so one phone cannot hold every host slot", async () => {
    let release: () => void = () => undefined;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { handler } = setup({
      adapter: {
        transcribe: async () => {
          await blocked;
          return { status: "completed", text: "late" };
        },
      },
    });
    const first = handler(
      pairedRequest("/api/speech/transcriptions", { method: "POST", body: clip() }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = await handler(
      pairedRequest("/api/speech/transcriptions", { method: "POST", body: clip() }),
    );
    expect(second?.status).toBe(503);
    expect(decodeSpeechFailureResponse(await second!.json()).category).toBe("unavailable");
    release();
    expect((await first)?.status).toBe(200);
  });

  it("keeps a slot for the computer's own dictation while paired devices are mid-clip", async () => {
    let release: () => void = () => undefined;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { handler } = setup({
      adapter: {
        transcribe: async () => {
          await blocked;
          return { status: "completed", text: "late" };
        },
      },
    });
    const first = handler(
      pairedRequest("/api/speech/transcriptions", { method: "POST", body: clip() }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    const otherDeviceClip = pairedRequest("/api/speech/transcriptions", {
      method: "POST",
      body: clip(),
      deviceId: otherDeviceId,
    });
    const otherDevice = handler(otherDeviceClip);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const computer = handler(
      request("/api/speech/transcriptions", { method: "POST", body: clip() }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    expect((await first)?.status).toBe(200);
    expect((await computer)?.status).toBe(200);
    const refused = await otherDevice;
    expect(refused?.status).toBe(503);
    expect(decodeSpeechFailureResponse(await refused!.json()).category).toBe("unavailable");
    expect(otherDeviceClip.bodyUsed).toBe(false);

    // The busy refusal spent none of the other device's budget.
    for (let index = 0; index < REMOTE_TRANSCRIPTION_BUDGET.maximum; index += 1) {
      const admitted = await handler(
        pairedRequest("/api/speech/transcriptions", {
          method: "POST",
          body: clip(),
          deviceId: otherDeviceId,
        }),
      );
      expect(admitted?.status).toBe(200);
    }
  });
});

describe("speech routes", () => {
  it("reports each direction's readiness with the Settings link that fixes it", async () => {
    const { handler } = setup({ settings: { transcription: configured.transcription } });
    const response = await handler(request("/api/speech/status"));
    expect(response?.status).toBe(200);
    const body = decodeSpeechStatusResponse(await response!.json());
    expect(body.transcription).toEqual({
      status: "ready",
      providerInstanceId: compatibleId,
      modelId: "whisper-1",
    });
    expect(body.synthesis).toEqual({
      status: "unconfigured",
      settingsTarget: { section: "voice", setting: "synthesis" },
    });
  });

  it("refuses every voice request without a live window capability", async () => {
    const { handler, transcribe } = setup();
    const response = await handler(
      request("/api/speech/transcriptions", {
        method: "POST",
        body: clip(),
        capability: "omit",
      }),
    );
    expect(response?.status).toBe(401);
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("refuses transcription with a Settings link when the endpoint is unconfigured or gone", async () => {
    const unconfigured = setup({ settings: {} });
    const missing = await unconfigured.handler(
      request("/api/speech/transcriptions", { method: "POST", body: clip() }),
    );
    expect(missing?.status).toBe(412);
    expect(decodeSpeechFailureResponse(await missing!.json())).toEqual({
      error: "Transcription is not configured.",
      category: "unconfigured",
      settingsTarget: { section: "voice", setting: "transcription" },
    });

    const disabled = setup({ instances: [compatible(false)] });
    const off = await disabled.handler(
      request("/api/speech/transcriptions", { method: "POST", body: clip() }),
    );
    expect(off?.status).toBe(412);
    expect(decodeSpeechFailureResponse(await off!.json())).toMatchObject({
      error: "Transcription is unavailable: The chosen provider is disabled.",
      // A gone instance is not an empty setting, and a surface offers a
      // different next step for each.
      category: "unavailable",
    });
    expect(disabled.transcribe).not.toHaveBeenCalled();
  });

  it("reports a provider credential failure as a gateway error, not a window authority failure", async () => {
    const { handler } = setup({
      adapter: {
        transcribe: async () => ({
          status: "failed",
          providerFailure: {
            category: "unauthenticated",
            message: "The provider rejected the credential.",
          },
        }),
      },
    });
    const response = await handler(
      request("/api/speech/transcriptions", { method: "POST", body: clip() }),
    );
    // 401 here would start local window-session renewal instead of surfacing
    // the speech error.
    expect(response?.status).toBe(502);
    expect(decodeSpeechFailureResponse(await response!.json()).category).toBe("unauthenticated");
  });

  it("transcribes a sniffed clip on the configured model and returns only the text", async () => {
    const { handler, transcribe } = setup();
    const response = await handler(
      request("/api/speech/transcriptions", { method: "POST", body: clip(wav, "nb-NO") }),
    );
    expect(response?.status).toBe(200);
    expect(decodeSpeechTranscript(await response!.json())).toEqual({ text: "hi" });
    expect(transcribe).toHaveBeenCalledTimes(1);
    const call = transcribe.mock.calls[0]![0];
    expect(call.modelId).toBe("whisper-1");
    expect(call.mediaType).toBe("audio/wav");
    expect(call.language).toBe("nb-NO");
    expect([...call.audio]).toEqual([...wav]);
  });

  it("refuses a clip whose bytes are not audio, whatever the part claims", async () => {
    const { handler, transcribe } = setup();
    const response = await handler(
      request("/api/speech/transcriptions", {
        method: "POST",
        body: clip(Uint8Array.from(Buffer.from('{"text":"pretend audio"}'))),
      }),
    );
    expect(response?.status).toBe(400);
    expect(decodeSpeechFailureResponse(await response!.json()).error).toBe(
      "The recording is not a supported audio format.",
    );
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("surfaces a provider failure by category without the upstream body", async () => {
    const { handler } = setup({
      adapter: {
        transcribe: async () => ({
          status: "failed",
          providerFailure: {
            category: "rate-limited",
            message: "The provider rate limit was reached.",
            retryAfterMs: 5_000,
          },
        }),
      },
    });
    const response = await handler(
      request("/api/speech/transcriptions", { method: "POST", body: clip() }),
    );
    expect(response?.status).toBe(429);
    expect(decodeSpeechFailureResponse(await response!.json())).toEqual({
      error: "The provider rate limit was reached.",
      category: "rate-limited",
      retryAfterMs: 5_000,
    });
  });

  it("refuses a third concurrent clip instead of queueing it", async () => {
    let release: () => void = () => undefined;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { handler } = setup({
      adapter: {
        transcribe: async () => {
          await blocked;
          return { status: "completed", text: "late" };
        },
      },
    });
    const first = handler(request("/api/speech/transcriptions", { method: "POST", body: clip() }));
    const second = handler(request("/api/speech/transcriptions", { method: "POST", body: clip() }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const third = await handler(
      request("/api/speech/transcriptions", { method: "POST", body: clip() }),
    );
    expect(third?.status).toBe(503);
    expect(decodeSpeechFailureResponse(await third!.json()).category).toBe("unavailable");
    release();
    expect((await first)?.status).toBe(200);
    expect((await second)?.status).toBe(200);
  });

  it("refuses an overflowing clip without buffering its body", async () => {
    let release: () => void = () => undefined;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { handler } = setup({
      adapter: {
        transcribe: async () => {
          await blocked;
          return { status: "completed", text: "late" };
        },
      },
    });
    const first = handler(request("/api/speech/transcriptions", { method: "POST", body: clip() }));
    const second = handler(request("/api/speech/transcriptions", { method: "POST", body: clip() }));
    await new Promise((resolve) => setTimeout(resolve, 0));

    const overflow = request("/api/speech/transcriptions", { method: "POST", body: clip() });
    const third = await handler(overflow);

    expect(third?.status).toBe(503);
    // The gate is taken before the body is read, so an overflowing clip is
    // refused without its audio ever being held in memory.
    expect(overflow.bodyUsed).toBe(false);
    release();
    expect((await first)?.status).toBe(200);
    expect((await second)?.status).toBe(200);
  });

  it("returns synthesized audio bytes with the media type and no caching", async () => {
    const { handler, synthesize } = setup();
    const response = await handler(
      request("/api/speech/synthesis", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Read this aloud", format: "mp3" }),
      }),
    );
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("audio/mpeg");
    expect(response?.headers.get("cache-control")).toContain("no-store");
    expect([...new Uint8Array(await response!.arrayBuffer())]).toEqual([9, 8, 7]);
    expect(synthesize.mock.calls[0]![0]).toMatchObject({
      text: "Read this aloud",
      modelId: "gpt-4o-mini-tts",
      voice: "alloy",
      format: "mp3",
    });
  });

  it("refuses synthesis of empty or overlong text before touching the provider", async () => {
    const { handler, synthesize } = setup();
    const empty = await handler(
      request("/api/speech/synthesis", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "   " }),
      }),
    );
    expect(empty?.status).toBe(400);
    const long = await handler(
      request("/api/speech/synthesis", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "a".repeat(5_000) }),
      }),
    );
    expect(long?.status).toBe(400);
    expect(synthesize).not.toHaveBeenCalled();
  });
});

const local: VoiceSettings = { ...configured, transcriptionEngine: "apple-speech" };

/** The clip a window makes for the on-device engine: 16 kHz mono 16-bit PCM. */
function pcmClip(pcm: Uint8Array): Uint8Array {
  const bytes = Buffer.alloc(44 + pcm.byteLength);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(36 + pcm.byteLength, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(16_000, 24);
  bytes.writeUInt32LE(32_000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(pcm.byteLength, 40);
  bytes.set(pcm, 44);
  return bytes;
}

describe("on-device transcription", () => {
  const pcm = Uint8Array.from([1, 2, 3, 4]);
  const dictate = (handler: ReturnType<typeof setup>["handler"], body: FormData) =>
    handler(request("/api/speech/transcriptions", { method: "POST", body }));

  it("turns a dictation into text on this computer without calling the saved endpoint", async () => {
    const asked = vi.fn<AppleSpeechEngine["transcribe"]>(async () => ({
      status: "completed",
      text: "hei fra mac",
    }));
    const { handler, transcribe } = setup({
      settings: {
        ...local,
        language: "no",
        dictionary: ["Octant" as never, "worktree" as never],
      },
      engine: { transcribe: asked },
    });

    const response = await dictate(handler, clip(pcmClip(pcm)));

    expect(response?.status).toBe(200);
    expect(response?.headers.get("cache-control")).toContain("no-store");
    expect(decodeSpeechTranscript(await response?.json())).toEqual({ text: "hei fra mac" });
    expect(asked).toHaveBeenCalledWith(
      expect.objectContaining({ language: "no", dictionary: ["Octant", "worktree"] }),
    );
    expect([...(asked.mock.calls[0]?.[0].pcm ?? [])]).toEqual([...pcm]);
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("lets a language the request names win over the setting", async () => {
    const asked = vi.fn<AppleSpeechEngine["transcribe"]>(async () => ({
      status: "completed",
      text: "",
    }));
    const { handler } = setup({
      settings: { ...local, language: "no" },
      engine: { transcribe: asked },
    });
    expect((await dictate(handler, clip(pcmClip(pcm), "en-GB")))?.status).toBe(200);
    expect(asked).toHaveBeenCalledWith(expect.objectContaining({ language: "en-GB" }));
  });

  it("never falls back to the endpoint when the engine is missing, not ready or fails", async () => {
    for (const engine of [
      undefined,
      {
        transcribe: async () => ({
          status: "unavailable" as const,
          engine: { status: "not-downloaded" as const, language: "nb-NO" as never },
        }),
      },
      {
        transcribe: async () => ({
          status: "failed" as const,
          providerFailure: { category: "provider-failed" as const, message: "It stopped." },
        }),
      },
    ]) {
      const { handler, transcribe } = setup({
        settings: local,
        ...(engine === undefined ? {} : { engine }),
      });
      const response = await dictate(handler, clip(pcmClip(pcm)));
      expect(response?.ok).toBe(false);
      decodeSpeechFailureResponse(await response?.json());
      expect(transcribe).not.toHaveBeenCalled();
    }
  });

  it("names the page that downloads the model when it is not on this Mac", async () => {
    const { handler } = setup({
      settings: local,
      engine: {
        transcribe: async () => ({
          status: "unavailable",
          engine: { status: "not-downloaded", language: "nb-NO" as never },
        }),
      },
    });
    const response = await dictate(handler, clip(pcmClip(pcm)));
    expect(response?.status).toBe(412);
    expect(decodeSpeechFailureResponse(await response?.json())).toEqual({
      error:
        "Apple's speech model for this language is not on this Mac. Download it in Settings › Voice, images & video.",
      category: "unavailable",
      settingsTarget: { section: "voice", setting: "transcription" },
    });
  });

  it("refuses a clip in another shape, an empty one and one past two minutes before native code sees it", async () => {
    const asked = vi.fn<AppleSpeechEngine["transcribe"]>(async () => ({
      status: "completed",
      text: "",
    }));
    const { handler } = setup({ settings: local, engine: { transcribe: asked } });
    const stereo = pcmClip(pcm);
    stereo[22] = 2;
    const lying = pcmClip(pcm);
    lying[40] = 200;
    for (const [audio, status] of [
      [wav, 400],
      [stereo, 400],
      [lying, 400],
      [pcmClip(new Uint8Array(0)), 400],
      [pcmClip(new Uint8Array(3)), 400],
      [pcmClip(new Uint8Array(SPEECH_LOCAL_MAX_PCM_BYTES + 2)), 413],
    ] as const) {
      expect((await dictate(handler, clip(audio)))?.status).toBe(status);
    }
    expect(asked).not.toHaveBeenCalled();
  });

  it("refuses a paired device and tells it dictation is unavailable", async () => {
    const asked = vi.fn<AppleSpeechEngine["transcribe"]>();
    const { handler, transcribe } = setup({ settings: local, engine: { transcribe: asked } });
    const status = decodeSpeechStatusResponse(
      await (await handler(pairedRequest("/api/speech/status")))?.json(),
    );
    expect(status.transcription).toMatchObject({
      status: "unavailable",
      reason: LOCAL_SPEECH_PAIRED_REASON,
    });
    const sent = await handler(
      pairedRequest("/api/speech/transcriptions", { method: "POST", body: clip(pcmClip(pcm)) }),
    );
    expect(sent?.status).toBe(412);
    for (const method of ["GET", "POST"]) {
      expect((await handler(pairedRequest("/api/speech/local-engine", { method })))?.status).toBe(
        403,
      );
    }
    expect(asked).not.toHaveBeenCalled();
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("reports the engine in the status a window reads", async () => {
    const asked = vi.fn<AppleSpeechEngine["status"]>(async () => ({
      status: "ready",
      language: "nb-NO" as never,
    }));
    const { handler } = setup({
      settings: { ...local, language: "no" },
      engine: { status: asked },
    });
    const status = decodeSpeechStatusResponse(
      await (await handler(request("/api/speech/status")))?.json(),
    );
    expect(status.transcription).toEqual({ status: "ready", engine: "apple-speech" });
    expect(asked).toHaveBeenCalledWith("no");
  });

  it("does not ask the engine about itself while an endpoint transcribes", async () => {
    const asked = vi.fn<AppleSpeechEngine["status"]>();
    const { handler } = setup({ engine: { status: asked } });
    expect((await handler(request("/api/speech/status")))?.status).toBe(200);
    expect(asked).not.toHaveBeenCalled();
  });

  it("fetches the model only when a window asks for it", async () => {
    const download = vi.fn<AppleSpeechEngine["download"]>(async () => ({
      status: "downloading",
      language: "nb-NO" as never,
      fraction: 0,
    }));
    const { handler } = setup({
      settings: local,
      engine: {
        status: async () => ({ status: "not-downloaded", language: "nb-NO" as never }),
        download,
      },
    });
    const seen = await handler(request("/api/speech/local-engine?language=no"));
    expect(decodeSpeechLocalEngineStatus(await seen?.json())).toEqual({
      status: "not-downloaded",
      language: "nb-NO",
    });
    await dictate(handler, clip(pcmClip(pcm)));
    expect(download).not.toHaveBeenCalled();
    const started = await handler(
      request("/api/speech/local-engine?language=no", { method: "POST" }),
    );
    expect(started?.status).toBe(202);
    expect(decodeSpeechLocalEngineStatus(await started?.json()).status).toBe("downloading");
    expect(download).toHaveBeenCalledWith("no");
    const wrong = await handler(
      request("/api/speech/local-engine?language=not%20a%20tag", { method: "POST" }),
    );
    expect(wrong?.status).toBe(400);
    expect(download).toHaveBeenCalledOnce();
  });

  it("refuses the engine's state to a request without window authority", async () => {
    const { handler } = setup({ settings: local, engine: {} });
    const response = await handler(
      request("/api/speech/local-engine", { method: "POST", capability: "omit" }),
    );
    expect(response?.status).toBe(401);
  });

  it("says a host without the engine cannot use it", async () => {
    const { handler } = setup();
    const seen = await handler(request("/api/speech/local-engine"));
    expect(decodeSpeechLocalEngineStatus(await seen?.json()).status).toBe("unsupported");
  });

  it("holds an on-device dictation to the same two at a time", async () => {
    const { handler, gates } = setup({ settings: local, engine: {} });
    const first = gates.transcription.tryAcquire("local");
    const second = gates.transcription.tryAcquire("local");
    expect((await dictate(handler, clip(pcmClip(pcm))))?.status).toBe(503);
    first?.();
    expect((await dictate(handler, clip(pcmClip(pcm))))?.status).toBe(200);
    second?.();
  });
});

describe("OpenAI text-to-speech shutdown protection", () => {
  const beforeCutoff = Date.parse("2027-01-05T23:59:59.000Z");
  const atCutoff = Date.parse("2027-01-06T00:00:00.000Z");
  const customHostId = "00000000-0000-4000-8000-00000000c010";
  const mistralId = "00000000-0000-4000-8000-00000000c011";
  const chatGptPlanId = "00000000-0000-4000-8000-00000000c012";

  const customHost = decodeProviderInstance({
    id: customHostId,
    displayName: "Local TTS",
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "http://127.0.0.1:7401/v1",
      authentication: "none",
      protocol: "auto",
      manualModelIds: [],
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });

  const mistralHost = decodeProviderInstance({
    id: mistralId,
    displayName: "Mistral",
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "https://api.mistral.ai/v1",
      authentication: "bearer",
      protocol: "auto",
      manualModelIds: [],
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });

  const chatGptPlanHost = decodeProviderInstance({
    id: chatGptPlanId,
    displayName: "ChatGPT plan",
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "https://api.openai.com/v1",
      authentication: "bearer",
      oauthDescriptorId: "chatgpt-plan",
      protocol: "responses",
      manualModelIds: [],
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });

  it.each([
    "gpt-4o-mini-tts",
    "gpt-4o-mini-tts-2025-12-15",
    "tts-1",
    "tts-1-1106",
    "tts-1-hd",
    "tts-1-hd-1106",
  ])(
    "rejects retired OpenAI TTS model %s locally from January 6, 2027 onward with zero outbound calls for desktop and paired devices",
    async (modelId) => {
      let currentNow = beforeCutoff;
      const settings: VoiceSettings = {
        synthesis: {
          providerInstanceId: compatibleId as never,
          modelId: modelId as never,
          voice: "alloy" as never,
        },
      };
      const { handler, synthesize } = setup({
        settings,
        instances: [compatible()],
        now: () => currentNow,
      });

      const beforeStatus = decodeSpeechStatusResponse(
        await (await handler(request("/api/speech/status")))?.json(),
      );
      expect(beforeStatus.synthesis.status).toBe("ready");
      const beforeReply = await handler(
        request("/api/speech/synthesis", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: "Still working before shutdown." }),
        }),
      );
      expect(beforeReply?.status).toBe(200);
      expect(synthesize).toHaveBeenCalledTimes(1);

      currentNow = atCutoff;
      const afterStatus = decodeSpeechStatusResponse(
        await (await handler(request("/api/speech/status")))?.json(),
      );
      expect(afterStatus.synthesis).toEqual({
        status: "unavailable",
        reason: expect.stringMatching(/January 6, 2027/),
        settingsTarget: { section: "voice", setting: "synthesis" },
      });

      const afterLocal = await handler(
        request("/api/speech/synthesis", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: "Must not leave the host." }),
        }),
      );
      expect(afterLocal?.status).toBe(412);
      expect(decodeSpeechFailureResponse(await afterLocal?.json())).toEqual({
        error: expect.stringMatching(/January 6, 2027/),
        category: "unavailable",
        settingsTarget: { section: "voice", setting: "synthesis" },
      });

      const afterPairedStatus = decodeSpeechStatusResponse(
        await (
          await handler(
            pairedRequest("/api/speech/status", { admittedBy: "host-person", accessLevel: "full" }),
          )
        )?.json(),
      );
      expect(afterPairedStatus.synthesis).toEqual({
        status: "unavailable",
        reason: expect.stringMatching(/January 6, 2027/),
        settingsTarget: { section: "voice", setting: "synthesis" },
      });
      const afterPaired = await handler(
        pairedRequest("/api/speech/synthesis", {
          method: "POST",
          admittedBy: "host-person",
          accessLevel: "full",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: "Must not leave the host from phone." }),
        }),
      );
      expect(afterPaired?.status).toBe(412);
      expect(synthesize).toHaveBeenCalledTimes(1);
    },
  );

  it("refuses ChatGPT plan sign-in independently of date and preserves custom hosts and Mistral after cutoff", async () => {
    const planSetup = setup({
      settings: {
        synthesis: {
          providerInstanceId: chatGptPlanId as never,
          modelId: "gpt-4o-mini-tts" as never,
          voice: "alloy" as never,
        },
      },
      instances: [chatGptPlanHost],
      now: () => beforeCutoff,
    });
    const planRes = await planSetup.handler(
      request("/api/speech/synthesis", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Hello" }),
      }),
    );
    expect(planRes?.status).toBe(412);
    expect(decodeSpeechFailureResponse(await planRes?.json())).toMatchObject({
      category: "unavailable",
      error: expect.stringMatching(/ChatGPT plan/),
      settingsTarget: { section: "voice", setting: "synthesis" },
    });
    expect(planSetup.synthesize).not.toHaveBeenCalled();

    const customSetup = setup({
      settings: {
        synthesis: {
          providerInstanceId: customHostId as never,
          modelId: "gpt-4o-mini-tts" as never,
          voice: "alloy" as never,
        },
      },
      instances: [customHost],
      now: () => atCutoff,
    });
    expect(
      (
        await customSetup.handler(
          request("/api/speech/synthesis", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ text: "Private server reusing tts ID." }),
          }),
        )
      )?.status,
    ).toBe(200);
    expect(customSetup.synthesize).toHaveBeenCalledTimes(1);

    const mistralSetup = setup({
      settings: {
        synthesis: {
          providerInstanceId: mistralId as never,
          modelId: "voxtral-mini-tts-2603" as never,
          voice: "lars" as never,
        },
      },
      instances: [mistralHost],
      now: () => atCutoff,
    });
    expect(
      (
        await mistralSetup.handler(
          request("/api/speech/synthesis", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ text: "Third-party voice works." }),
          }),
        )
      )?.status,
    ).toBe(200);
    expect(mistralSetup.synthesize).toHaveBeenCalledTimes(1);
  });

  it("refuses retired OpenAI transcription models locally at Jan 20 and Feb 26 cutoffs with zero requests for local and paired callers", async () => {
    const jan20 = Date.parse("2027-01-20T00:00:00.000Z");
    const feb26 = Date.parse("2027-02-26T00:00:00.000Z");
    const snapshotSettings: VoiceSettings = {
      transcription: {
        providerInstanceId: compatibleId as never,
        modelId: "gpt-4o-mini-transcribe-2025-03-20" as never,
      },
    };
    const legacySettings: VoiceSettings = {
      transcription: {
        providerInstanceId: compatibleId as never,
        modelId: "whisper-1" as never,
      },
    };

    const jan20Setup = setup({ settings: snapshotSettings, now: () => jan20 });
    const jan20Status = decodeSpeechStatusResponse(
      await (await jan20Setup.handler(request("/api/speech/status")))?.json(),
    );
    expect(jan20Status.transcription).toMatchObject({
      status: "unavailable",
      reason: expect.stringMatching(/January 20, 2027/),
      settingsTarget: { section: "voice", setting: "transcription" },
    });
    const form = new FormData();
    form.set("audio", new Blob([wav], { type: "audio/wav" }), "clip.wav");
    const jan20Post = await jan20Setup.handler(
      request("/api/speech/transcriptions", { method: "POST", body: form }),
    );
    expect(jan20Post?.status).toBe(412);
    expect(decodeSpeechFailureResponse(await jan20Post?.json())).toMatchObject({
      category: "unavailable",
      error: expect.stringMatching(/January 20, 2027/),
      settingsTarget: { section: "voice", setting: "transcription" },
    });
    expect(jan20Setup.transcribe).not.toHaveBeenCalled();

    const feb26Setup = setup({ settings: legacySettings, now: () => feb26 });
    const pairedForm = new FormData();
    pairedForm.set("audio", new Blob([wav], { type: "audio/wav" }), "clip.wav");
    const pairedReq = pairedRequest("/api/speech/transcriptions", {
      method: "POST",
      body: pairedForm,
    });
    const feb26Post = await feb26Setup.handler(pairedReq);
    expect(feb26Post?.status).toBe(412);
    expect(decodeSpeechFailureResponse(await feb26Post?.json())).toMatchObject({
      category: "unavailable",
      error: expect.stringMatching(/February 26, 2027/),
    });
    expect(feb26Setup.transcribe).not.toHaveBeenCalled();

    const gptTranscribeSetup = setup({
      settings: {
        transcription: {
          providerInstanceId: compatibleId as never,
          modelId: "gpt-transcribe" as never,
        },
        language: "no",
        languages: ["no", "en"],
      },
      now: () => feb26,
    });
    const okForm = new FormData();
    okForm.set("audio", new Blob([wav], { type: "audio/wav" }), "clip.wav");
    const okRes = await gptTranscribeSetup.handler(
      request("/api/speech/transcriptions", { method: "POST", body: okForm }),
    );
    expect(okRes?.status).toBe(200);
    expect(gptTranscribeSetup.transcribe).toHaveBeenCalledTimes(1);
  });
});

describe("streaming dictation routes", () => {
  it("runs local streaming dictation end-to-end, refuses paired devices and route changes, and releases slots on finish or cancel", async () => {
    const cancelSpy = vi.fn();
    const listeners = new Set<(event: unknown) => void>();
    const localEngine = {
      status: vi.fn(async () => ({ status: "ready" as const, language: "nb-NO" as never })),
      download: vi.fn(async () => ({ status: "ready" as const, language: "nb-NO" as never })),
      transcribe: vi.fn(async () => ({ status: "completed" as const, text: "" })),
      startStream: vi.fn(async () => ({
        status: "ready" as const,
        session: {
          route: "local" as const,
          language: "nb-NO",
          subscribe(listener: (event: unknown) => void) {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
          sendFrame: vi.fn(async () => ({ status: "accepted" as const })),
          finish: vi.fn(async () => ({
            status: "completed" as const,
            text: "Hei fra Octant.",
          })),
          cancel: cancelSpy,
        },
      })),
      dispose: vi.fn(),
    };

    let currentSettings: Record<string, unknown> = { transcriptionEngine: "apple-speech" };
    const { handler } = setup({
      settings: currentSettings as never,
      engine: localEngine as never,
    });

    // Paired devices are refused streaming (they remain on bounded clips).
    const pairedAttempt = await handler(
      pairedRequest("/api/speech/transcriptions/streams", {
        method: "POST",
        admittedBy: "host-person",
        accessLevel: "full",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ captureRevision: 1, sampleRate: 16_000 }),
      }),
    );
    expect(pairedAttempt?.status).toBe(403);

    // Local window starts stream, uploads a valid frame, rejects mismatched revision, and finishes.
    const startRes = await handler(
      request("/api/speech/transcriptions/streams", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ captureRevision: 7, sampleRate: 16_000 }),
      }),
    );
    expect(startRes?.status).toBe(201);
    const started = (await startRes?.json()) as {
      readonly sessionId: string;
      readonly route: string;
    };
    expect(started.route).toBe("local");

    const mismatch = await handler(
      request(`/api/speech/transcriptions/streams/${started.sessionId}/frames`, {
        method: "POST",
        headers: {
          "content-type": "application/octet-stream",
          "x-octant-capture-revision": "99",
        },
        body: new Uint8Array(320),
      }),
    );
    expect(mismatch?.status).toBe(409);

    const frameRes = await handler(
      request(`/api/speech/transcriptions/streams/${started.sessionId}/frames`, {
        method: "POST",
        headers: {
          "content-type": "application/octet-stream",
          "x-octant-capture-revision": "7",
        },
        body: new Uint8Array(320),
      }),
    );
    expect(frameRes?.status).toBe(204);

    const finishRes = await handler(
      request(`/api/speech/transcriptions/streams/${started.sessionId}/finish`, {
        method: "POST",
      }),
    );
    expect(finishRes?.status).toBe(200);
    expect(await finishRes?.json()).toEqual({ text: "Hei fra Octant." });

    // Start a second stream to verify the slot was released, then cancel via DELETE.
    const secondRes = await handler(
      request("/api/speech/transcriptions/streams", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ captureRevision: 8, sampleRate: 16_000 }),
      }),
    );
    expect(secondRes?.status).toBe(201);
    const second = (await secondRes?.json()) as { readonly sessionId: string };
    const delRes = await handler(
      request(`/api/speech/transcriptions/streams/${second.sessionId}`, { method: "DELETE" }),
    );
    expect(delRes?.status).toBe(204);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    void currentSettings;
  });

  it("refuses direct paired-device ElevenLabs transcription and synthesis with zero credential or network calls, and lists ElevenLabs voices for local windows", async () => {
    const elevenLabsId = "00000000-0000-4000-8000-00000000e111";
    const elevenLabsInstance = decodeProviderInstance({
      id: elevenLabsId,
      displayName: "ElevenLabs",
      driverKind: "openai-compatible",
      configuration: {
        kind: "openai-compatible-http",
        baseUrl: "https://api.elevenlabs.io/v1",
        authentication: "bearer",
        protocol: "auto",
        manualModelIds: [],
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-12-30T00:00:00.000Z",
      updatedAt: "2026-12-30T00:00:00.000Z",
    });
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      if (String(input).endsWith("/v1/voices")) {
        return Response.json({
          voices: [{ voice_id: "v_nord", name: "Nord", labels: { language: "nb", accent: "no" } }],
        });
      }
      return new Response("unexpected", { status: 500 });
    });
    const resolveCred = vi.fn(async () => "el-secret-key");
    const store = new WindowAuthorityStore();
    store.register({ windowId: windowId as never, capability, now: nowMs });
    const handler = createSpeechRouteHandler({
      gates: createSpeechGates(),
      readVoiceSettings: () => ({
        transcription: {
          providerInstanceId: elevenLabsId as never,
          modelId: "scribe_v2" as never,
        },
        synthesis: {
          providerInstanceId: elevenLabsId as never,
          modelId: "eleven_multilingual_v2" as never,
          voice: "v_nord" as never,
        },
      }),
      listInstances: () => [elevenLabsInstance],
      readStrict: () => false,
      windowAuthorityStore: store,
      credentialResolver: { has: async () => true, resolve: resolveCred },
      fetch: fetchMock,
      now: () => nowMs,
    });

    // Paired transcription is blocked before touching credentials or network.
    const form = new FormData();
    form.set("audio", new Blob([wav], { type: "audio/wav" }), "clip.wav");
    const pairedStt = await handler(
      pairedRequest("/api/speech/transcriptions", {
        method: "POST",
        admittedBy: "host-person",
        accessLevel: "full",
        body: form,
      }),
    );
    expect(pairedStt?.status).toBe(412);

    // Paired synthesis is blocked before touching credentials or network.
    const pairedTts = await handler(
      pairedRequest("/api/speech/synthesis", {
        method: "POST",
        admittedBy: "host-person",
        accessLevel: "full",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Blocked from phone." }),
      }),
    );
    expect(pairedTts?.status).toBe(412);
    expect(resolveCred).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();

    // Paired voice listing is forbidden (403).
    const pairedVoices = await handler(
      pairedRequest(`/api/speech/voices?providerInstanceId=${elevenLabsId}`, {
        method: "GET",
        admittedBy: "host-person",
        accessLevel: "full",
      }),
    );
    expect(pairedVoices?.status).toBe(403);

    // Local window lists real ElevenLabs voices cleanly.
    const localVoices = await handler(
      request(`/api/speech/voices?providerInstanceId=${elevenLabsId}`, {
        method: "GET",
      }),
    );
    expect(localVoices?.status).toBe(200);
    expect(await localVoices?.json()).toEqual({
      voices: [
        {
          id: "v_nord",
          name: "Nord",
          language: "nb",
          accent: "no",
          requiresSampleConfirmation: true,
        },
      ],
    });
  });

  it("enforces Hugging Face OAuth inference-api scope via subscriptionOAuthHost before sending any request", async () => {
    const hfId = "00000000-0000-4000-8000-00000000af01";
    const hfInstance = decodeProviderInstance({
      id: hfId,
      displayName: "Hugging Face",
      driverKind: "openai-compatible",
      configuration: {
        kind: "openai-compatible-http",
        baseUrl: "https://router.huggingface.co/v1",
        authentication: "bearer",
        oauthDescriptorId: "huggingface",
        protocol: "auto",
        manualModelIds: [],
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-12-30T00:00:00.000Z",
      updatedAt: "2026-12-30T00:00:00.000Z",
    });
    const pointer = JSON.stringify({
      kind: "subscription-oauth",
      credentialRef: "11111111-1111-4111-8111-111111111111",
      descriptorId: "huggingface",
      accountLabel: "Hugging Face account",
    });
    let grantedScopes: ReadonlyArray<string> = ["openid", "profile"];
    const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
      expect(auth).toBe("Bearer hf-live-access-token");
      return Response.json({ text: "Hei fra Hugging Face" });
    });
    const store = new WindowAuthorityStore();
    store.register({ windowId: windowId as never, capability, now: nowMs });
    const handler = createSpeechRouteHandler({
      gates: createSpeechGates(),
      readVoiceSettings: () => ({
        transcription: {
          providerInstanceId: hfId as never,
          modelId: "openai/whisper-large-v3-turbo" as never,
        },
      }),
      listInstances: () => [hfInstance],
      readStrict: () => false,
      windowAuthorityStore: store,
      credentialResolver: { has: async () => true, resolve: async () => pointer },
      subscriptionOAuthHost: {
        refresh: async () => ({ kind: "refreshed" }),
        access: async () => ({
          kind: "granted",
          accessToken: "hf-live-access-token",
          grantedScopes,
        }),
      },
      fetch: fetchMock,
      now: () => nowMs,
    });

    // Identity-only scopes fail closed with zero outbound network call.
    const form1 = new FormData();
    form1.set("audio", new Blob([wav], { type: "audio/wav" }), "clip.wav");
    const denied = await handler(
      request("/api/speech/transcriptions", {
        method: "POST",
        body: form1,
      }),
    );
    expect(denied?.status).toBe(501);
    expect(fetchMock).not.toHaveBeenCalled();

    // Grant with inference-api resolves the short-lived bearer token and succeeds.
    grantedScopes = ["openid", "profile", "inference-api"];
    const form2 = new FormData();
    form2.set("audio", new Blob([wav], { type: "audio/wav" }), "clip.wav");
    const ok = await handler(
      request("/api/speech/transcriptions", {
        method: "POST",
        body: form2,
      }),
    );
    expect(ok?.status).toBe(200);
    expect(await ok?.json()).toEqual({ text: "Hei fra Hugging Face" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("enforces authoritative target admission, 1-session cap, bidirectional audio/interrupt/tool-result, and SSE disconnect teardown for live sessions", async () => {
    const sockets: Array<{
      readyState: number;
      sent: Array<string>;
      closed: boolean;
      listeners: Map<string, Array<(arg: { readonly data?: unknown }) => void>>;
      emit: (event: string, arg?: { readonly data?: unknown }) => void;
    }> = [];
    const makeSocket = () => {
      const sock = {
        readyState: 0,
        sent: [] as Array<string>,
        closed: false,
        listeners: new Map<string, Array<(arg: { readonly data?: unknown }) => void>>(),
        addEventListener(event: string, cb: (arg: { readonly data?: unknown }) => void) {
          this.listeners.set(event, [...(this.listeners.get(event) ?? []), cb]);
        },
        send(data: string | Uint8Array) {
          this.sent.push(typeof data === "string" ? data : Buffer.from(data).toString("utf8"));
        },
        close() {
          this.closed = true;
          this.readyState = 3;
        },
        emit(event: string, arg: { readonly data?: unknown } = {}) {
          if (event === "open") this.readyState = 1;
          for (const cb of this.listeners.get(event) ?? []) cb(arg);
        },
      };
      sockets.push(sock);
      queueMicrotask(() => sock.emit("open"));
      return sock;
    };

    const store = new WindowAuthorityStore();
    store.register({ windowId: windowId as never, capability, now: nowMs });
    let allowTarget = false;
    const handler = createSpeechRouteHandler({
      gates: createSpeechGates(),
      readVoiceSettings: () => configured,
      listInstances: () => [compatible()],
      readStrict: () => false,
      windowAuthorityStore: store,
      credentialResolver: { has: async () => true, resolve: async () => "sk-live-test" },
      createWebSocket: makeSocket,
      verifyCallTarget: () =>
        allowTarget
          ? { ok: true }
          : {
              ok: false,
              message: "Voice calls require an active thread not marked Done.",
              status: 409,
            },
      now: () => nowMs,
    });

    const startPayload = {
      backend: "gpt-live",
      providerInstanceId: compatibleId,
      modelId: "gpt-realtime-2.1-mini",
      target: {
        mode: "code",
        threadId: "11111111-1111-4111-8111-111111111111",
        title: "Voice test",
        agentLabel: "Claude Code",
        hostLabel: "This Mac",
      },
      billingConsentAccepted: true,
    };

    // Refuses Done/unauthorized target BEFORE opening any upstream WebSocket.
    const refused = await handler(
      request("/api/speech/live-sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(startPayload),
      }),
    );
    expect(refused?.status).toBe(409);
    expect(sockets).toHaveLength(0);

    // Admitted target opens one session, blocks a second concurrent session, and routes audio/interrupt/tool-result.
    allowTarget = true;
    const startedRes = await handler(
      request("/api/speech/live-sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(startPayload),
      }),
    );
    expect(startedRes?.status).toBe(201);
    const { sessionId } = (await startedRes?.json()) as { readonly sessionId: string };
    expect(sockets).toHaveLength(1);

    const secondRes = await handler(
      request("/api/speech/live-sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(startPayload),
      }),
    );
    expect(secondRes?.status).toBe(409);

    const audioRes = await handler(
      request(`/api/speech/live-sessions/${sessionId}/audio`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: new Uint8Array(320),
      }),
    );
    expect(audioRes?.status).toBe(204);

    sockets[0]!.emit("message", { data: JSON.stringify({ type: "response.created" }) });
    const interruptRes = await handler(
      request(`/api/speech/live-sessions/${sessionId}/interrupt`, { method: "POST" }),
    );
    expect(interruptRes?.status).toBe(204);

    const toolRes = await handler(
      request(`/api/speech/live-sessions/${sessionId}/tool-result`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ callUtteranceId: "fn-1", summary: "Tests passed." }),
      }),
    );
    expect(toolRes?.status).toBe(204);
    expect(sockets[0]!.sent.some((m) => m.includes("input_audio_buffer.append"))).toBe(true);
    expect(sockets[0]!.sent.some((m) => m.includes("response.cancel"))).toBe(true);
    expect(sockets[0]!.sent.some((m) => m.includes("function_call_output"))).toBe(true);

    // Connecting SSE and then cancelling tears down the upstream WebSocket immediately.
    const sseRes = await handler(
      request(`/api/speech/live-sessions/${sessionId}/events`, { method: "GET" }),
    );
    expect(sseRes?.status).toBe(200);
    await sseRes?.body?.cancel();
    expect(sockets[0]!.closed).toBe(true);
  });

  it("serves Code and Work coordinator voice briefings and idempotent follow-ups over authenticated routes", async () => {
    const store = new WindowAuthorityStore();
    store.register({ windowId: windowId as never, capability, now: nowMs });
    const sendToWorker = vi.fn(async () => ({ receiptId: "rcpt-coord-1" }));
    const handler = createSpeechRouteHandler({
      gates: createSpeechGates(),
      readVoiceSettings: () => configured,
      listInstances: () => [compatible()],
      readStrict: () => false,
      windowAuthorityStore: store,
      coordinatorVoice: {
        readEvidence: async ({ mode }) => ({
          ok: true,
          items: [
            {
              workerId: mode === "folder" ? "work-1" : "code-1",
              workerTitle: "Build worker",
              projectId: "proj-1",
              projectName: "Octant",
              mode,
              linked: true,
              grantActive: true,
              visibleToCaller: true,
              hostReachable: true,
              status: "completed",
              summary: "Finished unit tests.",
              updatedAtMs: nowMs - 60_000,
              evidenceKey: `${mode}:ev-1`,
            },
            {
              workerId: "offline-2",
              workerTitle: "Remote worker",
              projectId: "proj-2",
              projectName: "Studio",
              mode,
              linked: true,
              grantActive: true,
              visibleToCaller: true,
              hostReachable: false,
              status: "running",
              summary: "Linked computer is offline.",
              updatedAtMs: nowMs - 120_000,
              stale: true,
              evidenceKey: `${mode}:ev-2`,
            },
          ],
        }),
        sendToWorker,
      },
      now: () => nowMs,
    });

    // Paired devices are refused coordinator voice routes (403).
    const pairedBrief = await handler(
      pairedRequest("/api/speech/coordinator/briefing", {
        method: "POST",
        admittedBy: "host-person",
        accessLevel: "full",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "folder", coordinatorThreadId: "coord-work-1" }),
      }),
    );
    expect(pairedBrief?.status).toBe(403);

    // Work coordinator briefing returns spoken summary + inspectable sources (including disconnected host).
    const briefRes = await handler(
      request("/api/speech/coordinator/briefing", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "folder", coordinatorThreadId: "coord-work-1" }),
      }),
    );
    expect(briefRes?.status).toBe(200);
    const brief = (await briefRes?.json()) as {
      readonly spokenText: string;
      readonly evidenceKeys: ReadonlyArray<string>;
      readonly sources: ReadonlyArray<{ readonly threadId: string; readonly mode: string }>;
    };
    expect(brief.spokenText).toContain("Octant");
    expect(brief.sources.some((s) => s.threadId === "work-1" && s.mode === "work")).toBe(true);
    expect(brief.sources.some((s) => s.threadId === "offline-2")).toBe(true);

    // Second on-demand "Brief me" with unchanged evidence still replies concisely instead of going silent.
    const briefRepeatRes = await handler(
      request("/api/speech/coordinator/briefing", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "folder",
          coordinatorThreadId: "coord-work-1",
          announcedEvidenceKeys: brief.evidenceKeys,
        }),
      }),
    );
    expect(briefRepeatRes?.status).toBe(200);
    const briefRepeat = (await briefRepeatRes?.json()) as { readonly spokenText: string };
    expect(briefRepeat.spokenText).toContain("No new changes");

    // Follow-up dispatches strictly once across retries with the same utteranceId.
    const follow1 = await handler(
      request("/api/speech/coordinator/follow-up", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "folder",
          coordinatorThreadId: "coord-work-1",
          utteranceId: "utt-coord-1",
          spokenTarget: "Build worker",
          spokenText: "Run integration tests next",
        }),
      }),
    );
    expect(follow1?.status).toBe(200);
    expect(await follow1?.json()).toMatchObject({ status: "dispatch", receiptId: "rcpt-coord-1" });

    const followDup = await handler(
      request("/api/speech/coordinator/follow-up", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "folder",
          coordinatorThreadId: "coord-work-1",
          utteranceId: "utt-coord-1",
          spokenTarget: "Build worker",
          spokenText: "Run integration tests next",
        }),
      }),
    );
    expect(followDup?.status).toBe(200);
    expect(await followDup?.json()).toMatchObject({ status: "duplicate-ignored" });
    expect(sendToWorker).toHaveBeenCalledTimes(1);
  });

  it("prevents concurrent live-session admission races, enforces ordered audio seq, and emits ended before closing SSE", async () => {
    let releaseVerify!: () => void;
    const verifyGate = new Promise<void>((resolve) => {
      releaseVerify = resolve;
    });
    const makeSocket = () => {
      const listeners = new Map<string, Array<(arg: { readonly data?: unknown }) => void>>();
      const sock = {
        readyState: 0,
        addEventListener(event: string, cb: (arg: { readonly data?: unknown }) => void) {
          listeners.set(event, [...(listeners.get(event) ?? []), cb]);
        },
        send() {},
        close() {
          this.readyState = 3;
        },
      };
      queueMicrotask(() => {
        sock.readyState = 1;
        for (const cb of listeners.get("open") ?? []) cb({});
      });
      return sock;
    };

    const store = new WindowAuthorityStore();
    store.register({ windowId: windowId as never, capability, now: nowMs });
    const handler = createSpeechRouteHandler({
      gates: createSpeechGates(),
      readVoiceSettings: () => configured,
      listInstances: () => [compatible()],
      readStrict: () => false,
      windowAuthorityStore: store,
      credentialResolver: { has: async () => true, resolve: async () => "sk-live-race" },
      createWebSocket: makeSocket,
      verifyCallTarget: async () => {
        await verifyGate;
        return { ok: true };
      },
      now: () => nowMs,
    });

    const payload = JSON.stringify({
      backend: "gpt-live",
      providerInstanceId: compatibleId,
      modelId: "gpt-realtime-2.1-mini",
      target: {
        mode: "code",
        threadId: "11111111-1111-4111-8111-111111111111",
        title: "Race check",
        agentLabel: "Claude Code",
        hostLabel: "This Mac",
      },
      billingConsentAccepted: true,
    });

    const firstStart = handler(
      request("/api/speech/live-sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: payload,
      }),
    );
    const secondStart = handler(
      request("/api/speech/live-sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: payload,
      }),
    );
    releaseVerify();
    const [res1, res2] = await Promise.all([firstStart, secondStart]);
    expect([res1?.status, res2?.status].sort()).toEqual([201, 409]);

    const winner = res1?.status === 201 ? res1 : res2;
    const { sessionId } = (await winner?.json()) as { readonly sessionId: string };

    // Attach SSE events before teardown and verify monotonic audio sequence check.
    const sseRes = await handler(
      request(`/api/speech/live-sessions/${sessionId}/events`, { method: "GET" }),
    );
    expect(sseRes?.status).toBe(200);
    const reader = sseRes?.body?.getReader();

    const seq1 = await handler(
      request(`/api/speech/live-sessions/${sessionId}/audio`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream", "x-octant-frame-seq": "2" },
        body: new Uint8Array(320),
      }),
    );
    expect(seq1?.status).toBe(204);

    const outOfOrder = await handler(
      request(`/api/speech/live-sessions/${sessionId}/audio`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream", "x-octant-frame-seq": "1" },
        body: new Uint8Array(320),
      }),
    );
    expect(outOfOrder?.status).toBe(409);

    // POST /mode toggles Hold-to-Talk turn detection cleanly.
    const modeRes = await handler(
      request(`/api/speech/live-sessions/${sessionId}/mode`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ holdToTalk: true }),
      }),
    );
    expect(modeRes?.status).toBe(204);

    // POST /commit triggers Hold-to-Talk turn commit cleanly.
    const commitRes = await handler(
      request(`/api/speech/live-sessions/${sessionId}/commit`, { method: "POST" }),
    );
    expect(commitRes?.status).toBe(204);

    // Deleting the session MUST push an "ended" SSE event BEFORE closing the stream.
    const del = await handler(
      request(`/api/speech/live-sessions/${sessionId}`, { method: "DELETE" }),
    );
    expect(del?.status).toBe(204);

    let sseText = "";
    if (reader !== undefined) {
      const dec = new TextDecoder();
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        sseText += dec.decode(chunk.value, { stream: true });
      }
    }
    expect(sseText).toContain('"kind":"ended"');
  });

  it("maps prefixed and arbitrary voice utterance IDs deterministically to valid ThreadMessageQueue GUIDs", async () => {
    const { utteranceIdToQueueGuid } = await import("../wiring/workFiles");
    const { decodeThreadMessageQueueCommand } = await import("@octant/contracts");
    const { THREAD_ROUTE } = await import("@octant/contracts/thread-protocol");

    const prefixed = utteranceIdToQueueGuid("call-utt-550e8400-e29b-41d4-a716-446655440000");
    expect(prefixed).toBe("550e8400-e29b-41d4-a716-446655440000");

    const arbitraryA = utteranceIdToQueueGuid("fn_live_call_abc123");
    const arbitraryB = utteranceIdToQueueGuid("fn_live_call_abc123");
    expect(arbitraryA).toBe(arbitraryB);
    expect(arbitraryA).not.toBe(prefixed);

    // Both decode cleanly through the real ThreadMessageQueue command schema.
    for (const id of [prefixed, arbitraryA]) {
      const cmd = decodeThreadMessageQueueCommand({
        kind: "enqueue",
        scope: { mode: THREAD_ROUTE.checkout, threadId: "550e8400-e29b-41d4-a716-446655440001" },
        requestId: "550e8400-e29b-41d4-a716-446655440002",
        expectedVersion: 0,
        messageId: id,
        payload: { mode: THREAD_ROUTE.checkout, prompt: "Re-run tests" },
      });
      expect(cmd.kind).toBe("enqueue");
    }
  });

  it("refuses POST /mode with 409 for active Gemini Live sessions", async () => {
    const geminiId = "00000000-0000-4000-8000-000000009911";
    const geminiInstance = decodeProviderInstance({
      id: geminiId,
      displayName: "Google AI",
      driverKind: "openai-compatible",
      configuration: {
        kind: "openai-compatible-http",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        authentication: "bearer",
        protocol: "auto",
        manualModelIds: [],
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-12-30T00:00:00.000Z",
      updatedAt: "2026-12-30T00:00:00.000Z",
    });
    const store = new WindowAuthorityStore();
    store.register({ windowId: windowId as never, capability, now: nowMs });
    const handler = createSpeechRouteHandler({
      gates: createSpeechGates(),
      readVoiceSettings: () => ({}),
      listInstances: () => [geminiInstance],
      readStrict: () => false,
      windowAuthorityStore: store,
      credentialResolver: { has: async () => true, resolve: async () => "goog-secret" },
      createWebSocket: () => {
        const listeners = new Map<string, Array<(arg: { readonly data?: unknown }) => void>>();
        const sock = {
          readyState: 0,
          addEventListener(event: string, cb: (arg: { readonly data?: unknown }) => void) {
            listeners.set(event, [...(listeners.get(event) ?? []), cb]);
          },
          send() {},
          close() {
            this.readyState = 3;
          },
        };
        queueMicrotask(() => {
          sock.readyState = 1;
          for (const cb of listeners.get("open") ?? []) cb({});
        });
        return sock;
      },
      now: () => nowMs,
    });
    const startRes = await handler(
      request("/api/speech/live-sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          backend: "gemini-live",
          providerInstanceId: geminiId,
          modelId: "gemini-2.5-flash-native-audio",
          holdToTalk: true,
          target: {
            mode: "code",
            threadId: "code-gem-409",
            title: "Gemini mode lock",
            agentLabel: "Claude Code",
            hostLabel: "This Mac",
          },
          billingConsentAccepted: true,
        }),
      }),
    );
    expect(startRes?.status).toBe(201);
    const { sessionId } = (await startRes!.json()) as { readonly sessionId: string };

    const modeRes = await handler(
      request(`/api/speech/live-sessions/${sessionId}/mode`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ holdToTalk: false }),
      }),
    );
    expect(modeRes?.status).toBe(409);

    const del = await handler(
      request(`/api/speech/live-sessions/${sessionId}`, { method: "DELETE" }),
    );
    expect(del?.status).toBe(204);
  });
});

describe("opt-in host-only expressive Realtime playback route", () => {
  const expressiveSettings: VoiceSettings = {
    ...configured,
    expressivePlayback: {
      providerInstanceId: compatibleId as never,
      modelId: "gpt-realtime-2.1-mini" as never,
      voice: "marin" as never,
    },
  };

  it("serves audio/wav with no-store to host-local windows and never touches verbatim synthesis", async () => {
    const { handler, synthesize, synthesizeExpressive } = setup({ settings: expressiveSettings });

    const statusRes = await handler(request("/api/speech/status"));
    expect(statusRes?.status).toBe(200);
    expect(decodeSpeechStatusResponse(await statusRes!.json()).expressivePlayback).toEqual({
      status: "ready",
      providerInstanceId: compatibleId,
      modelId: "gpt-realtime-2.1-mini",
      voice: "marin",
    });

    const response = await handler(
      request("/api/speech/expressive", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Speak this expressively." }),
      }),
    );
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("audio/wav");
    expect(response?.headers.get("cache-control")).toContain("no-store");
    expect(synthesizeExpressive).toHaveBeenCalledTimes(1);
    expect(synthesizeExpressive.mock.calls[0]![0]).toMatchObject({
      text: "Speak this expressively.",
      modelId: "gpt-realtime-2.1-mini",
      voice: "marin",
    });
    expect(synthesize).not.toHaveBeenCalled();

    // Verbatim /api/speech/synthesis stays completely separate.
    const verbatim = await handler(
      request("/api/speech/synthesis", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Read verbatim." }),
      }),
    );
    expect(verbatim?.status).toBe(200);
    expect(synthesize).toHaveBeenCalledTimes(1);
    expect(synthesizeExpressive).toHaveBeenCalledTimes(1);
  });

  it("refuses paired devices (even Full owner) and agent-grant sessions with 403 and reports expressivePlayback unavailable", async () => {
    const { handler, synthesizeExpressive } = setup({ settings: expressiveSettings });

    const pairedStatus = await handler(
      pairedRequest("/api/speech/status", { admittedBy: "host-person", accessLevel: "full" }),
    );
    expect(pairedStatus?.status).toBe(200);
    expect(decodeSpeechStatusResponse(await pairedStatus!.json()).expressivePlayback).toEqual({
      status: "unavailable",
      reason: EXPRESSIVE_PLAYBACK_PAIRED_REASON,
      settingsTarget: { section: "voice", setting: "expressive-playback" },
    });

    for (const req of [
      pairedRequest("/api/speech/expressive", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "No remote expressive" }),
        admittedBy: "host-person",
        accessLevel: "full",
      }),
      pairedRequest("/api/speech/expressive", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "No agent grant expressive" }),
        admittedBy: "host-person",
        accessLevel: "full",
        agentGrant: true,
      }),
    ]) {
      const response = await handler(req);
      expect(response?.status).toBe(403);
      expect(decodeSpeechFailureResponse(await response!.json())).toMatchObject({
        category: "unsupported",
        error: EXPRESSIVE_PLAYBACK_PAIRED_REASON,
      });
    }
    expect(synthesizeExpressive).not.toHaveBeenCalled();
  });

  it("refuses unconfigured or invalid expressive settings with 412 and never falls back to verbatim synthesis", async () => {
    const { handler, synthesize, synthesizeExpressive } = setup({ settings: configured });
    const response = await handler(
      request("/api/speech/expressive", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Not enabled" }),
      }),
    );
    expect(response?.status).toBe(412);
    expect(decodeSpeechFailureResponse(await response!.json())).toEqual({
      error: "Expressive playback is not configured.",
      category: "unconfigured",
      settingsTarget: { section: "voice", setting: "expressive-playback" },
    });
    expect(synthesize).not.toHaveBeenCalled();
    expect(synthesizeExpressive).not.toHaveBeenCalled();
  });
});
