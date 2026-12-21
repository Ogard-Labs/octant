import "../styles/artifacts.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type {
  ArtifactKind,
  ArtifactLibraryEntry,
  ArtifactLibraryImageEntry,
  ArtifactLibraryListing,
  ArtifactLibrarySource,
  ArtifactLibraryTab,
  ArtifactLibraryVideoEntry,
} from "@octant/contracts/artifact-library";
import type { CanvasId, MediaArtifactTagTarget, OctantMode, ProjectId } from "@octant/contracts";
import { CANVAS_QUICK_STARTS, type CanvasQuickStart } from "@octant/domain/canvas-quick-starts";
import {
  Ellipsis,
  FileText,
  Images,
  Layers,
  LayoutTemplate,
  Palette,
  Plus,
  Search,
  SquarePen,
} from "../ui/icons";
import { SurfaceHeader, SurfaceSection } from "../surface/SurfaceHeader";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantMenu, type OctantMenuItem } from "../ui/base/OctantMenu";
import { OctantInput } from "../ui/base/OctantInput";
import { FilterMenu, FilterMenuGroup } from "../surface/FilterMenu";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { ArtifactCard } from "./ArtifactCard";
import { ArtifactTableHead, ArtifactTableRow } from "./ArtifactTableRow";
import { ArtifactTags } from "./ArtifactTags";
import { ClaudePageCard, type ClaudePageActions } from "./ClaudePageCard";
import { SyncedArtifactCard } from "./SyncedArtifactCard";
import type { ArtifactLibraryFilters } from "./useArtifactLibrary";
import type { ArtifactLibraryView as LibraryViewMode } from "./artifactLibraryViewPreference";

export interface ArtifactLibraryViewProps {
  readonly listing: ArtifactLibraryListing | undefined;
  readonly filters: ArtifactLibraryFilters;
  readonly busy: boolean;
  readonly message?: string;
  readonly observedAt: string;
  /** Gallery cards or compact rows; the window remembers its own choice. */
  readonly view: LibraryViewMode;
  readonly onViewChange: (view: LibraryViewMode) => void;
  readonly onFiltersChange: (next: ArtifactLibraryFilters) => void;
  readonly onOpen: (entry: ArtifactLibraryEntry) => void;
  readonly onExport?: (entry: ArtifactLibraryEntry) => void;
  /**
   * Starts a thread to make an artifact in. Absent on a host that cannot start
   * one, which hides the action rather than offering a dead gesture.
   */
  readonly onCreate?: () => void;
  /** Leaves the library for the workspace; absent when it is not a route. */
  readonly onClose?: () => void;
  /**
   * Opens an artifact's synced versions: which computer wrote each, two
   * versions to choose between, or the threads it can be opened in here.
   * Absent on a host without artifact sync.
   */
  readonly onSync?: (canvasId: CanvasId) => void;
  /** Restores an artifact whose deletion on another computer is all that is left. */
  readonly onRestore?: (canvasId: CanvasId) => void;
  /** Adds one of the person's own tags; absent when this surface cannot change them. */
  readonly onTagAdd?: (canvasId: CanvasId, tag: string) => void;
  /** Removes one of the person's own tags; absent when this surface cannot change them. */
  readonly onTagRemove?: (canvasId: CanvasId, tag: string) => void;
  /** Adds a tag on a generated image or video artifact. */
  readonly onMediaTagAdd?: (target: MediaArtifactTagTarget, tag: string) => void;
  /** Removes a tag on a generated image or video artifact. */
  readonly onMediaTagRemove?: (target: MediaArtifactTagTarget, tag: string) => void;
  /** Opens the host-wide image generation studio from the unified Artifacts header. */
  readonly onOpenImageStudio?: () => void;
  /** Opens a blank Design Studio artboard beside a new thread. */
  readonly onNewDesign?: () => void;
  /** Opens a blank document, sheet, or presentation beside a new thread. */
  readonly onQuickStart?: (start: CanvasQuickStart) => void;
  /** Asks an agent to make a look; absent where the window offers no generator. */
  readonly onNewLook?: () => void;
  /** Asks an agent to make a template; absent where the window offers no generator. */
  readonly onNewTemplate?: () => void;
  /** What a Claude page's card can do on this surface. */
  readonly claudePageActions?: ClaudePageActions;
  /**
   * Where the header stands. The page shell holds it over what scrolls and
   * passes `ArtifactLibraryHeader` itself; shown alone, the view draws its own.
   */
  readonly pageHeader?: "own" | "shell";
}

