import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { ImageGenerationClient } from "@octant/client-runtime/image-generation-client";
import { IMAGE_LIBRARY_SCOPE_ID, type ImageGenerationProfileView } from "@octant/contracts";
import { Images } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { Surface, SurfaceHeader } from "../surface/SurfaceHeader";
import { GeneratedImageList } from "./GeneratedImageList";
import { ImageGenerationAction } from "./ImageGenerationAction";

export interface ImageLibraryViewProps {
  readonly client: ImageGenerationClient;
  readonly profiles: ReadonlyArray<ImageGenerationProfileView>;
  readonly onOpenSettings?: () => void;
  /** Back to Artifacts, which opened the page. */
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
          backLabel="Back to Artifacts"
          {...(props.onClose === undefined ? {} : { onBack: props.onClose })}
        />
      }
    >
      {props.profiles.length === 0 ? (
        // The page's empty line in the page's one box, so its mark and title
        // stand at the height of every other empty page; the line's button is
        // the 32px outline every page's line wears. As the state card it stood
        // at the top of the body under a mark that read as an error.
        <div className="surface-page-empty">
          <OctantEmpty
            {...(props.onOpenSettings === undefined
              ? {}
              : {
                  action: (
                    <OctantButton
                      onClick={props.onOpenSettings}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Add an image profile
                    </OctantButton>
                  ),
                })}
            // The button opens the place itself, so the sentence names the
            // Settings page only where there is no button.
            detail={
              props.onOpenSettings === undefined
                ? "Add an image model in Settings › Voice, images & video to make images from a prompt."
                : "Add an image model to make images from a prompt."
            }
            icon={<Images size={24} />}
            layout="line"
            title="No image profile yet"
          />
        </div>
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
