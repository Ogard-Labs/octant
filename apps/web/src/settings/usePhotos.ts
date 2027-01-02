import type { SidebarBackgroundId, SidebarBackgroundMetadata } from "@octant/contracts/theme";
import { useCallback, useState } from "react";
import type { BackgroundImageLibrary } from "./PhotoTiles";

/** A person's own photos on the host, as Settings reads, adds and removes them. */
export interface Photos {
  readonly list: ReadonlyArray<SidebarBackgroundMetadata>;
  /** The host could not say which photos it has. */
  readonly unlisted: boolean;
  /** A photo is being added or removed. There is one at a time. */
  readonly busy: boolean;
  /** What became of the last one, or why the photos are not there. */
  readonly said: string | undefined;
  /** Reads the list, and returns what to call once the photos are out of sight. */
  readonly look: () => (() => void) | undefined;
  /** The photo as the host saved it, or undefined when it was refused. */
  readonly add: (file: File) => Promise<SidebarBackgroundId | undefined>;
  /** Whether the photo is gone. */
  readonly remove: (photoId: SidebarBackgroundId) => Promise<boolean>;
  /** Takes back what became of the last one. */
  readonly hush: () => void;
}

/**
 * For the section and not for the tiles, which are only there while photos are
 * looked at: a photo can be on its way while a person looks at something else.
 */
export function usePhotos(library: BackgroundImageLibrary | undefined): Photos {
  const [list, setList] = useState<ReadonlyArray<SidebarBackgroundMetadata>>([]);
  const [unlisted, setUnlisted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string>();

  const look = useCallback(() => {
    if (library === undefined) return undefined;
    let looking = true;
    library
      .list()
      .then((photos) => {
        if (!looking) return;
        // An upload that finished while this list was in flight is not in it
        // yet; keep what the row already knows rather than let a stale list
        // take a fresh photo away.
        // The newest first, which is where one just added stands: the host has
        // them in no order.
        setList((current) => {
          const listed = new Set(photos.map(({ id }) => id));
          return [...current.filter(({ id }) => !listed.has(id)), ...photos].toSorted(
            (left, right) => right.uploadedAt.localeCompare(left.uploadedAt),
          );
        });
      })
      .catch(() => {
        if (looking) setUnlisted(true);
      });
    return () => {
      looking = false;
      setList([]);
      setUnlisted(false);
      setSaid(undefined);
    };
  }, [library]);

  /** What `work` came to, or undefined when it was refused. Either way it is said. */
  const answer = async <Done>(work: () => Promise<Done>, done: string, refused: string) => {
    setBusy(true);
    setSaid(undefined);
    try {
      const result = await work();
      setSaid(done);
      return result;
    } catch (error) {
      setSaid(error instanceof Error ? error.message : refused);
      return undefined;
    } finally {
      setBusy(false);
    }
  };

  const add = async (file: File) => {
    if (library === undefined) return undefined;
    return answer(
      async () => {
        const added = await library.upload(file);
        setList((current) => [added, ...current.filter(({ id }) => id !== added.id)]);
        return added.id;
      },
      "Photo added.",
      "The photo could not be uploaded.",
    );
  };

  const remove = async (photoId: SidebarBackgroundId) => {
    const take = library?.remove;
    if (take === undefined) return false;
    const gone = await answer(
      async () => {
        await take(String(photoId));
        setList((current) => current.filter(({ id }) => id !== photoId));
        return true;
      },
      "Photo removed.",
      "The photo could not be removed.",
    );
    return gone === true;
  };

  const hush = useCallback(() => setSaid(undefined), []);

  return {
    list,
    unlisted,
    busy,
    said: said ?? (unlisted ? "Octant could not list the photos on this computer." : undefined),
    look,
    add,
    remove,
    hush,
  };
}
