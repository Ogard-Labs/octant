import type { SidebarBackgroundId, SidebarBackgroundMetadata } from "@octant/contracts/theme";
import { useEffect, useMemo, useRef, useState } from "react";
import { AddPictureTile, GroundTile, PictureTile, useTilesInPlace } from "../theme/GroundPicker";
import {
  ADDED_PHOTO_TYPES,
  PHOTOGRAPHS,
  photoName,
  type BuiltinPicture,
} from "../theme/groundChoices";
import { OctantIconButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantRadioGroup } from "../ui/base/OctantRadioGroup";
import { Image as ImageIcon, X } from "../ui/icons";
import type { Photos } from "./usePhotos";

/** The host's shared background image library, read through the window's authority. */
export interface BackgroundImageLibrary {
  readonly list: () => Promise<ReadonlyArray<SidebarBackgroundMetadata>>;
  readonly upload: (file: File) => Promise<SidebarBackgroundMetadata>;
  readonly fetch: (backgroundId: string) => Promise<Blob>;
  /** Absent when the host cannot delete a photo; the gallery then offers no Remove. */
  readonly remove?: (backgroundId: string) => Promise<void>;
}

/** What a tile needs to know of a person's own photo. */
type OwnPhoto = Pick<SidebarBackgroundMetadata, "id" | "displayName">;

const LIMITS = "Your own: PNG, JPEG or WebP, up to 8 MB and 4096×4096.";

/**
 * Photos to choose from: a tile that adds one, the person's own from this
 * computer, and the ones that come with Octant.
 */
export function PhotoTiles(props: {
  readonly library: BackgroundImageLibrary | undefined;
  readonly photos: Photos;
  /** The tile in use, by the picture's id or the photo's. */
  readonly chosen: string;
  /** The photo the person last had, in use or not. */
  readonly last: SidebarBackgroundId | undefined;
  readonly onAdd: (file: File) => void;
  readonly onPicture: (presetId: BuiltinPicture["id"]) => void;
  readonly onPhoto: (photoId: SidebarBackgroundId) => void;
}) {
  const { chosen, last, library, photos } = props;
  const { list, look, unlisted } = photos;
  useEffect(look, [look]);

  // A host that cannot list its photos must not hide the way back to one.
  const own = useMemo<ReadonlyArray<OwnPhoto>>(
    () =>
      unlisted && last !== undefined && list.every(({ id }) => id !== last)
        ? [...list, { id: last, displayName: "Your photo" }]
        : list,
    [last, list, unlisted],
  );
  const inPlace = useTilesInPlace(own);

  const [asking, setAsking] = useState<OwnPhoto>();
  const tiles = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  const remove = async (photo: OwnPhoto) => {
    // Its own cross goes with it, so the focus goes to the one beside it.
    const crosses = [
      ...(tiles.current?.querySelectorAll<HTMLButtonElement>(".ground-photo__remove") ?? []),
    ];
    const at = crosses.findIndex((cross) => cross === opener.current);
    const beside = crosses[at + 1] ?? crosses[at - 1] ?? addButton.current;
    if (await photos.remove(photo.id)) opener.current = beside;
    setAsking(undefined);
  };

  return (
    <>
      <div className="ground-tiles" ref={tiles}>
        <AddPictureTile
          accept={ADDED_PHOTO_TYPES}
          disabled={photos.busy || library === undefined}
          inputLabel="Choose a photo to upload"
          onPick={props.onAdd}
          ref={addButton}
        />
        <OctantRadioGroup
          aria-label="Photo"
          className="ground-tiles__choices"
          onValueChange={(next) => {
            const picture = PHOTOGRAPHS.find(({ id }) => id === next);
            if (picture !== undefined) props.onPicture(picture.id);
            const photo = own.find(({ id }) => String(id) === next);
            if (photo !== undefined) props.onPhoto(photo.id);
          }}
          value={inPlace ? chosen : ""}
        >
          {own.map((photo) => (
            <OwnPhotoTile
              busy={photos.busy}
              key={String(photo.id)}
              library={library}
              // The host refuses to delete the photo in use.
              onRemove={
                library?.remove === undefined || unlisted || chosen === String(photo.id)
                  ? undefined
                  : (cross) => {
                      opener.current = cross;
                      setAsking(photo);
                    }
              }
              photo={photo}
            />
          ))}
          {PHOTOGRAPHS.map((picture) => (
            <PictureTile key={picture.id} picture={picture} />
          ))}
        </OctantRadioGroup>
      </div>
      {photos.said === undefined ? <p className="ground-picker__note">{LIMITS}</p> : null}
      <OctantDialogPresence>
        {asking === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel="Remove photo"
            destructive
            onCancel={() => setAsking(undefined)}
            onConfirm={() => void remove(asking)}
            pending={photos.busy}
            restoreFocus={opener}
            title={`Remove ${asking.displayName}?`}
          >
            Octant deletes its copy. The file you added stays where it is.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    </>
  );
}

/**
 * One of the person's photos: a tile that uses it, and a small cross that shows
 * while the tile is pointed at or has the focus, and asks before it removes.
 */
function OwnPhotoTile(props: {
  readonly busy: boolean;
  readonly library: BackgroundImageLibrary | undefined;
  /** Called with the cross that was pressed. Undefined when the photo has to stay. */
  readonly onRemove: ((cross: HTMLButtonElement) => void) | undefined;
  readonly photo: OwnPhoto;
}) {
  const { onRemove, photo } = props;
  const url = usePhotoUrl(props.library, String(photo.id));
  return (
    <div className="ground-photo" title={photo.displayName}>
      <GroundTile label={photoName(photo.displayName)} value={String(photo.id)}>
        {url === null ? <ImageIcon size={16} /> : null}
        {typeof url === "string" ? <img alt="" className="ground-tile__picture" src={url} /> : null}
      </GroundTile>
      {onRemove === undefined ? null : (
        <OctantIconButton
          className="ground-photo__remove"
          disabled={props.busy}
          focusableWhenDisabled
          label={`Remove ${photo.displayName}`}
          onClick={(event) => onRemove(event.currentTarget)}
          type="button"
        >
          <span aria-hidden="true" className="ground-photo__remove-mark">
            <X size={12} />
          </span>
        </OctantIconButton>
      )}
    </div>
  );
}

/** Where the photo can be shown from: undefined while it is read, and null once it could not be. */
function usePhotoUrl(
  library: BackgroundImageLibrary | undefined,
  photoId: string,
): string | null | undefined {
  const [url, setUrl] = useState<string | null>();
  useEffect(() => {
    if (library === undefined) {
      setUrl(null);
      return;
    }
    let revoked = false;
    let created: string | null = null;
    library
      .fetch(photoId)
      .then((blob) => {
        if (revoked) return;
        created = URL.createObjectURL(blob);
        setUrl(created);
      })
      .catch(() => {
        if (!revoked) setUrl(null);
      });
    return () => {
      revoked = true;
      if (created !== null) URL.revokeObjectURL(created);
    };
  }, [library, photoId]);
  return url;
}