/** A Claude type in the kind filter, kept apart from Octant artifact kinds. */
const CLAUDE_KIND_PREFIX = "claude:";
const SOURCES: ReadonlyArray<{ readonly id: ArtifactLibrarySource; readonly label: string }> = [
  { id: "canvas", label: "Artifacts" },
  { id: "image", label: "Images" },
  { id: "video", label: "Videos" },
  { id: "claude", label: "Claude hosted artifacts" },
];

const TABS: ReadonlyArray<{ readonly id: ArtifactLibraryTab; readonly label: string }> = [
  { id: "by-project", label: "By Project" },
  { id: "all", label: "All" },
  { id: "by-tag", label: "By tag" },
  { id: "shared", label: "Shared" },
];

const KINDS: ReadonlyArray<ArtifactKind> = [
  "document",
  "spreadsheet",
  "design",
  "prototype",
  "deck",
  "dashboard",
  "diagram",
  "chart",
  "table",
  "plan",
  "code",
  "image",
  "video",
  "mixed",
];
const MODES: ReadonlyArray<OctantMode> = ["chat", "work", "code"];
/**
 * The "no filter" radio item; a menu radio needs a value, and the filter key
 * is removed instead. Empty, because no kind, mode, Project id or tag name can
 * be: a tag someone named "any" would otherwise share the item's value and
 * could never be chosen.
 */
const ANY = "";

/** A Canvas a Chat thread owns outside every Project files under this label. */
const NO_PROJECT = "No Project";
/** In the By tag arrangement, an artifact that carries no tag files under this. */
const NO_TAG = "No tags";

