import type { CanvasStart } from "@octant/domain/canvas-quick-starts";
import type { ArtifactLibraryEntry } from "@octant/contracts/artifact-library";
import type { ArtifactMirrorSettings as MirrorSettings } from "@octant/contracts/artifact-mirror";
import type { CanvasExportOfferList } from "@octant/contracts/canvas-export";
import type {
  CanvasTagCommand,
  MediaArtifactTagCommand,
  MediaArtifactTagTarget,
} from "@octant/contracts/canvas-tags";
import { decodeUtcTimestamp } from "@octant/contracts";
import {
  CanvasClientFailure,
  createCanvasClient,
  type CanvasClient,
} from "@octant/client-runtime/canvas-client";
import type { ConnectSharedPageTarget } from "@octant/contracts/connect-shared-host";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ConnectSharedSection,
  type ConnectSharedCopyTarget,
} from "../connect/ConnectSharedSection";
import { useConnectShares } from "../connect/useConnectShares";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import { CanvasExportPanel } from "../canvas/CanvasExportPanel";
import { askForExportOnOpen } from "../canvas/canvasExportOnOpen";
import { useCanvasGenerator } from "../canvas/canvasGeneratorContext";
import { withWorkspaceFrameTheme } from "../canvas/blocks/designDocument";
import { useCanvasExportFolder } from "../canvas/useCanvasExportFolder";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { Surface } from "../surface/SurfaceHeader";
import {
  ARTIFACT_LIBRARY_VIEW_GALLERY,
  readArtifactLibraryView,
  writeArtifactLibraryView,
  type ArtifactLibraryView as LibraryViewMode,
} from "./artifactLibraryViewPreference";
import { ArtifactLibraryHeader, ArtifactLibraryView, isLibraryEmpty } from "./ArtifactLibraryView";
import { ArtifactTemplateDialog } from "./ArtifactTemplateDialog";
import type { ArtifactStartHandlers } from "./artifactStarts";
import { ArtifactMirrorSettings } from "./ArtifactMirrorSettings";
import { useArtifactLibrary } from "./useArtifactLibrary";
import { useArtifactTags } from "./useArtifactTags";
import { useArtifactMirror } from "./useArtifactMirror";
import { SyncedArtifactDialog } from "./SyncedArtifactDialog";
import { useSyncedArtifacts } from "./useSyncedArtifacts";
import {
  copyClaudePageToCanvas,
  loadClaudePageSnapshot,
  type executeSyncedArtifactCommand,
} from "@octant/client-runtime/artifact-library-client";

export interface ArtifactLibrarySurfaceProps {
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  readonly canvasRevisionsById?: ReadonlyMap<string, { readonly versionId: string }> | undefined;
  /** Transport fetch; defaults to `globalThis.fetch` for a local window. */
  readonly fetch?: typeof globalThis.fetch;
  readonly onOpen: (entry: ArtifactLibraryEntry) => void;
  /** Starts a thread, for a synced artifact that no thread here can open. */
  readonly onCreate?: () => void;
  /** Opens the host-wide image generation studio directly from Artifacts. */
  readonly onOpenImageStudio?: () => void;
  /** Opens a blank or templated artifact beside a new thread. */
  readonly onStart?: (start: CanvasStart) => void;
  /** Injected in tests; the host's synced-artifact commands otherwise. */
  readonly execute?: typeof executeSyncedArtifactCommand;
  /** Injected in tests; the host's Claude page snapshot read otherwise. */
  readonly loadSnapshot?: typeof loadClaudePageSnapshot;
  /** Injected in tests; the host's Copy into Canvas otherwise. */
  readonly copyToCanvas?: typeof copyClaudePageToCanvas;
  /** Injected in tests; the renderer's local storage otherwise. */
  readonly storage?: Pick<Storage, "getItem" | "setItem">;
  /** Local desktop hub bridge for Connect shared artifacts; absent on remote clients. */
  readonly connectHub?: HubAdministrationBridge | undefined;
  /** Opens a shared artifact or 30-day kept work on its dedicated page. */
  readonly onOpenShared?: ((target: ConnectSharedPageTarget) => void) | undefined;
  /** Opens a standalone copy created via Keep a copy. */
  readonly onOpenCopied?: ((copied: ConnectSharedCopyTarget) => void) | undefined;
  /** Opens Settings › Computers & devices › Octant Connect. */
  readonly onOpenConnectSettings?: (() => void) | undefined;
}

