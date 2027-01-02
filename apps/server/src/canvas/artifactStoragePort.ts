import type { ArtifactDestination } from "@octant/contracts/artifact-rules";

/** Only explicitly granted write destinations. Listing never performs a network request. */
export interface ArtifactStoragePort {
  readonly ready?: () => Promise<void>;
  readonly listArtifactDestinations: () => ReadonlyArray<ArtifactDestination>;
  readonly resolveArtifactRoot: (
    id: string,
    generation: number,
  ) => Promise<{ readonly path: string; readonly identity: string } | undefined>;
  readonly artifactAudience?: (id: string, generation: number) => Promise<string | undefined>;
  readonly createArtifact?: (
    id: string,
    generation: number,
    name: string,
    bytes: Uint8Array,
    authorized: () => boolean,
    expectedAudience: string,
  ) => Promise<{ readonly ref: string; readonly revision: string }>;
}
