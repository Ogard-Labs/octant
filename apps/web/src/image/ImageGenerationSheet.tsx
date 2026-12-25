import type {
  GeminiImageAspectRatio,
  ImageArtifactRef,
  ImageGenerationProfileView,
  ImageJob,
  OpenAiImageQuality,
  OpenAiImageSize,
} from "@octant/contracts";
import { honoredImageGenerationOptions, imageGenerationConfigurationKind } from "@octant/domain";
import { useId, useMemo, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantAlert } from "../ui/base/OctantAlert";

export interface ImageGenerationDraft {
  readonly profile: ImageGenerationProfileView;
  readonly modelId: string;
  readonly prompt: string;
  readonly variantCount: number;
  readonly quality?: OpenAiImageQuality;
  readonly size?: OpenAiImageSize;
  readonly aspectRatio?: GeminiImageAspectRatio;
  readonly resolution?: string;
  readonly parentArtifactRef?: ImageArtifactRef;
}

export interface ImageGenerationSheetProps {
  readonly open: boolean;
  readonly presentation?: "dialog" | "workspace";
  readonly onClose: () => void;
  readonly profiles: ReadonlyArray<ImageGenerationProfileView>;
  readonly onOpenSettings?: () => void;
  readonly onSubmit: (draft: ImageGenerationDraft) => Promise<void> | void;
  readonly onCancelJob?: () => void;
  readonly job?: ImageJob;
  readonly initialPrompt?: string;
  readonly parentArtifactRef?: ImageArtifactRef;
  readonly submitting?: boolean;
  readonly errorMessage?: string;
  readonly threadAvailable?: boolean;
}

const OPTION_DEFAULT = "(profile default)";

/** A waiting picture's widest frame, in CSS pixels: one alone stays a thumbnail. */
const FRAME_WIDTH = 180;

/** `1536x1024` or `16:9` as a CSS aspect ratio; a square where the size is left to the profile. */
function frameShape(choice: string | undefined): string {
  const sides = /^(\d+)[x:](\d+)$/.exec(choice ?? "");
  return sides === null ? "1 / 1" : `${sides[1] ?? "1"} / ${sides[2] ?? "1"}`;
}

