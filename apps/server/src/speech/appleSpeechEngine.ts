import { spawn as spawnChild } from "node:child_process";
import { release as osRelease } from "node:os";
import {
  decodeSpeechLocalEngineStatus,
  SPEECH_STREAM_IDLE_TIMEOUT_MS,
  SPEECH_STREAM_MAX_FRAME_BYTES,
  SPEECH_STREAM_MAX_TOTAL_BYTES,
  SPEECH_TRANSCRIPT_MAX_CHARACTERS,
  type ProviderFailure,
  type SpeechLocalEngineStatus,
  type SpeechStreamEvent,
  type SpeechTranscriptionLanguage,
  type VoiceDictionaryTerm,
} from "@octant/contracts";
import type {
  SpeechStreamFinishResult,
  SpeechStreamFrameResult,
  SpeechStreamSession,
} from "./speechStreamAdapter";

/** macOS 26 is Darwin 25, the first system with Apple's on-device dictation API. */
const FIRST_SUPPORTED_DARWIN = 25;
const STATUS_TIMEOUT_MS = 15_000;
// Two minutes of speech took 35 seconds on an 18-core Mac in November 2026.
const TRANSCRIPTION_TIMEOUT_MS = 110_000;
const DOWNLOAD_TIMEOUT_MS = 1_800_000;
const MAXIMUM_ANSWER_BYTES = 1_048_576;

export type LocalTranscriptionResult =
  | { readonly status: "completed"; readonly text: string }
  | { readonly status: "unavailable"; readonly engine: SpeechLocalEngineStatus }
  | { readonly status: "failed"; readonly providerFailure: ProviderFailure };

export interface LocalTranscriptionRequest {
  /** 16 kHz mono 16-bit PCM, already bounded by the route. */
  readonly pcm: Uint8Array;
  readonly language?: SpeechTranscriptionLanguage;
  readonly dictionary?: ReadonlyArray<VoiceDictionaryTerm>;
  readonly signal?: AbortSignal;
}

export interface LocalStreamRequest {
  readonly language?: SpeechTranscriptionLanguage;
  readonly dictionary?: ReadonlyArray<VoiceDictionaryTerm>;
  readonly idleTimeoutMs?: number;
  readonly signal?: AbortSignal;
}

export type LocalStreamStartResult =
  | { readonly status: "ready"; readonly session: SpeechStreamSession }
  | { readonly status: "unavailable"; readonly engine: SpeechLocalEngineStatus }
  | { readonly status: "failed"; readonly providerFailure: ProviderFailure };

export interface AppleSpeechEngine {
  readonly status: (language?: SpeechTranscriptionLanguage) => Promise<SpeechLocalEngineStatus>;
  /** Starts fetching the model and answers at once; `status` follows it. */
  readonly download: (language?: SpeechTranscriptionLanguage) => Promise<SpeechLocalEngineStatus>;
  readonly transcribe: (request: LocalTranscriptionRequest) => Promise<LocalTranscriptionResult>;
  /** Starts a live streaming on-device session (protocolVersion 2). */
  readonly startStream?: (request: LocalStreamRequest) => Promise<LocalStreamStartResult>;
  /** Stops every helper; nothing runs past the host. */
  readonly dispose: () => void;
}

/** The part of a child process this module uses, so a test can stand one in. */
export interface SpeechHelperChild {
  readonly stdin: {
    write(chunk: Uint8Array): unknown;
    end(): unknown;
    on(event: "error", listener: () => void): unknown;
  };
  readonly stdout: { on(event: "data", listener: (chunk: Uint8Array) => void): unknown };
  on(event: "error" | "close", listener: () => void): unknown;
  kill(signal: "SIGKILL"): unknown;
}

export interface AppleSpeechEngineOptions {
  /** Absent on a host that was not started by the macOS desktop app. */
  readonly helperPath?: string;
  readonly platform?: NodeJS.Platform;
  readonly release?: string;
  readonly spawn?: (helperPath: string) => SpeechHelperChild;
}