/** The Artifacts page's header: the way back and what can be started from here. */
export function ArtifactLibraryHeader(
  props: Pick<
    ArtifactLibraryViewProps,
    | "onClose"
    | "onCreate"
    | "onOpenImageStudio"
    | "onNewDesign"
    | "onNewLook"
    | "onNewTemplate"
    | "onQuickStart"
  >,
) {
  const onQuickStart = props.onQuickStart;
  // The ways to start that are not New artifact. In a header too narrow for
  // all six buttons they fold into one menu beside New artifact; wrapped,
  // New artifact stood alone on a second line. The quick starts fold in as
  // their own items, so a narrow header still starts a blank one in one pick.
  const extras: ReadonlyArray<OctantMenuItem & { readonly onSelect: () => void }> = [
    ...(props.onNewDesign === undefined
      ? []
      : [
          {
            value: "design",
            label: "Design Studio",
            icon: <SquarePen size={16} />,
            onSelect: props.onNewDesign,
          },
        ]),
    ...(props.onOpenImageStudio === undefined
      ? []
      : [
          {
            value: "image",
            label: "Image generator",
            icon: <Images size={16} />,
            onSelect: props.onOpenImageStudio,
          },
        ]),
    ...(props.onNewLook === undefined
      ? []
      : [
          {
            value: "look",
            label: "New look…",
            icon: <Palette size={16} />,
            onSelect: props.onNewLook,
          },
        ]),
    ...(props.onNewTemplate === undefined
      ? []
      : [
          {
            value: "template",
            label: "New template…",
            icon: <LayoutTemplate size={16} />,
            onSelect: props.onNewTemplate,
          },
        ]),
    ...(onQuickStart === undefined
      ? []
      : CANVAS_QUICK_STARTS.map((start) => ({
          value: `quick-start:${start.templateId}`,
          label: start.title,
          icon: <FileText size={16} />,
          onSelect: () => onQuickStart(start),
        }))),
  ];
  return (
    <SurfaceHeader
      title="Artifacts"
      {...(props.onClose === undefined ? {} : { onBack: props.onClose })}
      {...(props.onCreate === undefined &&
      props.onOpenImageStudio === undefined &&
      props.onNewDesign === undefined &&
      onQuickStart === undefined &&
      props.onNewLook === undefined &&
      props.onNewTemplate === undefined
        ? {}
        : {
            actions: (
              <div className="artifact-library__header-actions">
                {props.onNewDesign === undefined ? null : (
                  <OctantButton
                    className="artifact-library__header-extra"
                    data-testid="artifact-library-new-design"
                    onClick={props.onNewDesign}
                    title="Open a blank Design Studio artboard beside a new thread."
                    type="button"
                    variant="outline"
                  >
                    <SquarePen aria-hidden="true" size={16} />
                    Design Studio
                  </OctantButton>
                )}
                {props.onOpenImageStudio === undefined ? null : (
                  <OctantButton
                    className="artifact-library__header-extra"
                    onClick={props.onOpenImageStudio}
                    type="button"
                    variant="outline"
                  >
                    <Images aria-hidden="true" size={16} />
                    Image generator
                  </OctantButton>
                )}
                {props.onNewLook === undefined ? null : (
                  <OctantButton
                    className="artifact-library__header-extra"
                    onClick={props.onNewLook}
                    title="An agent makes a look in a new thread. You save it when it is right."
                    type="button"
                    variant="outline"
                  >
                    <Palette aria-hidden="true" size={16} />
                    New look…
                  </OctantButton>
                )}
                {props.onNewTemplate === undefined ? null : (
                  <OctantButton
                    className="artifact-library__header-extra"
                    onClick={props.onNewTemplate}
                    title="An agent makes a template in a new thread. You save it when it is right."
                    type="button"
                    variant="outline"
                  >
                    <LayoutTemplate aria-hidden="true" size={16} />
                    New template…
                  </OctantButton>
                )}
                {onQuickStart === undefined ? null : (
                  <span className="artifact-library__header-extra">
                    <OctantMenu
                      align="end"
                      items={CANVAS_QUICK_STARTS.map((start) => ({
                        value: start.templateId,
                        label: start.title,
                      }))}
                      onValueChange={(value) => {
                        const start = CANVAS_QUICK_STARTS.find(
                          (candidate) => candidate.templateId === value,
                        );
                        if (start !== undefined) onQuickStart(start);
                      }}
                      selectionMode="action"
                      trigger={
                        <>
                          <FileText aria-hidden="true" size={16} />
                          Quick start
                        </>
                      }
                      triggerClassName={octantButtonClassName({ variant: "outline" })}
                      triggerLabel="Quick start"
                      triggerTitle="A blank document, sheet, or presentation beside a new thread."
                      value=""
                    />
                  </span>
                )}
                {extras.length === 0 ? null : (
                  <span className="artifact-library__header-fold">
                    <OctantMenu
                      align="end"
                      items={extras}
                      onValueChange={(value) =>
                        extras.find((extra) => extra.value === value)?.onSelect()
                      }
                      selectionMode="action"
                      trigger={<Ellipsis aria-hidden="true" size={16} />}
                      triggerClassName={octantButtonClassName({ variant: "ghost", size: "icon" })}
                      triggerLabel="More ways to start"
                      triggerTooltip="More ways to start"
                      value=""
                    />
                  </span>
                )}
                {props.onCreate === undefined ? null : (
                  <OctantButton
                    onClick={props.onCreate}
                    title="Artifacts are made in a thread. This starts one."
                    type="button"
                    variant="default"
                  >
                    <Plus aria-hidden="true" size={16} />
                    New artifact
                  </OctantButton>
                )}
              </div>
            ),
          })}
    />
  );
}

/**
 * Everything this host has made, in one place.
 *
 * The page opens grouped by Project, because that is how a person comes back
 * to their work; the flat All tab remains one click away. A gallery card is
 * how an artifact is recognized, and the list row is how its facts are read —
 * the person chooses, and the window remembers. Tags are the person's own
 * filing on top: they group and filter without moving an artifact anywhere.
 */
