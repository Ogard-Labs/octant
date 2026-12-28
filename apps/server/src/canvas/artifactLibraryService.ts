import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  MAX_ARTIFACT_LIBRARY_ENTRIES,
  decodeArtifactLibraryEntry,
  decodeArtifactLibraryListing,
  type ArtifactLibraryImageEntry,
  type ArtifactLibrarySyncedEntry,
  type ArtifactLibraryEntry,
  type ArtifactLibraryListing,
  type ArtifactLibraryQuery,
  type ArtifactLibraryVideoEntry,
} from "@octant/contracts/artifact-library";
import type {
  CanvasId,
  CanvasTagName,
  MediaArtifactTagTarget,
  ProjectId,
  ProjectOrigin,
  UtcTimestamp,
} from "@octant/contracts";
import {
  artifactKindForBlocks,
  artifactLibraryQueryListsCanvas,
  artifactTagRoster,
  foldClaudePublishes,
  selectArtifactLibraryEntries,
  selectClaudeLibraryEntries,
  selectImageLibraryEntries,
  selectSyncedArtifactLibraryEntries,
  selectVideoLibraryEntries,
  type ClaudePublishRecord,
} from "@octant/domain";
import { principalActsAsHostPerson, type ClientPrincipal } from "../clientPrincipal";
import type { CanvasProjection, CanvasProjectionEntry } from "./canvasProjection";
import { renderArtifactThumbnail } from "./artifactRender";

/**
 * One Project as the library needs it: enough to name it and to decide whether
 * this caller may see what was made in it.
 */
export interface ArtifactLibraryProjectRecord {
  readonly id: ProjectId;
  readonly name: string;
  readonly type: ThreadRoute;
  readonly lifecycle: "active" | "archived";
  readonly origin?: ProjectOrigin | undefined;
}

const SCRATCH_PROJECT_LABEL = "No Project";

function isScratchLibraryProject(project: ArtifactLibraryProjectRecord): boolean {
  return project.type !== THREAD_ROUTE.text && project.origin === "scratch";
}

export interface ArtifactLibraryServiceDependencies {
  readonly projection: Pick<CanvasProjection, "snapshot">;
  /** Every Project this host holds, as the Project service knows them. */
  readonly projects: () => ReadonlyArray<ArtifactLibraryProjectRecord>;
  /** The artifacts a share is live for right now. */
  readonly liveShares: () => ReadonlySet<string>;
  /**
   * Artifacts synced from this person's other computers and not bound to a
   * thread here. Optional: a host without artifact sync lists none.
   */
  readonly synced?: () => ReadonlyArray<ArtifactLibrarySyncedEntry>;
  /**
   * Which computer wrote a held Canvas's version shown, and anything sync has
   * left to resolve for it. Optional: a host without artifact sync says none.
   */
  readonly syncFacts?: (
    entry: CanvasLibrarySnapshotEntry,
  ) => Pick<ArtifactLibraryEntry, "writtenOn" | "syncStatus" | "deletedOn">;
  /**
   * The person's own tags on a held Canvas, from the tag aggregate. Optional:
   * a host without the tag service lists none.
   */
  readonly tags?: (canvasId: CanvasId) => ReadonlyArray<CanvasTagName>;
  /**
   * Completed generated images held on this host, with their owning Project
   * when thread-scoped (absent for host-wide Image Studio and Project-less
   * text threads). Never carries raw image bytes.
   */
  readonly images?: () => ReadonlyArray<Omit<ArtifactLibraryImageEntry, "projectName" | "tags">>;
  /**
   * Completed generated videos held on this host, with their owning Project
   * when thread-scoped. Never carries raw clip bytes.
   */
  readonly videos?: () => ReadonlyArray<Omit<ArtifactLibraryVideoEntry, "projectName" | "tags">>;
  /** Host-local filing tags on generated images and videos. */
  readonly mediaTags?: (target: MediaArtifactTagTarget) => ReadonlyArray<CanvasTagName>;
  /**
   * Whether the text thread that owns a Project-less Canvas still holds it.
   * Optional: without it such a Canvas is not listed at all, which keeps a
   * host that cannot judge the thread from listing what it cannot open.
   */
  readonly threadHoldsCanvas?: (entry: CanvasLibrarySnapshotEntry) => boolean;
  /**
   * Every page a folder or checkout thread published to claude.ai, read from each
   * thread's journal. Optional: a host without it lists no Claude pages.
   */
  readonly claudePublishes?: () => ReadonlyArray<Omit<ClaudePublishRecord, "projectName">>;
  /** A Claude account's display name, while the host still holds the account. */
  readonly claudeAccountName?: (account: string) => string | undefined;
  readonly clock: () => UtcTimestamp;
}

