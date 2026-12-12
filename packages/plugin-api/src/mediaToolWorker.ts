import { Schema } from "effect";
import {
  BrowserCaptureId,
  CodeRelativePath,
  ImageArtifactId,
  MAX_IMAGE_PROMPT_CHARACTERS,
  MAX_IMAGE_REFERENCE_LABEL_LENGTH,
  MAX_IMAGE_REFERENCES,
  MAX_IMAGE_VARIANTS,
  MAX_LOOK_QUESTION_CHARACTERS,
  MAX_VIDEO_PROMPT_CHARACTERS,
  MAX_VIDEO_REFERENCES,
  OctantMode,
  ProviderInstanceId,
  ProviderModelId,
  ProviderToolImage,
  SPEECH_SYNTHESIS_MAX_TEXT_CHARACTERS,
  SpeechSynthesisFormat,
  SpeechTranscriptionLanguage,
  VideoClipId,
  VideoJobId,
} from "@octant/contracts";
import {
  MEDIA_DESCRIBABLE_IMAGE_TYPES,
  MEDIA_ICON_SET_TARGETS,
  type MediaImageDescriptionOutcome,
  type MediaImageGenerateOutcome,
  type MediaImageIconSetOutcome,
  type MediaImageSaveOutcome,
  type MediaNarrationOutcome,
  type MediaTranscriptionOutcome,
  type MediaVideoGenerateOutcome,
  type MediaVideoSaveOutcome,
} from "./mediaTools";

export const MEDIA_TOOL_WORKER_PROTOCOL = "media-tool-worker/1" as const;
export const MEDIA_TOOL_WORKER_REQUEST_BYTES = 262_144;
export const MEDIA_TOOL_WORKER_MESSAGE_BYTES = 8 * 1_048_576;
export const MEDIA_TOOL_WORKER_MAX_RESULT_BYTES = 262_144;
export const MEDIA_TOOL_WORKER_MAX_PORT_CALLS = 16;
const MAX_RESULT_DEPTH = 16;

const callId = Schema.Int.pipe(
  Schema.check(Schema.isBetween({ minimum: 1, maximum: MEDIA_TOOL_WORKER_MAX_PORT_CALLS })),
);
const shortText = (maxLength: number) =>
  Schema.String.pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(maxLength)));

const MediaToolImageReferenceSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("attachment"),
    name: Schema.optionalKey(shortText(MAX_IMAGE_REFERENCE_LABEL_LENGTH)),
  }),
  Schema.Struct({
    kind: Schema.Literal("browser-capture"),
    captureId: BrowserCaptureId,
  }),
  Schema.Struct({
    kind: Schema.Literal("file"),
    relativePath: shortText(MAX_IMAGE_REFERENCE_LABEL_LENGTH),
  }),
  Schema.Struct({
    kind: Schema.Literal("generated-image"),
    attachmentId: ImageArtifactId,
  }),
]);

export type MediaToolWorkerJsonValue =
  | null
  | boolean
  | number
  | string
  | ReadonlyArray<MediaToolWorkerJsonValue>
  | { readonly [key: string]: MediaToolWorkerJsonValue };

function isWorkerJsonValue(value: unknown, depth: number): value is MediaToolWorkerJsonValue {
  if (value === null || typeof value === "boolean" || typeof value === "string") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || depth > MAX_RESULT_DEPTH) return false;
  if (Array.isArray(value)) {
    return value.every((entry) => isWorkerJsonValue(entry, depth + 1));
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  return Reflect.ownKeys(value).every((key) => {
    if (typeof key !== "string" || key === "__proto__") return false;
    const descriptor = descriptors[key];
    return (
      descriptor !== undefined &&
      "value" in descriptor &&
      isWorkerJsonValue(descriptor.value, depth + 1)
    );
  });
}