export function ArtifactLibraryView(props: ArtifactLibraryViewProps) {
  const { filters, listing } = props;
  const entries = listing?.entries ?? [];
  const images = listing?.images ?? [];
  const videos = listing?.videos ?? [];
  const synced = listing?.synced ?? [];
  const claudePages = listing?.claude ?? [];
  const syncActions = {
    ...(props.onSync === undefined ? {} : { onSync: props.onSync }),
    ...(props.onRestore === undefined ? {} : { onRestore: props.onRestore }),
  };
  const tagActions = {
    ...(props.onTagAdd === undefined ? {} : { onTagAdd: props.onTagAdd }),
    ...(props.onTagRemove === undefined ? {} : { onTagRemove: props.onTagRemove }),
  };
  // A Canvas kind and a Claude type are one choice (the Kind group), so they
  // count once.
  const filterCount = [
    filters.source,
    filters.kind ?? filters.claudeType,
    filters.account,
    filters.projectId,
    filters.mode,
    filters.tag,
  ].filter((choice) => choice !== undefined).length;
  const onlySearch =
    filters.kind === undefined &&
    filters.projectId === undefined &&
    filters.mode === undefined &&
    filters.tag === undefined &&
    filters.source === undefined &&
    filters.claudeType === undefined &&
    filters.account === undefined;
  const hasActiveFilters =
    filters.query.trim() !== "" ||
    filters.kind !== undefined ||
    filters.projectId !== undefined ||
    filters.mode !== undefined ||
    filters.tag !== undefined ||
    filters.source !== undefined ||
    filters.claudeType !== undefined ||
    filters.account !== undefined;
  // With nothing made yet there is nothing to search, sort, or arrange, and the
  // controls would frame one line of text. A filtered or Shared view keeps them,
  // because the way out of an empty result is through them.
  const nothingMade =
    listing !== undefined &&
    !props.busy &&
    entries.length === 0 &&
    images.length === 0 &&
    videos.length === 0 &&
    synced.length === 0 &&
    claudePages.length === 0 &&
    !hasActiveFilters &&
    filters.tab !== "shared";
  const change = (next: Partial<ArtifactLibraryFilters>) =>
    props.onFiltersChange({ ...filters, ...next });
  // Clearing a filter removes the key rather than setting it to undefined:
  // `exactOptionalPropertyTypes` treats those as different, and the query the
  // host decodes has no room for an explicitly absent field.
  const clear = (
    key: "kind" | "projectId" | "mode" | "tag" | "source" | "claudeType" | "account",
  ) => {
    const { [key]: _removed, ...rest } = filters;
    props.onFiltersChange(rest);
  };

  const resetFilters = () => {
    const {
      source: _source,
      kind: _kind,
      claudeType: _claudeType,
      account: _account,
      projectId: _projectId,
      mode: _mode,
      tag: _tag,
      ...rest
    } = filters;
    props.onFiltersChange(rest);
  };

  return (
    <div className="artifact-library">
      {props.pageHeader === "shell" ? null : <ArtifactLibraryHeader {...props} />}

      {nothingMade ? null : (
        <>
          <div className="surface-toolbar surface-toolbar--table">
            <label className="surface-toolbar__search">
              <span className="sr-only">Search artifacts</span>
              <Search aria-hidden="true" size={16} />
              <OctantInput
                onChange={(event) => change({ query: event.target.value })}
                placeholder="Search artifacts"
                type="search"
                value={filters.query}
              />
            </label>

            <FilterMenu count={filterCount} onReset={resetFilters}>
              {/* How the list is arranged rides in the menu, as Group does on
                  Automations: a row of tabs of its own put the table one row
                  lower than on its sibling pages (maintainer request,
                  2026-11-29). It arranges rather than filters, so it is not
                  counted on the button and Reset leaves it. */}
              <FilterMenuGroup<ArtifactLibraryTab>
                label="Show"
                onChange={(tab) => change({ tab })}
                options={TABS.map((tab) => ({ value: tab.id, label: tab.label }))}
                value={filters.tab}
              />
              <FilterMenuGroup<string>
                label="Source"
                separated
                onChange={(value) =>
                  value === ANY
                    ? clear("source")
                    : change({ source: value as ArtifactLibrarySource })
                }
                options={[
                  { value: ANY, label: "Any source" },
                  ...SOURCES.map((source) => ({ value: source.id as string, label: source.label })),
                ]}
                value={filters.source ?? ANY}
              />
              <FilterMenuGroup<string>
                label="Kind"
                onChange={(value) => {
                  // A Claude type and a Canvas kind are one filter: choosing
                  // either clears the other.
                  const { kind: _kind, claudeType: _claudeType, ...rest } = filters;
                  if (value === ANY) props.onFiltersChange(rest);
                  else if (value.startsWith(CLAUDE_KIND_PREFIX)) {
                    props.onFiltersChange({
                      ...rest,
                      claudeType: value.slice(CLAUDE_KIND_PREFIX.length),
                    });
                  } else props.onFiltersChange({ ...rest, kind: value as ArtifactKind });
                }}
                options={[
                  { value: ANY, label: "Any kind" },
                  ...KINDS.map((kind) => ({
                    value: kind as string,
                    label: `${kind[0]?.toUpperCase()}${kind.slice(1)}`,
                  })),
                  ...(listing?.claudeTypes ?? []).map((type) => ({
                    value: `${CLAUDE_KIND_PREFIX}${type}`,
                    label: `${type} (Claude)`,
                  })),
                ]}
                separated
                value={
                  filters.claudeType === undefined
                    ? (filters.kind ?? ANY)
                    : `${CLAUDE_KIND_PREFIX}${filters.claudeType}`
                }
              />
              {(listing?.claudeAccounts ?? []).length === 0 ? null : (
                <FilterMenuGroup<string>
                  label="Claude account"
                  onChange={(value) =>
                    value === ANY ? clear("account") : change({ account: value })
                  }
                  options={[
                    { value: ANY, label: "Any Claude account" },
                    ...(listing?.claudeAccounts ?? []).map((account) => ({
                      value: account.account,
                      label: `${account.name ?? account.account} (${String(account.pageCount)})`,
                    })),
                  ]}
                  separated
                  value={filters.account ?? ANY}
                />
              )}
              <FilterMenuGroup<string>
                label="Project"
                onChange={(value) =>
                  value === ANY ? clear("projectId") : change({ projectId: value as ProjectId })
                }
                options={[
                  { value: ANY, label: "Any Project" },
                  ...(listing?.projects ?? []).map((project) => ({
                    value: String(project.projectId),
                    label: `${project.name} (${String(project.artifactCount)})`,
                  })),
                ]}
                separated
                value={filters.projectId === undefined ? ANY : String(filters.projectId)}
              />
              <FilterMenuGroup<string>
                label="Mode"
                onChange={(value) =>
                  value === ANY ? clear("mode") : change({ mode: value as OctantMode })
                }
                options={[
                  { value: ANY, label: "Any mode" },
                  ...MODES.map((mode) => ({
                    value: mode as string,
                    label: `${mode[0]?.toUpperCase()}${mode.slice(1)}`,
                  })),
                ]}
                separated
                value={filters.mode ?? ANY}
              />
              {(listing?.tags ?? []).length === 0 ? null : (
                <FilterMenuGroup<string>
                  label="Tag"
                  onChange={(value) => (value === ANY ? clear("tag") : change({ tag: value }))}
                  options={[
                    { value: ANY, label: "Any tag" },
                    ...(listing?.tags ?? []).map((tag) => ({
                      value: tag.name,
                      label: `${tag.name} (${String(tag.artifactCount)})`,
                    })),
                  ]}
                  separated
                  value={filters.tag ?? ANY}
                />
              )}
            </FilterMenu>

            <OctantToggleGroup<LibraryViewMode>
              aria-label="View"
              onValueChange={(value) => {
                const next = value[0];
                if (next === "gallery" || next === "list") props.onViewChange(next);
              }}
              value={[props.view]}
            >
              <OctantToggleGroupItem value="gallery">Grid</OctantToggleGroupItem>
              <OctantToggleGroupItem value="list">List</OctantToggleGroupItem>
            </OctantToggleGroup>
          </div>
        </>
      )}

      {props.message === undefined ? null : (
        <p className="oct-row-detail" role="status">
          {props.message}
        </p>
      )}

      {filters.tab === "by-project" ? (
        <GroupedArtifacts
          entries={entries}
          groupOf={(entry) => entry.projectName ?? NO_PROJECT}
          observedAt={props.observedAt}
          onOpen={props.onOpen}
          view={props.view}
          {...(props.onExport === undefined ? {} : { onExport: props.onExport })}
          {...syncActions}
          {...tagActions}
        />
      ) : filters.tab === "by-tag" ? (
        <ArtifactsByTag
          entries={entries}
          observedAt={props.observedAt}
          onOpen={props.onOpen}
          view={props.view}
          {...(props.onExport === undefined ? {} : { onExport: props.onExport })}
          {...syncActions}
          {...tagActions}
        />
      ) : (
        <ArtifactEntries
          className="artifact-library__grid"
          entries={entries}
          observedAt={props.observedAt}
          onOpen={props.onOpen}
          view={props.view}
          {...(props.onExport === undefined ? {} : { onExport: props.onExport })}
          {...syncActions}
          {...tagActions}
        />
      )}

      {images.length === 0 ? null : (
        <SurfaceSection label="Generated images">
          <ul className="artifact-library__grid artifact-library__grid--grouped">
            {images.map((image) => (
              <MediaArtifactCard
                key={`${String(image.jobId)}:${String(image.attachmentId)}`}
                kind="image"
                title={image.prompt ?? "Generated image"}
                meta={[
                  image.projectName ?? NO_PROJECT,
                  image.mime.replace("image/", "").toUpperCase(),
                ].join(" · ")}
                tags={image.tags ?? []}
                target={{ kind: "image", attachmentId: image.attachmentId }}
                {...(props.onMediaTagAdd === undefined ? {} : { onTagAdd: props.onMediaTagAdd })}
                {...(props.onMediaTagRemove === undefined
                  ? {}
                  : { onTagRemove: props.onMediaTagRemove })}
              />
            ))}
          </ul>
          {listing?.imageMatchCount !== undefined && listing.imageMatchCount > images.length ? (
            <p className="oct-meta" role="status">
              Showing {String(images.length)} of {String(listing.imageMatchCount)} generated images.
              Narrow the search to see the rest.
            </p>
          ) : null}
        </SurfaceSection>
      )}

      {videos.length === 0 ? null : (
        <SurfaceSection label="Generated videos">
          <ul className="artifact-library__grid artifact-library__grid--grouped">
            {videos.map((video) => (
              <MediaArtifactCard
                key={String(video.jobId)}
                kind="video"
                title={video.prompt ?? "Generated video"}
                meta={[
                  video.projectName ?? NO_PROJECT,
                  `${String(video.durationSeconds)}s`,
                  video.resolution,
                  video.aspectRatio,
                ].join(" · ")}
                tags={video.tags ?? []}
                target={{ kind: "video", jobId: video.jobId }}
                {...(props.onMediaTagAdd === undefined ? {} : { onTagAdd: props.onMediaTagAdd })}
                {...(props.onMediaTagRemove === undefined
                  ? {}
                  : { onTagRemove: props.onMediaTagRemove })}
              />
            ))}
          </ul>
          {listing?.videoMatchCount !== undefined && listing.videoMatchCount > videos.length ? (
            <p className="oct-meta" role="status">
              Showing {String(videos.length)} of {String(listing.videoMatchCount)} generated videos.
              Narrow the search to see the rest.
            </p>
          ) : null}
        </SurfaceSection>
      )}

      {claudePages.length === 0 ? null : (
        <SurfaceSection label="Claude hosted artifacts">
          <ul className="artifact-library__claude">
            {claudePages.map((page) => (
              <ClaudePageCard entry={page} key={page.url} {...props.claudePageActions} />
            ))}
          </ul>
          {listing?.claudeMatchCount !== undefined &&
          listing.claudeMatchCount > claudePages.length ? (
            <p className="oct-meta" role="status">
              Showing {String(claudePages.length)} of {String(listing.claudeMatchCount)} Claude
              hosted artifacts. Narrow the search to see the rest.
            </p>
          ) : null}
        </SurfaceSection>
      )}

      {synced.length === 0 || props.onSync === undefined || props.onRestore === undefined ? null : (
        <SurfaceSection label="From your other computers">
          <ul className="artifact-library__grid artifact-library__grid--grouped">
            {synced.map((entry) => (
              <SyncedArtifactCard
                entry={entry}
                key={String(entry.canvasId)}
                observedAt={props.observedAt}
                onRestore={props.onRestore ?? (() => undefined)}
                onSelect={props.onSync ?? (() => undefined)}
              />
            ))}
          </ul>
        </SurfaceSection>
      )}

      {/* A search or filter with no match keeps the header, the search and the
          toolbar where they stand and says so in the line where the cards
          were, with the one way back as a link, as every no-match does. */}
      {props.busy ||
      entries.length > 0 ||
      images.length > 0 ||
      videos.length > 0 ||
      synced.length > 0 ||
      claudePages.length > 0 ? null : filters.tab !== "shared" && hasActiveFilters ? (
        <OctantEmpty
          action={
            <OctantButton
              onClick={() => props.onFiltersChange({ tab: "all", query: "" })}
              type="button"
              variant="link"
            >
              {onlySearch ? "Clear search" : "Clear filters"}
            </OctantButton>
          }
          layout="line"
          title="No artifacts match."
        />
      ) : (
        <OctantEmpty
          layout="line"
          {...(filters.tab === "shared"
            ? {
                action: (
                  <OctantButton
                    onClick={() => props.onFiltersChange({ tab: "all", query: "" })}
                    type="button"
                    variant="outline"
                  >
                    View all artifacts
                  </OctantButton>
                ),
              }
            : {})}
          icon={<Layers size={20} />}
          detail={
            filters.tab === "shared"
              ? "Artifacts you share will appear here."
              : "Artifacts are the pages, documents and files threads make. Open or share them from here."
          }
          title={filters.tab === "shared" ? "Nothing is shared right now" : "No artifacts yet"}
        />
      )}

      {listing?.truncated === true ? (
        <p className="oct-meta" role="status">
          Showing {String(entries.length)} of {String(listing.matchCount)}. Narrow the search to see
          the rest.
        </p>
      ) : null}
    </div>
  );
}

