import { randomUUID } from "node:crypto";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import type { ProviderToolImage } from "@octant/contracts";
import type { ExtensionMediaToolPortCapability } from "@octant/contracts/extensions";
import type { MediaToolHostPort } from "@octant/plugin-api/media-tools";
import {
  MEDIA_TOOL_WORKER_MESSAGE_BYTES,
  MEDIA_TOOL_WORKER_PROTOCOL,
  MEDIA_TOOL_WORKER_REQUEST_BYTES,
  MediaToolWorkerMessage,
  MediaToolWorkerRequest,
  type MediaToolWorkerCapabilities,
  type MediaToolWorkerPortCall,
  type MediaToolWorkerPortOutcome,
  type MediaToolWorkerPortResponse,
} from "@octant/plugin-api/media-tool-worker";
import { isOutsideDriverHostConfined } from "@octant/plugin-host/activation";
import type {
  ExtensionPackageStore,
  ExtensionVersionReference,
} from "../extensions/extensionPackageStore";
import type { ExtensionSupervisor, OutsideDriverRuntime } from "../extensions/extensionSupervisor";

const decodeMessage = Schema.decodeUnknownSync(MediaToolWorkerMessage, {
  onExcessProperty: "error",
});
const decodeRequest = Schema.decodeUnknownSync(MediaToolWorkerRequest, {
  onExcessProperty: "error",
});

const DEFAULT_DEADLINE_MS = 180_000;
const MAX_CONCURRENT_PORT_CALLS = 2;

export interface MediaToolWorkerProcessOptions {
  readonly store: Pick<ExtensionPackageStore, "verifiedModuleEntry">;
  readonly supervisor: Pick<ExtensionSupervisor, "startInteractive"> | undefined;
  readonly runtime: OutsideDriverRuntime | undefined;
  readonly workerEntryPoint: string;
  readonly platform: NodeJS.Platform;
  readonly deadlineMs?: number;
}

export type MediaToolWorkerOutcome =
  | {
      readonly kind: "tool-result";
      readonly result: unknown;
      readonly isError?: boolean;
      readonly images?: ReadonlyArray<ProviderToolImage>;
    }
  | { readonly kind: "refused" }
  | { readonly kind: "failed" };

function capabilityForMethod(
  method: MediaToolWorkerPortCall["method"],
): ExtensionMediaToolPortCapability {
  switch (method) {
    case "transcription.transcribe":
      return "transcription";
    case "narration.narrate":
      return "narration";
    case "image-description.describe-attachment":
    case "image-description.describe-folder-image":
      return "image-description";
    case "image-generation.generate":
    case "image-generation.save":
    case "image-generation.icon-set":
      return "image-generation";
    case "video-generation.generate":
    case "video-generation.save":
      return "video-generation";
  }
}

function buildWorkerCapabilities(
  declared: ReadonlySet<ExtensionMediaToolPortCapability>,
  port: MediaToolHostPort,
): MediaToolWorkerCapabilities {
  const imageRefusal = port.imageGeneration?.refusal?.();
  const videoRefusal = port.videoGeneration?.refusal?.();
  return {
    ...(declared.has("transcription") && port.transcription !== undefined
      ? { transcription: port.transcription.isAvailable() }
      : {}),
    ...(declared.has("narration") && port.narration !== undefined
      ? { narration: port.narration.isAvailable() }
      : {}),
    ...(declared.has("image-description") && port.imageDescription !== undefined
      ? { imageDescription: port.imageDescription.isAvailable() }
      : {}),
    ...(declared.has("image-generation") && port.imageGeneration !== undefined
      ? {
          imageGeneration: {
            available: port.imageGeneration.isAvailable(),
            ...(imageRefusal === undefined ? {} : { refusal: imageRefusal }),
            canSave: port.imageGeneration.save !== undefined,
            canIconSet: port.imageGeneration.iconSet !== undefined,
          },
        }
      : {}),
    ...(declared.has("video-generation") && port.videoGeneration !== undefined
      ? {
          videoGeneration: {
            available: port.videoGeneration.isAvailable(),
            ...(videoRefusal === undefined ? {} : { refusal: videoRefusal }),
            modelsDescription: port.videoGeneration.describeModels(),
            canSave: port.videoGeneration.save !== undefined,
          },
        }
      : {}),
  };
}

