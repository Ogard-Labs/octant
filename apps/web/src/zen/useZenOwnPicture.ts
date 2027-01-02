import type { ZenClient } from "@octant/client-runtime/zen-client";
import { ZenClientFailure } from "@octant/client-runtime/zen-client";
import type { ZenBackground, ZenSpace, ZenSpaceId } from "@octant/contracts/zen";
import { useCallback, useEffect, useState } from "react";
import { prefersReducedMotion } from "../lib/reducedMotion";

/** A picture a person gave a space, with the darkness and the fill it was last shown in. */
export type ZenOwnPicture = Extract<ZenBackground, { readonly kind: "image" }>;

/** What a person is told who goes back to a picture whose file is gone. */
export const PICTURE_GONE = "Octant no longer has that picture. Add it again.";

/**
 * Whether the host has lost the file of a picture. It can only be asked for the file
 * itself, and only an answer that there is none counts: any other failure says nothing
 * about the picture.
 */
export async function isPictureGone(
  client: ZenClient,
  assetId: ZenOwnPicture["assetId"],
): Promise<boolean> {
  try {
    await client.readBackground(assetId);
    return false;
  } catch (error) {
    return error instanceof ZenClientFailure && error.status === 404;
  }
}

function pictureOf(space: ZenSpace | null): ZenOwnPicture | undefined {
  const background = space?.appearance.background;
  return background?.kind === "image" ? background : undefined;
}

/**
 * The picture a person gave the space in view: the one it shows, or the last
 * one it was saved with since this window was loaded. A space names only the
 * ground in use, and the host keeps a picture's file until the space is given
 * another, so the window remembers the way back to it.
 */
export function useZenOwnPicture(
  client: ZenClient | undefined,
  /** The space as the person sees it, where a choice stands before it is saved. */
  seen: ZenSpace | null,
  saved: ZenSpace | null,
) {
  const spaceId = seen?.spaceId;
  const shown = pictureOf(seen);
  // One that came in under a later choice is never seen, and has a way back all the same.
  const given = pictureOf(saved);
  const [last, setLast] = useState<ReadonlyMap<ZenSpaceId, ZenOwnPicture>>(() => new Map());
  useEffect(() => {
    if (spaceId === undefined || given === undefined) return;
    setLast((known) => new Map(known).set(spaceId, given));
  }, [given, spaceId]);
  /** For a picture whose file the host no longer has: there is no way back to it. */
  const forget = useCallback((gone: ZenOwnPicture["assetId"]) => {
    setLast((known) => new Map([...known].filter(([, each]) => each.assetId !== gone)));
  }, []);
  const picture = shown ?? (spaceId === undefined ? undefined : last.get(spaceId));

  const assetId = picture?.assetId;
  const stillAssetId = picture?.stillAssetId;
  const [read, setRead] = useState<{
    readonly spaceId: ZenSpaceId;
    readonly assetId: string;
    readonly url?: string;
  }>();
  useEffect(() => {
    if (client === undefined || spaceId === undefined || assetId === undefined) {
      setRead(undefined);
      return;
    }
    let disposed = false;
    const still = stillAssetId !== undefined && prefersReducedMotion();
    void client
      .readBackground(still ? stillAssetId : assetId)
      .then((blob) => {
        if (!disposed) setRead({ spaceId, assetId, url: URL.createObjectURL(blob) });
      })
      .catch(() => {
        if (!disposed) setRead({ spaceId, assetId });
      });
    return () => {
      disposed = true;
    };
  }, [assetId, client, spaceId, stillAssetId]);

  // The one before stays until the next has been read, and then its memory is given back.
  const held = read?.url;
  useEffect(
    () => () => {
      if (held !== undefined) URL.revokeObjectURL(held);
    },
    [held],
  );
  // It stays behind its own space: another one waits for its picture on a plain desk.
  const own = read?.spaceId === spaceId ? read : undefined;

  const status: "ready" | "loading" | "unavailable" =
    assetId === undefined
      ? "ready"
      : own?.assetId !== assetId
        ? "loading"
        : own.url === undefined
          ? "unavailable"
          : "ready";
  return { picture, status, url: own?.url, forget };
}
