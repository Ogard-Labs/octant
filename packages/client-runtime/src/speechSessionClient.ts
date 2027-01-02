import {
  type LiveVoiceSessionStartRequest,
  LiveVoiceSessionStartResponse,
  SPEECH_LOCAL_SAMPLE_RATE,
  SpeechStreamEvent,
  SpeechStreamStartResponse,
  SpeechTranscript,
  decodeHostAnswer,
} from "@octant/contracts";
import {
  SpeechClientFailure,
  decodeSpeechOrFail,
  sendSpeechRequest,
  speechFailureOf,
  type CoordinatorVoiceBriefingResult,
  type CoordinatorVoiceFollowUpResult,
  type LiveVoiceClientEvent,
  type LiveVoiceSessionHandle,
  type SpeechClientOptions,
  type SpeechProviderVoiceEntry,
  type SpeechTranscriptionStreamHandle,
} from "./speechClient";

export async function startTranscriptionStreamImpl(
  options: SpeechClientOptions,
  headers: Readonly<Record<string, string>>,
  input: {
    readonly captureRevision: number;
    readonly language?: string;
    readonly onEvent: (event: SpeechStreamEvent) => void;
    readonly signal?: AbortSignal;
  },
): Promise<SpeechTranscriptionStreamHandle> {
  const response = await sendSpeechRequest(options, "/api/speech/transcriptions/streams", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({
      captureRevision: input.captureRevision,
      sampleRate: SPEECH_LOCAL_SAMPLE_RATE,
      ...(input.language === undefined ? {} : { language: input.language }),
    }),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  const started = await decodeSpeechOrFail(
    response,
    decodeHostAnswer(SpeechStreamStartResponse),
    input.signal,
  );
  const sseAbort = new AbortController();
  let closed = false;
  const onExternalAbort = () => {
    sseAbort.abort();
  };
  input.signal?.addEventListener("abort", onExternalAbort, { once: true });

  const eventsPath = `/api/speech/transcriptions/streams/${encodeURIComponent(started.sessionId)}/events`;
  let nextFrameSeq = 1;
  let uploadChain: Promise<void> = Promise.resolve();
  let uploadFailure: SpeechClientFailure | undefined;
  let sseFailure: SpeechClientFailure | undefined;

  const recordAsyncFailure = (failure: SpeechClientFailure) => {
    if (uploadFailure === undefined && sseFailure === undefined && !closed) {
      input.onEvent({
        kind: "failed",
        error: failure.message,
        category: failure.category,
      });
    }
  };

  void readSseEvents(
    options,
    eventsPath,
    headers,
    sseAbort.signal,
    (event) => {
      if (!closed) input.onEvent(event);
    },
    (failure) => {
      if (closed || sseAbort.signal.aborted) return;
      if (sseFailure === undefined) {
        recordAsyncFailure(failure);
        sseFailure = failure;
      }
    },
  );

  const cleanup = () => {
    closed = true;
    input.signal?.removeEventListener("abort", onExternalAbort);
    sseAbort.abort();
  };

  return {
    sessionId: started.sessionId,
    route: started.route,
    captureRevision: started.captureRevision,
    ...(started.language === undefined ? {} : { language: started.language }),
    ...(started.modelId === undefined ? {} : { modelId: String(started.modelId) }),
    sendFrame(pcm) {
      if (closed) return Promise.resolve();
      if (uploadFailure !== undefined) return Promise.reject(uploadFailure);
      if (sseFailure !== undefined) return Promise.reject(sseFailure);
      const payload = Uint8Array.from(pcm);
      const seq = nextFrameSeq++;
      const runUpload = async () => {
        if (closed) return;
        if (uploadFailure !== undefined) throw uploadFailure;
        if (sseFailure !== undefined) throw sseFailure;
        try {
          const frameResponse = await sendSpeechRequest(
            options,
            `/api/speech/transcriptions/streams/${encodeURIComponent(started.sessionId)}/frames`,
            {
              method: "POST",
              headers: {
                ...headers,
                "content-type": "application/octet-stream",
                "x-octant-capture-revision": String(started.captureRevision),
                "x-octant-frame-seq": String(seq),
              },
              body: payload,
              signal: sseAbort.signal,
            },
          );
          if (!frameResponse.ok) throw await speechFailureOf(frameResponse, sseAbort.signal);
        } catch (error) {
          const failure =
            error instanceof SpeechClientFailure
              ? error
              : new SpeechClientFailure({
                  message: "Could not deliver live dictation audio to the host.",
                  status: 0,
                  category: "unavailable",
                });
          if (uploadFailure === undefined) {
            recordAsyncFailure(failure);
            uploadFailure = failure;
          }
          throw failure;
        }
      };
      const step = uploadChain.then(runUpload, runUpload);
      uploadChain = step.catch(() => undefined);
      return step;
    },
    async finish() {
      try {
        await uploadChain;
        const priorFailure = uploadFailure ?? sseFailure;
        if (priorFailure !== undefined) {
          try {
            await options.fetch(
              new URL(
                `/api/speech/transcriptions/streams/${encodeURIComponent(started.sessionId)}`,
                options.baseUrl,
              ).toString(),
              { method: "DELETE", headers },
            );
          } catch {
            // Best-effort cleanup after frame/SSE failure.
          }
          throw priorFailure;
        }
        const finishResponse = await sendSpeechRequest(
          options,
          `/api/speech/transcriptions/streams/${encodeURIComponent(started.sessionId)}/finish`,
          {
            method: "POST",
            headers,
            ...(input.signal === undefined ? {} : { signal: input.signal }),
          },
        );
        return await decodeSpeechOrFail(
          finishResponse,
          decodeHostAnswer(SpeechTranscript),
          input.signal,
        );
      } finally {
        cleanup();
      }
    },
    async cancel() {
      if (closed) return;
      cleanup();
      try {
        await options.fetch(
          new URL(
            `/api/speech/transcriptions/streams/${encodeURIComponent(started.sessionId)}`,
            options.baseUrl,
          ).toString(),
          { method: "DELETE", headers },
        );
      } catch {
        // Best-effort server cleanup on cancel.
      }
    },
  };
}

export async function startLiveVoiceSessionImpl(
  options: SpeechClientOptions,
  headers: Readonly<Record<string, string>>,
  input: {
    readonly request: LiveVoiceSessionStartRequest;
    readonly onEvent?: (event: LiveVoiceClientEvent) => void;
    readonly signal?: AbortSignal;
  },
): Promise<LiveVoiceSessionHandle> {
  const response = await sendSpeechRequest(options, "/api/speech/live-sessions", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(input.request),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  const started = await decodeSpeechOrFail(
    response,
    decodeHostAnswer(LiveVoiceSessionStartResponse),
    input.signal,
  );
  const sseAbort = new AbortController();
  let closed = false;
  const onExternalAbort = () => sseAbort.abort();
  input.signal?.addEventListener("abort", onExternalAbort, { once: true });

  const base = `/api/speech/live-sessions/${encodeURIComponent(started.sessionId)}`;
  let sawTerminalEvent = false;
  if (input.onEvent !== undefined) {
    const listener = input.onEvent;
    void readRawSseJson(
      options,
      `${base}/events`,
      headers,
      sseAbort.signal,
      (parsed) => {
        if (!closed && typeof parsed === "object" && parsed !== null && "kind" in parsed) {
          const event = parsed as LiveVoiceClientEvent;
          if (event.kind === "ended" || event.kind === "failed") {
            sawTerminalEvent = true;
          }
          listener(event);
        }
      },
      (failure) => {
        if (!closed && !sseAbort.signal.aborted && !sawTerminalEvent) {
          sawTerminalEvent = true;
          listener({
            kind: "failed",
            failure: { category: failure.category, message: failure.message },
          });
        }
      },
      () => {
        if (!closed && !sseAbort.signal.aborted && !sawTerminalEvent) {
          sawTerminalEvent = true;
          listener({
            kind: "failed",
            failure: {
              category: "interrupted",
              message: "Live voice event stream closed unexpectedly.",
            },
          });
        }
      },
    );
  }

  const cleanup = () => {
    closed = true;
    input.signal?.removeEventListener("abort", onExternalAbort);
    sseAbort.abort();
  };

  let nextAudioSeq = 1;
  let queuedAudioFrames = 0;
  const MAX_QUEUED_AUDIO_FRAMES = 32;
  let audioUploadChain: Promise<void> = Promise.resolve();
  let audioUploadFailure: SpeechClientFailure | undefined;

  return {
    ...started,
    sendAudio(pcm) {
      if (closed) return Promise.resolve();
      if (audioUploadFailure !== undefined) return Promise.reject(audioUploadFailure);
      if (queuedAudioFrames >= MAX_QUEUED_AUDIO_FRAMES) {
        const overflow = new SpeechClientFailure({
          message: "Live audio upload queue overflowed.",
          status: 429,
          category: "rate-limited",
        });
        audioUploadFailure = overflow;
        sawTerminalEvent = true;
        sseAbort.abort();
        input.onEvent?.({
          kind: "failed",
          failure: { category: overflow.category, message: overflow.message },
        });
        return Promise.reject(overflow);
      }
      const payload = Uint8Array.from(pcm);
      const seq = nextAudioSeq++;
      queuedAudioFrames += 1;
      const runUpload = async () => {
        queuedAudioFrames = Math.max(0, queuedAudioFrames - 1);
        if (closed) return;
        if (audioUploadFailure !== undefined) throw audioUploadFailure;
        try {
          const res = await sendSpeechRequest(options, `${base}/audio`, {
            method: "POST",
            headers: {
              ...headers,
              "content-type": "application/octet-stream",
              "x-octant-frame-seq": String(seq),
            },
            body: payload,
            signal: sseAbort.signal,
          });
          if (!res.ok) throw await speechFailureOf(res, sseAbort.signal);
        } catch (error) {
          const failure =
            error instanceof SpeechClientFailure
              ? error
              : new SpeechClientFailure({
                  message: "Could not deliver live voice audio to the host.",
                  status: 0,
                  category: "unavailable",
                });
          if (audioUploadFailure === undefined && !closed && !sseAbort.signal.aborted) {
            audioUploadFailure = failure;
            sawTerminalEvent = true;
            sseAbort.abort();
            input.onEvent?.({
              kind: "failed",
              failure: { category: failure.category, message: failure.message },
            });
          }
          throw failure;
        }
      };
      const step = audioUploadChain.then(runUpload, runUpload);
      audioUploadChain = step.catch(() => undefined);
      return step;
    },
    async commitTurn() {
      if (closed) return;
      await audioUploadChain;
      if (closed) return;
      const res = await sendSpeechRequest(options, `${base}/commit`, {
        method: "POST",
        headers,
        signal: sseAbort.signal,
      });
      if (!res.ok) throw await speechFailureOf(res, sseAbort.signal);
    },
    async setHoldToTalk(enabled) {
      if (closed) return;
      const res = await sendSpeechRequest(options, `${base}/mode`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ holdToTalk: enabled }),
        signal: sseAbort.signal,
      });
      if (!res.ok) throw await speechFailureOf(res, sseAbort.signal);
    },
    async interrupt() {
      if (closed) return;
      const res = await sendSpeechRequest(options, `${base}/interrupt`, {
        method: "POST",
        headers,
        signal: sseAbort.signal,
      });
      if (!res.ok) throw await speechFailureOf(res, sseAbort.signal);
    },
    async reportToolResult(callUtteranceId, summary) {
      if (closed) return;
      const res = await sendSpeechRequest(options, `${base}/tool-result`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ callUtteranceId, summary }),
        signal: sseAbort.signal,
      });
      if (!res.ok) throw await speechFailureOf(res, sseAbort.signal);
    },
    async close() {
      if (closed) return;
      cleanup();
      try {
        await options.fetch(new URL(base, options.baseUrl).toString(), {
          method: "DELETE",
          headers,
        });
      } catch {
        // Best-effort close.
      }
    },
  };
}

