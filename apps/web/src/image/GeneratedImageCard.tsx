import type { ImageArtifactRecord, ImageGenerationProfileView, ImageJob } from "@octant/contracts";
import type { ThreadImageResults } from "@octant/client-runtime/image-generation-client";
import { useEffect, useState } from "react";
import "../styles/image-generator.css";
import { selectPreviewViewer } from "../preview/previewViewers";
import { OctantButton } from "../ui/base/OctantButton";

export interface GeneratedImageCardProps {
  readonly job: ImageJob;
  readonly artifact: ImageArtifactRecord;
  readonly profiles: ReadonlyArray<ImageGenerationProfileView>;
  readonly client: ThreadImageResults;
  readonly onAttach?: (file: File) => void;
  readonly onRevise?: (job: ImageJob, artifact: ImageArtifactRecord) => void;
  readonly onSaveToProject?: (job: ImageJob, artifact: ImageArtifactRecord) => void;
  readonly canSaveToProject?: boolean;
}

export function GeneratedImageCard(props: GeneratedImageCardProps) {
  const [preview, setPreview] = useState<string | undefined>(undefined);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const profile = props.profiles.find(
    (candidate) => String(candidate.instanceId) === String(props.job.profileInstanceId),
  );
  // A provider can hold several custom sources, so the profile's own name
  // would blur them; the job names the model it ran, which picks its source.
  const sourceLabel = profile?.sourceLabels?.find(
    (source) => String(source.modelId) === String(props.job.modelId),
  )?.label;
  const attribution =
    profile === undefined
      ? String(props.job.modelId)
      : `${sourceLabel ?? profile.displayName} · ${String(props.job.modelId)}`;

  useEffect(() => {
    const reading = new AbortController();
    void props.client
      .artifact(props.job.id, props.artifact.attachmentId)
      .then(async (blob) => {
        const dataUrl = await blobToDataUrl(blob, reading.signal);
        if (!reading.signal.aborted) setPreview(dataUrl);
      })
      .catch(() => {
        if (!reading.signal.aborted) setMessage("Image is unavailable.");
      });
    return () => reading.abort();
  }, [props.artifact.attachmentId, props.client, props.job.id]);

  const viewer = selectPreviewViewer("image");
  const chunks =
    preview === undefined ? [] : [{ payload: { kind: "image" as const, dataUrl: preview } }];

  async function download() {
    const blob = await props.client.artifact(props.job.id, props.artifact.attachmentId);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `generated-${String(props.artifact.attachmentId).slice(0, 8)}.png`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function attach() {
    if (props.onAttach === undefined) return;
    const blob = await props.client.artifact(props.job.id, props.artifact.attachmentId);
    const file = new File([blob], `generated.png`, { type: props.artifact.mime });
    props.onAttach(file);
  }

  return (
    <figure className="generated-image" data-testid="generated-image-card">
      <div className="generated-image__picture">
        {viewer === undefined
          ? null
          : viewer.render({
              chunks: chunks as never,
              ...(message === undefined ? {} : { message }),
            })}
      </div>
      <figcaption className="generated-image__line">
        <span className="generated-image__made" data-testid="generated-image-attribution">
          {attribution}
        </span>
        <span className="generated-image__actions">
          {props.onAttach === undefined ? null : (
            <OctantButton onClick={() => void attach()} size="sm" type="button" variant="ghost">
              Attach
            </OctantButton>
          )}
          {props.onRevise === undefined ? null : (
            <OctantButton
              onClick={() => props.onRevise?.(props.job, props.artifact)}
              size="sm"
              type="button"
              variant="ghost"
            >
              Revise
            </OctantButton>
          )}
          <OctantButton onClick={() => void download()} size="sm" type="button" variant="ghost">
            Download
          </OctantButton>
          {props.canSaveToProject === true ? (
            <OctantButton
              onClick={() => props.onSaveToProject?.(props.job, props.artifact)}
              size="sm"
              type="button"
              variant="ghost"
            >
              Save to Project
            </OctantButton>
          ) : null}
        </span>
      </figcaption>
    </figure>
  );
}

// A card that unmounts stops its read instead of leaving it to finish
// unobserved. A read that outlives its test file's jsdom environment fails
// there with an uncaught "Expected an Uint8Array" and fails the whole run.
function blobToDataUrl(blob: Blob, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const unavailable = () => reject(new Error("Image preview is unavailable."));
    if (signal.aborted) {
      unavailable();
      return;
    }
    const reader = new FileReader();
    signal.addEventListener(
      "abort",
      () => {
        reader.abort();
        unavailable();
      },
      { once: true },
    );
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else unavailable();
    };
    reader.onerror = unavailable;
    reader.readAsDataURL(blob);
  });
}