interface HelperRequest {
  readonly operation: "status" | "download" | "transcribe";
  readonly language?: SpeechTranscriptionLanguage;
  readonly contextualStrings?: ReadonlyArray<string>;
  readonly audioBytes?: number;
}

type HelperAnswer =
  | { readonly kind: "status"; readonly state: string; readonly language: string }
  | { readonly kind: "downloaded" }
  | { readonly kind: "transcript"; readonly text: string }
  | { readonly kind: "refused"; readonly code: string }
  | { readonly kind: "interrupted" }
  | { readonly kind: "failed" };

interface Download {
  readonly key: string;
  readonly cancel: AbortController;
  status: SpeechLocalEngineStatus;
}

/**
 * Speech to text on this Mac, through Apple's on-device dictation model.
 *
 * Each request runs one short-lived helper that reads everything from its
 * standard input. The clip and the transcript exist only in memory, in this
 * process and the helper's, and neither is logged; the helper's standard error
 * is not read. A helper that crashes, stalls or answers something unreadable
 * fails that one request. It exits when its standard input closes, so one
 * cannot outlive a host that stopped or crashed.
 */
/** Whether this host can run the engine at all: the desktop app's helper on macOS 26 or later. */
export function appleSpeechOffered(
  options: Pick<AppleSpeechEngineOptions, "helperPath" | "platform" | "release">,
): boolean {
  return (
    (options.platform ?? process.platform) === "darwin" &&
    Number((options.release ?? osRelease()).split(".")[0]) >= FIRST_SUPPORTED_DARWIN &&
    options.helperPath !== undefined
  );
}