export async function closeLiveVoiceSessionImpl(
  options: SpeechClientOptions,
  headers: Readonly<Record<string, string>>,
  sessionId: string,
): Promise<void> {
  await sendSpeechRequest(options, `/api/speech/live-sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
    headers,
  });
}

export async function listProviderVoicesImpl(
  options: SpeechClientOptions,
  headers: Readonly<Record<string, string>>,
  providerInstanceId: string,
  signal?: AbortSignal,
): Promise<ReadonlyArray<SpeechProviderVoiceEntry>> {
  const voicesPath = "/api/speech/voices";
  const response = await sendSpeechRequest(
    options,
    `${voicesPath}?${new URLSearchParams({ providerInstanceId }).toString()}`,
    {
      method: "GET",
      headers,
      ...(signal === undefined ? {} : { signal }),
    },
  );
  return decodeSpeechOrFail(
    response,
    (payload): ReadonlyArray<SpeechProviderVoiceEntry> => {
      if (typeof payload !== "object" || payload === null) {
        throw new Error("Invalid voices payload");
      }
      const raw = (payload as { readonly voices?: unknown }).voices;
      if (!Array.isArray(raw)) throw new Error("Missing voices array");
      const entries: SpeechProviderVoiceEntry[] = [];
      for (const item of raw) {
        if (
          typeof item === "object" &&
          item !== null &&
          typeof (item as { readonly id?: unknown }).id === "string" &&
          typeof (item as { readonly name?: unknown }).name === "string"
        ) {
          const entry = item as {
            readonly id: string;
            readonly name: string;
            readonly language?: unknown;
            readonly accent?: unknown;
            readonly requiresSampleConfirmation?: unknown;
          };
          entries.push({
            id: entry.id,
            name: entry.name,
            language: typeof entry.language === "string" ? entry.language : "multilingual",
            accent: typeof entry.accent === "string" ? entry.accent : "neutral",
            requiresSampleConfirmation: entry.requiresSampleConfirmation !== false,
          });
        }
      }
      return entries;
    },
    signal,
  );
}

export async function coordinatorBriefingImpl(
  options: SpeechClientOptions,
  headers: Readonly<Record<string, string>>,
  input: {
    readonly mode: "checkout" | "folder";
    readonly coordinatorThreadId: string;
    readonly announcedEvidenceKeys?: ReadonlyArray<string>;
    readonly signal?: AbortSignal;
  },
): Promise<CoordinatorVoiceBriefingResult> {
  const response = await sendSpeechRequest(options, "/api/speech/coordinator/briefing", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({
      mode: input.mode,
      coordinatorThreadId: input.coordinatorThreadId,
      ...(input.announcedEvidenceKeys === undefined
        ? {}
        : { announcedEvidenceKeys: input.announcedEvidenceKeys }),
    }),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  return decodeSpeechOrFail(
    response,
    (payload): CoordinatorVoiceBriefingResult => {
      if (typeof payload !== "object" || payload === null) {
        throw new Error("Invalid coordinator briefing payload");
      }
      const data = payload as Partial<CoordinatorVoiceBriefingResult>;
      if (
        typeof data.spokenText !== "string" ||
        !Array.isArray(data.evidenceKeys) ||
        !Array.isArray(data.sources)
      ) {
        throw new Error("Invalid coordinator briefing shape");
      }
      return {
        spokenText: data.spokenText,
        evidenceKeys: data.evidenceKeys,
        sources: data.sources,
      };
    },
    input.signal,
  );
}

export async function coordinatorFollowUpImpl(
  options: SpeechClientOptions,
  headers: Readonly<Record<string, string>>,
  input: {
    readonly mode: "checkout" | "folder";
    readonly coordinatorThreadId: string;
    readonly utteranceId: string;
    readonly spokenTarget?: string;
    readonly spokenText: string;
    readonly confirmed?: boolean;
    readonly signal?: AbortSignal;
  },
): Promise<CoordinatorVoiceFollowUpResult> {
  const response = await sendSpeechRequest(options, "/api/speech/coordinator/follow-up", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({
      mode: input.mode,
      coordinatorThreadId: input.coordinatorThreadId,
      utteranceId: input.utteranceId,
      ...(input.spokenTarget === undefined ? {} : { spokenTarget: input.spokenTarget }),
      spokenText: input.spokenText,
      ...(input.confirmed === undefined ? {} : { confirmed: input.confirmed }),
    }),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  return decodeSpeechOrFail(
    response,
    (payload): CoordinatorVoiceFollowUpResult => {
      if (typeof payload !== "object" || payload === null) {
        throw new Error("Invalid coordinator follow-up payload");
      }
      const data = payload as Partial<CoordinatorVoiceFollowUpResult>;
      if (typeof data.status !== "string" || typeof data.spokenReply !== "string") {
        throw new Error("Invalid coordinator follow-up shape");
      }
      return {
        status: data.status as CoordinatorVoiceFollowUpResult["status"],
        spokenReply: data.spokenReply,
        ...(typeof data.receiptId === "string" ? { receiptId: data.receiptId } : {}),
        ...(data.mayResend === true ? { mayResend: true } : {}),
      };
    },
    input.signal,
  );
}

async function readRawSseJson(
  options: SpeechClientOptions,
  path: string,
  headers: Readonly<Record<string, string>>,
  signal: AbortSignal,
  onJson: (parsed: unknown) => void,
  onError: (failure: SpeechClientFailure) => void,
  onUnexpectedEnd?: () => void,
): Promise<void> {
  try {
    const response = await options.fetch(new URL(path, options.baseUrl).toString(), {
      method: "GET",
      headers,
      signal,
    });
    if (!response.ok) {
      onError(await speechFailureOf(response, signal));
      return;
    }
    if (response.body === null) {
      onError(
        new SpeechClientFailure({
          message: "Live voice event stream was unavailable.",
          status: response.status,
          category: "unavailable",
        }),
      );
      return;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        onUnexpectedEnd?.();
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      for (;;) {
        const boundary = buffer.indexOf("\n\n");
        if (boundary === -1) break;
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const dataLines = block
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim());
        if (dataLines.length === 0) continue;
        try {
          onJson(JSON.parse(dataLines.join("\n")) as unknown);
        } catch {
          // Ignore keepalive lines.
        }
      }
    }
  } catch {
    if (signal.aborted) return;
    onError(
      new SpeechClientFailure({
        message: "Live voice event stream disconnected unexpectedly.",
        status: 0,
        category: "unavailable",
      }),
    );
  }
}

async function readSseEvents(
  options: SpeechClientOptions,
  path: string,
  headers: Readonly<Record<string, string>>,
  signal: AbortSignal,
  onEvent: (event: SpeechStreamEvent) => void,
  onError: (failure: SpeechClientFailure) => void,
): Promise<void> {
  try {
    const response = await options.fetch(new URL(path, options.baseUrl).toString(), {
      method: "GET",
      headers,
      signal,
    });
    if (!response.ok) {
      onError(await speechFailureOf(response, signal));
      return;
    }
    if (response.body === null) {
      onError(
        new SpeechClientFailure({
          message: "Live dictation event stream was unavailable.",
          status: response.status,
          category: "unavailable",
        }),
      );
      return;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const decodeEvent = decodeHostAnswer(SpeechStreamEvent);
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      for (;;) {
        const boundary = buffer.indexOf("\n\n");
        if (boundary === -1) break;
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const dataLines = block
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim());
        if (dataLines.length === 0) continue;
        try {
          const parsed: unknown = JSON.parse(dataLines.join("\n"));
          onEvent(decodeEvent(parsed));
        } catch {
          // Ignore malformed keepalive or unrecognized lines.
        }
      }
    }
  } catch {
    if (signal.aborted) return;
    onError(
      new SpeechClientFailure({
        message: "Live dictation event stream disconnected unexpectedly.",
        status: 0,
        category: "unavailable",
      }),
    );
  }
}