interface EntryActions {
  readonly observedAt: string;
  readonly onOpen: (entry: ArtifactLibraryEntry) => void;
  readonly onExport?: (entry: ArtifactLibraryEntry) => void;
  readonly onSync?: (canvasId: CanvasId) => void;
  readonly onRestore?: (canvasId: CanvasId) => void;
  readonly onTagAdd?: (canvasId: CanvasId, tag: string) => void;
  readonly onTagRemove?: (canvasId: CanvasId, tag: string) => void;
}

/** The same entries as gallery cards or as list rows, per the person's choice. */
function ArtifactEntries(
  props: EntryActions & {
    readonly className: string;
    readonly entries: ReadonlyArray<ArtifactLibraryEntry>;
    readonly view: LibraryViewMode;
  },
) {
  const { className, entries, view, ...actions } = props;
  if (view === "list") {
    return (
      <div className="artifact-table">
        <ArtifactTableHead />
        <ul className="surface-table__rows">
          {entries.map((entry) => (
            <ArtifactTableRow entry={entry} key={String(entry.canvasId)} {...actions} />
          ))}
        </ul>
      </div>
    );
  }
  return (
    <ul className={className}>
      {entries.map((entry) => (
        <ArtifactCard entry={entry} key={String(entry.canvasId)} {...actions} />
      ))}
    </ul>
  );
}