type CanvasLibrarySnapshotEntry = CanvasProjectionEntry;

/**
 * The host-wide artifact library.
 *
 * This is the one read in Octant that deliberately crosses per-window Project
 * scoping: a person's artifacts are theirs, and a library that showed only the
 * Project a window happens to be looking at would not be a library. The scope
 * is the *host's*, not the window's, and the server decides it — a renderer
 * never assembles this list from Project reads it made itself.
 *
 * A paired device is clamped rather than admitted to that wider scope. It sees
 * artifacts and nothing about where they live on disk, and it never sees a
 * Project the remote catalog would not let it read.
 */
export class ArtifactLibraryService {
  readonly #dependencies: ArtifactLibraryServiceDependencies;

  constructor(dependencies: ArtifactLibraryServiceDependencies) {
    this.#dependencies = dependencies;
  }

  list(query: ArtifactLibraryQuery, principal: ClientPrincipal): ArtifactLibraryListing {
    const projects = new Map(
      this.#dependencies
        .projects()
        .filter((project) => this.#maySee(project, principal))
        .map((project) => [String(project.id), project]),
    );
    const shared = this.#dependencies.liveShares();

    const snapshot = this.#dependencies.projection.snapshot();
    const all: ArtifactLibraryEntry[] = [];
    for (const entry of snapshot.values()) {
      const definition = entry.currentVersion.definition;
      const tags = this.#dependencies.tags?.(entry.canvasId) ?? [];
      const tagField = tags.length === 0 ? {} : { tags };
      if (definition.provenance.projectId === null) {
        // A Canvas a text thread owns outside every Project belongs to the
        // person's thread, not to a Project a restricted device could be
        // clamped to, so only the host's own person sees it — and only while
        // its thread still holds it, the same rule that authorizes its tab.
        if (!principalActsAsHostPerson(principal)) continue;
        if (this.#dependencies.threadHoldsCanvas?.(entry) !== true) continue;
        all.push({
          canvasId: entry.canvasId as CanvasId,
          mode: definition.provenance.mode,
          kind: artifactKindForBlocks(definition.blocks),
          title: definition.title,
          versionCount: entry.versionCount,
          currentVersionId: entry.currentVersion.versionId,
          currentSequence: entry.currentVersion.sequence,
          updatedAt: entry.updatedAt,
          shared: shared.has(String(entry.canvasId)),
          ...tagField,
          ...this.#dependencies.syncFacts?.(entry),
        });
        continue;
      }
      const project = projects.get(String(definition.provenance.projectId));
      // An artifact whose Project this caller may not see is absent, not
      // greyed out: the library must not disclose that it exists.
      if (project === undefined) continue;
      all.push({
        canvasId: entry.canvasId as CanvasId,
        projectId: definition.provenance.projectId,
        ...(isScratchLibraryProject(project) ? {} : { projectName: project.name }),
        mode: definition.provenance.mode,
        kind: artifactKindForBlocks(definition.blocks),
        title: definition.title,
        versionCount: entry.versionCount,
        currentVersionId: entry.currentVersion.versionId,
        currentSequence: entry.currentVersion.sequence,
        updatedAt: entry.updatedAt,
        shared: shared.has(String(entry.canvasId)),
        ...tagField,
        ...this.#dependencies.syncFacts?.(entry),
      });
    }

    const matched = artifactLibraryQueryListsCanvas(query)
      ? selectArtifactLibraryEntries(all, query)
      : [];
    const page = matched.slice(0, MAX_ARTIFACT_LIBRARY_ENTRIES).map((entry) => {
      const version = snapshot.get(entry.canvasId)?.currentVersion;
      const markup = version === undefined ? "" : renderArtifactThumbnail(version.definition);
      // A preview that could not be drawn is simply absent; the card falls back
      // to naming the artifact's kind rather than showing a broken picture.
      return markup === "" ? entry : { ...entry, preview: { format: "svg" as const, markup } };
    });

    const allImages: ArtifactLibraryImageEntry[] = [];
    for (const image of this.#dependencies.images?.() ?? []) {
      const mediaTags =
        this.#dependencies.mediaTags?.({
          kind: "image",
          attachmentId: image.attachmentId,
        }) ?? [];
      const tagField = mediaTags.length === 0 ? {} : { tags: mediaTags };
      if (image.projectId === undefined) {
        if (!principalActsAsHostPerson(principal)) continue;
        allImages.push({ ...image, ...tagField });
        continue;
      }
      const project = projects.get(String(image.projectId));
      if (project === undefined) continue;
      allImages.push({
        ...image,
        ...(isScratchLibraryProject(project) ? {} : { projectName: project.name }),
        ...tagField,
      });
    }

    const allVideos: ArtifactLibraryVideoEntry[] = [];
    for (const video of this.#dependencies.videos?.() ?? []) {
      const mediaTags =
        this.#dependencies.mediaTags?.({
          kind: "video",
          jobId: video.jobId,
        }) ?? [];
      const tagField = mediaTags.length === 0 ? {} : { tags: mediaTags };
      if (video.projectId === undefined) {
        if (!principalActsAsHostPerson(principal)) continue;
        allVideos.push({ ...video, ...tagField });
        continue;
      }
      const project = projects.get(String(video.projectId));
      if (project === undefined) continue;
      allVideos.push({
        ...video,
        ...(isScratchLibraryProject(project) ? {} : { projectName: project.name }),
        ...tagField,
      });
    }

    const matchedImages = selectImageLibraryEntries(allImages, query);
    const images = matchedImages.slice(0, MAX_ARTIFACT_LIBRARY_ENTRIES);
    const matchedVideos = selectVideoLibraryEntries(allVideos, query);
    const videos = matchedVideos.slice(0, MAX_ARTIFACT_LIBRARY_ENTRIES);

    const counts = new Map<string, number>();
    for (const entry of all) {
      // Only a Project's artifacts count toward that Project: a thread-owned
      // entry names no Project, so it counts toward none.
      if (entry.projectId === undefined) continue;
      counts.set(String(entry.projectId), (counts.get(String(entry.projectId)) ?? 0) + 1);
    }
    const roster = artifactTagRoster(all, allImages, allVideos);

    // Synced artifacts belong to no Project here, so only the host's own
    // person (at a local window or on a device they paired) sees them.
    const synced =
      principalActsAsHostPerson(principal) && artifactLibraryQueryListsCanvas(query)
        ? selectSyncedArtifactLibraryEntries(
            (this.#dependencies.synced?.() ?? []).filter((entry) => !snapshot.has(entry.canvasId)),
            query,
          ).slice(0, MAX_ARTIFACT_LIBRARY_ENTRIES)
        : [];

    // A Claude page is scoped as a Canvas is: by the Project its thread is
    // in, so a paired device sees only the Projects it may.
    const claudePages = foldClaudePublishes(
      (this.#dependencies.claudePublishes?.() ?? []).flatMap((record) => {
        const project = projects.get(String(record.projectId));
        return project === undefined
          ? []
          : [
              {
                ...record,
                projectName: isScratchLibraryProject(project)
                  ? SCRATCH_PROJECT_LABEL
                  : project.name,
              },
            ];
      }),
      this.#dependencies.claudeAccountName,
    );
    const claudeMatched = selectClaudeLibraryEntries(claudePages, query);
    const claude = claudeMatched.slice(0, MAX_ARTIFACT_LIBRARY_ENTRIES);
    const claudeAccounts = new Map<string, number>();
    for (const page of claudePages) {
      if (page.account === undefined) continue;
      claudeAccounts.set(page.account, (claudeAccounts.get(page.account) ?? 0) + 1);
    }
    const claudeTypes = [...new Set(claudePages.map((page) => page.artifactType))].sort(
      (left, right) => left.localeCompare(right, "en-US"),
    );

    return decodeArtifactLibraryListing({
      kind: "artifact-library-listing",
      entries: page,
      ...(images.length === 0 ? {} : { images, imageMatchCount: matchedImages.length }),
      ...(videos.length === 0 ? {} : { videos, videoMatchCount: matchedVideos.length }),
      ...(claude.length === 0 ? {} : { claude, claudeMatchCount: claudeMatched.length }),
      ...(claudeAccounts.size === 0
        ? {}
        : {
            claudeAccounts: [...claudeAccounts].map(([account, pageCount]) => {
              const name = this.#dependencies.claudeAccountName?.(account);
              return { account, pageCount, ...(name === undefined ? {} : { name }) };
            }),
          }),
      ...(claudeTypes.length === 0 ? {} : { claudeTypes }),
      ...(synced.length === 0 ? {} : { synced }),
      projects: [...projects.values()]
        .filter((project) => !isScratchLibraryProject(project))
        .map((project) => ({
          projectId: project.id,
          name: project.name,
          mode: project.type,
          artifactCount: counts.get(String(project.id)) ?? 0,
        }))
        .sort((left, right) => left.name.localeCompare(right.name, "en-US")),
      ...(roster.length === 0 ? {} : { tags: roster }),
      matchCount: matched.length,
      truncated: page.length < matched.length,
      generatedAt: this.#dependencies.clock(),
    });
  }

  /**
   * One held artifact as a local window's library lists it, with its
   * preview; undefined when this host holds no such Canvas.
   */
  entry(canvasId: CanvasId): ArtifactLibraryEntry | undefined {
    const held = this.#dependencies.projection.snapshot().get(canvasId);
    if (held === undefined || held.currentVersion.definition.provenance.projectId === null) {
      return undefined;
    }
    const project = this.#dependencies
      .projects()
      .find(
        (candidate) =>
          String(candidate.id) === String(held.currentVersion.definition.provenance.projectId),
      );
    if (project === undefined) return undefined;
    const definition = held.currentVersion.definition;
    const markup = renderArtifactThumbnail(definition);
    return decodeArtifactLibraryEntry({
      canvasId: held.canvasId,
      projectId: definition.provenance.projectId,
      ...(isScratchLibraryProject(project) ? {} : { projectName: project.name }),
      mode: definition.provenance.mode,
      kind: artifactKindForBlocks(definition.blocks),
      title: definition.title,
      versionCount: held.versionCount,
      currentVersionId: held.currentVersion.versionId,
      currentSequence: held.currentVersion.sequence,
      updatedAt: held.updatedAt,
      shared: this.#dependencies.liveShares().has(String(held.canvasId)),
      ...this.#dependencies.syncFacts?.(held),
      ...(markup === "" ? {} : { preview: { format: "svg" as const, markup } }),
    });
  }

  /**
   * Whether this caller may see what was made in this Project.
   *
   * An archived Project keeps its artifacts readable — archiving a Project has
   * never deleted its work, and a library that hid them would be the first
   * place it looked like it had. A paired device is held to the modes the
   * remote catalog admits: it may read a Project overview, so it may see the
   * artifacts of a Project, and nothing here widens that.
   */
  #maySee(project: ArtifactLibraryProjectRecord, principal: ClientPrincipal): boolean {
    if (principalActsAsHostPerson(principal)) return true;
    // A remote device reads; it never reaches a Project that is not active,
    // because an archived Project's bindings are not being maintained and a
    // companion cannot act on what it finds there.
    return project.lifecycle === "active";
  }
}
