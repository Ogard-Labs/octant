import type {
  GeminiImageAspectRatio,
  ImageArtifactRef,
  ImageGenerationProfileView,
  ImageJob,
  OpenAiImageQuality,
  OpenAiImageSize,
} from "@octant/contracts";
import { honoredImageGenerationOptions, imageGenerationConfigurationKind } from "@octant/domain";
import { type FormEvent, useId, useMemo, useState } from "react";
import "../styles/image-generator.css";
import { ArtifactField } from "../canvas/ArtifactParts";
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
  /**
   * A dialog, the same form as a tab of its own, or the head of the Image
   * generator's page, where what is made is listed under it by the page.
   */
  readonly presentation?: "dialog" | "workspace" | "page";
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

/** One thing the person chooses about how the picture is made. */
interface GenerationChoice {
  readonly label: string;
  /** What a screen reader calls it, where the label alone is short of saying it. */
  readonly name: string;
  readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly value: string;
  readonly onChange: (value: string) => void;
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
  const promptId = useId();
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

  const onPage = props.presentation === "page";
  const profileDefault = { id: OPTION_DEFAULT, label: "Profile default" };
  const asOptions = (values: ReadonlyArray<string>) => [
    profileDefault,
    ...values.map((value) => ({ id: value, label: value })),
  ];
  // What makes the picture, after what the picture is of.
  const choices: ReadonlyArray<GenerationChoice> = [
    {
      label: "Profile",
      name: "Image profile",
      onChange: selectProfile,
      options: profiles.map((candidate) => ({
        id: String(candidate.instanceId),
        label: candidate.displayName,
      })),
      value: selectedProfileId,
    },
    {
      label: "Model",
      name: "Image model",
      onChange: setModelId,
      options: models.map((id) => {
        const sourceLabel = profile?.sourceLabels?.find(
          (source) => String(source.modelId) === String(id),
        )?.label;
        return {
          id: String(id),
          label: sourceLabel === undefined ? String(id) : `${sourceLabel} · ${String(id)}`,
        };
      }),
      value: selectedModelId,
    },
    ...(options?.kind === "openai-image-http"
      ? [
          {
            label: "Quality",
            name: "Quality",
            onChange: setQuality,
            options: asOptions(options.qualities),
            value: quality,
          },
          {
            label: "Size",
            name: "Size",
            onChange: setSize,
            options: asOptions(options.sizes),
            value: size,
          },
        ]
      : []),
    ...(options?.kind === "gemini-native-image-http"
      ? [
          {
            label: "Aspect ratio",
            name: "Aspect ratio",
            onChange: setAspectRatio,
            options: asOptions(options.aspectRatios),
            value: aspectRatio,
          },
          {
            label: "Resolution",
            name: "Resolution",
            onChange: setResolution,
            options: asOptions(options.resolutions),
            value: resolution,
          },
        ]
      : []),
    {
      label: "Variants",
      name: "Variant count",
      onChange: setVariantCount,
      options: Array.from({ length: options?.maxVariants ?? 4 }, (_, index) => {
        const count = String(index + 1);
        return { id: count, label: count };
      }),
      value: variantCount,
    },
  ];
  const promptField = (
    <OctantTextarea
      aria-label="Image prompt"
      id={promptId}
      onChange={(event) => setPrompt(event.currentTarget.value)}
      placeholder="Describe the image…"
      rows={onPage ? 3 : 5}
      value={prompt}
    />
  );
  const answer =
    inFlight && props.onCancelJob !== undefined ? (
      <OctantButton onClick={props.onCancelJob} type="button" variant="secondary">
        Cancel
      </OctantButton>
    ) : (
      <OctantButton
        className="aria-disabled:pointer-events-none"
        disabled={!canSubmit}
        focusableWhenDisabled
        type="submit"
      >
        Generate
      </OctantButton>
    );
  const refusal =
    props.errorMessage === undefined ? null : (
      <OctantAlert tone="warning">{props.errorMessage}</OctantAlert>
    );
  const onSubmitForm = (event: FormEvent) => {
    event.preventDefault();
    void submit();
  };

  if (onPage) {
    return (
      <form aria-label={title} className="image-maker" noValidate onSubmit={onSubmitForm}>
        {promptField}
        <div className="image-maker__foot">
          {choices.map((choice) => (
            <label className="image-maker__choice" key={choice.name}>
              <span>{choice.label}</span>
              <OctantSelectField
                aria-label={choice.name}
                onValueChange={choice.onChange}
                options={choice.options}
                value={choice.value}
              />
            </label>
          ))}
          <div className="image-maker__answer">{answer}</div>
        </div>
        {refusal}
      </form>
    );
  }

  const form = (
    <form className="stack" noValidate onSubmit={onSubmitForm}>
      <OctantDialogHeader title={title} titleId={titleId} />
      <div className="artifact-panel">
        {profiles.length === 0 ? (
          <p className="artifact-panel__note" role="status">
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
            <div className="artifact-fields">
              <ArtifactField htmlFor={promptId} label="Prompt">
                {promptField}
              </ArtifactField>
              {choices.map((choice) => (
                <ArtifactField
                  htmlFor={`${promptId}-${choice.name}`}
                  key={choice.name}
                  label={choice.label}
                >
                  <OctantSelectField
                    id={`${promptId}-${choice.name}`}
                    aria-label={choice.name}
                    onValueChange={choice.onChange}
                    options={choice.options}
                    value={choice.value}
                  />
                </ArtifactField>
              ))}
            </div>
            {threadAvailable ? null : (
              <p className="artifact-panel__status" role="status">
                Start a thread to create an image.
              </p>
            )}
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
              <p className="artifact-panel__status" role="status">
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
            {refusal}
          </>
        )}
      </div>
      <OctantDialogFooter>
        <OctantButton onClick={props.onClose} type="button" variant="secondary">
          Close
        </OctantButton>
        {answer}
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