export function createAppleSpeechEngine(options: AppleSpeechEngineOptions = {}): AppleSpeechEngine {
  const platform = options.platform ?? process.platform;
  const release = options.release ?? osRelease();
  const spawn = options.spawn ?? spawnHelper;
  const running = new Set<SpeechHelperChild>();
  const asking = new Map<string, Promise<SpeechLocalEngineStatus>>();
  let download: Download | undefined;
  let disposed = false;

  function unsupported(): SpeechLocalEngineStatus | undefined {
    if (platform !== "darwin" || Number(release.split(".")[0]) < FIRST_SUPPORTED_DARWIN) {
      return {
        status: "unsupported",
        reason: "Apple Speech needs a Mac with macOS 26 or later.",
      };
    }
    if (options.helperPath === undefined) {
      return {
        status: "unsupported",
        reason: "Apple Speech comes with the Octant app for Mac, and this host runs without it.",
      };
    }
    return undefined;
  }

  function run(
    request: HelperRequest,
    limits: {
      readonly timeoutMs: number;
      readonly audio?: Uint8Array;
      readonly signal?: AbortSignal;
      readonly onProgress?: (fraction: number) => void;
    },
  ): Promise<HelperAnswer> {
    const helperPath = options.helperPath;
    if (helperPath === undefined || disposed) return Promise.resolve({ kind: "failed" });
    if (limits.signal?.aborted === true) return Promise.resolve({ kind: "interrupted" });
    return new Promise((resolve) => {
      let child: SpeechHelperChild;
      try {
        child = spawn(helperPath);
      } catch {
        resolve({ kind: "failed" });
        return;
      }
      running.add(child);
      let buffered = Buffer.alloc(0);
      let settled = false;
      const settle = (answer: HelperAnswer) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        limits.signal?.removeEventListener("abort", abort);
        child.stdin.end();
        child.kill("SIGKILL");
        resolve(answer);
      };
      const abort = () => settle({ kind: "interrupted" });
      const timer = setTimeout(() => settle({ kind: "failed" }), limits.timeoutMs);
      limits.signal?.addEventListener("abort", abort, { once: true });
      child.on("error", () => {
        running.delete(child);
        settle({ kind: "failed" });
      });
      child.on("close", () => {
        running.delete(child);
        settle({ kind: "failed" });
      });
      child.stdin.on("error", () => settle({ kind: "failed" }));
      child.stdout.on("data", (chunk) => {
        if (settled) return;
        buffered = Buffer.concat([buffered, chunk]);
        if (buffered.byteLength > MAXIMUM_ANSWER_BYTES) {
          settle({ kind: "failed" });
          return;
        }
        for (;;) {
          const end = buffered.indexOf(0x0a);
          if (end === -1) return;
          const event = readEvent(buffered.subarray(0, end));
          buffered = buffered.subarray(end + 1);
          if (event === undefined) {
            settle({ kind: "failed" });
            return;
          }
          if (event.kind === "analysing") continue;
          if (event.kind !== "progress") {
            settle(event);
            return;
          }
          limits.onProgress?.(event.fraction);
        }
      });
      const header = Buffer.from(JSON.stringify({ protocolVersion: 1, ...request }));
      const length = Buffer.alloc(4);
      length.writeUInt32BE(header.byteLength);
      child.stdin.write(Buffer.concat([length, header]));
      if (limits.audio !== undefined) child.stdin.write(limits.audio);
    });
  }

  async function ask(language: SpeechTranscriptionLanguage | undefined) {
    const answer = await run(
      { operation: "status", ...(language === undefined ? {} : { language }) },
      { timeoutMs: STATUS_TIMEOUT_MS },
    );
    return readStatus(answer);
  }

  async function status(language?: SpeechTranscriptionLanguage): Promise<SpeechLocalEngineStatus> {
    const refused = unsupported();
    if (refused !== undefined) return refused;
    const key = language ?? "";
    if (download?.key === key && download.status.status === "downloading") return download.status;
    let pending = asking.get(key);
    if (pending === undefined) {
      pending = ask(language).finally(() => asking.delete(key));
      asking.set(key, pending);
    }
    const asked = await pending;
    // A failed download stays said until the model is here or it is retried.
    return download?.key === key && asked.status === "not-downloaded" ? download.status : asked;
  }

  async function startDownload(
    language?: SpeechTranscriptionLanguage,
  ): Promise<SpeechLocalEngineStatus> {
    const key = language ?? "";
    const before = await status(language);
    if (before.status !== "not-downloaded" && before.status !== "download-failed") return before;
    // Asked twice while the first was finding out; one download serves both.
    if (download?.key === key && download.status.status === "downloading") return download.status;
    // The person changed language while one was on its way: theirs is the one wanted.
    download?.cancel.abort();
    const started: Download = {
      key,
      cancel: new AbortController(),
      status: { status: "downloading", language: before.language, fraction: 0 },
    };
    download = started;
    void run(
      { operation: "download", ...(language === undefined ? {} : { language }) },
      {
        timeoutMs: DOWNLOAD_TIMEOUT_MS,
        signal: started.cancel.signal,
        onProgress: (fraction) => {
          started.status = { status: "downloading", language: before.language, fraction };
        },
      },
    ).then((answer) => {
      if (download !== started) return;
      if (answer.kind === "downloaded") download = undefined;
      else started.status = { status: "download-failed", language: before.language };
    });
    return started.status;
  }

  async function startStream(request: LocalStreamRequest): Promise<LocalStreamStartResult> {
    const refused = unsupported();
    if (refused !== undefined) return { status: "unavailable", engine: refused };
    const helperPath = options.helperPath;
    if (helperPath === undefined || disposed) {
      return {
        status: "failed",
        providerFailure: {
          category: "unavailable",
          message: "Apple Speech live dictation is unavailable on this host.",
        },
      };
    }
    if (request.signal?.aborted === true) {
      return {
        status: "failed",
        providerFailure: { category: "interrupted", message: "The dictation was cancelled." },
      };
    }

    let child: SpeechHelperChild;
    try {
      child = spawn(helperPath);
    } catch {
      return {
        status: "failed",
        providerFailure: {
          category: "provider-failed",
          message: "Apple Speech live dictation could not start.",
        },
      };
    }
    running.add(child);

    const listeners = new Set<(event: SpeechStreamEvent) => void>();
    const confirmedSegments: Array<string> = [];
    const idleTimeoutMs = request.idleTimeoutMs ?? SPEECH_STREAM_IDLE_TIMEOUT_MS;
    let buffered = Buffer.alloc(0);
    let totalBytes = 0;
    let closed = false;
    let finishing = false;
    let readyLanguage: string | undefined;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let finishTimer: ReturnType<typeof setTimeout> | undefined;
    let terminalFinishResult: SpeechStreamFinishResult | undefined;
    let finishResolve: ((result: SpeechStreamFinishResult) => void) | undefined;

    const emit = (event: SpeechStreamEvent) => {
      for (const listener of listeners) listener(event);
    };

    const clearTimers = () => {
      if (idleTimer !== undefined) {
        clearTimeout(idleTimer);
        idleTimer = undefined;
      }
      if (finishTimer !== undefined) {
        clearTimeout(finishTimer);
        finishTimer = undefined;
      }
    };

    const shutdown = (terminal?: SpeechStreamEvent, finishResult?: SpeechStreamFinishResult) => {
      if (closed) return;
      closed = true;
      clearTimers();
      request.signal?.removeEventListener("abort", onAbort);
      running.delete(child);
      try {
        child.stdin.end();
      } catch {
        // Ignore.
      }
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore.
      }
      const outcome: SpeechStreamFinishResult = finishResult ?? {
        status: "failed",
        providerFailure: {
          category: "provider-failed",
          message: "Apple Speech closed before finishing.",
        },
      };
      terminalFinishResult = outcome;
      if (terminal !== undefined) emit(terminal);
      const resolveFinish = finishResolve;
      finishResolve = undefined;
      if (resolveFinish !== undefined) resolveFinish(outcome);
    };

    const onAbort = () => {
      shutdown(
        {
          kind: "interrupted",
          reason: "The dictation was cancelled.",
          confirmedText: confirmedSegments.join(" ").trim(),
        },
        {
          status: "failed",
          providerFailure: { category: "interrupted", message: "The dictation was cancelled." },
        },
      );
    };
    request.signal?.addEventListener("abort", onAbort, { once: true });

    const bumpIdle = () => {
      if (idleTimer !== undefined) {
        clearTimeout(idleTimer);
        idleTimer = undefined;
      }
      idleTimer = setTimeout(() => {
        shutdown(
          {
            kind: "interrupted",
            reason: "Apple Speech timed out waiting for audio.",
            confirmedText: confirmedSegments.join(" ").trim(),
          },
          {
            status: "failed",
            providerFailure: {
              category: "unavailable",
              message: "Apple Speech timed out waiting for audio.",
            },
          },
        );
      }, idleTimeoutMs);
    };

    const established = await new Promise<
      | { readonly ok: true; readonly language: string }
      | { readonly ok: false; readonly code: string }
    >((resolve) => {
      let settled = false;
      const finishInit = (
        outcome:
          | { readonly ok: true; readonly language: string }
          | { readonly ok: false; readonly code: string },
      ) => {
        if (settled) return;
        settled = true;
        clearTimeout(initTimer);
        resolve(outcome);
      };
      const initTimer = setTimeout(
        () => finishInit({ ok: false, code: "failed" }),
        STATUS_TIMEOUT_MS,
      );

      child.on("error", () => {
        finishInit({ ok: false, code: "failed" });
        shutdown(
          {
            kind: "interrupted",
            reason: "Apple Speech exited unexpectedly.",
            confirmedText: confirmedSegments.join(" ").trim(),
          },
          {
            status: "failed",
            providerFailure: {
              category: "provider-failed",
              message: "Apple Speech exited unexpectedly.",
            },
          },
        );
      });

      child.on("close", () => {
        finishInit({ ok: false, code: "failed" });
        if (!closed) {
          const text = confirmedSegments
            .join(" ")
            .trim()
            .slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS);
          const message = finishing
            ? "Apple Speech exited before returning the final transcript."
            : "Apple Speech closed before finishing.";
          shutdown(
            {
              kind: "interrupted",
              reason: message,
              confirmedText: text,
            },
            {
              status: "failed",
              providerFailure: {
                category: "provider-failed",
                message,
              },
            },
          );
        }
      });

      child.stdin.on("error", () => {
        finishInit({ ok: false, code: "failed" });
        shutdown(
          {
            kind: "interrupted",
            reason: "Apple Speech stopped accepting audio.",
            confirmedText: confirmedSegments.join(" ").trim(),
          },
          {
            status: "failed",
            providerFailure: {
              category: "provider-failed",
              message: "Apple Speech stopped accepting audio.",
            },
          },
        );
      });

      child.stdout.on("data", (chunk) => {
        if (closed) return;
        buffered = Buffer.concat([buffered, chunk]);
        if (buffered.byteLength > MAXIMUM_ANSWER_BYTES) {
          finishInit({ ok: false, code: "failed" });
          shutdown(
            {
              kind: "failed",
              error: "Apple Speech returned an oversized response.",
              category: "protocol",
            },
            {
              status: "failed",
              providerFailure: {
                category: "protocol",
                message: "Apple Speech returned an oversized response.",
              },
            },
          );
          return;
        }
        for (;;) {
          const end = buffered.indexOf(0x0a);
          if (end === -1) return;
          const event = readStreamHelperEvent(buffered.subarray(0, end));
          buffered = buffered.subarray(end + 1);
          if (event === undefined) {
            finishInit({ ok: false, code: "failed" });
            shutdown(
              {
                kind: "failed",
                error: "Apple Speech returned an unreadable event.",
                category: "protocol",
              },
              {
                status: "failed",
                providerFailure: {
                  category: "protocol",
                  message: "Apple Speech returned an unreadable event.",
                },
              },
            );
            return;
          }
          if (event.kind === "ready") {
            readyLanguage = event.language;
            finishInit({ ok: true, language: event.language });
            bumpIdle();
            continue;
          }
          if (event.kind === "refused") {
            finishInit({ ok: false, code: event.code });
            shutdown(
              {
                kind: "failed",
                error: "Apple Speech refused the streaming session.",
                category: "unsupported",
              },
              {
                status: "failed",
                providerFailure: {
                  category: "unsupported",
                  message: "Apple Speech refused the streaming session.",
                },
              },
            );
            return;
          }
          if (event.kind === "partial") {
            bumpIdle();
            emit({
              kind: "partial",
              segmentId: event.segmentId,
              revision: event.revision,
              text: event.text,
              timestampMs: Date.now(),
            });
            continue;
          }
          if (event.kind === "final") {
            bumpIdle();
            if (event.text.trim().length > 0) confirmedSegments.push(event.text.trim());
            emit({
              kind: "final",
              segmentId: event.segmentId,
              revision: event.revision,
              text: event.text,
              timestampMs: Date.now(),
            });
            continue;
          }
          if (event.kind === "completed") {
            const text = event.text.trim().slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS);
            shutdown({ kind: "completed", text }, { status: "completed", text });
            return;
          }
        }
      });

      const header = Buffer.from(
        JSON.stringify({
          protocolVersion: 2,
          operation: "transcribe-stream",
          ...(request.language === undefined ? {} : { language: request.language }),
          contextualStrings: request.dictionary ?? [],
        }),
      );
      const length = Buffer.alloc(4);
      length.writeUInt32BE(header.byteLength);
      child.stdin.write(Buffer.concat([length, header]));
    });

    if (!established.ok) {
      shutdown();
      if (established.code === "not-installed" || established.code === "unsupported-language") {
        const engine = await status(request.language);
        if (engine.status !== "ready") return { status: "unavailable", engine };
      }
      return {
        status: "failed",
        providerFailure: {
          category: established.code === "unsupported-version" ? "unsupported" : "provider-failed",
          message:
            established.code === "unsupported-version"
              ? "This Mac's speech helper does not support live streaming; falling back to clip dictation."
              : "Apple Speech live dictation could not start.",
        },
      };
    }

    const session: SpeechStreamSession = {
      route: "local",
      language: readyLanguage,
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      async sendFrame(pcm): Promise<SpeechStreamFrameResult> {
        if (closed || finishing) {
          return {
            status: "rejected",
            message: "The local live dictation session is already closed.",
            category: "invalid",
          };
        }
        if (
          pcm.byteLength === 0 ||
          pcm.byteLength % 2 !== 0 ||
          pcm.byteLength > SPEECH_STREAM_MAX_FRAME_BYTES
        ) {
          return {
            status: "rejected",
            message: "Local audio frame size is invalid.",
            category: "invalid",
          };
        }
        if (totalBytes + pcm.byteLength > SPEECH_STREAM_MAX_TOTAL_BYTES) {
          return {
            status: "rejected",
            message: "The dictation exceeded the two-minute local recording limit.",
            category: "invalid",
          };
        }
        totalBytes += pcm.byteLength;
        bumpIdle();
        const frameHeader = Buffer.alloc(4);
        frameHeader.writeUInt32BE(pcm.byteLength);
        try {
          child.stdin.write(Buffer.concat([frameHeader, pcm]));
          return { status: "accepted" };
        } catch {
          shutdown(
            {
              kind: "interrupted",
              reason: "Apple Speech stopped accepting audio frames.",
              confirmedText: confirmedSegments.join(" ").trim(),
            },
            {
              status: "failed",
              providerFailure: {
                category: "provider-failed",
                message: "Apple Speech stopped accepting audio frames.",
              },
            },
          );
          return {
            status: "rejected",
            message: "Apple Speech stopped accepting audio frames.",
            category: "provider-failed",
          };
        }
      },
      finish() {
        if (closed) {
          return Promise.resolve(
            terminalFinishResult ?? {
              status: "failed",
              providerFailure: {
                category: "provider-failed",
                message: "Apple Speech closed before finishing.",
              },
            },
          );
        }
        finishing = true;
        return new Promise<SpeechStreamFinishResult>((resolve) => {
          finishResolve = resolve;
          const endMarker = Buffer.alloc(4);
          endMarker.writeUInt32BE(0);
          try {
            child.stdin.write(endMarker);
          } catch {
            const text = confirmedSegments
              .join(" ")
              .trim()
              .slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS);
            shutdown(
              {
                kind: "interrupted",
                reason: "Apple Speech stopped accepting the end of the recording.",
                confirmedText: text,
              },
              {
                status: "failed",
                providerFailure: {
                  category: "provider-failed",
                  message: "Apple Speech stopped accepting the end of the recording.",
                },
              },
            );
            return;
          }
          finishTimer = setTimeout(() => {
            if (!closed) {
              const text = confirmedSegments
                .join(" ")
                .trim()
                .slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS);
              shutdown(
                {
                  kind: "interrupted",
                  reason: "Apple Speech timed out before finishing the transcript.",
                  confirmedText: text,
                },
                {
                  status: "failed",
                  providerFailure: {
                    category: "unavailable",
                    message: "Apple Speech timed out before finishing the transcript.",
                  },
                },
              );
            }
          }, 10_000);
        });
      },
      cancel(reason) {
        shutdown(
          {
            kind: "interrupted",
            reason: reason ?? "The dictation was cancelled.",
            confirmedText: confirmedSegments.join(" ").trim(),
          },
          {
            status: "failed",
            providerFailure: {
              category: "interrupted",
              message: reason ?? "The dictation was cancelled.",
            },
          },
        );
      },
    };

    return { status: "ready", session };
  }

  return {
    status,
    download: startDownload,
    startStream,
    transcribe: async (request) => {
      const refused = unsupported();
      if (refused !== undefined) return { status: "unavailable", engine: refused };
      const answer = await run(
        {
          operation: "transcribe",
          ...(request.language === undefined ? {} : { language: request.language }),
          contextualStrings: request.dictionary ?? [],
          audioBytes: request.pcm.byteLength,
        },
        {
          timeoutMs: TRANSCRIPTION_TIMEOUT_MS,
          audio: request.pcm,
          ...(request.signal === undefined ? {} : { signal: request.signal }),
        },
      );
      if (answer.kind === "transcript") {
        return {
          status: "completed",
          text: answer.text.trim().slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS),
        };
      }
      if (answer.kind === "interrupted") {
        return {
          status: "failed",
          providerFailure: { category: "interrupted", message: "The dictation was cancelled." },
        };
      }
      // The model can be gone, or the language changed, since it was last ready.
      if (
        answer.kind === "refused" &&
        (answer.code === "not-installed" || answer.code === "unsupported-language")
      ) {
        const engine = await status(request.language);
        if (engine.status !== "ready") return { status: "unavailable", engine };
      }
      return {
        status: "failed",
        providerFailure: {
          category: "provider-failed",
          message: "Apple Speech could not transcribe this recording. Try again.",
        },
      };
    },
    dispose: () => {
      disposed = true;
      download?.cancel.abort();
      for (const child of running) child.kill("SIGKILL");
    },
  };
}

