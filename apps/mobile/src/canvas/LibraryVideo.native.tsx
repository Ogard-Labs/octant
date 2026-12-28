import { useMemo } from "react";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { createMobileThreadVideos } from "@octant/client-runtime/video-generation-client";
import type { ArtifactLibraryVideoEntry } from "@octant/contracts/artifact-library";
import { CachedClip } from "../surfaces/ThreadVideoClips";

export function LibraryVideo({
  transport,
  item,
  canExport,
}: {
  readonly canExport: boolean;
  readonly transport: MobileRemoteTransport;
  readonly item: ArtifactLibraryVideoEntry;
}) {
  const client = useMemo(
    () =>
      createMobileThreadVideos({
        hostId: transport.hostId,
        authenticatedFetch: (request) => transport.authenticatedFetch(request),
      }),
    [transport],
  );
  return (
    <CachedClip
      canSave={canExport}
      canShare={canExport}
      key={item.jobId}
      client={client}
      jobId={item.jobId}
      size={item.size}
      aspectRatio={item.aspectRatio}
    />
  );
}
