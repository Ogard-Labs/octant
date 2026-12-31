import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import "../styles/artifacts.css";
import "../styles/canvas-bar.css";
import {
  ArtifactLibraryClientFailure,
  copyClaudePageToCanvas,
  loadArtifactLibrary,
  loadClaudePageSnapshot,
} from "@octant/client-runtime/artifact-library-client";
import type {
  ArtifactLibraryEntry,
  ArtifactLibraryListing,
} from "@octant/contracts/artifact-library";
import {
  decodeCanvasCreateRequest,
  type CanvasOriginThreadId,
  type CanvasThreadReferenceCard,
} from "@octant/contracts/canvas-cards";
import type { CanvasId, CanvasVersionId } from "@octant/contracts/canvas";
import { LOCAL_HOST_ID, decodeHostId } from "@octant/contracts/host";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ProjectId } from "@octant/contracts/projects";
import { decodeWorkspaceTab, decodeWorkspaceTabId } from "@octant/contracts";
import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { ArtifactCard } from "../artifacts/ArtifactCard";
import { artifactColumns, ArtifactTableRow } from "../artifacts/ArtifactTableRow";
import { ClaudePageCard } from "../artifacts/ClaudePageCard";
import { buildCanvasCreationContext } from "../canvas/buildCanvasCreationContext";
import { createThreadMessageQueueClient } from "../messageQueue/threadMessageQueueClient";
import { createThreadImageResults } from "@octant/client-runtime/image-generation-client";
import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";
import { isAuthorizedCanvasDocument } from "../shell/dockToolAvailability";
import { getInjectedHostBridge, hubAdministrationOf } from "../shell/hostBridge";
import { ToolHead, ToolPart } from "../surface/ToolParts";
import { relativeTimeLabel } from "../lib/relativeTime";
import { ArrowLeft, Compass, RotateCw, SquarePen } from "../ui/icons";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";

const CanvasWorkspaceTab = lazy(() =>
  import("../canvas/CanvasWorkspaceTab").then((module) => ({
    default: module.CanvasWorkspaceTab,
  })),
);

const dockArtifactTabId = decodeWorkspaceTabId("90000000-0000-4000-8000-000000000008");

type Props = Pick<
  ThreadUtilityDockContentProps,
  | "canvasClient"
  | "canvasRevision"
  | "folderlessProviderGroups"
  | "checkoutProviderGroups"
  | "serverUrl"
  | "subject"
  | "threadRunning"
  | "windowCapability"
  | "folderProviderGroups"
  | "writtenCanvasId"
>;

type Listing =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly listing: ArtifactLibraryListing }
  | { readonly status: "unavailable"; readonly message: string };

interface OpenArtifactSelection {
  readonly canvasId: CanvasId;
  readonly versionId: CanvasVersionId;
  readonly mode: ThreadRoute;
  readonly title: string;
  readonly projectId?: ProjectId;
}

/**
 * The artifact each thread's tool last opened, for this window's session. The
 * floating box at narrow widths unmounts the tool when it closes, and it came
 * back on the list instead of the artifact that was open.
 */
const openArtifactByThread = new Map<string, OpenArtifactSelection>();

const NO_CANVASES: ReadonlySet<string> = new Set();

/**
 * The artifacts a thread's panel lists: the thread's own as pictures, since a
 * person looks for what they just saw made, and the rest of the Project as
 * rows under them. A tiled panel is 280px wide and a flexible one 480px at
 * least, so a row is its name, its Project and its kind.
 */
export function ArtifactDockList(props: {
  readonly entries: ReadonlyArray<ArtifactLibraryEntry>;
  readonly observedAt: string;
  readonly onOpen: (entry: ArtifactLibraryEntry) => void;
  /** The artifacts this thread made or changed. */
  readonly threadCanvasIds?: ReadonlySet<string>;
}) {
  const fromThread = props.threadCanvasIds ?? NO_CANVASES;
  const own = props.entries.filter((entry) => fromThread.has(String(entry.canvasId)));
  const rest = props.entries.filter((entry) => !fromThread.has(String(entry.canvasId)));
  const columns = { ...artifactColumns(rest), tags: false };
  const rows = (
    <div className="artifact-list__pane">
      <ul aria-label="In this Project" className="page-list artifact-list">
        {rest.map((entry) => (
          <ArtifactTableRow
            columns={columns}
            key={String(entry.canvasId)}
            entry={entry}
            observedAt={props.observedAt}
            onOpen={props.onOpen}
            withoutProject
          />
        ))}
      </ul>
    </div>
  );
  return (
    <>
      {own.length === 0 ? null : (
        // The panel's first line has said how many the thread made.
        <ul aria-label="From this thread" className="artifact-library__grid dock-artifacts__grid">
          {own.map((entry) => (
            <ArtifactCard
              entry={entry}
              key={String(entry.canvasId)}
              observedAt={props.observedAt}
              onOpen={props.onOpen}
              withoutProject
            />
          ))}
        </ul>
      )}
      {rest.length === 0 ? null : own.length === 0 ? (
        // Nor does the whole list take a heading that counts it again.
        rows
      ) : (
        <ToolPart count={rest.length} label="Elsewhere in this Project">
          {rows}
        </ToolPart>
      )}
    </>
  );
}

