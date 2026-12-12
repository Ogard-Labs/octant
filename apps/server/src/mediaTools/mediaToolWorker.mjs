import { pathToFileURL } from "node:url";

// The OS profile denies native sockets, child processes, and host files.
// Every media capability travels over stdio to the host's MediaToolHostPort,
// which enforces manifest capability declarations, path confinement, secret
// guard, credential isolation, paid offers, and spend ceilings on the host.
const write = process.stdout.write.bind(process.stdout);
const send = (value) => write(`${JSON.stringify(value)}\n`);
console.log = console.info = console.warn = console.error = () => {};

globalThis.fetch = async () => {
  throw new Error("Network is unavailable.");
};

let active = false;
let requestId = 0;
const waiting = new Map();

function cancelledOutcome(method) {
  if (method === "image-generation.generate" || method === "video-generation.generate") {
    return { status: "cancelled", reason: "aborted" };
  }
  if (
    method === "image-generation.save" ||
    method === "image-generation.icon-set" ||
    method === "video-generation.save"
  ) {
    return { status: "refused", error: "Cancelled." };
  }
  return { status: "refused", reason: "Cancelled." };
}

function refusedOutcome(method) {
  if (
    method === "image-generation.generate" ||
    method === "image-generation.save" ||
    method === "image-generation.icon-set" ||
    method === "video-generation.generate" ||
    method === "video-generation.save"
  ) {
    return { status: "refused", error: "Media host port is unavailable." };
  }
  return { status: "refused", reason: "Media host port is unavailable." };
}

