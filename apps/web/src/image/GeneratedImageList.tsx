import { useWorkspaceContentView } from "../shell/WorkspaceContentView";
import { ImageGenerationContent } from "./ImageGenerationAction";
import type {
  ImageArtifactRecord,
  ImageGenerationProfileView,
  ImageGenerationScopeId,
  ImageJob,
  ImageJobThreadKind,
} from "@octant/contracts";
import type {
  ImageGenerationClient,
  ThreadImageResults,
} from "@octant/client-runtime/image-generation-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { documentIsVisible, scheduleVisibleInterval } from "../polling/documentVisibility";
import { samePollingData } from "../polling/samePollingData";
import { GeneratedImageCard } from "./GeneratedImageCard";
import { useImageJobChangeRevision } from "./ImageJobChangeRevision";
import { ImageGenerationSheet } from "./ImageGenerationSheet";
import type { ImageGenerationDraft } from "./ImageGenerationSheet";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";

export interface GeneratedImageListProps {
  readonly client: ImageGenerationClient | ThreadImageResults;
  readonly threadKind: ImageJobThreadKind;
  readonly scopeId: ImageGenerationScopeId;
  readonly profiles: ReadonlyArray<ImageGenerationProfileView>;
  readonly onAttach?: (file: File) => void;
  readonly onSaveToProject?: (job: ImageJob, artifact: ImageArtifactRecord) => void;
  readonly canSaveToProject?: boolean;
}

const NO_JOBS: ReadonlyArray<ImageJob> = [];

/**
 * The image jobs of one thread or the Image generator, read once for every
 * place that shows them: a thread draws each job after the turn that made it
 * and lists only the rest. The list re-reads at once when the host reports a
 * job queued or finished, fast while one is in flight, and slowly otherwise.
 */
export function useGeneratedImageJobs(input: {
  readonly client: ThreadImageResults | undefined;
  readonly threadKind: ImageJobThreadKind;
  readonly scopeId: ImageGenerationScopeId | undefined;
}): { readonly jobs: ReadonlyArray<ImageJob>; readonly refresh: () => void } {
  const { client, scopeId, threadKind } = input;
  const changeRevision = useImageJobChangeRevision();
  const [jobs, setJobs] = useState<ReadonlyArray<ImageJob>>(NO_JOBS);
  const inFlightGeneration = useRef<number | undefined>(undefined);
  const generation = useRef(0);
  const refreshRef = useRef<(afterChange?: boolean) => void>(() => undefined);
  const hasPendingJob = jobs.some((job) => job.status === "queued" || job.status === "running");

  useEffect(() => {
    let cancelled = false;
    const refreshGeneration = ++generation.current;
    setJobs(NO_JOBS);
    if (client === undefined || scopeId === undefined) {
      refreshRef.current = () => undefined;
      return;
    }
    let readAgain = false;
    const refresh = (afterChange = false) => {
      if (!documentIsVisible()) return;
      if (inFlightGeneration.current === refreshGeneration) {
        // A change the host reported while a read is running may postdate what
        // that read captured, so it earns one more read once this one settles.
        if (afterChange) readAgain = true;
        return;
      }
      inFlightGeneration.current = refreshGeneration;
      void client
        .list({ threadKind, scopeId })
        .then((outcome) => {
          if (cancelled || generation.current !== refreshGeneration) return;
          setJobs((current) => (samePollingData(current, outcome.jobs) ? current : outcome.jobs));
        })
        .catch(() => {
          // This is background history polling, not an explicit image action.
          // Keep the last useful list (or the empty transcript) and retry on
          // the next interval instead of parking a dead-end error above the
          // composer. ImageGenerationAction owns actionable create failures.
        })
        .finally(() => {
          if (inFlightGeneration.current === refreshGeneration) {
            inFlightGeneration.current = undefined;
          }
          if (readAgain && !cancelled) {
            readAgain = false;
            refresh();
          }
        });
    };
    refreshRef.current = refresh;
    refresh();
    return () => {
      cancelled = true;
    };
  }, [client, scopeId, threadKind]);

  // The host says when a job is queued or finishes, including the ones the
  // agent started. The first revision is the mount's own read.
  useEffect(() => {
    if (changeRevision > 0) refreshRef.current(true);
  }, [changeRevision]);

  // Fast only while a job is in flight. With nothing pending the list can
  // change only when someone enqueues (which refreshes here) or a turn's
  // tool does, so an idle thread re-reads on a slow cadence instead of
  // asking the host every four seconds for a list that has not moved.
  useEffect(
    () => scheduleVisibleInterval(() => refreshRef.current(), hasPendingJob ? 750 : 30_000),
    [hasPendingJob],
  );

  const refresh = useCallback(() => refreshRef.current(), []);
  return { jobs, refresh };
}

