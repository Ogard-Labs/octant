import { ArtifactField } from "./ArtifactParts";
import "../styles/canvas-forms.css";
import type {
  ImageArtifactId,
  ImageGenerationScopeId,
  ImageJob,
  ImageJobThreadKind,
} from "@octant/contracts";
import type { ThreadImageResults } from "@octant/client-runtime/image-generation-client";
import { useEffect, useId, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import { CanvasPictureThumb } from "./CanvasPictureThumb";

export const CANVAS_IMAGE_PICKER_TITLE_ID = "canvas-image-picker-title";
export const CANVAS_IMAGE_PICKER_DESCRIPTION_ID = "canvas-image-picker-description";

/** The words a picture is read as: what a reader who cannot see it is told. */
const MAX_ALT_LENGTH = 300;

/** A picture the thread made, as the picker offers it. */
interface PickablePicture {
  readonly job: ImageJob;
  readonly attachmentId: ImageArtifactId;
}

type Listing =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly pictures: ReadonlyArray<PickablePicture> }
  | { readonly kind: "failed" };

export interface CanvasImagePickerProps {
  readonly results: ThreadImageResults;
  readonly threadKind: ImageJobThreadKind;
  readonly scopeId: ImageGenerationScopeId;
  readonly onPick: (pick: { readonly attachmentId: ImageArtifactId; readonly alt: string }) => void;
  readonly onClose: () => void;
}

/**
 * Picks a picture the Canvas's own thread generated, for an image block after
 * the text. The block names the picture by its id, so the host resolves it
 * under the Canvas's authority wherever it is drawn, exactly as a picture the
 * agent placed. The person writes what it shows: a block without words for a
 * reader who cannot see it is not added.
 */
export function CanvasImagePicker(props: CanvasImagePickerProps) {
  const fieldId = useId();
  const [listing, setListing] = useState<Listing>({ kind: "loading" });
  const [picked, setPicked] = useState<ImageArtifactId | undefined>(undefined);
  const [alt, setAlt] = useState("");
  const { results, threadKind, scopeId } = props;

  useEffect(() => {
    let cancelled = false;
    void results
      .list({ threadKind, scopeId })
      .then((outcome) => {
        if (cancelled) return;
        const pictures = outcome.jobs
          .filter((job) => job.status === "completed")
          .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
          .flatMap((job) =>
            job.artifacts.map((artifact) => ({ job, attachmentId: artifact.attachmentId })),
          );
        setListing({ kind: "ready", pictures });
      })
      .catch(() => {
        if (!cancelled) setListing({ kind: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [results, threadKind, scopeId]);

  const readPicture = (picture: PickablePicture) =>
    results.artifact(picture.job.id, picture.attachmentId);
  const words = alt.trim();
  const ready = picked !== undefined && words.length > 0;
  return (
    <form
      aria-label="Insert a picture"
      className="artifact-panel"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (picked === undefined || words.length === 0) return;
        props.onPick({ attachmentId: picked, alt: words });
        props.onClose();
      }}
    >
      <OctantDialogHeader
        description="Pictures this artifact's thread generated. The picture goes after the text as its own block."
        descriptionId={CANVAS_IMAGE_PICKER_DESCRIPTION_ID}
        title="Insert a picture"
        titleId={CANVAS_IMAGE_PICKER_TITLE_ID}
      />
      {listing.kind === "loading" ? (
        <OctantEmpty state="loading" title="Loading pictures" />
      ) : listing.kind === "failed" ? (
        <OctantEmpty layout="line" title="The thread's pictures could not be read" />
      ) : listing.pictures.length === 0 ? (
        <OctantEmpty
          detail="Ask the thread's agent for one, then insert it here."
          layout="line"
          title="This thread has no pictures yet"
        />
      ) : (
        <OctantRadioGroup
          aria-label="Pictures"
          className="canvas-image-picker__grid"
          onValueChange={(next) => {
            const chosen = listing.pictures.find(
              (picture) => String(picture.attachmentId) === next,
            );
            if (chosen !== undefined) setPicked(chosen.attachmentId);
          }}
          value={picked === undefined ? "" : String(picked)}
        >
          {listing.pictures.map((picture, index) => (
            <OctantRadioGroupItem
              aria-label={`Picture ${String(index + 1)}`}
              className="canvas-image-picker__option"
              key={String(picture.attachmentId)}
              value={String(picture.attachmentId)}
              variant="bare"
            >
              <CanvasPictureThumb read={readPicture} source={picture} />
            </OctantRadioGroupItem>
          ))}
        </OctantRadioGroup>
      )}
      <div className="artifact-fields">
        <ArtifactField htmlFor={`${fieldId}-alt`} label="What it shows">
          <OctantInput
            id={`${fieldId}-alt`}
            maxLength={MAX_ALT_LENGTH}
            onChange={(event) => setAlt(event.target.value)}
            placeholder="Read aloud to someone who cannot see it"
            value={alt}
          />
        </ArtifactField>
      </div>
      <OctantDialogFooter
        {...(ready
          ? {}
          : {
              reason: picked === undefined ? "Choose a picture." : "Say what the picture shows.",
              reasonId: `${fieldId}-reason`,
            })}
      >
        <OctantButton onClick={props.onClose} type="button" variant="secondary">
          Cancel
        </OctantButton>
        <OctantButton
          {...(ready ? {} : { "aria-describedby": `${fieldId}-reason` })}
          disabled={!ready}
          type="submit"
        >
          Insert
        </OctantButton>
      </OctantDialogFooter>
    </form>
  );
}
