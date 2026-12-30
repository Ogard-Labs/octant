// This person's own artifacts as sharing them takes them: from Octant's own
// journal, with what artifact sync knows of them beside that. Nothing else of
// sharing touches either. docs/design/connect-shared-artifacts.md, "Editing"
// and "What reaches agents", owns the rules.

import {
  decodeCanvasId,
  type CanvasDefinition,
  type CanvasId,
  type CanvasVersion,
} from "@octant/contracts/canvas";
import {
  replicaVersionsBefore,
  type ReplicaArtifactState,
} from "../../replica/replicaArtifactProjection";
import type { ReplicaArtifactSyncService } from "../../replica/replicaArtifactSyncService";
import { withOriginSources, type SyncedArtifactService } from "../../replica/syncedArtifactService";

/** An artifact of this person's own that is in a thread here. */
export interface SharedOwnArtifact {
  /** Those of its thread, the first one first. */
  readonly versions: ReadonlyArray<CanvasVersion>;
  /** Every version that the one which stands was made from, and itself. */
  readonly contains: ReadonlySet<string>;
  /** Those that sync knows, by their ids, also where they are in no thread here. */
  readonly synced: ReadonlyMap<string, CanvasDefinition>;
  /** Why it neither changes nor leaves now. */
  readonly stays?: "plan" | "thread" | undefined;
}

/** A version that this computer takes in from a share, or puts together itself. */
export interface SharedAppend {
  readonly canvasId: string;
  readonly versionId: string;
  readonly content: CanvasDefinition;
  readonly createdAt: string;
  /** What sync says that it was made from. */
  readonly parents: ReadonlyArray<string>;
}

export interface SharedArtifactLocation {
  readonly threadId: string;
  readonly projectId: string | null;
  readonly mode: string;
}

export interface SharedArtifacts {
  /** The ids of those that are in a thread here. */
  readonly ids: () => Iterable<string>;
  readonly read: (canvasId: string) => SharedOwnArtifact | undefined;
  readonly title: (canvasId: string) => string | undefined;
  /** Thread and Project owning this local artifact on this computer, when present here. */
  readonly location?: (canvasId: string) => SharedArtifactLocation | undefined;
  /** Takes in a version of another of this person's computers, just as sync does. */
  readonly adopt: (canvasId: string, versionId: string) => boolean;
  /** Takes in what somebody else wrote, or what came of that and of what was made here. */
  readonly append: (version: SharedAppend) => boolean;
  /**
   * Notes for good that somebody else has written in it, before what they wrote is in it. An
   * agent that reads it is marked from then on.
   */
  readonly noteOthers: (canvasId: string, share: string) => boolean;
  /**
   * Turns off any previously granted "Allow network" switch on this artifact so
   * a design or prototype changed by somebody else runs closed in and asks again.
   */
  readonly revokeNetwork?: (canvasId: string) => void;
}

export interface SharedArtifactsHost {
  readonly canvasIds: () => Iterable<CanvasId>;
  readonly canvas: (
    canvasId: CanvasId,
  ) =>
    | { readonly currentVersion: CanvasVersion; readonly versions: ReadonlyArray<CanvasVersion> }
    | undefined;
  readonly synced: () => ReplicaArtifactState;
  /** Why the thread of a version takes no other one now. */
  readonly stays: (version: CanvasVersion) => SharedOwnArtifact["stays"];
  readonly takeIn: SyncedArtifactService["takeIn"];
  readonly resolveNext: ReplicaArtifactSyncService["resolveNext"];
  /** Records a version as the next one of an artifact here, and says whether it could. */
  readonly record: (
    version: Omit<SharedAppend, "canvasId" | "parents"> & { readonly after: CanvasVersion },
  ) => boolean;
  readonly noteOthers: (version: CanvasVersion, share: string) => boolean;
  readonly revokeNetwork?: (canvasId: CanvasId) => void;
}

export function sharedArtifactsOf(host: SharedArtifactsHost): SharedArtifacts {
  const versionsOf = (canvasId: CanvasId): ReadonlyArray<CanvasVersion> =>
    (host.canvas(canvasId)?.versions ?? []).toSorted((one, other) => one.sequence - other.sequence);
  return {
    ids: function* () {
      for (const canvasId of host.canvasIds()) yield String(canvasId);
    },
    read: (id) => {
      const canvasId = decodeCanvasId(id);
      const versions = versionsOf(canvasId);
      const head = versions.at(-1);
      if (head === undefined) return undefined;
      const state = host.synced();
      const artifact = state.artifact(canvasId);
      const synced = new Map<string, CanvasDefinition>(
        artifact?.versions.map(({ bundle, versionId }) => [
          String(versionId),
          withOriginSources(artifact, bundle.definition),
        ]),
      );
      const stays = host.stays(head);
      return {
        versions,
        contains: containedIn(state, canvasId, versions),
        synced,
        ...(stays === undefined ? {} : { stays }),
      };
    },
    title: (canvasId) => host.canvas(decodeCanvasId(canvasId))?.currentVersion.definition.title,
    location: (canvasId) => {
      const provenance = host.canvas(decodeCanvasId(canvasId))?.currentVersion.definition
        .provenance;
      if (provenance === undefined) return undefined;
      return {
        threadId: String(provenance.threadId),
        projectId: provenance.projectId === null ? null : String(provenance.projectId),
        mode: provenance.mode,
      };
    },
    adopt: (canvasId, versionId) => host.takeIn(decodeCanvasId(canvasId), versionId),
    append: ({ canvasId: id, parents, ...version }) => {
      const canvasId = decodeCanvasId(id);
      const after = versionsOf(canvasId).at(-1);
      if (after === undefined) return false;
      const release = host.resolveNext(canvasId, parents);
      try {
        return host.record({ ...version, after });
      } finally {
        release();
      }
    },
    noteOthers: (id, share) => {
      const head = versionsOf(decodeCanvasId(id)).at(-1);
      return head !== undefined && host.noteOthers(head, share);
    },
    ...(host.revokeNetwork === undefined
      ? {}
      : { revokeNetwork: (id) => host.revokeNetwork?.(decodeCanvasId(id)) }),
  };
}

/**
 * Those of its thread, and those that sync says that the first and the last
 * one it knows of these were made from: another computer may have made them.
 */
function containedIn(
  state: ReplicaArtifactState,
  canvasId: CanvasId,
  versions: ReadonlyArray<CanvasVersion>,
): ReadonlySet<string> {
  const here = versions.map(({ versionId }) => String(versionId));
  const known = new Set(
    state.artifact(canvasId)?.versions.map(({ versionId }) => String(versionId)),
  );
  for (const { artifact, bundle } of state.outbox) {
    if (String(artifact.canvasId) === String(canvasId)) known.add(String(bundle.octant.versionId));
  }
  const ends = new Set([here[0], here.findLast((versionId) => known.has(versionId))]);
  const before = [...ends].flatMap((versionId) =>
    versionId === undefined ? [] : replicaVersionsBefore(state, canvasId, versionId),
  );
  return new Set([...here, ...before]);
}