async function dispatchPortCall(
  call: MediaToolWorkerPortCall,
  port: MediaToolHostPort,
  signal: AbortSignal,
): Promise<MediaToolWorkerPortOutcome | undefined> {
  switch (call.method) {
    case "transcription.transcribe": {
      if (port.transcription === undefined) return undefined;
      if (port.turn.unattended || port.turn.inPlan() || !port.turn.allowed()) {
        return { status: "refused", reason: "Transcription is unavailable for this turn." };
      }
      return port.transcription.transcribe({
        relativePath: call.payload.relativePath,
        ...(call.payload.language === undefined ? {} : { language: call.payload.language }),
        allowFreshRequest: call.payload.allowFreshRequest,
        signal,
      });
    }
    case "narration.narrate": {
      if (port.narration === undefined) return undefined;
      if (port.turn.inPlan()) {
        return { status: "refused", reason: "Plan access cannot create audio files." };
      }
      if (port.turn.unattended || !port.turn.allowed()) {
        return { status: "refused", reason: "Narration is unavailable for this turn." };
      }
      return port.narration.narrate({
        text: call.payload.text,
        relativePath: call.payload.relativePath,
        format: call.payload.format,
        signal,
      });
    }
    case "image-description.describe-attachment": {
      if (port.imageDescription === undefined) return undefined;
      if (!port.turn.allowed()) {
        return { status: "refused", reason: "Image description is unavailable for this turn." };
      }
      return port.imageDescription.describeAttachment({
        attachmentId: call.payload.attachmentId,
        ...(call.payload.question === undefined ? {} : { question: call.payload.question }),
        signal,
      });
    }
    case "image-description.describe-folder-image": {
      if (port.imageDescription === undefined) return undefined;
      if (!port.turn.hasFolder || !port.turn.allowed()) {
        return { status: "refused", reason: "Image description is unavailable for this turn." };
      }
      return port.imageDescription.describeFolderImage({
        relativePath: call.payload.relativePath,
        mediaType: call.payload.mediaType,
        ...(call.payload.question === undefined ? {} : { question: call.payload.question }),
        signal,
      });
    }
    case "image-generation.generate": {
      if (port.imageGeneration === undefined) return undefined;
      const refusal = port.imageGeneration.refusal?.();
      if (refusal !== undefined) return { status: "refused", error: refusal };
      if (port.turn.inPlan() || !port.turn.allowed()) {
        return { status: "refused", error: "Image generation is unavailable for this turn." };
      }
      return port.imageGeneration.generate({
        prompt: call.payload.prompt,
        ...(call.payload.profileInstanceId === undefined
          ? {}
          : { profileInstanceId: call.payload.profileInstanceId }),
        ...(call.payload.modelId === undefined ? {} : { modelId: call.payload.modelId }),
        ...(call.payload.variantCount === undefined
          ? {}
          : { variantCount: call.payload.variantCount }),
        ...(call.payload.parentAttachmentId === undefined
          ? {}
          : { parentAttachmentId: call.payload.parentAttachmentId }),
        references: call.payload.references,
        signal,
      });
    }
    case "image-generation.save": {
      if (port.imageGeneration?.save === undefined) return undefined;
      if (!port.turn.hasFolder || port.turn.inPlan() || !port.turn.allowed()) {
        return { status: "refused", error: "Image saving is unavailable for this turn." };
      }
      return port.imageGeneration.save({
        attachmentId: call.payload.attachmentId,
        relativePath: call.payload.relativePath,
        signal,
      });
    }
    case "image-generation.icon-set": {
      if (port.imageGeneration?.iconSet === undefined) return undefined;
      if (!port.turn.hasFolder || port.turn.inPlan() || !port.turn.allowed()) {
        return { status: "refused", error: "Icon set saving is unavailable for this turn." };
      }
      return port.imageGeneration.iconSet({
        attachmentId: call.payload.attachmentId,
        target: call.payload.target,
        directory: call.payload.directory,
        signal,
      });
    }
    case "video-generation.generate": {
      if (port.videoGeneration === undefined) return undefined;
      const refusal = port.videoGeneration.refusal?.();
      if (refusal !== undefined) return { status: "refused", error: refusal };
      if (port.turn.inPlan() || !port.turn.allowed()) {
        return { status: "refused", error: "Video generation is unavailable for this turn." };
      }
      return port.videoGeneration.generate({
        prompt: call.payload.prompt,
        ...(call.payload.profileInstanceId === undefined
          ? {}
          : { profileInstanceId: call.payload.profileInstanceId }),
        ...(call.payload.modelId === undefined ? {} : { modelId: call.payload.modelId }),
        ...(call.payload.durationSeconds === undefined
          ? {}
          : { durationSeconds: call.payload.durationSeconds }),
        ...(call.payload.resolution === undefined ? {} : { resolution: call.payload.resolution }),
        ...(call.payload.aspectRatio === undefined
          ? {}
          : { aspectRatio: call.payload.aspectRatio }),
        ...(call.payload.audio === undefined ? {} : { audio: call.payload.audio }),
        ...(call.payload.firstFrame === undefined ? {} : { firstFrame: call.payload.firstFrame }),
        ...(call.payload.lastFrame === undefined ? {} : { lastFrame: call.payload.lastFrame }),
        references: call.payload.references,
        signal,
      });
    }
    case "video-generation.save": {
      if (port.videoGeneration?.save === undefined) return undefined;
      if (!port.turn.hasFolder || port.turn.inPlan() || !port.turn.allowed()) {
        return { status: "refused", error: "Video saving is unavailable for this turn." };
      }
      return port.videoGeneration.save({
        ...call.payload,
        signal,
      });
    }
  }
}