export function ImageGenerationSheet(props: ImageGenerationSheetProps) {
  const titleId = useId();
  const title = props.parentArtifactRef === undefined ? "Create image" : "Revise image";
  const profiles = props.profiles;
  const first = profiles[0];
  const [profileId, setProfileId] = useState(first === undefined ? "" : String(first.instanceId));
  const profile = profiles.find((candidate) => String(candidate.instanceId) === profileId) ?? first;
  const options =
    profile === undefined
      ? undefined
      : honoredImageGenerationOptions(imageGenerationConfigurationKind(profile.driverKind));
  const models = profile?.modelAllowlist ?? [];
  const [modelId, setModelId] = useState(profile?.defaultModel ?? "");
  const [prompt, setPrompt] = useState(props.initialPrompt ?? "");
  const [variantCount, setVariantCount] = useState("1");
  const [quality, setQuality] = useState(OPTION_DEFAULT);
  const [size, setSize] = useState(OPTION_DEFAULT);
  const [aspectRatio, setAspectRatio] = useState(OPTION_DEFAULT);
  const [resolution, setResolution] = useState(OPTION_DEFAULT);
  // What was last asked for, for the frames it is awaited in: the choices above
  // stay open to change while it is made.
  const [awaited, setAwaited] = useState({ count: 1, shape: frameShape(undefined) });

  const selectedProfileId = profile === undefined ? "" : String(profile.instanceId);
  const selectedModelId = useMemo(() => {
    if (profile === undefined) return "";
    if (models.some((id) => String(id) === modelId)) return modelId;
    return String(profile.defaultModel);
  }, [modelId, models, profile]);

  const job = props.job;
  const inFlight = job !== undefined && (job.status === "queued" || job.status === "running");
  const threadAvailable = props.threadAvailable !== false;
  const canSubmit =
    profile !== undefined &&
    prompt.trim().length > 0 &&
    threadAvailable &&
    props.submitting !== true &&
    !inFlight;

  function selectProfile(nextId: string) {
    setProfileId(nextId);
    const next = profiles.find((candidate) => String(candidate.instanceId) === nextId);
    if (next !== undefined) setModelId(String(next.defaultModel));
    setQuality(OPTION_DEFAULT);
    setSize(OPTION_DEFAULT);
    setAspectRatio(OPTION_DEFAULT);
    setResolution(OPTION_DEFAULT);
  }

  async function submit() {
    if (!canSubmit || profile === undefined) return;
    setAwaited({
      count: Number(variantCount),
      shape: frameShape(
        options?.kind === "openai-image-http"
          ? size
          : options?.kind === "gemini-native-image-http"
            ? aspectRatio
            : undefined,
      ),
    });
    const draft: ImageGenerationDraft = {
      profile,
      modelId: selectedModelId,
      prompt: prompt.trim(),
      variantCount: Number(variantCount),
      ...(props.parentArtifactRef === undefined
        ? {}
        : { parentArtifactRef: props.parentArtifactRef }),
    };
    if (options === undefined) {
      await props.onSubmit(draft);
      return;
    }
    switch (options.kind) {
      case "openai-image-http":
        await props.onSubmit({
          ...draft,
          ...(quality === OPTION_DEFAULT ? {} : { quality: quality as OpenAiImageQuality }),
          ...(size === OPTION_DEFAULT ? {} : { size: size as OpenAiImageSize }),
        });
        return;
      case "gemini-native-image-http":
        await props.onSubmit({
          ...draft,
          ...(aspectRatio === OPTION_DEFAULT
            ? {}
            : { aspectRatio: aspectRatio as GeminiImageAspectRatio }),
          ...(resolution === OPTION_DEFAULT ? {} : { resolution }),
        });
        return;
      // A custom OpenAI-compatible source, BFL, and Ideogram have no
      // Settings-configured quality, size, or aspect ratio of their own.
      case "openai-compatible-http":
      case "bfl-image-http":
      case "ideogram-image-http":
        await props.onSubmit(draft);
        return;
    }
  }

  const form = (
    <form
      className="stack"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <OctantDialogHeader title={title} titleId={titleId} />
      {profiles.length === 0 ? (
        <p role="status">
          No image profile is ready.{" "}
          {props.onOpenSettings === undefined ? (
            "Add one in Settings."
          ) : (
            <OctantButton onClick={props.onOpenSettings} type="button" variant="link">
              Open Settings
            </OctantButton>
          )}
        </p>
      ) : (
        <>
          <label>
            <span>Prompt</span>
            <OctantTextarea
              aria-label="Image prompt"
              onChange={(event) => setPrompt(event.currentTarget.value)}
              placeholder="Describe the image…"
              rows={5}
              value={prompt}
            />
          </label>
          {/* What makes the picture, after what the picture is of: each choice at
              its own width, in rows. */}
          <div className="row row-wrap">
            <label>
              <span>Image profile</span>
              <OctantSelectField
                aria-label="Image profile"
                onValueChange={selectProfile}
                options={profiles.map((candidate) => ({
                  id: String(candidate.instanceId),
                  label: candidate.displayName,
                }))}
                value={selectedProfileId}
              />
            </label>
            <label>
              <span>Model</span>
              <OctantSelectField
                aria-label="Image model"
                onValueChange={setModelId}
                options={models.map((id) => {
                  const sourceLabel = profile?.sourceLabels?.find(
                    (source) => String(source.modelId) === String(id),
                  )?.label;
                  return {
                    id: String(id),
                    label:
                      sourceLabel === undefined ? String(id) : `${sourceLabel} · ${String(id)}`,
                  };
                })}
                value={selectedModelId}
              />
            </label>
            {options?.kind === "openai-image-http" ? (
              <>
                <label>
                  <span>Quality</span>
                  <OctantSelectField
                    aria-label="Quality"
                    onValueChange={setQuality}
                    options={[
                      { id: OPTION_DEFAULT, label: "Profile default" },
                      ...options.qualities.map((value) => ({ id: value, label: value })),
                    ]}
                    value={quality}
                  />
                </label>
                <label>
                  <span>Size</span>
                  <OctantSelectField
                    aria-label="Size"
                    onValueChange={setSize}
                    options={[
                      { id: OPTION_DEFAULT, label: "Profile default" },
                      ...options.sizes.map((value) => ({ id: value, label: value })),
                    ]}
                    value={size}
                  />
                </label>
              </>
            ) : null}
            {options?.kind === "gemini-native-image-http" ? (
              <>
                <label>
                  <span>Aspect ratio</span>
                  <OctantSelectField
                    aria-label="Aspect ratio"
                    onValueChange={setAspectRatio}
                    options={[
                      { id: OPTION_DEFAULT, label: "Profile default" },
                      ...options.aspectRatios.map((value) => ({ id: value, label: value })),
                    ]}
                    value={aspectRatio}
                  />
                </label>
                <label>
                  <span>Resolution</span>
                  <OctantSelectField
                    aria-label="Resolution"
                    onValueChange={setResolution}
                    options={[
                      { id: OPTION_DEFAULT, label: "Profile default" },
                      ...options.resolutions.map((value) => ({ id: value, label: value })),
                    ]}
                    value={resolution}
                  />
                </label>
              </>
            ) : null}
            <label>
              <span>Variants</span>
              <OctantSelectField
                aria-label="Variant count"
                onValueChange={setVariantCount}
                options={Array.from({ length: options?.maxVariants ?? 4 }, (_, index) => {
                  const count = String(index + 1);
                  return { id: count, label: count };
                })}
                value={variantCount}
              />
            </label>
          </div>
          {threadAvailable ? null : <p role="status">Start a thread to create an image.</p>}
          {inFlight ? (
            <div aria-hidden="true" className="row" data-testid="image-generation-frames">
              {Array.from({ length: awaited.count }, (_, index) => (
                <span
                  className="skeleton"
                  key={index}
                  style={{ aspectRatio: awaited.shape, flex: "1 1 0", maxWidth: FRAME_WIDTH }}
                />
              ))}
            </div>
          ) : null}
          {job === undefined ? null : (
            <p role="status">
              {job.status === "queued"
                ? "Queued…"
                : job.status === "running"
                  ? "Generating…"
                  : job.status === "completed"
                    ? "Completed."
                    : job.status === "cancelled"
                      ? "Cancelled."
                      : (job.safetyRefusal ?? job.failure?.message ?? "Failed.")}
            </p>
          )}
          {props.errorMessage === undefined ? null : (
            <OctantAlert tone="warning">{props.errorMessage}</OctantAlert>
          )}
        </>
      )}
      <OctantDialogFooter>
        <OctantButton onClick={props.onClose} type="button" variant="outline">
          Close
        </OctantButton>
        {inFlight && props.onCancelJob !== undefined ? (
          <OctantButton onClick={props.onCancelJob} type="button" variant="secondary">
            Cancel
          </OctantButton>
        ) : (
          <OctantButton
            className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
            disabled={!canSubmit}
            focusableWhenDisabled
            type="submit"
          >
            Generate
          </OctantButton>
        )}
      </OctantDialogFooter>
    </form>
  );
  if (props.presentation === "workspace") return props.open ? form : null;
  return (
    <OctantDialog label={title} labelledBy={titleId} onClose={props.onClose} open={props.open}>
      {form}
    </OctantDialog>
  );
}