export function GeneratedImageList(props: GeneratedImageListProps) {
  const { jobs, refresh } = useGeneratedImageJobs({
    client: props.client,
    threadKind: props.threadKind,
    scopeId: props.scopeId,
  });
  return <GeneratedImageJobs {...props} jobs={jobs} onEnqueued={refresh} />;
}

/**
 * Image jobs as the thread shows them: a status line while one runs and a
 * card per finished image, each of which can be attached, saved, or revised.
 */
export function GeneratedImageJobs(
  props: GeneratedImageListProps & {
    readonly jobs: ReadonlyArray<ImageJob>;
    /** A revision was queued here; the caller re-reads the jobs. */
    readonly onEnqueued: () => void;
    readonly label?: string;
    readonly className?: string;
  },
) {
  const workspace = useWorkspaceContentView();
  const generator = "enqueue" in props.client ? props.client : undefined;
  const [revise, setRevise] = useState<
    { readonly job: ImageJob; readonly artifact: ImageArtifactRecord } | undefined
  >(undefined);

  useEffect(() => {
    setRevise(undefined);
  }, [props.client, props.scopeId, props.threadKind]);

  async function submitRevision(draft: ImageGenerationDraft) {
    const parent = revise?.artifact;
    if (parent === undefined || generator === undefined) return;
    await generator.enqueue({
      threadKind: props.threadKind,
      scopeId: props.scopeId,
      profileInstanceId: draft.profile.instanceId,
      modelId: draft.modelId as never,
      prompt: draft.prompt,
      variantCount: draft.variantCount,
      ...(draft.quality === undefined ? {} : { quality: draft.quality }),
      ...(draft.size === undefined ? {} : { size: draft.size }),
      ...(draft.aspectRatio === undefined ? {} : { aspectRatio: draft.aspectRatio }),
      ...(draft.resolution === undefined ? {} : { resolution: draft.resolution as never }),
      parentArtifactRef: {
        attachmentId: parent.attachmentId,
        hash: parent.hash,
        size: parent.size,
        mime: parent.mime,
      },
    });
    setRevise(undefined);
    // The slow cadence assumes an enqueue re-reads the list itself; without
    // this the new job stayed invisible for up to thirty seconds.
    props.onEnqueued();
  }

  if (props.jobs.length === 0) return null;

  return (
    <section
      aria-label={props.label ?? "Generated images"}
      className={`stack generated-image-list${props.className === undefined ? "" : ` ${props.className}`}`}
      data-testid="generated-image-list"
    >
      {props.jobs.map((job) => (
        <div key={String(job.id)}>
          {job.status !== "completed" ? (
            <p className="oct-meta" role="status">
              {job.status === "queued"
                ? "Image queued…"
                : job.status === "running"
                  ? "Generating image…"
                  : job.status === "cancelled"
                    ? "Image generation cancelled."
                    : (job.safetyRefusal ?? job.failure?.message ?? "Image generation failed.")}
            </p>
          ) : (
            job.artifacts.map((artifact) => (
              <GeneratedImageCard
                artifact={artifact}
                client={props.client}
                job={job}
                key={String(artifact.attachmentId)}
                profiles={props.profiles}
                {...(!("save" in props.client) || props.canSaveToProject === undefined
                  ? {}
                  : { canSaveToProject: props.canSaveToProject })}
                {...(props.onAttach === undefined ? {} : { onAttach: props.onAttach })}
                {...(props.onSaveToProject === undefined
                  ? {}
                  : { onSaveToProject: props.onSaveToProject })}
                {...(generator === undefined
                  ? {}
                  : {
                      onRevise: (nextJob: ImageJob, nextArtifact: ImageArtifactRecord) => {
                        if (workspace === undefined) {
                          setRevise({ job: nextJob, artifact: nextArtifact });
                          return;
                        }
                        workspace.open(
                          `image-generation:${props.threadKind}:${props.scopeId}:${nextArtifact.attachmentId}`,
                          "Revise image",
                          (close) => (
                            <ImageGenerationContent
                              client={generator}
                              profiles={props.profiles}
                              scopeId={props.scopeId}
                              threadKind={props.threadKind}
                              parentArtifactRef={{
                                attachmentId: nextArtifact.attachmentId,
                                hash: nextArtifact.hash,
                                size: nextArtifact.size,
                                mime: nextArtifact.mime,
                              }}
                              onCloseWorkspace={close}
                              onEnqueued={props.onEnqueued}
                            />
                          ),
                        );
                      },
                    })}
              />
            ))
          )}
        </div>
      ))}
      <OctantDialogPresence>
        {revise === undefined ? null : (
          <ImageGenerationSheet
            onClose={() => setRevise(undefined)}
            onSubmit={(draft) => void submitRevision(draft)}
            open
            parentArtifactRef={{
              attachmentId: revise.artifact.attachmentId,
              hash: revise.artifact.hash,
              size: revise.artifact.size,
              mime: revise.artifact.mime,
            }}
            profiles={props.profiles}
          />
        )}
      </OctantDialogPresence>
    </section>
  );
}
