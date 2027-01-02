import type { SidebarBackgroundId, SidebarBackgroundMetadata } from "@octant/contracts/theme";
import { useEffect, useState } from "react";
import { AddPictureTile, GroundTile, PictureTile } from "../theme/GroundPicker";
import {
  ADDED_PHOTO_TYPES,
  PHOTOGRAPHS,
  photoName,
  type BuiltinPicture,
} from "../theme/groundChoices";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantRadioGroup } from "../ui/base/OctantRadioGroup";
import { Image as ImageIcon, X } from "../ui/icons";

/** The host's shared background image library, read through the window's authority. */
export interface BackgroundImageLibrary {
  readonly list: () => Promise<ReadonlyArray<SidebarBackgroundMetadata>>;
  readonly upload: (file: File) => Promise<SidebarBackgroundMetadata>;
  readonly fetch: (backgroundId: string) => Promise<Blob>;
  /** Absent when the host cannot delete a photo; the gallery then offers no Remove. */
  readonly remove?: (backgroundId: string) => Promise<void>;
}

const LIMITS = "Your own: PNG, JPEG or WebP, up to 8 MB and 4096×4096.";

/**
 * Photos to choose from: a tile that adds one, the person's own from this
 * computer, and the ones that come with Octant. An added photo is shown at once.
 */
export function PhotoTiles(props: {
  readonly library: BackgroundImageLibrary | undefined;
  /** The tile in use, by the picture's id or the photo's. */
  readonly chosen: string;
  readonly onPicture: (presetId: BuiltinPicture["id"]) => void;
  readonly onPhoto: (photoId: SidebarBackgroundId) => void;
}) {
  const { chosen, library } = props;
  const [photos, setPhotos] = useState<ReadonlyArray<SidebarBackgroundMetadata>>([]);
  const [status, setStatus] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [confirmingRemoval, setConfirmingRemoval] = useState<string>();
  const [removals, setRemovals] = useState(0);

  useEffect(() => {
    if (library === undefined) return;
    let cancelled = false;
    library
      .list()
      .then((list) => {
        if (cancelled) return;
        // An upload that finished while this list was in flight is not in it
        // yet; keep what the row already knows rather than let a stale list
        // take a fresh photo away.
        setPhotos((current) => {
          const listed = new Set(list.map((photo) => String(photo.id)));
          return [...current.filter((photo) => !listed.has(String(photo.id))), ...list];
        });
      })
      .catch(() => {
        if (!cancelled) setStatus("Octant could not list the photos on this computer.");
      });
    return () => {
      cancelled = true;
    };
  }, [library]);

  /** One thing at a time, with what it says when it is done or why it was refused. */
  const answer = async (work: () => Promise<string>, refused: string) => {
    setBusy(true);
    setStatus(undefined);
    try {
      setStatus(await work());
    } catch (error) {
      setStatus(error instanceof Error ? error.message : refused);
    } finally {
      setBusy(false);
    }
  };

  const add = (file: File) => {
    if (library === undefined) return;
    void answer(async () => {
      const added = await library.upload(file);
      setPhotos((current) => [added, ...current.filter((photo) => photo.id !== added.id)]);
      props.onPhoto(added.id);
      return "Photo added.";
    }, "The photo could not be uploaded.");
  };

  const remove = (photo: SidebarBackgroundMetadata) => {
    setConfirmingRemoval(undefined);
    const take = library?.remove;
    if (take === undefined) return;
    void answer(async () => {
      await take(String(photo.id));
      setPhotos((current) => current.filter((candidate) => candidate.id !== photo.id));
      // The group counts its tab stop by position and does not look again when an
      // earlier tile goes, so it is made anew and starts from the checked one.
      setRemovals((current) => current + 1);
      return "Photo removed.";
    }, "The photo could not be removed.");
  };

  return (
    <>
      <div className="ground-tiles">
        <AddPictureTile
          accept={ADDED_PHOTO_TYPES}
          disabled={busy || library === undefined}
          inputLabel="Choose a photo to upload"
          onPick={add}
        />
        <OctantRadioGroup
          aria-label="Photo"
          className="ground-tiles__choices"
          key={removals}
          onValueChange={(next) => {
            setStatus(undefined);
            const picture = PHOTOGRAPHS.find(({ id }) => id === next);
            if (picture !== undefined) props.onPicture(picture.id);
            const photo = photos.find(({ id }) => String(id) === next);
            if (photo !== undefined) props.onPhoto(photo.id);
          }}
          value={chosen}
        >
          {photos.map((photo) => (
            <OwnPhotoTile
              busy={busy}
              confirming={confirmingRemoval === String(photo.id)}
              key={String(photo.id)}
              library={library}
              onAskRemove={() => setConfirmingRemoval(String(photo.id))}
              onKeep={() => setConfirmingRemoval(undefined)}
              onRemove={() => remove(photo)}
              photo={photo}
              // The host refuses to delete the photo in use.
              removable={library?.remove !== undefined && chosen !== String(photo.id)}
            />
          ))}
          {PHOTOGRAPHS.map((picture) => (
            <PictureTile key={picture.id} picture={picture} />
          ))}
        </OctantRadioGroup>
      </div>
      <p className="ground-picker__note" {...(status === undefined ? {} : { "data-tone": "said" })}>
        <span role="status">{status ?? ""}</span>
        {status === undefined ? LIMITS : null}
      </p>
    </>
  );
}

/**
 * One of the person's photos: a tile that uses it, and a small Remove that shows
 * while the tile is pointed at or has the focus. Asking to remove swaps that for
 * Remove and Keep over the same tile, so nothing around it moves.
 */
function OwnPhotoTile(props: {
  readonly busy: boolean;
  readonly confirming: boolean;
  readonly library: BackgroundImageLibrary | undefined;
  readonly onAskRemove: () => void;
  readonly onKeep: () => void;
  readonly onRemove: () => void;
  readonly photo: SidebarBackgroundMetadata;
  readonly removable: boolean;
}) {
  const { photo } = props;
  const url = usePhotoUrl(props.library, String(photo.id));
  return (
    <div className="ground-photo" title={photo.displayName}>
      <GroundTile label={photoName(photo.displayName)} value={String(photo.id)}>
        {url === null ? <ImageIcon size={16} /> : null}
        {typeof url === "string" ? <img alt="" className="ground-tile__picture" src={url} /> : null}
      </GroundTile>
      {props.removable && !props.confirming ? (
        <OctantIconButton
          className="ground-photo__remove"
          disabled={props.busy}
          label={`Remove ${photo.displayName}`}
          onClick={props.onAskRemove}
          type="button"
        >
          <span aria-hidden="true" className="ground-photo__remove-mark">
            <X size={12} />
          </span>
        </OctantIconButton>
      ) : null}
      {props.confirming ? (
        <div
          aria-label={`Remove ${photo.displayName}?`}
          className="ground-photo__confirm"
          role="group"
        >
          <OctantButton onClick={props.onRemove} size="xs" type="button" variant="destructive">
            Remove
          </OctantButton>
          <OctantButton onClick={props.onKeep} size="xs" type="button" variant="secondary">
            Keep
          </OctantButton>
        </div>
      ) : null}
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