function spawnHelper(helperPath: string): SpeechHelperChild {
  // The helper needs the person's language preferences, which live under
  // their home; nothing else in the host's environment is its business.
  const { HOME, TMPDIR, USER } = process.env;
  return spawnChild(helperPath, [], {
    stdio: ["pipe", "pipe", "ignore"],
    env: {
      ...(HOME === undefined ? {} : { HOME }),
      ...(TMPDIR === undefined ? {} : { TMPDIR }),
      ...(USER === undefined ? {} : { USER }),
    },
  });
}

function readStatus(answer: HelperAnswer): SpeechLocalEngineStatus {
  if (answer.kind === "refused" && answer.code === "unsupported-language")
    return { status: "unsupported-language" };
  if (answer.kind !== "status") return { status: "failed" };
  if (answer.state === "unsupported-language") return { status: "unsupported-language" };
  try {
    return decodeSpeechLocalEngineStatus({
      status: answer.state === "installed" ? "ready" : "not-downloaded",
      language: answer.language,
    });
  } catch {
    return { status: "failed" };
  }
}

function readEvent(
  line: Uint8Array,
):
  | HelperAnswer
  | { readonly kind: "progress"; readonly fraction: number }
  | { readonly kind: "analysing" }
  | undefined {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(line).toString("utf8"));
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null || !("event" in value)) return undefined;
  switch (value.event) {
    case "progress": {
      const fraction = "fraction" in value ? value.fraction : undefined;
      return typeof fraction === "number" && Number.isFinite(fraction)
        ? { kind: "progress", fraction: Math.min(1, Math.max(0, fraction)) }
        : undefined;
    }
    case "status":
      return "state" in value &&
        typeof value.state === "string" &&
        "language" in value &&
        typeof value.language === "string"
        ? { kind: "status", state: value.state, language: value.language }
        : undefined;
    case "analysing":
      return { kind: "analysing" };
    case "downloaded":
      return { kind: "downloaded" };
    case "transcript":
      return "text" in value && typeof value.text === "string"
        ? { kind: "transcript", text: value.text }
        : undefined;
    case "refused":
      return "code" in value && typeof value.code === "string"
        ? { kind: "refused", code: value.code }
        : undefined;
    default:
      return undefined;
  }
}

