import {
  decodeThreadId,
  LOCAL_HOST_ID,
  type CanvasVersion,
  type ImageJob,
  type VideoJob,
} from "@octant/contracts";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { isCanvasShareSafeText } from "@octant/contracts/canvas-share";
import { defaultShellSettings, enabledModes } from "@octant/domain";
import { threadRoute } from "@octant/domain/thread-policy";
import type { CanvasDependencies } from "./canvas";
import type { ArtifactStoragePort } from "../canvas/artifactStoragePort";
import type { CanvasExportRenderer } from "../canvas/canvasPreviewRenderer";
import {
  canvasOutsideContentWriters,
  isSharedArtifactWriter,
} from "../canvas/canvasOutsideContentMark";
import { ArtifactDeliveryService } from "../canvas/artifactDeliveryService";
import { artifactDigest, ArtifactDeliveryJournal } from "../canvas/artifactDeliveryJournal";
import { canvasArtifactSource, type ArtifactSource } from "../canvas/artifactDeliveryRender";

type Sources = Pick<CanvasDependencies, "persistence" | "videoJobService" | "imageJobService">;

export function wireArtifactDelivery(
  { persistence, imageJobService, videoJobService }: Sources,
  storage: ArtifactStoragePort,
  renderer: () => CanvasExportRenderer,
) {
  const routes = new ArtifactDeliveryJournal(persistence.journal);

  function owner(threadId: string) {
    const thread = persistence.readThread(decodeThreadId(threadId));
    if (
      !thread ||
      thread.lifecycle !== "active" ||
      thread.markedDoneAt !== undefined ||
      thread.completedAt !== undefined ||
      thread.completionConfirmed ||
      thread.toolsOff ||
      thread.access === "plan" ||
      thread.executionPolicy === "plan" ||
      thread.coordinatorThreadId
    )
      return undefined;
    const project = thread.projectId ? persistence.readProject(thread.projectId) : undefined;
    const mode = threadRoute(thread);
    if (
      !enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
        mode,
      )
    )
      return undefined;
    if (thread.projectId && (!project || project.lifecycle !== "active" || project.type !== mode))
      return undefined;
    if (mode !== THREAD_ROUTE.text) {
      if (
        !project ||
        project.type === THREAD_ROUTE.text ||
        project.bindingHistory.at(-1)?.revisionId !== thread.bindingRevisionId
      )
        return undefined;
      if (thread.checkoutId) {
        const checkout = persistence.readCodeCheckout(thread.checkoutId);
        if (!checkout || checkout.availability !== "available" || checkout.kind === "remote-root")
          return undefined;
      }
    }
    return { mode, projectId: thread.projectId ?? null };
  }
  function canvasSource(version: CanvasVersion) {
    const {
      canvasId,
      definition: { provenance },
    } = version;
    const allowed = () => {
      const current = owner(provenance.threadId);
      return (
        !!current &&
        current.mode === provenance.mode &&
        current.projectId === provenance.projectId &&
        provenance.hostId === LOCAL_HOST_ID &&
        !!persistence.canvasProjection.getVersion(canvasId, version.versionId) &&
        !canvasOutsideContentWriters(persistence.journal, canvasId).some(isSharedArtifactWriter)
      );
    };
    return canvasArtifactSource(
      version,
      persistence.canvasProjection.getById(canvasId)?.versions[0]?.createdAt ?? version.createdAt,
      allowed,
      renderer(),
    );
  }
  const delivery = new ArtifactDeliveryService({
    journal: routes,
    storage,
    projects: () =>
      persistence
        .readProjects()
        .filter((project) => project.lifecycle === "active")
        .map((project) => ({
          id: project.id,
          name: isCanvasShareSafeText(project.name) ? project.name : "Project",
        })),
    artifacts: () =>
      [
        ...Array.from(persistence.canvasProjection.snapshot().values(), (entry) =>
          canvasSource(entry.currentVersion),
        ),
        ...imageJobService.list().flatMap(images),
        ...videoJobService.list().flatMap(videos),
      ].filter((source) => source.authorized()),
  });

  function send(source: ArtifactSource) {
    const task = delivery.committed(source);
    void task.finished.catch(() =>
      console.error("[artifact-delivery] Unable to record a delivery."),
    );
    return task.keepMirror;
  }

  function media(job: ImageJob | VideoJob) {
    const current = job.threadKind === "image-library" ? { projectId: null } : owner(job.scopeId);
    if (!current) return undefined;
    const authorized = () =>
      job.threadKind === "image-library" || owner(job.scopeId)?.projectId === current.projectId;
    return {
      createdAt: job.createdAt,
      sequence: 1,
      version: job.id,
      projectId: current.projectId,
      authorized,
    };
  }

  function images(job: ImageJob): ReadonlyArray<ArtifactSource> {
    if (job.status !== "completed") return [];
    const base = media(job);
    if (!base) return [];
    return job.artifacts.map((image) => ({
      ...base,
      kind: "image",
      title: "Image " + image.attachmentId.slice(0, 8),
      id: image.attachmentId,
      originalExtension: image.mime === "image/jpeg" ? "jpg" : (image.mime.split("/")[1] ?? "png"),
      authorized: () => base.authorized() && imageJobService.get(job.id)?.status === "completed",
      async render(format, online) {
        if (format !== "original" || (online && image.size > 8 * 1024 * 1024)) return undefined;
        const file = await imageJobService.readArtifact(job.id, image.attachmentId);
        return file && artifactDigest(file.bytes) === image.hash ? file.bytes : undefined;
      },
    }));
  }

  function videos(job: VideoJob): ReadonlyArray<ArtifactSource> {
    if (job.status !== "completed") return [];
    const base = media(job);
    const clip = job.clip;
    if (!base || !clip) return [];
    return [
      {
        ...base,
        kind: "video",
        title: "Video " + clip.clipId.slice(0, 8),
        id: clip.clipId,
        originalExtension: "mp4",
        authorized: () =>
          base.authorized() && videoJobService.getById(job.id)?.status === "completed",
        async render(format, online) {
          if (format !== "original") return undefined;
          if (online) {
            if (clip.size > 8 * 1024 * 1024) return undefined;
            const data = await videoJobService.readClip(job);
            return data && artifactDigest(data) === clip.hash ? data : undefined;
          }
          const stream = await videoJobService.streamClip(job);
          return stream ? { ...stream, sha256: clip.hash } : undefined;
        },
      },
    ];
  }
  imageJobService.onCompleted((job) => {
    if (routes.rules.length) for (const source of images(job)) send(source);
  });
  videoJobService.onCompleted((job) => {
    if (routes.rules.length) for (const source of videos(job)) send(source);
  });
  return {
    delivery,
    keepMirror: (version: CanvasVersion) => !routes.rules.length || send(canvasSource(version)),
  };
}