function isBoundedWorkerResultValue(value: unknown): value is MediaToolWorkerJsonValue {
  if (!isWorkerJsonValue(value, 0)) return false;
  const serialized = JSON.stringify(value);
  return (
    serialized !== undefined &&
    new TextEncoder().encode(serialized).byteLength <= MEDIA_TOOL_WORKER_MAX_RESULT_BYTES
  );
}

export const MediaToolWorkerResultValue = Schema.declare(isBoundedWorkerResultValue);

export const MediaToolWorkerCapabilities = Schema.Struct({
  transcription: Schema.optionalKey(Schema.Boolean),
  narration: Schema.optionalKey(Schema.Boolean),
  imageDescription: Schema.optionalKey(Schema.Boolean),
  imageGeneration: Schema.optionalKey(
    Schema.Struct({
      available: Schema.Boolean,
      refusal: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(1024)))),
      canSave: Schema.Boolean,
      canIconSet: Schema.Boolean,
    }),
  ),
  videoGeneration: Schema.optionalKey(
    Schema.Struct({
      available: Schema.Boolean,
      refusal: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(1024)))),
      modelsDescription: Schema.String.pipe(Schema.check(Schema.isMaxLength(16_384))),
      canSave: Schema.Boolean,
    }),
  ),
});
export type MediaToolWorkerCapabilities = typeof MediaToolWorkerCapabilities.Type;

export const MediaToolWorkerRequest = Schema.Struct({
  protocol: Schema.Literal(MEDIA_TOOL_WORKER_PROTOCOL),
  toolName: shortText(64),
  inputJson: Schema.String.pipe(Schema.check(Schema.isMaxLength(MEDIA_TOOL_WORKER_REQUEST_BYTES))),
  turn: Schema.Struct({
    mode: OctantMode,
    hasFolder: Schema.Boolean,
    unattended: Schema.Boolean,
    inPlan: Schema.Boolean,
  }),
  capabilities: MediaToolWorkerCapabilities,
});
export type MediaToolWorkerRequest = typeof MediaToolWorkerRequest.Type;