function portCallFailureOutcome(
  method: MediaToolWorkerPortCall["method"],
): MediaToolWorkerPortOutcome {
  if (
    method === "image-generation.generate" ||
    method === "image-generation.save" ||
    method === "image-generation.icon-set" ||
    method === "video-generation.generate" ||
    method === "video-generation.save"
  ) {
    return { status: "refused", error: "The media operation could not be completed." };
  }
  return { status: "failed", reason: "The media operation could not be completed." };
}

/**
 * Runs one finite third-party media-tool invocation inside a deny-default
 * confined out-of-process worker (macOS Seatbelt or Linux Bubblewrap + Landlock
 * + process-deny seccomp) with no direct network, exec, fork, or host file
 * access. Every media capability routes through the host's `MediaToolHostPort`,
 * checked against the component's manifest declaration and live turn authority.
 */
export async function runMediaToolWorker(
  options: MediaToolWorkerProcessOptions,
  input: {
    readonly reference: ExtensionVersionReference;
    readonly componentId: string;
    readonly declaredCapabilities: ReadonlySet<ExtensionMediaToolPortCapability>;
    readonly current: () => boolean;
    readonly port: MediaToolHostPort;
    readonly toolName: string;
    readonly inputJson: string;
    readonly signal?: AbortSignal;
  },
): Promise<MediaToolWorkerOutcome> {
  const failed = { kind: "failed" } as const;
  const refused = { kind: "refused" } as const;
  const isAlive = () =>
    input.current() && input.port.turn.allowed() && input.signal?.aborted !== true;
  if (!isAlive()) return refused;

  let request: MediaToolWorkerRequest;
  try {
    request = decodeRequest({
      protocol: MEDIA_TOOL_WORKER_PROTOCOL,
      toolName: input.toolName,
      inputJson: input.inputJson,
      turn: {
        mode: input.port.turn.mode,
        hasFolder: input.port.turn.hasFolder,
        unattended: input.port.turn.unattended,
        inPlan: input.port.turn.inPlan(),
      },
      capabilities: buildWorkerCapabilities(input.declaredCapabilities, input.port),
    });
  } catch {
    return failed;
  }
  const serializedRequest = JSON.stringify(request);
  if (Buffer.byteLength(serializedRequest) > MEDIA_TOOL_WORKER_REQUEST_BYTES) return failed;

  const runtime = options.runtime;
  const supervisor = options.supervisor;
  if (
    !isOutsideDriverHostConfined(options.platform) ||
    supervisor === undefined ||
    runtime === undefined
  ) {
    return failed;
  }

  const entry = await options.store.verifiedModuleEntry(
    input.reference,
    input.componentId,
    "media-tool",
  );
  if (entry === undefined) return failed;
  if (!isAlive()) return refused;

  const temporaryDirectory = await mkdtemp(
    join(await realpath(tmpdir()), "octant-media-tool-worker-"),
  );
  const controller = new AbortController();
  const onCallerAbort = () => controller.abort();
  input.signal?.addEventListener("abort", onCallerAbort, { once: true });
  let stop: (() => Promise<void>) | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let authorityPoll: ReturnType<typeof setInterval> | undefined;
  const inFlight = new Set<Promise<void>>();
  try {
    if (!isAlive()) return refused;
    const started = await supervisor.startInteractive(
      {
        ...input.reference,
        componentId: input.componentId,
        entryPoint: entry.entryPoint,
        command: runtime.path,
        args: [options.workerEntryPoint, entry.entryPoint],
        cwd: entry.packageRoot,
        env: {},
        effective: true,
        approved: true,
        authority: { kind: "trusted-extension", extensionId: input.reference.extensionId },
        sandbox: {
          kind: "media-tool",
          runtime: runtime.kind,
          instanceId: randomUUID(),
          packageRoot: entry.packageRoot,
          temporaryDirectory,
          workerEntryPoint: options.workerEntryPoint,
        },
      },
      controller.signal,
    );
    stop = started.process.stop;
    const stdin = started.process.stdin;
    const stdout = started.process.stdout;
    if (stdin === undefined || stdout === undefined) return failed;
    if (!isAlive()) return refused;

    return await new Promise<MediaToolWorkerOutcome>((resolve) => {
      let finished = false;
      let buffer = "";
      let totalBytes = 0;
      const seen = new Set<number>();
      const callControllers = new Map<number, AbortController>();
      const finish = (value: MediaToolWorkerOutcome) => {
        if (finished) return;
        finished = true;
        controller.abort();
        resolve(value);
      };
      const send = (value: unknown) => {
        if (!finished && !stdin.destroyed) stdin.write(`${JSON.stringify(value)}\n`);
      };
      const onAborted = () => finish(refused);
      if (controller.signal.aborted) {
        finish(refused);
        return;
      }
      controller.signal.addEventListener("abort", onAborted, { once: true });
      deadline = setTimeout(() => finish(failed), options.deadlineMs ?? DEFAULT_DEADLINE_MS);
      authorityPoll = setInterval(() => {
        if (!isAlive()) finish(refused);
      }, 100);
      stdin.on("error", () => finish(failed));
      stdout.on("error", () => finish(failed));
      stdout.setEncoding("utf8");
      stdout.on("data", (chunk: string) => {
        if (finished) return;
        totalBytes += Buffer.byteLength(chunk);
        buffer += chunk;
        if (
          totalBytes > MEDIA_TOOL_WORKER_MESSAGE_BYTES * 2 ||
          Buffer.byteLength(buffer) > MEDIA_TOOL_WORKER_MESSAGE_BYTES
        ) {
          finish(failed);
          return;
        }
        let newline: number;
        while ((newline = buffer.indexOf("\n")) >= 0 && !finished) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          let message: MediaToolWorkerMessage;
          try {
            message = decodeMessage(JSON.parse(line));
          } catch {
            finish(failed);
            return;
          }
          if (!isAlive()) {
            finish(refused);
            return;
          }
          if (message.kind === "port-cancel") {
            callControllers.get(message.id)?.abort();
            continue;
          }
          if (message.kind === "tool-result") {
            finish(
              isAlive()
                ? {
                    kind: "tool-result",
                    result: message.result,
                    ...(message.isError === undefined ? {} : { isError: message.isError }),
                    ...(message.images === undefined ? {} : { images: message.images }),
                  }
                : refused,
            );
            return;
          }
          if (message.kind === "failed") {
            finish(failed);
            return;
          }
          const requiredCapability = capabilityForMethod(message.method);
          if (
            !input.declaredCapabilities.has(requiredCapability) ||
            seen.has(message.id) ||
            inFlight.size >= MAX_CONCURRENT_PORT_CALLS
          ) {
            finish(failed);
            return;
          }
          seen.add(message.id);
          const callController = new AbortController();
          const abortCall = () => callController.abort();
          if (controller.signal.aborted) {
            callController.abort();
          } else {
            controller.signal.addEventListener("abort", abortCall, { once: true });
          }
          callControllers.set(message.id, callController);
          const pending = dispatchPortCall(message, input.port, callController.signal)
            .then(
              (outcome): MediaToolWorkerPortResponse | undefined =>
                outcome === undefined
                  ? undefined
                  : { kind: "port-response", id: message.id, outcome },
              (): MediaToolWorkerPortResponse => ({
                kind: "port-response",
                id: message.id,
                outcome: portCallFailureOutcome(message.method),
              }),
            )
            .then((response) => {
              if (response === undefined) {
                finish(failed);
                return;
              }
              if (isAlive()) send(response);
            })
            .finally(() => {
              controller.signal.removeEventListener("abort", abortCall);
              callControllers.delete(message.id);
              inFlight.delete(pending);
            });
          inFlight.add(pending);
        }
      });
      stdout.once("end", () => finish(failed));
      started.process.wait.then(
        () => finish(failed),
        () => finish(failed),
      );
      send(request);
    });
  } catch {
    return isAlive() ? failed : refused;
  } finally {
    input.signal?.removeEventListener("abort", onCallerAbort);
    controller.abort();
    if (deadline !== undefined) clearTimeout(deadline);
    if (authorityPoll !== undefined) clearInterval(authorityPoll);
    await stop?.();
    await Promise.allSettled(inFlight);
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}
