import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { ImageGenerationClient } from "@octant/client-runtime/image-generation-client";
import { IMAGE_LIBRARY_SCOPE_ID, type ImageGenerationProfileView } from "@octant/contracts";
import { Plus } from "../ui/icons";
import { Surface, SurfaceHeader } from "../surface/SurfaceHeader";
import { GeneratedImageList } from "./GeneratedImageList";
import { ImageGenerationAction } from "./ImageGenerationAction";

export interface ImageLibraryViewProps {
  readonly client: ImageGenerationClient;
  readonly profiles: ReadonlyArray<ImageGenerationProfileView>;
  readonly onOpenSettings?: () => void;
  readonly onClose?: () => void;
}

/**
 * Image generation as its own surface, reached from Artifacts rather
 * than from a thread's composer. Jobs run in the host-wide library scope and
 * their artifacts stay in the host's attachment store, so a generated image
 * is kept locally whether or not it is ever attached to a thread.
 */
export function ImageLibraryView(props: ImageLibraryViewProps) {
  return (
    <Surface
      ariaLabel="Image generator"
      className="image-library"
      measure="wide"
      header={
        <SurfaceHeader
          {...(props.profiles.length === 0
            ? {}
            : {
                actions: (
                  <ImageGenerationAction
                    client={props.client}
                    {...(props.onOpenSettings === undefined
                      ? {}
                      : { onOpenSettings: props.onOpenSettings })}
                    profiles={props.profiles}
                    scopeId={IMAGE_LIBRARY_SCOPE_ID}
                    threadKind="image-library"
                  />
                ),
              })}
          title="Image generator"
          {...(props.onClose === undefined ? {} : { onBack: props.onClose })}
        />
      }
    >
      {props.profiles.length === 0 ? (
        // The shared state card, so its action is the 32px outline every
        // empty state's action and every Retry wears; the quiet line's button
        // was the control's own smaller size.
        <OctantEmpty
          {...(props.onOpenSettings === undefined
            ? {}
            : {
                action: {
                  label: "Add an image profile",
                  onClick: props.onOpenSettings,
                  glyph: Plus,
                },
              })}
          // The button opens the place itself, so the sentence names the
          // Settings page only where there is no button.
          message={
            props.onOpenSettings === undefined
              ? "Add an image model in Settings › Voice & images to make images from a prompt."
              : "Add an image model to make images from a prompt."
          }
          role="status"
          state="neutral"
          title="No image profile yet"
        />
      ) : (
        <GeneratedImageList
          client={props.client}
          profiles={props.profiles}
          scopeId={IMAGE_LIBRARY_SCOPE_ID}
          threadKind="image-library"
        />
      )}
    </Surface>
  );
}