/** One section per named group, alphabetical, each artifact once. */
function GroupedArtifacts(
  props: EntryActions & {
    readonly entries: ReadonlyArray<ArtifactLibraryEntry>;
    readonly groupOf: (entry: ArtifactLibraryEntry) => string;
    readonly view: LibraryViewMode;
  },
) {
  const grouped = new Map<string, ArtifactLibraryEntry[]>();
  for (const entry of props.entries) {
    const key = props.groupOf(entry);
    const bucket = grouped.get(key) ?? [];
    bucket.push(entry);
    grouped.set(key, bucket);
  }
  const { entries: _entries, groupOf: _groupOf, view, ...actions } = props;
  return (
    <div className="artifact-library__groups">
      {[...grouped.entries()]
        .sort((left, right) => left[0].localeCompare(right[0], "en-US"))
        .map(([label, groupEntries]) => (
          <SurfaceSection key={label} label={label}>
            <ArtifactEntries
              className="artifact-library__grid artifact-library__grid--grouped"
              entries={groupEntries}
              view={view}
              {...actions}
            />
          </SurfaceSection>
        ))}
    </div>
  );
}

/**
 * One section per tag — the person's virtual folders. An artifact with several
 * tags appears in each of them, because a folder view that hid the other
 * filing would deny the point of tags; what carries none gathers at the end.
 */