async function callPort(method, payload, signal) {
  if (!active || requestId >= 16) {
    return refusedOutcome(method);
  }
  if (signal?.aborted === true) {
    return cancelledOutcome(method);
  }
  const id = ++requestId;
  const response = new Promise((resolve) => waiting.set(id, resolve));
  let resolveCancelled = () => {};
  const cancelled = new Promise((resolve) => {
    resolveCancelled = () => resolve(cancelledOutcome(method));
  });
  const onAbort = () => {
    if (!waiting.has(id)) return;
    waiting.delete(id);
    send({ kind: "port-cancel", id });
    resolveCancelled();
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  send({ kind: "port-call", id, method, payload });
  try {
    return await Promise.race([response, cancelled]);
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

function buildPort(request) {
  const { turn, capabilities } = request;
  const port = {
    turn: {
      mode: turn.mode,
      hasFolder: turn.hasFolder,
      unattended: turn.unattended,
      inPlan: () => turn.inPlan,
      allowed: () => active,
    },
  };
  if (capabilities.transcription !== undefined) {
    port.transcription = {
      isAvailable: () => capabilities.transcription === true,
      transcribe: (input) =>
        callPort(
          "transcription.transcribe",
          {
            relativePath: input.relativePath,
            ...(input.language === undefined ? {} : { language: input.language }),
            allowFreshRequest: input.allowFreshRequest,
          },
          input.signal,
        ),
    };
  }
  if (capabilities.narration !== undefined) {
    port.narration = {
      isAvailable: () => capabilities.narration === true,
      narrate: (input) =>
        callPort(
          "narration.narrate",
          {
            text: input.text,
            relativePath: input.relativePath,
            format: input.format,
          },
          input.signal,
        ),
    };
  }
  if (capabilities.imageDescription !== undefined) {
    port.imageDescription = {
      isAvailable: () => capabilities.imageDescription === true,
      describeAttachment: (input) =>
        callPort(
          "image-description.describe-attachment",
          {
            attachmentId: input.attachmentId,
            ...(input.question === undefined ? {} : { question: input.question }),
          },
          input.signal,
        ),
      describeFolderImage: (input) =>
        callPort(
          "image-description.describe-folder-image",
          {
            relativePath: input.relativePath,
            mediaType: input.mediaType,
            ...(input.question === undefined ? {} : { question: input.question }),
          },
          input.signal,
        ),
    };
  }
  if (capabilities.imageGeneration !== undefined) {
    const cap = capabilities.imageGeneration;
    port.imageGeneration = {
      isAvailable: () => cap.available === true,
      ...(cap.refusal === undefined ? {} : { refusal: () => cap.refusal }),
      generate: (input) =>
        callPort(
          "image-generation.generate",
          {
            prompt: input.prompt,
            ...(input.profileInstanceId === undefined
              ? {}
              : { profileInstanceId: input.profileInstanceId }),
            ...(input.modelId === undefined ? {} : { modelId: input.modelId }),
            ...(input.variantCount === undefined ? {} : { variantCount: input.variantCount }),
            ...(input.parentAttachmentId === undefined
              ? {}
              : { parentAttachmentId: input.parentAttachmentId }),
            references: input.references,
          },
          input.signal,
        ),
      ...(cap.canSave
        ? {
            save: (input) =>
              callPort(
                "image-generation.save",
                {
                  attachmentId: input.attachmentId,
                  relativePath: input.relativePath,
                },
                input.signal,
              ),
          }
        : {}),
      ...(cap.canIconSet
        ? {
            iconSet: (input) =>
              callPort(
                "image-generation.icon-set",
                {
                  attachmentId: input.attachmentId,
                  target: input.target,
                  directory: input.directory,
                },
                input.signal,
              ),
          }
        : {}),
    };
  }
  if (capabilities.videoGeneration !== undefined) {
    const cap = capabilities.videoGeneration;
    port.videoGeneration = {
      isAvailable: () => cap.available === true,
      ...(cap.refusal === undefined ? {} : { refusal: () => cap.refusal }),
      describeModels: () => cap.modelsDescription,
      generate: (input) =>
        callPort(
          "video-generation.generate",
          {
            prompt: input.prompt,
            ...(input.profileInstanceId === undefined
              ? {}
              : { profileInstanceId: input.profileInstanceId }),
            ...(input.modelId === undefined ? {} : { modelId: input.modelId }),
            ...(input.durationSeconds === undefined
              ? {}
              : { durationSeconds: input.durationSeconds }),
            ...(input.resolution === undefined ? {} : { resolution: input.resolution }),
            ...(input.aspectRatio === undefined ? {} : { aspectRatio: input.aspectRatio }),
            ...(input.audio === undefined ? {} : { audio: input.audio }),
            ...(input.firstFrame === undefined ? {} : { firstFrame: input.firstFrame }),
            ...(input.lastFrame === undefined ? {} : { lastFrame: input.lastFrame }),
            references: input.references,
          },
          input.signal,
        ),
      ...(cap.canSave
        ? {
            save: (input) =>
              callPort(
                "video-generation.save",
                "clipId" in input
                  ? { relativePath: input.relativePath, clipId: input.clipId }
                  : { relativePath: input.relativePath, jobId: input.jobId },
                input.signal,
              ),
          }
        : {}),
    };
  }
  return port;
}

let buffer = "";
let started = false;
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  if (Buffer.byteLength(buffer) > 16_777_216) process.exit(1);
  let newline;
  while ((newline = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      process.exit(1);
    }
    if (message.kind === "port-response") {
      const pending = waiting.get(message.id);
      waiting.delete(message.id);
      if (pending !== undefined) {
        pending(message.outcome);
      }
    } else if (!started && message.protocol === "media-tool-worker/1") {
      started = true;
      // Module initialization and createTools() stay offline; the host-mediated
      // port bridge opens only during tool execution.
      import(pathToFileURL(process.argv[2]).href)
        .then(async (module) => {
          const plugin =
            typeof module.createMediaToolPlugin === "function"
              ? module.createMediaToolPlugin()
              : (module.mediaToolPlugin ?? module.default);
          if (
            plugin === undefined ||
            plugin === null ||
            plugin.kind !== "media-tool" ||
            typeof plugin.createTools !== "function"
          ) {
            send({ kind: "failed" });
            return;
          }
          const port = buildPort(message);
          const toolSet = plugin.createTools(port);
          if (toolSet === undefined || toolSet === null || typeof toolSet.execute !== "function") {
            send({ kind: "failed" });
            return;
          }
          active = true;
          try {
            const outcome = await toolSet.execute({
              name: message.toolName,
              inputJson: message.inputJson,
            });
            active = false;
            if (typeof toolSet.close === "function") {
              await Promise.resolve(toolSet.close()).catch(() => undefined);
            }
            if (outcome === undefined || outcome === null || typeof outcome !== "object") {
              send({ kind: "failed" });
              return;
            }
            send({
              kind: "tool-result",
              result: outcome.result,
              ...(typeof outcome.isError === "boolean" ? { isError: outcome.isError } : {}),
              ...(Array.isArray(outcome.images) ? { images: outcome.images } : {}),
            });
          } catch {
            active = false;
            if (typeof toolSet.close === "function") {
              await Promise.resolve(toolSet.close()).catch(() => undefined);
            }
            send({ kind: "failed" });
          }
        })
        .catch(() => {
          active = false;
          send({ kind: "failed" });
        });
    } else {
      process.exit(1);
    }
  }
});
process.stdin.on("end", () => process.exit(0));
