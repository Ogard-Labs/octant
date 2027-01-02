import type { ZenClient } from "@octant/client-runtime/zen-client";
import type { ZenBackground, ZenSpace, ZenSpaceId } from "@octant/contracts/zen";
import { useEffect, useState } from "react";
import { prefersReducedMotion } from "../lib/reducedMotion";

/** A picture a person gave a space, with the darkness and the fill it was last shown in. */
export type ZenOwnPicture = Extract<ZenBackground, { readonly kind: "image" }>;

/**
 * The picture a person gave the space in view: the one it shows, or the last
 * one it showed since this window was loaded. A space names only the ground in
 * use, and the host keeps a picture's file until the space is given another, so
 * the window remembers the way back to it.
 */
export function useZenOwnPicture(client: ZenClient | undefined, space: ZenSpace | null) {
  const background = space?.appearance.background;
  const spaceId = space?.spaceId;
  const shown = background?.kind === "image" ? background : undefined;
  const [last, setLast] = useState<ReadonlyMap<ZenSpaceId, ZenOwnPicture>>(() => new Map());
  useEffect(() => {
    if (spaceId === undefined || shown === undefined) return;
    setLast((known) => new Map(known).set(spaceId, shown));
  }, [shown, spaceId]);
  const picture = shown ?? (spaceId === undefined ? undefined : last.get(spaceId));

  const assetId = picture?.assetId;
  const stillAssetId = picture?.stillAssetId;
  const [read, setRead] = useState<{ readonly assetId: string; readonly url?: string }>();
  useEffect(() => {
    if (client === undefined || assetId === undefined) {
      setRead(undefined);
      return;
    }
    let disposed = false;
    const still = stillAssetId !== undefined && prefersReducedMotion();
    void client
      .readBackground(still ? stillAssetId : assetId)
      .then((blob) => {
        if (!disposed) setRead({ assetId, url: URL.createObjectURL(blob) });
      })
      .catch(() => {
        if (!disposed) setRead({ assetId });
      });
    return () => {
      disposed = true;
    };
  }, [assetId, client, stillAssetId]);

  // The one before stays until the next has been read, and then its memory is given back.
  const url = read?.url;
  useEffect(
    () => () => {
      if (url !== undefined) URL.revokeObjectURL(url);
    },
    [url],
  );

  const status: "ready" | "loading" | "unavailable" =
    assetId === undefined
      ? "ready"
      : read?.assetId !== assetId
        ? "loading"
        : url === undefined
          ? "unavailable"
          : "ready";
  return { picture, status, url };
}