function ArtifactsByTag(
  props: EntryActions & {
    readonly entries: ReadonlyArray<ArtifactLibraryEntry>;
    readonly view: LibraryViewMode;
  },
) {
  const { entries, view, ...actions } = props;
  const sections = new Map<string, ArtifactLibraryEntry[]>();
  const untagged: ArtifactLibraryEntry[] = [];
  for (const entry of entries) {
    const tags = entry.tags ?? [];
    if (tags.length === 0) {
      untagged.push(entry);
      continue;
    }
    for (const tag of tags) {
      const bucket = sections.get(tag) ?? [];
      bucket.push(entry);
      sections.set(tag, bucket);
    }
  }
  return (
    <div className="artifact-library__groups">
      {[...sections.entries()]
        .sort((left, right) => left[0].localeCompare(right[0], "en-US"))
        .map(([label, sectionEntries]) => (
          <SurfaceSection key={label} label={label}>
            <ArtifactEntries
              className="artifact-library__grid artifact-library__grid--grouped"
              entries={sectionEntries}
              view={view}
              {...actions}
            />
          </SurfaceSection>
        ))}
      {untagged.length === 0 ? null : (
        <SurfaceSection label={NO_TAG}>
          <ArtifactEntries
            className="artifact-library__grid artifact-library__grid--grouped"
            entries={untagged}
            view={view}
            {...actions}
          />
        </SurfaceSection>
      )}
    </div>
  );
}

function MediaArtifactCard(props: {
  readonly kind: "image" | "video";
  readonly title: string;
  readonly meta: string;
  readonly tags: ReadonlyArray<string>;
  readonly target: MediaArtifactTagTarget;
  readonly onTagAdd?: (target: MediaArtifactTagTarget, tag: string) => void;
  readonly onTagRemove?: (target: MediaArtifactTagTarget, tag: string) => void;
}) {
  return (
    <li className="artifact-card artifact-card--media" data-media-kind={props.kind}>
      <div className="artifact-card__body">
        <div className="artifact-card__header">
          <span className="artifact-card__kind">{props.kind === "image" ? "Image" : "Video"}</span>
          <strong className="artifact-card__title">{props.title}</strong>
        </div>
        <p className="oct-meta">{props.meta}</p>
      </div>
      <ArtifactTags
        {...(props.onTagAdd === undefined
          ? {}
          : { onAdd: (tag) => props.onTagAdd?.(props.target, tag) })}
        {...(props.onTagRemove === undefined
          ? {}
          : { onRemove: (tag) => props.onTagRemove?.(props.target, tag) })}
        tags={props.tags}
        variant="card"
      />
    </li>
  );
}