/**
 * Unified Artifacts dock surface for the active thread.
 *
 * Opens directly on the thread's active authorized artifact when one exists
 * (including Project-less Chat artifacts) and switches to the Project's full
 * artifact list with one click. Reads remain host-scoped so the dock never sees
 * an artifact the Artifacts library would not show this window.
 */
export default function ArtifactsModule(props: Props) {
  const {
    canvasClient,
    canvasRevision,
    serverUrl,
    subject,
    threadRunning,
    windowCapability,
    writtenCanvasId,
  } = props;
  const projectId = subject.projectId;
  // The thread's pictures, which `/` in an open document may place.
  const imageResults = useMemo(
    () =>
      serverUrl === undefined || windowCapability === undefined
        ? undefined
        : createThreadImageResults({
            baseUrl: serverUrl,
            fetch: (input, init) => globalThis.fetch(input, init),
            windowCapability,
          }),
    [serverUrl, windowCapability],
  );
  const [state, setState] = useState<Listing>({ status: "loading" });
  const [threadCards, setThreadCards] = useState<ReadonlyArray<CanvasThreadReferenceCard>>([]);
  const [threadCardsLoaded, setThreadCardsLoaded] = useState(canvasClient === undefined);
  const threadKey = `${subject.mode}:${String(subject.threadId)}`;
  const [open, setOpenState] = useState<OpenArtifactSelection | undefined>(() =>
    openArtifactByThread.get(threadKey),
  );
  const setOpen = (selection: OpenArtifactSelection | undefined) => {
    if (selection === undefined) openArtifactByThread.delete(threadKey);
    else openArtifactByThread.set(threadKey, selection);
    setOpenState(selection);
  };
  const [browsingList, setBrowsingList] = useState(false);
  const [observedAt, setObservedAt] = useState(() => new Date().toISOString());
  const [reloads, setReloads] = useState(0);
  const [creatingDesign, setCreatingDesign] = useState(false);
  const [createError, setCreateError] = useState<string>();

  const canCreateDesign =
    canvasClient?.create !== undefined &&
    (subject.mode === THREAD_ROUTE.text || projectId !== undefined);
  const handleCreateDesign = async () => {
    const createCanvas = canvasClient?.create;
    if (createCanvas === undefined || creatingDesign) return;
    setCreatingDesign(true);
    setCreateError(undefined);
    try {
      const context = buildCanvasCreationContext({
        hostId: subject.hostId === undefined ? LOCAL_HOST_ID : decodeHostId(subject.hostId),
        mode: subject.mode,
        originThreadId: subject.threadId as CanvasOriginThreadId,
        projectId: projectId ?? null,
      });
      const result = await createCanvas(
        decodeCanvasCreateRequest({
          schemaVersion: 1,
          kind: "canvas-create",
          requestId: globalThis.crypto.randomUUID(),
          intent: "template",
          templateId: "design-studio",
          hostId: context.hostId,
          mode: context.mode,
          workspace: context.workspace,
          originThreadId: context.originThreadId,
          title: "Untitled design",
          sourceManifest: context.sourceManifest,
          requestedAuthority: context.requestedAuthority,
        }),
      );
      if (result.kind === "accepted") {
        const cardProject = cardProjectId(result.card, projectId);
        setBrowsingList(false);
        setOpen({
          canvasId: result.card.canvasId,
          versionId: result.card.versionId,
          mode: result.card.scope.mode,
          title: result.card.title,
          ...(cardProject === undefined ? {} : { projectId: cardProject }),
        });
        setReloads((count) => count + 1);
      } else {
        setCreateError(
          "message" in result && typeof result.message === "string" && result.message.length > 0
            ? result.message
            : "Could not create a new design.",
        );
      }
    } catch (error) {
      setCreateError(
        error instanceof Error && error.message.length > 0
          ? error.message
          : "Could not create a new design.",
      );
    } finally {
      setCreatingDesign(false);
    }
  };

  // Reset manual list browsing when a newer artifact is written or handed off.
  useEffect(() => {
    if (writtenCanvasId !== undefined) setBrowsingList(false);
  }, [writtenCanvasId]);

  useEffect(() => {
    let alive = true;
    if (canvasClient === undefined) {
      setThreadCards([]);
      setThreadCardsLoaded(true);
      return () => {
        alive = false;
      };
    }
    void canvasClient
      .threadReferenceCards({
        mode: subject.mode,
        threadId: subject.threadId,
        projectId: projectId ?? null,
      })
      .then((outcome) => {
        if (!alive) return;
        const authorized = outcome.cards.filter(isAuthorizedCanvasDocument);
        setThreadCards(authorized);
        setThreadCardsLoaded(true);
      })
      .catch(() => {
        if (!alive) return;
        setThreadCards([]);
        setThreadCardsLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [canvasClient, canvasRevision, projectId, reloads, subject.mode, subject.threadId]);

  useEffect(() => {
    if (serverUrl === undefined || windowCapability === undefined || projectId === undefined) {
      setState({
        status: "unavailable",
        message: "This thread has no Project artifacts to list.",
      });
      return;
    }
    const controller = new AbortController();
    // Preserve any ready listing across background revision refreshes so an
    // open dock editor is never unmounted while the list reloads.
    setState((current) => (current.status === "ready" ? current : { status: "loading" }));
    loadArtifactLibrary(
      { baseUrl: serverUrl, fetch, windowCapability },
      { tab: "all", projectId },
      controller.signal,
    ).then(
      (listing) => {
        if (controller.signal.aborted) return;
        setObservedAt(new Date().toISOString());
        setState({ status: "ready", listing });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          status: "unavailable",
          message:
            error instanceof ArtifactLibraryClientFailure
              ? error.message
              : "The artifact library is unavailable.",
        });
      },
    );
    return () => controller.abort();
  }, [projectId, canvasRevision, reloads, serverUrl, windowCapability]);

  // Auto-open the thread's active artifact unless the person explicitly asked for the list.
  const activeThreadCard = browsingList
    ? undefined
    : (threadCards.find((card) => String(card.canvasId) === writtenCanvasId) ??
      (threadCards.length === 1 ? threadCards[0] : undefined));

  const activeProjectId =
    activeThreadCard === undefined ? undefined : cardProjectId(activeThreadCard, projectId);
  const resolvedOpen: OpenArtifactSelection | undefined =
    open ??
    (activeThreadCard === undefined
      ? undefined
      : {
          canvasId: activeThreadCard.canvasId,
          versionId: activeThreadCard.versionId,
          mode: activeThreadCard.scope.mode,
          title: activeThreadCard.title,
          ...(activeProjectId === undefined ? {} : { projectId: activeProjectId }),
        });

  if (resolvedOpen !== undefined) {
    let tab: ReturnType<typeof decodeWorkspaceTab> | undefined;
    try {
      tab = decodeWorkspaceTab({
        kind: "canvas",
        id: dockArtifactTabId,
        mode: resolvedOpen.mode,
        title: resolvedOpen.title,
        canvasId: resolvedOpen.canvasId,
        // A Chat Canvas without a Project is named by `null`: the tab schema
        // requires the field, and leaving it out failed every such Canvas here.
        projectId: resolvedOpen.projectId ?? null,
      });
    } catch {
      tab = undefined;
    }
    const canSwitchToList = projectId !== undefined || threadCards.length > 1 || open !== undefined;
    const openThreadCard = threadCards.find(
      (card) => String(card.canvasId) === String(resolvedOpen.canvasId),
    );
    const effectiveRevisionKey =
      openThreadCard !== undefined
        ? String(openThreadCard.versionId)
        : String(resolvedOpen.versionId);
    const agentEditing =
      threadRunning === true &&
      (openThreadCard !== undefined || String(resolvedOpen.canvasId) === writtenCanvasId);
    const renderArtifactHeader = (title: string, version: ReactNode, tools?: ReactNode) => (
      <div className="canvas-bar" role="group" aria-label="Artifact">
        {canSwitchToList ? (
          <OctantButton
            onClick={() => {
              setOpen(undefined);
              setBrowsingList(true);
            }}
            type="button"
            variant="ghost"
          >
            <ArrowLeft aria-hidden="true" size={16} />
            All artifacts
          </OctantButton>
        ) : null}
        {version === null ? (
          <h3 className="canvas-bar__name">{title}</h3>
        ) : (
          <span className="canvas-bar__name" title={title}>
            {title}
          </span>
        )}
        {version}
        {tools === undefined ? null : <span className="canvas-bar__tools">{tools}</span>}
      </div>
    );
    const opening = renderArtifactHeader(resolvedOpen.title, null);
    // The Canvas's mode is its owning thread's, so its picker is that mode's.
    const providerGroups = {
      [THREAD_ROUTE.text]: props.folderlessProviderGroups,
      [THREAD_ROUTE.folder]: props.folderProviderGroups,
      [THREAD_ROUTE.checkout]: props.checkoutProviderGroups,
    }[resolvedOpen.mode];
    const isLocalDockHost =
      subject.hostId === undefined || String(subject.hostId) === String(LOCAL_HOST_ID);
    const dockBridge = getInjectedHostBridge();
    const connectHub =
      isLocalDockHost && dockBridge?.managedInOctant !== true
        ? hubAdministrationOf(dockBridge)
        : undefined;
    return (
      <div className="dock-canvas-tool">
        {tab?.kind === "canvas" && canvasClient !== undefined ? (
          <Suspense
            fallback={
              <>
                {opening}
                <OctantEmpty state="loading" title="Loading artifact" />
              </>
            }
          >
            <CanvasWorkspaceTab
              key={String(resolvedOpen.canvasId)}
              agentEditing={agentEditing}
              client={canvasClient}
              {...(connectHub === undefined ? {} : { connectHub })}
              revisionKey={effectiveRevisionKey}
              renderArtifactHeader={renderArtifactHeader}
              tab={tab}
              {...(providerGroups === undefined ? {} : { providerGroups })}
              {...(serverUrl === undefined || windowCapability === undefined
                ? {}
                : {
                    queueClient: createThreadMessageQueueClient({ serverUrl, windowCapability }),
                    threadServer: { serverUrl, windowCapability },
                  })}
              {...(imageResults === undefined ? {} : { imageResults })}
            />
          </Suspense>
        ) : (
          <>
            {opening}
            <OctantEmpty
              detail="This artifact could not be opened in the dock."
              icon={<Compass size={16} />}
              layout="line"
              title="Artifact is unavailable"
            />
          </>
        )}
      </div>
    );
  }

  if (!threadCardsLoaded && (state.status === "loading" || projectId === undefined)) {
    return <OctantEmpty state="loading" title="Loading artifacts" />;
  }

  // Project-less text threads with multiple thread-owned artifacts list them directly.
  if (projectId === undefined && threadCards.length > 0) {
    return (
      <section aria-label="Thread artifacts" className="dock-artifacts tool-pane">
        <ToolHead
          actions={
            canCreateDesign ? (
              <OctantButton
                data-testid="dock-new-design"
                disabled={creatingDesign}
                onClick={() => void handleCreateDesign()}
                type="button"
                variant="secondary"
              >
                <SquarePen aria-hidden="true" size={16} />
                New design
              </OctantButton>
            ) : undefined
          }
          title={artifactCount(threadCards.length, "from this thread")}
        />
        {createError === undefined ? null : (
          <OctantAlert layout="row" tone="warning">
            {createError}
          </OctantAlert>
        )}
        <ul className="tool-rows">
          {threadCards.map((card) => {
            const cardProject = cardProjectId(card, undefined);
            return (
              <li key={String(card.canvasId)}>
                <OctantButton
                  aria-label={`Open ${card.title}`}
                  className="dock-canvas-tool__open"
                  onClick={() => {
                    setBrowsingList(false);
                    setOpen({
                      canvasId: card.canvasId,
                      versionId: card.versionId,
                      mode: card.scope.mode,
                      title: card.title,
                      ...(cardProject === undefined ? {} : { projectId: cardProject }),
                    });
                  }}
                  type="button"
                  variant="ghost"
                >
                  <span className="dock-canvas-tool__open-title">{card.title}</span>
                  <span className="dock-canvas-tool__open-when">
                    {`Updated ${relativeTimeLabel(card.createdAt)}`}
                  </span>
                </OctantButton>
              </li>
            );
          })}
        </ul>
      </section>
    );
  }

  if (projectId === undefined && canCreateDesign) {
    return (
      <section aria-label="Thread artifacts" className="dock-canvas-tool">
        {createError === undefined ? null : (
          <OctantAlert layout="row" tone="warning">
            {createError}
          </OctantAlert>
        )}
        <OctantEmpty
          action={
            <OctantButton
              data-testid="dock-new-design"
              disabled={creatingDesign}
              onClick={() => void handleCreateDesign()}
              size="sm"
              type="button"
              variant="secondary"
            >
              <SquarePen aria-hidden="true" size={16} />
              {creatingDesign ? "Creating design…" : "New design"}
            </OctantButton>
          }
          detail="Artifacts created in this thread show here."
          icon={<Compass size={16} />}
          layout="line"
          title="No artifacts yet"
        />
      </section>
    );
  }

  if (state.status === "loading") return <OctantEmpty state="loading" title="Loading artifacts" />;
  if (state.status === "unavailable") {
    return (
      <div className="dock-canvas-tool">
        {createError === undefined ? null : (
          <OctantAlert layout="row" tone="warning">
            {createError}
          </OctantAlert>
        )}
        <OctantEmpty
          detail={state.message}
          icon={<Compass size={16} />}
          layout="line"
          title="Artifacts are unavailable"
        />
      </div>
    );
  }

  const { entries, truncated } = state.listing;
  const claudePages = state.listing.claude ?? [];
  const threadCanvasIds = new Set(threadCards.map((card) => String(card.canvasId)));
  const own = entries.filter((entry) => threadCanvasIds.has(String(entry.canvasId))).length;
  const total = entries.length + claudePages.length;
  const actions = (
    <>
      {/* The panels' one refresh: an icon button with its name, as Run and
          debug and the Browser's local servers draw it. A word button beside
          the icon-and-word New design read as a second button style. */}
      <OctantIconButton
        label="Refresh artifacts"
        onClick={() => setReloads((count) => count + 1)}
        type="button"
      >
        <RotateCw aria-hidden="true" size={16} />
      </OctantIconButton>
      {canCreateDesign ? (
        <OctantButton
          data-testid="dock-new-design"
          disabled={creatingDesign}
          onClick={() => void handleCreateDesign()}
          type="button"
          variant="secondary"
        >
          <SquarePen aria-hidden="true" size={16} />
          New design
        </OctantButton>
      ) : null}
    </>
  );
  return (
    <section aria-label="Project artifacts" className="dock-artifacts tool-pane">
      <ToolHead
        actions={actions}
        title={
          total === 0
            ? "No artifacts yet"
            : own === 0
              ? artifactCount(total, "in this Project")
              : artifactCount(own, "from this thread")
        }
        {...(total === 0
          ? { note: "Designs, documents and pages made in this Project's threads show here." }
          : {})}
      />
      {createError === undefined ? null : (
        <OctantAlert layout="row" tone="warning">
          {createError}
        </OctantAlert>
      )}
      <ArtifactDockList
        entries={entries}
        observedAt={observedAt}
        onOpen={(entry) => {
          setBrowsingList(false);
          setOpen({
            canvasId: entry.canvasId,
            versionId: entry.currentVersionId,
            mode: entry.mode,
            title: entry.title,
            ...(entry.projectId === undefined ? {} : { projectId: entry.projectId }),
          });
        }}
        threadCanvasIds={threadCanvasIds}
      />
      {claudePages.length === 0 ||
      serverUrl === undefined ||
      windowCapability === undefined ? null : (
        <ul aria-label="Claude hosted artifacts" className="artifact-library__claude">
          {claudePages.map((page) => (
            <ClaudePageCard
              entry={page}
              key={page.url}
              onLoadSnapshot={(entry) =>
                loadClaudePageSnapshot(
                  { baseUrl: serverUrl, fetch, windowCapability },
                  { mode: entry.mode, threadId: entry.threadId, toolCallId: entry.toolCallId },
                )
              }
              onCopyToCanvas={(entry, title) =>
                copyClaudePageToCanvas(
                  { baseUrl: serverUrl, fetch, windowCapability },
                  {
                    mode: entry.mode,
                    threadId: entry.threadId,
                    toolCallId: entry.toolCallId,
                    title,
                  },
                )
              }
            />
          ))}
        </ul>
      )}
      {truncated ? (
        <p className="dock-artifacts__note">Showing the most recent artifacts.</p>
      ) : null}
    </section>
  );
}

/** "2 artifacts from this thread": the panel's first line. */
function artifactCount(count: number, where: string): string {
  return `${String(count)} ${count === 1 ? "artifact" : "artifacts"} ${where}`;
}

function cardProjectId(
  card: CanvasThreadReferenceCard,
  fallback: ProjectId | undefined,
): ProjectId | undefined {
  const scoped = "projectId" in card.scope.workspace ? card.scope.workspace.projectId : undefined;
  if (scoped !== null && scoped !== undefined) return scoped;
  return fallback;
}