type StreamHelperEvent =
  | { readonly kind: "ready"; readonly language: string }
  | {
      readonly kind: "partial";
      readonly segmentId: string;
      readonly revision: number;
      readonly text: string;
    }
  | {
      readonly kind: "final";
      readonly segmentId: string;
      readonly revision: number;
      readonly text: string;
    }
  | { readonly kind: "completed"; readonly text: string }
  | { readonly kind: "refused"; readonly code: string };

function readStreamHelperEvent(line: Uint8Array): StreamHelperEvent | undefined {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(line).toString("utf8"));
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null || !("event" in value)) return undefined;
  const record = value as Record<string, unknown>;
  switch (record.event) {
    case "ready":
      return typeof record.language === "string"
        ? { kind: "ready", language: record.language }
        : undefined;
    case "partial":
    case "final":
      return typeof record.segmentId === "string" &&
        record.segmentId.length > 0 &&
        typeof record.revision === "number" &&
        Number.isInteger(record.revision) &&
        record.revision >= 1 &&
        typeof record.text === "string"
        ? {
            kind: record.event,
            segmentId: record.segmentId,
            revision: record.revision,
            text: record.text,
          }
        : undefined;
    case "completed":
      return typeof record.text === "string" ? { kind: "completed", text: record.text } : undefined;
    case "refused":
      return typeof record.code === "string" ? { kind: "refused", code: record.code } : undefined;
    default:
      return undefined;
  }
}