export const MediaToolWorkerPortCall = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("port-call"),
    id: callId,
    method: Schema.Literal("transcription.transcribe"),
    payload: Schema.Struct({
      relativePath: CodeRelativePath,
      language: Schema.optionalKey(SpeechTranscriptionLanguage),
      allowFreshRequest: Schema.Boolean,
    }),
  }),
  Schema.Struct({
    kind: Schema.Literal("port-call"),
    id: callId,
    method: Schema.Literal("narration.narrate"),
    payload: Schema.Struct({
      text: shortText(SPEECH_SYNTHESIS_MAX_TEXT_CHARACTERS),
      relativePath: CodeRelativePath,
      format: SpeechSynthesisFormat,
    }),
  }),
  Schema.Struct({
    kind: Schema.Literal("port-call"),
    id: callId,
    method: Schema.Literal("image-description.describe-attachment"),
    payload: Schema.Struct({
      attachmentId: shortText(256),
      question: Schema.optionalKey(shortText(MAX_LOOK_QUESTION_CHARACTERS)),
    }),
  }),
  Schema.Struct({
    kind: Schema.Literal("port-call"),
    id: callId,
    method: Schema.Literal("image-description.describe-folder-image"),
    payload: Schema.Struct({
      relativePath: CodeRelativePath,
      mediaType: Schema.Literals([...MEDIA_DESCRIBABLE_IMAGE_TYPES]),
      question: Schema.optionalKey(shortText(MAX_LOOK_QUESTION_CHARACTERS)),
    }),
  }),
  Schema.Struct({
    kind: Schema.Literal("port-call"),
    id: callId,
    method: Schema.Literal("image-generation.generate"),
    payload: Schema.Struct({
      prompt: shortText(MAX_IMAGE_PROMPT_CHARACTERS),
      profileInstanceId: Schema.optionalKey(ProviderInstanceId),
      modelId: Schema.optionalKey(ProviderModelId),
      variantCount: Schema.optionalKey(
        Schema.Int.pipe(
          Schema.check(Schema.isBetween({ minimum: 1, maximum: MAX_IMAGE_VARIANTS })),
        ),
      ),
      parentAttachmentId: Schema.optionalKey(ImageArtifactId),
      references: Schema.Array(MediaToolImageReferenceSchema).pipe(
        Schema.check(Schema.isMaxLength(MAX_IMAGE_REFERENCES)),
      ),
    }),
  }),
  Schema.Struct({
    kind: Schema.Literal("port-call"),
    id: callId,
    method: Schema.Literal("image-generation.save"),
    payload: Schema.Struct({
      attachmentId: ImageArtifactId,
      relativePath: shortText(512),
    }),
  }),
  Schema.Struct({
    kind: Schema.Literal("port-call"),
    id: callId,
    method: Schema.Literal("image-generation.icon-set"),
    payload: Schema.Struct({
      attachmentId: ImageArtifactId,
      target: Schema.Literals([...MEDIA_ICON_SET_TARGETS]),
      directory: shortText(400),
    }),
  }),
  Schema.Struct({
    kind: Schema.Literal("port-call"),
    id: callId,
    method: Schema.Literal("video-generation.generate"),
    payload: Schema.Struct({
      prompt: shortText(MAX_VIDEO_PROMPT_CHARACTERS),
      profileInstanceId: Schema.optionalKey(ProviderInstanceId),
      modelId: Schema.optionalKey(ProviderModelId),
      durationSeconds: Schema.optionalKey(
        Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 1, maximum: 600 }))),
      ),
      resolution: Schema.optionalKey(shortText(64)),
      aspectRatio: Schema.optionalKey(shortText(64)),
      audio: Schema.optionalKey(Schema.Boolean),
      firstFrame: Schema.optionalKey(MediaToolImageReferenceSchema),
      lastFrame: Schema.optionalKey(MediaToolImageReferenceSchema),
      references: Schema.Array(MediaToolImageReferenceSchema).pipe(
        Schema.check(Schema.isMaxLength(MAX_VIDEO_REFERENCES)),
      ),
    }),
  }),
  Schema.Struct({
    kind: Schema.Literal("port-call"),
    id: callId,
    method: Schema.Literal("video-generation.save"),
    payload: Schema.Union([
      Schema.Struct({
        relativePath: shortText(512),
        clipId: VideoClipId,
      }),
      Schema.Struct({
        relativePath: shortText(512),
        jobId: VideoJobId,
      }),
    ]),
  }),
]);
export type MediaToolWorkerPortCall = typeof MediaToolWorkerPortCall.Type;

export const MediaToolWorkerMessage = Schema.Union([
  MediaToolWorkerPortCall,
  Schema.Struct({
    kind: Schema.Literal("port-cancel"),
    id: callId,
  }),
  Schema.Struct({
    kind: Schema.Literal("tool-result"),
    result: MediaToolWorkerResultValue,
    isError: Schema.optionalKey(Schema.Boolean),
    images: Schema.optionalKey(
      Schema.Array(ProviderToolImage).pipe(Schema.check(Schema.isMaxLength(4))),
    ),
  }),
  Schema.Struct({ kind: Schema.Literal("failed") }),
]);
export type MediaToolWorkerMessage = typeof MediaToolWorkerMessage.Type;

export type MediaToolWorkerPortOutcome =
  | MediaTranscriptionOutcome
  | MediaNarrationOutcome
  | MediaImageDescriptionOutcome
  | { readonly status: "not-found" }
  | MediaImageGenerateOutcome
  | MediaImageSaveOutcome
  | MediaImageIconSetOutcome
  | MediaVideoGenerateOutcome
  | MediaVideoSaveOutcome;

export interface MediaToolWorkerPortResponse {
  readonly kind: "port-response";
  readonly id: number;
  readonly outcome: MediaToolWorkerPortOutcome;
}