/**
 * The library as a full surface in the shell.
 *
 * "Edited ago" is measured against the host's own `generatedAt` rather than the
 * renderer's clock: the listing already carries the instant the host read it,
 * and using it keeps a card from disagreeing with the host by a machine's clock
 * skew.
 */
export function ArtifactLibrarySurface(props: ArtifactLibrarySurfaceProps) {
  const storage = props.storage ?? globalThis.localStorage;
  const transportFetch = props.fetch ?? globalThis.fetch;
  const mirror = useArtifactMirror({
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
    fetch: transportFetch,
  });
  const connectShares = useConnectShares(props.connectHub, {
    for: "notice",
  });
  const hasSharedPeopleItems =
    (connectShares?.status?.own.length ?? 0) > 0 ||
    (connectShares?.status?.others.length ?? 0) > 0 ||
    (connectShares?.status?.asks.length ?? 0) > 0 ||
    (connectShares?.status?.asked.length ?? 0) > 0 ||
    (connectShares?.status?.work?.length ?? 0) > 0;
  // The window's look and template generator; a paired device offers none.
  const generator = useCanvasGenerator();
  const library = useArtifactLibrary({
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
    fetch: transportFetch,
  });
  const [view, setView] = useState<LibraryViewMode>(
    () => readArtifactLibraryView(storage) ?? ARTIFACT_LIBRARY_VIEW_GALLERY,
  );
  useEffect(() => {
    // The storage prop is a test seam; a window keeps one storage for its
    // life, so this only re-reads when a test hands the surface another one.
    setView(readArtifactLibraryView(storage) ?? ARTIFACT_LIBRARY_VIEW_GALLERY);
  }, [storage]);
  const tags = useArtifactTags({
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
    fetch: transportFetch,
    onChanged: library.refresh,
  });
  const exportClient = useMemo(
    () => exportClientFor(props),
    [props.fetch, props.serverUrl, props.windowCapability],
  );
  const prepareExport = exportClient?.prepareExport;
  const [choosingTemplate, setChoosingTemplate] = useState(false);
  const onStart = props.onStart;
  const starts: ArtifactStartHandlers = {
    ...(onStart === undefined ? {} : { onStart }),
    ...(props.onOpenImageStudio === undefined
      ? {}
      : { onOpenImageStudio: props.onOpenImageStudio }),
    ...(onStart === undefined || exportClient === undefined
      ? {}
      : { onFromTemplate: () => setChoosingTemplate(true) }),
    ...(generator === undefined ? {} : { onNewLook: () => generator.open("look") }),
  };
  const [exportOffers, setExportOffers] = useState<CanvasExportOfferList | undefined>(undefined);
  const [exportMessage, setExportMessage] = useState<string | undefined>(undefined);
  const [exportEntry, setExportEntry] = useState<ArtifactLibraryEntry | undefined>(undefined);
  // The listing and a folder pick's refreshed offers can each see a new
  // version first. Only history follows it while the old offer is under review.
  const listedExport =
    exportOffers &&
    library.listing?.entries.find((entry) => entry.canvasId === exportOffers.canvasId);
  const exportFolder = useCanvasExportFolder({
    client: exportClient,
    canvasId: exportEntry?.canvasId,
  });

  // The newest request, or a closed dialog, supersedes an offers response that
  // resolves later, so an answer for one artifact never opens the dialog on
  // another. Same idiom as the Canvas tab's load token.
  const exportToken = useRef(0);
  const [refreshingExport, setRefreshingExport] = useState(false);

  async function openExport(entry: ArtifactLibraryEntry) {
    if (exportClient?.exportOffers === undefined) return;
    const current = (exportToken.current += 1);
    setRefreshingExport(true);
    setExportEntry(entry);
    setExportMessage(undefined);
    // Refreshing this dialog after a pick must preserve the folder selection.
    // A remount would default back to the first ready publisher.
    if (entry !== exportEntry) setExportOffers(undefined);
    try {
      const offers = await exportClient.exportOffers(entry.canvasId);
      if (exportToken.current !== current) return;
      setExportOffers(offers);
    } catch (error) {
      if (exportToken.current !== current) return;
      // The page lists every Project's artifacts, and the host exports only
      // what this window has open: the artifact is opened, and exports there.
      if (error instanceof CanvasClientFailure && error.status === 403) {
        setExportEntry(undefined);
        askForExportOnOpen(String(entry.canvasId));
        props.onOpen(entry);
        return;
      }
      setExportMessage("Octant couldn’t read where this artifact can go.");
      setExportOffers(undefined);
    } finally {
      if (exportToken.current === current) setRefreshingExport(false);
    }
  }

  // The dialog's own close and its Cancel end the export the same way.
  function closeExport() {
    exportToken.current += 1;
    setRefreshingExport(false);
    setExportOffers(undefined);
    setExportMessage(undefined);
    setExportEntry(undefined);
  }

  const synced = useSyncedArtifacts({
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
    fetch: transportFetch,
    ...(props.execute === undefined ? {} : { execute: props.execute }),
    onChanged: library.refresh,
    onOpened: props.onOpen,
  });
  const observedAt = String(library.listing?.generatedAt ?? "");
  const viewMessage = tags.message ?? synced.notice ?? library.message;

  // The command's timestamp is this window's clock; the host stamps the
  // journaled fact with its own, so a wrong window clock files nothing wrong.
  const tagCommand =
    (kind: "canvas-tag-add" | "canvas-tag-remove") =>
    (canvasId: ArtifactLibraryEntry["canvasId"], tag: string): CanvasTagCommand => ({
      kind,
      canvasId,
      tag,
      issuedAt: decodeUtcTimestamp(new Date().toISOString()),
    });
  const mediaTagCommand =
    (kind: "media-artifact-tag-add" | "media-artifact-tag-remove") =>
    (target: MediaArtifactTagTarget, tag: string): MediaArtifactTagCommand => ({
      kind,
      target,
      tag,
      issuedAt: decodeUtcTimestamp(new Date().toISOString()),
    });

  // Files are copies of artifacts, so with none made there is nothing to set up.
  // A mirror already chosen stays in reach.
  const offersMirror =
    (library.listing !== undefined && !isLibraryEmpty(library.listing, library.filters)) ||
    isMirrorChosen(mirror.settings);

  return (
    <Surface
      ariaLabel="Artifact library"
      foot={
        offersMirror ? (
          <ArtifactMirrorSettings
            busy={mirror.busy}
            {...(mirror.message === undefined ? {} : { message: mirror.message })}
            onChangeAutoCommit={(autoCommit) => void mirror.changeAutoCommit(autoCommit)}
            onChangeDestination={(destination) => void mirror.changeDestination(destination)}
            onChooseFolderAgain={(status, folder) => void mirror.chooseFolderAgain(status, folder)}
            projects={mirror.projects}
            settings={mirror.settings}
          />
        ) : undefined
      }
      header={<ArtifactLibraryHeader {...starts} />}
    >
      <ArtifactLibraryView
        pageHeader="shell"
        busy={library.busy}
        filters={library.filters}
        listing={library.listing}
        {...(viewMessage === undefined ? {} : { message: viewMessage })}
        {...(synced.available
          ? {
              onSync: (canvasId) => void synced.select(canvasId),
              onRestore: (canvasId) => void synced.run({ kind: "restore", canvasId }),
            }
          : {})}
        observedAt={observedAt}
        view={view}
        onViewChange={(next) => {
          setView(next);
          writeArtifactLibraryView(next, storage);
        }}
        onFiltersChange={library.setFilters}
        onOpen={props.onOpen}
        {...(props.connectHub !== undefined && props.onOpenShared !== undefined
          ? {
              hasConnectShares: true,
              hasSharedPeopleItems,
              sharedPeopleContent: (
                <ConnectSharedSection
                  hub={props.connectHub}
                  onOpenConnectSettings={props.onOpenConnectSettings}
                  onOpenCopied={(copied) => {
                    library.refresh();
                    props.onOpenCopied?.(copied);
                  }}
                  onOpenOwnCanvas={(canvasId) => {
                    const entry = library.listing?.entries.find(
                      (candidate) => candidate.canvasId === canvasId,
                    );
                    if (entry !== undefined) props.onOpen(entry);
                  }}
                  onOpenShared={props.onOpenShared}
                />
              ),
            }
          : {})}
        {...starts}
        {...(exportClient?.exportOffers === undefined
          ? {}
          : { onExport: (entry) => void openExport(entry) })}
        {...(props.serverUrl === undefined || props.windowCapability === undefined
          ? {}
          : {
              onTagAdd: (canvasId, tag) =>
                void tags.change(tagCommand("canvas-tag-add")(canvasId, tag)),
              onTagRemove: (canvasId, tag) =>
                void tags.change(tagCommand("canvas-tag-remove")(canvasId, tag)),
              onMediaTagAdd: (target, tag) =>
                void tags.changeMedia(mediaTagCommand("media-artifact-tag-add")(target, tag)),
              onMediaTagRemove: (target, tag) =>
                void tags.changeMedia(mediaTagCommand("media-artifact-tag-remove")(target, tag)),
              claudePageActions: {
                onLoadSnapshot: (entry) =>
                  (props.loadSnapshot ?? loadClaudePageSnapshot)(
                    {
                      baseUrl: props.serverUrl ?? "",
                      fetch: transportFetch,
                      windowCapability: props.windowCapability ?? "",
                    },
                    { mode: entry.mode, threadId: entry.threadId, toolCallId: entry.toolCallId },
                  ),
                onCopyToCanvas: async (entry, title) => {
                  const result = await (props.copyToCanvas ?? copyClaudePageToCanvas)(
                    {
                      baseUrl: props.serverUrl ?? "",
                      fetch: transportFetch,
                      windowCapability: props.windowCapability ?? "",
                    },
                    {
                      mode: entry.mode,
                      threadId: entry.threadId,
                      toolCallId: entry.toolCallId,
                      title,
                    },
                  );
                  // The new Canvas is listed beside the page it came from.
                  if (result.kind === "imported") library.refresh();
                  return result;
                },
              },
            })}
      />
      <OctantDialogPresence>
        {!choosingTemplate || onStart === undefined || exportClient === undefined ? null : (
          <ArtifactTemplateDialog
            client={exportClient}
            onClose={() => setChoosingTemplate(false)}
            {...(generator === undefined ? {} : { onNewTemplate: () => generator.open("deck") })}
            onStart={(start) => {
              setChoosingTemplate(false);
              onStart(start);
            }}
          />
        )}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {synced.selected !== undefined ? (
          <SyncedArtifactDialog
            busy={synced.busy}
            detail={synced.detail}
            {...(synced.message === undefined ? {} : { message: synced.message })}
            observedAt={observedAt}
            onClose={synced.close}
            {...(props.onCreate === undefined ? {} : { onCreate: props.onCreate })}
            onKeep={(versionId) =>
              void synced.runOnSelected((canvasId) => ({ kind: "keep", canvasId, versionId }))
            }
            onMerge={(threadId) =>
              void synced.runOnSelected((canvasId) => ({
                kind: "merge",
                canvasId,
                ...(threadId === undefined ? {} : { threadId }),
              }))
            }
            onOpenIn={(threadId) =>
              void synced.runOnSelected((canvasId) => ({ kind: "open", canvasId, threadId }))
            }
            onBackfill={(versionIds, previewToken) =>
              void synced.runOnSelected((canvasId) => ({
                kind: "backfill",
                canvasId,
                versionIds,
                previewToken,
                backfillId: crypto.randomUUID(),
                confirmed: true,
              }))
            }
            onBackfillControl={(backfillId, running) =>
              void synced.runOnSelected((canvasId) => ({
                kind: running ? "resume-backfill" : "pause-backfill",
                canvasId,
                backfillId,
              }))
            }
            onDeleteSynced={(previewToken) =>
              void synced.runOnSelected((canvasId) => ({
                kind: "delete-synced",
                canvasId,
                previewToken,
                confirmed: true,
              }))
            }
            onRestore={() =>
              void synced.runOnSelected((canvasId) => ({ kind: "restore", canvasId }))
            }
            open
          />
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {exportOffers !== undefined || exportMessage !== undefined ? (
          <OctantDialog
            className="canvas-workspace-tab__share-dialog"
            describedBy="canvas-export-description"
            label="Export artifact"
            labelledBy="canvas-export-title"
            onClose={closeExport}
            open
          >
            {exportOffers !== undefined &&
            prepareExport !== undefined &&
            exportClient?.decideExport !== undefined ? (
              <CanvasExportPanel
                key={String(exportOffers.canvasId)}
                folder={exportFolder}
                headVersionId={
                  listedExport && listedExport.currentSequence > exportOffers.sequence
                    ? listedExport.currentVersionId
                    : exportOffers.versionId
                }
                threadVersionId={props.canvasRevisionsById?.get(exportOffers.canvasId)?.versionId}
                offers={exportOffers}
                refreshing={refreshingExport}
                loadHistory={exportClient.exportHistory}
                onClose={closeExport}
                onDecide={exportClient.decideExport}
                {...(exportClient.dismissExportNotice === undefined
                  ? {}
                  : { onDismissNotice: exportClient.dismissExportNotice })}
                onExportFolderChosen={() => {
                  if (exportEntry !== undefined) void openExport(exportEntry);
                }}
                onPrepare={(request) => prepareExport(withWorkspaceFrameTheme(request))}
              />
            ) : exportMessage === undefined ? null : (
              <div className="artifact-panel">
                <OctantDialogHeader title="Export" titleId="canvas-export-title" />
                <p className="artifact-panel__note" id="canvas-export-description" role="status">
                  {exportMessage}
                </p>
                <OctantDialogFooter>
                  <OctantButton onClick={closeExport} type="button" variant="secondary">
                    Close
                  </OctantButton>
                  <OctantButton
                    onClick={() => {
                      if (exportEntry !== undefined) void openExport(exportEntry);
                    }}
                    type="button"
                  >
                    Try again
                  </OctantButton>
                </OctantDialogFooter>
              </div>
            )}
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
    </Surface>
  );
}

/**
 * Whether anybody chose where files go. Until then a host answers with its own
 * default folder at version 0, which writes nothing while no artifact exists.
 */
function isMirrorChosen(settings: MirrorSettings | undefined): boolean {
  return (
    settings !== undefined &&
    Number(settings.version) > 0 &&
    (settings.fallback.kind !== "internal-only" || settings.overrides.length > 0)
  );
}

function exportClientFor(props: ArtifactLibrarySurfaceProps): CanvasClient | undefined {
  if (props.serverUrl === undefined || props.windowCapability === undefined) return undefined;
  return createCanvasClient({
    baseUrl: props.serverUrl,
    fetch: props.fetch ?? globalThis.fetch,
    windowCapability: props.windowCapability,
  });
}
