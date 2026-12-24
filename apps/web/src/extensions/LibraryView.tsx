import {
  connectorById,
  googleWorkspaceServiceForResource,
  PAPER_LOCAL_SETUP,
} from "@octant/domain";
import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import { decodeConnectorAccessRequest } from "@octant/contracts/extension-rpc";
import type {
  ConnectorAccessView,
  DiscoveredAgentToolingListing,
  ExtensionCommandFailure,
  ExtensionPackagePreview,
} from "@octant/contracts/extension-rpc";
import { BookOpen, Check, Puzzle, Search, HostTower, X } from "../ui/icons";
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from "react";
import { thisComputerName, useHostPlatform } from "../platform";
import { useHostNames, useSettingsDisplay } from "../privacy/displayMask";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import { SettingsEmptyRow, SettingsFold, SettingsSection } from "../settings/primitives";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { connectConnector, connectPaperLocalServer } from "./connectConnector";
import { connectorLogoInks } from "../theme/connectorBrandColors";
import { CONNECTOR_LOGOS } from "./connectorLogos";
import { HOME_WIDGET_READ_DESCRIPTIONS } from "@octant/contracts/home-widgets";
import { HomeWidgetTrustList, type HomeWidgetTrustEntry } from "./homeWidgetReview";
import { McpServerSignInControl } from "./McpServerSignInControl";
import { ConnectionStatus, connectionNeedsAttention } from "./ServerConnections";
import {
  ALL_PROVIDERS,
  LIBRARY_KIND_LABEL,
  abilitiesFor,
  authorityFor,
  featuredItems,
  filterLibrary,
  groupLibrary,
  libraryCounts,
  libraryProviders,
  type AuthorityLevel,
  type LibraryFilter,
  type LibraryHandoff,
  type LibraryItem,
  type LibraryKind,
  type LibrarySteps,
} from "./libraryModel";

// The section reads other computers over their sessions, and those clients are
// not part of the window's start: a static import split the start-up bundle
// into more chunks and grew its gzip by about 5 KB.
const ConnectorOnOtherComputers = lazy(() =>
  import("./ConnectorOnOtherComputers").then((module) => ({
    default: module.ConnectorOnOtherComputers,
  })),
);

const KINDS: ReadonlyArray<LibraryKind> = ["connector", "plugin", "skill", "mcp-server"];
const STATE_FILTERS = [
  { value: "all", label: "Any state" },
  { value: "installed", label: "Installed" },
  { value: "available", label: "Not installed" },
  { value: "attention", label: "Needs a decision" },
] as const;

const AUTHORITY_LABEL: Readonly<Record<AuthorityLevel, string>> = {
  none: "Unknown",
  low: "Low authority",
  medium: "Medium authority",
  high: "High authority",
};
const AUTHORITY_SHORT: Readonly<Record<AuthorityLevel, string>> = {
  none: "Unknown",
  low: "Low",
  medium: "Medium",
  high: "High",
};
const AUTHORITY_DOTS: Readonly<Record<AuthorityLevel, number>> = {
  none: 0,
  low: 1,
  medium: 2,
  high: 3,
};

const HANDOFF_ACTION: Readonly<Record<LibraryHandoff, string>> = {
  connectors: "Connect…",
  marketplace: "Review in Marketplace",
  installed: "Open in Installed",
};

/** What a Marketplace item's review is doing, kept by the screen that fetches it. */
export interface LibraryInspection {
  readonly itemId: string;
  readonly status: "loading" | "ready" | "failed";
  readonly preview?: ExtensionPackagePreview;
  readonly message?: string;
}

export interface LibraryViewProps {
  readonly items: ReadonlyArray<LibraryItem>;
  readonly initialDetailId?: string;
  readonly onCloseDetail?: () => void;
  readonly onRemoveOldConnection?: (item: LibraryItem) => Promise<boolean>;
  /** Set while the installed set has not been read yet. */
  readonly loading?: boolean;
  /** The local scan of Claude Code and Codex failed or has not answered. */
  readonly scanFailed?: boolean;
  readonly marketplaceFetchesEnabled: boolean;
  readonly disabled: boolean;
  readonly busyExtensionId?: string | undefined;
  readonly onOpen: (target: LibraryHandoff, item: LibraryItem) => void;
  /** Opens the panel for adding tools to Claude Code and Codex; absent when it is unavailable here. */
  readonly onOpenAccountTools?: () => void;
  readonly onTrust: (item: LibraryItem, trusted: boolean) => void;
  readonly onPluginDesired: (item: LibraryItem, desired: boolean) => void;
  /** Connects a catalog connector from the Library; without it a connector can only be opened. */
  readonly connectClient?: Pick<ExtensionClient, "addUserMcpServer" | "mcpServerSignIn"> &
    Partial<Pick<ExtensionClient, "reconnectMcpServer" | "connectorAccess">>;
  /** Whether this host keeps keys and runs sign-ins: the Octant window on it. */
  readonly localHost?: boolean;
  /**
   * The sessions this window holds to the person's other computers. A catalog
   * connector's detail then shows its state on each and connects it there.
   * Only the computer's own window passes it, never a paired browser.
   */
  readonly otherComputers?: HostFederationTransports;
  /** Told after a connector was added, so the installed set is read again. */
  readonly onConnected?: () => void;
  /** Reads what a Marketplace item holds; installing waits for it. */
  readonly onInspect?: (item: LibraryItem) => void;
  readonly inspection?: LibraryInspection | undefined;
  /**
   * Installs a reviewed Marketplace item: `turn-on` also trusts it and turns
   * it on under the same confirmation, `install` adds it and nothing more.
   */
  readonly onInstall?: (item: LibraryItem, steps: "install" | "turn-on") => void;
  readonly installing?: boolean;
  /**
   * The connectors the host offers in every new thread, by extension id, as
   * its snapshot lists them. A device that cannot change the mark shows it.
   */
  readonly newThreadOffers?: ReadonlyArray<string>;
}

export type { DiscoveredAgentToolingListing };

/** A connector connected from here, kept until the installed set shows it. */
interface FreshConnection {
  readonly extensionId: string | undefined;
  readonly componentId: string | undefined;
}

/** Follow an item that changed identity when it was installed or connected. */
function resolveOpen(
  items: ReadonlyArray<LibraryItem>,
  openId: string | undefined,
): LibraryItem | undefined {
  if (openId === undefined) return undefined;
  const exact = items.find((item) => item.id === openId);
  if (exact !== undefined) return exact;
  if (openId.startsWith("marketplace:")) {
    return items.find((item) => item.id === `package:${openId.slice("marketplace:".length)}`);
  }
  if (openId.startsWith("connector:")) {
    const connectorId = openId.slice("connector:".length);
    return items.find((item) => item.connectorId === connectorId && item.id.startsWith("package:"));
  }
  return undefined;
}

function isPrivateServer(item: LibraryItem) {
  return item.kind === "mcp-server" && item.localSetupId === undefined;
}

function serverId(item: LibraryItem) {
  return item.packageRef?.extensionId ?? item.id;
}

/**
 * One searchable place for everything an agent can be given: connectors,
 * plugins, skills and MCP servers, from the bundled list, the installed set
 * and what was already found. It reads only what is in hand and never
 * fetches. A card says what to do next: connect a connector, review a
 * plugin, or where an installed one stands; the detail says what it can do
 * and what that costs, and finishes the job without leaving the page.
 */
export function LibraryView(props: LibraryViewProps) {
  const ids = useId();
  const display = useSettingsDisplay();
  const serverName = useHostNames(props.items.filter(isPrivateServer).map(serverId), "Server");
  // Discovery summaries can contain the whole command or URL. Keep the
  // projection in the row and dialog, with actions bound to the original.
  const displayItem = (item: LibraryItem): LibraryItem => {
    if (!display.enabled || !isPrivateServer(item)) return item;
    return {
      ...item,
      name: serverName(serverId(item), item.name),
      ...(item.summary === undefined ? {} : { summary: display.text(item.summary, "host") }),
    };
  };
  const [originalFilter, setFilter] = useState<LibraryFilter>({
    query: "",
    kind: "all",
    state: "all",
    provider: ALL_PROVIDERS,
  });
  // Never carry a private search into a presentation. A separate query lets
  // the person find a displayed number and restores the old query afterwards.
  const [maskedQuery, setMaskedQuery] = useState("");
  const filter = display.enabled ? { ...originalFilter, query: maskedQuery } : originalFilter;
  const [openId, setOpenId] = useState(props.initialDetailId);
  const [connectingId, setConnectingId] = useState<string>();
  const [failure, setFailure] = useState<ExtensionCommandFailure>();
  /** Lists the person opened to every item; the rest show their first few. */
  const [everyItem, setEveryItem] = useState<ReadonlySet<string>>(new Set());
  const [groupOpenOverrides, setGroupOpenOverrides] = useState<Readonly<Record<string, boolean>>>(
    {},
  );
  const [fresh, setFresh] = useState<Readonly<Record<string, FreshConnection>>>({});
  const opener = useRef<HTMLElement | null>(null);
  const counts = useMemo(() => libraryCounts(props.items), [props.items]);
  const providers = useMemo(() => libraryProviders(props.items), [props.items]);
  const originalItems = useMemo(
    () => filterLibrary(props.items, originalFilter),
    [props.items, originalFilter],
  );
  const shown = display.enabled
    ? filterLibrary(props.items.map(displayItem), filter)
    : originalItems;
  const lead = useMemo(() => featuredItems(shown, filter), [shown, filter]);
  const groups = useMemo(() => groupLibrary(shown, filter), [shown, filter]);
  const open = resolveOpen(props.items, openId);
  const options = credentialOptions(props.items, open);
  const filtering =
    filter.query.trim() !== "" ||
    filter.kind !== "all" ||
    filter.state !== "all" ||
    filter.provider !== ALL_PROVIDERS;
  const onlySearch =
    filter.kind === "all" && filter.state === "all" && filter.provider === ALL_PROVIDERS;
  const [lastFiltering, setLastFiltering] = useState(filtering);
  if (lastFiltering !== filtering) {
    setLastFiltering(filtering);
    setGroupOpenOverrides({});
  }
  const setGroupOpen = (key: string, nextOpen: boolean) =>
    setGroupOpenOverrides((current) =>
      current[key] === nextOpen ? current : { ...current, [key]: nextOpen },
    );
  const canConnect =
    props.connectClient !== undefined && props.localHost === true && !props.disabled;

  const connect = async (item: LibraryItem, secret?: string): Promise<boolean> => {
    if (item.localSetupId === "paper" && props.connectClient !== undefined) {
      setConnectingId(item.id);
      setFailure(undefined);
      const result = await connectPaperLocalServer(props.connectClient);
      setConnectingId(undefined);
      if (result.kind === "failed") {
        setFailure(result.failure);
        return false;
      }
      props.onConnected?.();
      return true;
    }
    if (
      item.connectorId === undefined ||
      item.connectorAuth === undefined ||
      item.address === undefined ||
      props.connectClient === undefined
    ) {
      return false;
    }
    const entry = {
      id: item.connectorId,
      displayName: item.name,
      url: item.address,
      auth: item.connectorAuth,
    };
    setConnectingId(item.id);
    setFailure(undefined);
    const result = await connectConnector(props.connectClient, entry, secret);
    setConnectingId(undefined);
    if (result.kind === "failed") {
      setFailure(result.failure);
      return false;
    }
    setFresh((current) => ({
      ...current,
      [entry.id]: { extensionId: result.extensionId, componentId: result.componentId },
    }));
    props.onConnected?.();
    return true;
  };

  const closeDetail = () => {
    setOpenId(undefined);
    setFailure(undefined);
    setFresh({});
    props.onCloseDetail?.();
  };

  // Connect on a card opens the detail, which states the authority in full
  // and holds the one confirming press, the key field and the sign-in.
  const act = (item: LibraryItem, element: HTMLElement) => {
    opener.current = element;
    setOpenId(item.id);
  };

  const renderRow = (item: LibraryItem, groupTitle: string) => (
    <li key={item.id}>
      <LibraryRow
        groupTitle={groupTitle}
        item={item}
        onAct={(element) => act(item, element)}
        onOpen={(element) => {
          opener.current = element;
          setOpenId(item.id);
        }}
      />
    </li>
  );

  const renderList = (key: string, items: ReadonlyArray<LibraryItem>, label: string) => {
    const { shown: rows, hidden } = visibleRows(items, everyItem.has(key));
    const toggle = (all: boolean) =>
      setEveryItem((current) => {
        const next = new Set(current);
        if (all) next.add(key);
        else next.delete(key);
        return next;
      });
    return (
      <>
        <ul aria-label={label} className="library__list">
          {rows.map((item) => renderRow(item, label))}
        </ul>
        {hidden > 0 ? (
          <OctantButton
            className="library__more"
            onClick={() => toggle(true)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Show all {items.length}
          </OctantButton>
        ) : everyItem.has(key) && items.filter(isCatalogItem).length > LIST_CAP_TRIGGER ? (
          <OctantButton
            className="library__more"
            onClick={() => toggle(false)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Show fewer
          </OctantButton>
        ) : null}
      </>
    );
  };

  return (
    <SettingsSection
      className="extensions-settings__section library-section"
      description="Connectors, plugins, skills and MCP servers in one place. Nothing here is fetched to show it."
      title="Library"
    >
      <div className="library">
        {/* One toolbar: the search field, then every filter as a select at
            its end. The kind was a second segmented control under the
            search, and a filter is never a segmented control. */}
        <div className="library__toolbar">
          <div className="library__search">
            <Search aria-hidden="true" className="icon" size={16} />
            <OctantInput
              aria-label="Search the library"
              className="library__search-input"
              id={`${ids}-search`}
              onChange={(event) => {
                const query = event.currentTarget.value;
                if (display.enabled) setMaskedQuery(query);
                else setFilter((current) => ({ ...current, query }));
              }}
              placeholder="Search the library"
              type="search"
              value={filter.query}
            />
          </div>
          <div className="library__selects">
            <OctantSelectField
              aria-label="Kind"
              className="library__select"
              onValueChange={(value) => {
                const kind =
                  value === "all" ? "all" : KINDS.find((candidate) => candidate === value);
                if (kind !== undefined) setFilter((current) => ({ ...current, kind }));
              }}
              options={[
                { id: "all", label: `Any kind (${props.items.length})` },
                ...KINDS.map((kind) => ({
                  id: kind,
                  label: `${LIBRARY_KIND_LABEL[kind]} (${counts[kind]})`,
                })),
              ]}
              value={filter.kind}
            />
            <OctantSelectField
              aria-label="State"
              className="library__select"
              onValueChange={(value) => {
                const state = value as LibraryFilter["state"];
                setFilter((current) => ({ ...current, state }));
              }}
              options={STATE_FILTERS.map((option) => ({ id: option.value, label: option.label }))}
              value={filter.state}
            />
            {providers.length > 0 ? (
              <OctantSelectField
                aria-label="Provider"
                className="library__select"
                onValueChange={(provider) => setFilter((current) => ({ ...current, provider }))}
                options={[
                  { id: ALL_PROVIDERS, label: "Any provider" },
                  ...providers.map((provider) => ({ id: provider, label: provider })),
                ]}
                value={filter.provider}
              />
            ) : null}
          </div>
        </div>
        {props.onOpenAccountTools === undefined ? null : (
          <p className="library__note">
            Want a tool inside Claude Code or Codex itself?{" "}
            <OctantButton onClick={props.onOpenAccountTools} type="button" variant="link">
              Add it to an account
            </OctantButton>
          </p>
        )}
        {!props.marketplaceFetchesEnabled ? (
          <p className="library__note" role="status">
            Marketplace fetches are off, so Marketplace search finds nothing new. Installed items
            and the connector list still show.
          </p>
        ) : null}
        {props.scanFailed === true ? (
          <p className="library__note" role="status">
            Octant could not look for tools already set up in Claude Code and Codex on this
            computer.
          </p>
        ) : null}
        {failure === undefined || open !== undefined ? null : (
          <OctantAlert tone="warning">{display.text(failure.message, "host")}</OctantAlert>
        )}
        {props.loading === true ? (
          <ul aria-label="Loading the library" aria-busy="true" className="library__list">
            {Array.from({ length: 6 }, (_, index) => (
              <li className="library__row library__row--skeleton" key={index} />
            ))}
          </ul>
        ) : shown.length === 0 ? (
          // No match is the Settings empty line with its one way back, as every
          // Settings list says it; a 480px card with an icon, a title, a
          // sentence and an outlined button was a look of its own.
          <div className="library__none">
            <SettingsEmptyRow>
              {filtering ? (
                <>
                  No tools match.{" "}
                  <OctantButton
                    onClick={() => {
                      if (display.enabled) setMaskedQuery("");
                      setFilter({
                        query: display.enabled ? originalFilter.query : "",
                        kind: "all",
                        state: "all",
                        provider: ALL_PROVIDERS,
                      });
                    }}
                    type="button"
                    variant="link"
                  >
                    {onlySearch ? "Clear search" : "Clear filters"}
                  </OctantButton>
                </>
              ) : (
                "Nothing here yet. Connectors you can add, and anything installed, will show here."
              )}
            </SettingsEmptyRow>
          </div>
        ) : (
          <div className="library__groups">
            {lead.length === 0 ? null : (
              <section aria-label={FEATURED} className="library__group library__group--lead">
                <SettingsFold
                  onOpenChange={(nextOpen) => setGroupOpen("featured", nextOpen)}
                  open={groupOpenOverrides["featured"] ?? filtering}
                  state={lead.length}
                  title={FEATURED}
                  titleAs="h3"
                >
                  <p className="library__note">
                    Picked for everyday agent work; the list ships with Octant.
                  </p>
                  {renderList("featured", lead, FEATURED)}
                </SettingsFold>
              </section>
            )}
            {groups.map((group) => (
              <section aria-label={group.title} className="library__group" key={group.key}>
                {/* Reference lists (the catalog's categories, what was found on
                    this computer) stay closed until asked for; what a person has
                    installed, and any search or filter, is open. The count stays
                    on the closed line. */}
                <SettingsFold
                  onOpenChange={(nextOpen) => setGroupOpen(group.key, nextOpen)}
                  open={groupOpenOverrides[group.key] ?? libraryGroupOpen(group.key, filtering)}
                  state={group.items.length}
                  title={group.title}
                  titleAs="h3"
                >
                  {renderList(group.key, group.items, group.title)}
                </SettingsFold>
              </section>
            ))}
          </div>
        )}
      </div>
      <OctantDialogPresence>
        {open === undefined ? null : (
          <LibraryDetail
            busy={
              props.busyExtensionId !== undefined &&
              props.busyExtensionId === open.packageRef?.extensionId
            }
            canConnect={canConnect}
            connecting={connectingId !== undefined}
            connectClient={props.connectClient}
            connectFailure={failure}
            disabled={props.disabled}
            fresh={open.connectorId === undefined ? undefined : fresh[open.connectorId]}
            inspection={props.inspection?.itemId === open.id ? props.inspection : undefined}
            installing={props.installing === true}
            item={displayItem(open)}
            localHost={props.localHost === true}
            {...(props.otherComputers === undefined
              ? {}
              : { otherComputers: props.otherComputers })}
            marketplaceFetchesEnabled={props.marketplaceFetchesEnabled}
            newThreadOffers={props.newThreadOffers}
            key={open.connectorId ?? open.id}
            options={options}
            onSelectOption={(item) => {
              setOpenId(item.id);
              setFailure(undefined);
              setFresh({});
            }}
            onConnectionChanged={() => props.onConnected?.()}
            onRemoveOldConnection={async () => {
              if (open.connectorId === undefined || props.onRemoveOldConnection === undefined)
                return;
              if (await props.onRemoveOldConnection(open)) {
                setFresh({});
                setOpenId(`connector:${open.connectorId}`);
              }
            }}
            onClose={closeDetail}
            onConnect={(secret) => connect(open, secret)}
            onInspect={() => props.onInspect?.(open)}
            onInstall={(steps) => props.onInstall?.(open, steps)}
            onOpen={(target) => {
              closeDetail();
              props.onOpen(target, open);
            }}
            onPluginDesired={(desired) => props.onPluginDesired(open, desired)}
            onTrust={(trusted) => props.onTrust(open, trusted)}
            restoreFocus={opener}
          />
        )}
      </OctantDialogPresence>
    </SettingsSection>
  );
}

/** More items than this and a list shows only its first few. */
const LIST_CAP_TRIGGER = 10;
const LIST_CAP = 8;

/** A decision is waiting on it: blocked, awaiting trust, or a server that is not connecting. */
function needsAttention(item: LibraryItem): boolean {
  return (
    item.state === "blocked" ||
    item.state === "needs-trust" ||
    (item.state === "on" &&
      item.connection !== undefined &&
      connectionNeedsAttention(item.connection.state))
  );
}

/** What a person has installed is never capped; only what is merely available is. */
function isCatalogItem(item: LibraryItem): boolean {
  return item.state === "available";
}

/**
 * Items that need a decision lead. Everything installed, on or off, is always
 * drawn: switched-on items are what a person must be able to see. Only the
 * catalog and discovery items (not installed) are capped, to their first few
 * with "Show all".
 */
function visibleRows(
  items: ReadonlyArray<LibraryItem>,
  everyItem: boolean,
): { readonly shown: ReadonlyArray<LibraryItem>; readonly hidden: number } {
  const catalog = items.filter(isCatalogItem);
  const installed = items.filter((item) => !isCatalogItem(item));
  const ordered = [
    ...installed.filter(needsAttention),
    ...installed.filter((item) => !needsAttention(item)),
    ...catalog,
  ];
  if (everyItem || catalog.length <= LIST_CAP_TRIGGER) return { shown: ordered, hidden: 0 };
  const shown = ordered.slice(0, installed.length + LIST_CAP);
  return { shown, hidden: ordered.length - shown.length };
}

const FEATURED = "Featured";

function libraryGroupOpen(key: string, filtering: boolean): boolean {
  return filtering || key === "installed" || key === "results";
}

interface LibraryRowProps {
  readonly item: LibraryItem;
  /**
   * The fold the row is listed under; its category is not repeated on the row.
   * Under Featured the row names its source, as the category folds do: the
   * featured picks are mostly Popular, and the word stood on nearly every row.
   */
  readonly groupTitle: string;
  readonly onOpen: (element: HTMLElement) => void;
  readonly onAct: (element: HTMLElement) => void;
}

/** What an item offers before anything is installed: the one next step. */
function cardAction(item: LibraryItem): string | undefined {
  if (item.state !== "available") return undefined;
  if (item.localSetupId === "paper") return "Set up…";
  if (item.kind === "connector")
    return item.connectorAuth?.kind === "key" || item.connectorAuth?.kind === "command"
      ? "Add key…"
      : "Connect…";
  return "Review";
}

/**
 * One line per item: its mark, its name (which opens the detail that holds the
 * description, what it can do and what that costs), where it comes from in the
 * meta ink, and at the trailing edge its state or its one next step. Every row
 * is the same height, so a list of fifty reads as a list.
 */
function LibraryRow(props: LibraryRowProps) {
  const { item } = props;
  const action = cardAction(item);
  return (
    <article
      className="library__row"
      data-attention={needsAttention(item) ? "true" : undefined}
      data-state={item.state}
    >
      <LibraryMark item={item} />
      <OctantButton
        className="library__open"
        onClick={(event) => props.onOpen(event.currentTarget)}
        type="button"
        variant="bare"
      >
        {item.name}
      </OctantButton>
      <span className="library__row-source">
        {item.category === undefined ||
        item.category === props.groupTitle ||
        props.groupTitle === FEATURED
          ? item.source
          : item.category}
        {item.provider === "Every provider" ? "" : ` · ${item.provider}`}
      </span>
      <span className="library__row-foot">
        {/* Only what asks for a second look is named on a row, in words: a
            three-dot rating with a word on one row in ten read as a score
            nobody explained. The detail draws the rating under its heading. */}
        {item.authority.level === "high" ? (
          <span className="library__authority-label" data-level="high">
            High authority
          </span>
        ) : (
          <span className="sr-only">{AUTHORITY_LABEL[item.authority.level]}</span>
        )}
        {action !== undefined ? (
          <OctantButton
            aria-label={`${action} ${item.name}`}
            onClick={(event) => props.onAct(event.currentTarget)}
            size="sm"
            type="button"
            variant={item.kind === "connector" ? "outline" : "ghost"}
          >
            {action}
          </OctantButton>
        ) : item.state === "on" &&
          item.connection !== undefined &&
          connectionNeedsAttention(item.connection.state) ? (
          // A switched-on server that is not working says so on its row;
          // the detail carries the reason.
          <ConnectionStatus connection={{ state: item.connection.state }} />
        ) : item.state === "on" ? (
          <span className="library__card-on">
            <Check aria-hidden="true" size={12} />
            On
          </span>
        ) : (
          <OctantStatusChip tone="neutral">{item.stateLabel}</OctantStatusChip>
        )}
      </span>
    </article>
  );
}

/** Two letters, so "Stripe", "Sentry" and "Supabase" are three different tiles. */
export function monogramFor(name: string): string {
  const words = name.trim().split(/\s+/);
  const first = words[0] ?? "";
  const second = words[1];
  const letters =
    second === undefined || second === ""
      ? first.slice(0, 2)
      : `${first.slice(0, 1)}${second.slice(0, 1)}`;
  const text = letters === "" ? "?" : letters;
  return `${text.slice(0, 1).toLocaleUpperCase()}${text.slice(1).toLocaleLowerCase()}`;
}

function logoInkStyle(connectorId: string): CSSProperties {
  const inks = connectorLogoInks(connectorId);
  return {
    ...(inks.light === undefined ? {} : { "--library-logo-light": inks.light }),
    ...(inks.dark === undefined ? {} : { "--library-logo-dark": inks.dark }),
  } as CSSProperties;
}

export function LibraryMark(props: { readonly item: LibraryItem; readonly large?: boolean }) {
  const { item } = props;
  // Logos fill the tile at the size they were drawn for; the kind glyphs are
  // interface icons, which the family draws at 20 and never scales up to 24.
  const size = props.large === true ? 24 : 20;
  const logo = item.connectorId === undefined ? undefined : CONNECTOR_LOGOS[item.connectorId];
  let mark: ReactNode;
  if (item.providerLogo !== undefined) {
    mark = <ProviderGlyph displayName={item.provider} driverKind={item.providerLogo} size={size} />;
  } else if (logo !== undefined) {
    mark = (
      <svg
        aria-hidden="true"
        className="library__logo"
        focusable="false"
        style={logoInkStyle(item.connectorId ?? "")}
        height={size}
        viewBox="0 0 24 24"
        width={size}
      >
        <path d={logo.path} fill="currentColor" />
      </svg>
    );
  } else if (item.kind === "connector") {
    mark = (
      <span aria-hidden="true" className="library__monogram">
        {monogramFor(item.name)}
      </span>
    );
  } else if (item.kind === "skill") {
    mark = <BookOpen aria-hidden="true" size={20} />;
  } else if (item.kind === "mcp-server") {
    mark = <HostTower aria-hidden="true" size={20} />;
  } else {
    mark = <Puzzle aria-hidden="true" size={20} />;
  }
  return (
    <span
      className={`library__mark${props.large === true ? " library__mark--large" : ""}`}
      data-logo={logo === undefined ? "none" : "mark"}
    >
      {mark}
    </span>
  );
}

function AuthorityDots(props: { readonly level: AuthorityLevel }) {
  const filled = AUTHORITY_DOTS[props.level];
  return (
    <span
      className="library__authority"
      data-level={props.level}
      title={AUTHORITY_LABEL[props.level]}
    >
      <span aria-hidden="true" className="library__dots">
        {[1, 2, 3].map((n) => (
          <span className="library__dot" data-on={n <= filled ? "true" : "false"} key={n} />
        ))}
      </span>
      <span className="library__authority-label">{AUTHORITY_SHORT[props.level]}</span>
      <span className="sr-only"> authority</span>
    </span>
  );
}

const STEP_LABEL: ReadonlyArray<readonly [keyof LibrarySteps, string]> = [
  ["install", "Install"],
  ["trust", "Trust"],
  ["enable", "Turn on"],
];

function StepLadder(props: { readonly steps: LibrarySteps }) {
  return (
    <ol aria-label="From install to on" className="library__steps">
      {STEP_LABEL.map(([key, label], index) => (
        <li className="library__step" data-step={props.steps[key]} key={key}>
          <span aria-hidden="true" className="library__step-mark">
            {props.steps[key] === "done" ? <Check size={12} weight="fill" /> : index + 1}
          </span>
          <span>{label}</span>
          <span className="sr-only">
            {props.steps[key] === "done" ? ", done" : props.steps[key] === "next" ? ", next" : ""}
          </span>
        </li>
      ))}
    </ol>
  );
}

function credentialOptions(
  items: ReadonlyArray<LibraryItem>,
  item: LibraryItem | undefined,
): ReadonlyArray<LibraryItem> {
  const id = item?.connectorId;
  const github = ["github", "github-oauth", "github-repositories"];
  const airtable = ["airtable", "airtable-pat"];
  const related =
    id !== undefined && github.includes(id)
      ? github
      : id !== undefined && airtable.includes(id)
        ? airtable
        : [];
  return items.filter(
    (candidate) =>
      candidate.connectorId !== undefined &&
      candidate.connectorId !== id &&
      related.includes(candidate.connectorId),
  );
}

interface LibraryDetailProps {
  readonly item: LibraryItem;
  readonly options: ReadonlyArray<LibraryItem>;
  readonly onSelectOption: (item: LibraryItem) => void;
  readonly onConnectionChanged: () => void;
  readonly onRemoveOldConnection: () => Promise<void>;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly canConnect: boolean;
  readonly localHost: boolean;
  readonly otherComputers?: HostFederationTransports;
  readonly connecting: boolean;
  readonly connectClient: LibraryViewProps["connectClient"];
  readonly connectFailure: ExtensionCommandFailure | undefined;
  readonly fresh: FreshConnection | undefined;
  readonly inspection: LibraryInspection | undefined;
  readonly installing: boolean;
  readonly marketplaceFetchesEnabled: boolean;
  readonly onClose: () => void;
  readonly onConnect: (secret?: string) => Promise<boolean>;
  readonly onInspect: () => void;
  readonly onInstall: (steps: "install" | "turn-on") => void;
  readonly onOpen: (target: LibraryHandoff) => void;
  readonly onTrust: (trusted: boolean) => void;
  readonly onPluginDesired: (desired: boolean) => void;
  readonly restoreFocus: React.RefObject<HTMLElement | null>;
  readonly newThreadOffers: ReadonlyArray<string> | undefined;
}

const CONNECTOR_ACCESS_CHOICES = [
  { mode: "allow", label: "Allow" },
  { mode: "ask", label: "Ask" },
  { mode: "off", label: "Off" },
] as const;

function ConnectorAccessControl({
  access,
  extensionId,
  componentId,
  disabled,
}: {
  readonly access: NonNullable<ExtensionClient["connectorAccess"]>;
  readonly extensionId: string;
  readonly componentId: string;
  readonly disabled: boolean;
}) {
  const title = useId();
  const display = useSettingsDisplay();
  const [view, setView] = useState<ConnectorAccessView>();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const request = decodeConnectorAccessRequest({ kind: "read", extensionId, componentId });
    void access(request, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setView(result);
      },
      () => {
        if (!controller.signal.aborted)
          setView({ kind: "refused", message: "Agent access could not be loaded." });
      },
    );
    return () => controller.abort();
  }, [access, attempt, extensionId, componentId]);

  async function offerInNewThreads(offered: boolean) {
    if (view?.kind !== "access" || saving) return;
    setSaving(true);
    setProblem(undefined);
    try {
      const result = await access(
        decodeConnectorAccessRequest({
          kind: "set-new-thread-offer",
          extensionId,
          componentId,
          offered,
        }),
      );
      if (result.kind === "refused") setProblem(result.message);
      else setView(result);
    } catch {
      setProblem("The choice could not be saved. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function save(
    change:
      | { readonly kind: "set"; readonly mode: (typeof CONNECTOR_ACCESS_CHOICES)[number]["mode"] }
      | {
          readonly kind: "set-provider-destination";
          readonly providerInstanceId: string;
          readonly mode: (typeof CONNECTOR_ACCESS_CHOICES)[number]["mode"];
        },
  ) {
    if (view?.kind !== "access" || saving) return;
    setSaving(true);
    setProblem(undefined);
    try {
      const result = await access(
        decodeConnectorAccessRequest({
          ...change,
          extensionId,
          componentId,
          revision: view.revision,
          ...(view.binding === undefined ? {} : { binding: view.binding }),
        }),
      );
      if (result.kind === "refused") {
        setProblem(result.message);
        setView(undefined);
        setAttempt((previous) => previous + 1);
      } else {
        setView(result);
      }
    } catch {
      setProblem("The access choice could not be saved. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby={title} className="library-detail__review">
      <h4 className="library-detail__label" id={title}>
        Agent access
      </h4>
      <p className="oct-meta">
        Allow covers available reads and writes. Ask requests approval each time. Off pauses agent
        access. The service may still require its own approval.
      </p>
      {view === undefined ? (
        <p className="oct-meta" role="status">
          Loading access…
        </p>
      ) : null}
      {view?.kind === "access" ? (
        <>
          {view.mode === undefined ? (
            <p className="oct-meta">Uses the thread’s current approval settings.</p>
          ) : null}
          {view.needsConfirmation ? (
            <p className="oct-meta" role="status">
              The connection changed. Choose access again.
            </p>
          ) : null}
          <div className="library-detail__actions" role="group" aria-labelledby={title}>
            {CONNECTOR_ACCESS_CHOICES.map(({ mode, label }) => (
              <OctantButton
                aria-pressed={!view.needsConfirmation && view.mode === mode}
                disabled={disabled || saving || (mode === "allow" && view.binding === undefined)}
                key={mode}
                onClick={() => void save({ kind: "set", mode })}
                size="sm"
                type="button"
                variant="outline"
              >
                {label}
              </OctantButton>
            ))}
          </div>
          {view.offeredInNewThreads === undefined ? null : (
            <NewThreadOfferSwitch
              agentAccessOff={view.mode === "off"}
              checked={view.offeredInNewThreads}
              disabled={disabled || saving}
              onCheckedChange={(offered) => void offerInNewThreads(offered)}
            />
          )}
          {view.destinations === undefined || view.destinations.length === 0 ? null : (
            <>
              <p className="oct-meta">
                Choose who can receive earlier connector data when you switch providers.
              </p>
              <div role="group" aria-label="Provider access to earlier connector data">
                {view.destinations.map(({ id, label, mode }) => (
                  <div className="library-detail__destination" key={id}>
                    <span className="oct-meta">{label}</span>
                    <OctantSelectField
                      aria-label={label + " earlier connector data"}
                      disabled={disabled || saving || view.needsConfirmation}
                      onValueChange={(selected) => {
                        const choice = CONNECTOR_ACCESS_CHOICES.find(
                          ({ mode }) => mode === selected,
                        );
                        if (choice !== undefined && choice.mode !== mode)
                          void save({
                            kind: "set-provider-destination",
                            providerInstanceId: String(id),
                            mode: choice.mode,
                          });
                      }}
                      options={CONNECTOR_ACCESS_CHOICES.map(({ mode, label }) => ({
                        id: mode,
                        label,
                      }))}
                      value={mode}
                    />
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      ) : null}
      {view?.kind === "refused" ? (
        <OctantAlert tone="warning">
          {display.text(view.message, "host")}{" "}
          <OctantButton
            disabled={disabled}
            onClick={() => {
              setView(undefined);
              setAttempt((previous) => previous + 1);
            }}
            size="sm"
            type="button"
            variant="link"
          >
            Try again
          </OctantButton>
        </OctantAlert>
      ) : null}
      {problem === undefined ? null : (
        <OctantAlert tone="warning">{display.text(problem, "host")}</OctantAlert>
      )}
    </section>
  );
}

/**
 * The person's mark to offer a connector in every new thread. It grants
 * nothing, so it sits under Agent access, which still decides every call.
 */
function NewThreadOfferSwitch(props: {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly disabledReason?: string;
  readonly agentAccessOff: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  const help = useId();
  return (
    <div className="library-detail__new-thread-offer">
      <span className="library-detail__label">Offer in every new thread</span>
      <OctantSwitch
        checked={props.checked}
        describedBy={help}
        disabled={props.disabled}
        {...(props.disabledReason === undefined ? {} : { disabledReason: props.disabledReason })}
        label="Offer in every new thread"
        onCheckedChange={props.onCheckedChange}
      />
      <div id={help}>
        <p className="oct-meta">
          New threads start with this connector, without @. Running threads keep their tools. Agent
          access still applies.
        </p>
        {props.agentAccessOff ? (
          <p className="oct-meta">Agent access is Off, so it is not offered.</p>
        ) : null}
        {props.disabledReason === undefined ? null : (
          <p className="oct-meta">{props.disabledReason}</p>
        )}
      </div>
    </div>
  );
}

function LibraryDetail(props: LibraryDetailProps) {
  const { item } = props;
  const display = useSettingsDisplay();
  const titleId = useId();
  const hostPlatform = useHostPlatform();
  const [key, setKey] = useState("");
  const [keyMissing, setKeyMissing] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [reconnectProblem, setReconnectProblem] = useState<string>();
  const [accessReload, setAccessReload] = useState(0);
  const ref = item.packageRef;
  const next = item.steps.trust === "next" ? "trust" : item.steps.enable === "next" ? "enable" : "";
  const locked = props.disabled || props.busy;
  const available = ref === undefined;
  const connector = available && item.kind === "connector" && item.connectorId !== undefined;
  const localSetup = item.localSetupId === "paper";
  const catalogEntry = item.connectorId === undefined ? undefined : connectorById(item.connectorId);
  const keyLabel = item.connectorAuth?.kind === "command" ? item.connectorAuth.secret.label : "Key";
  const keyErrorId = `${titleId}-key-error`;
  const reviewable = available && item.marketplaceExtensionId !== undefined;
  const preview = props.inspection?.status === "ready" ? props.inspection.preview : undefined;
  const previewHomeWidgets: ReadonlyArray<HomeWidgetTrustEntry> =
    preview?.review.components.flatMap((component) =>
      component.kind === "home-widget" && component.homeWidget !== undefined
        ? [
            {
              id: String(component.id),
              displayName: component.displayName,
              read: component.homeWidget.read,
            },
          ]
        : [],
    ) ?? [];
  const homeWidgets = preview !== undefined ? previewHomeWidgets : (item.homeWidgets ?? []);
  const capabilities = preview?.review.declaredCapabilities;
  const authority = capabilities === undefined ? item.authority : authorityFor(capabilities);
  const abilities = capabilities === undefined ? item.abilities : abilitiesFor(capabilities);
  const signInComponent = item.mcpComponentId ?? props.fresh?.componentId;
  const signInExtension = ref?.extensionId ?? props.fresh?.extensionId;
  const google =
    item.address === undefined ? undefined : googleWorkspaceServiceForResource(item.address);
  const composio = item.connectorId === "composio";
  const connectionChanged = () => {
    setAccessReload((previous) => previous + 1);
    props.onConnectionChanged();
  };
  const reconnect = async () => {
    if (
      signInExtension === undefined ||
      signInComponent === undefined ||
      props.connectClient?.reconnectMcpServer === undefined
    )
      return;
    setReconnecting(true);
    setReconnectProblem(undefined);
    try {
      const result = await props.connectClient.reconnectMcpServer({
        extensionId: signInExtension,
        componentId: signInComponent,
      });
      if (result.kind === "refused") setReconnectProblem(result.message);
    } catch {
      setReconnectProblem("Reconnect did not reach this computer. Try again.");
    } finally {
      setReconnecting(false);
      connectionChanged();
    }
  };
  const submitKey = (event: FormEvent) => {
    event.preventDefault();
    const secret = key.trim();
    if (secret.length === 0) {
      setKeyMissing(true);
      return;
    }
    setKeyMissing(false);
    void props.onConnect(secret).then((ok) => ok && setKey(""));
  };
  return (
    <OctantDialog
      className="library-detail"
      label={item.name}
      labelledBy={titleId}
      onClose={props.onClose}
      open
      restoreFocus={props.restoreFocus}
    >
      <header className="library-detail__head">
        <LibraryMark item={item} large />
        <div className="library-detail__title">
          <h3 id={titleId}>{item.name}</h3>
          <p className="library-detail__meta">
            {item.source}
            {item.provider === "Every provider" ? "" : ` · ${item.provider}`}
            {item.version === undefined ? "" : ` · ${item.version}`}
          </p>
        </div>
        <OctantButton
          aria-label="Close"
          onClick={props.onClose}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <X aria-hidden="true" size={16} />
        </OctantButton>
      </header>
      {item.summary === undefined ? null : (
        <p className="library-detail__summary">{item.summary}</p>
      )}
      {props.options.length === 0 ? null : (
        <section aria-label="Other connection options" className="library-detail__review">
          <h4 className="library-detail__label">Other connection options</h4>
          {props.options.map((option) => (
            <OctantButton
              disabled={props.connecting || props.disabled}
              key={option.id}
              onClick={() => props.onSelectOption(option)}
              size="sm"
              type="button"
              variant="link"
            >
              {option.connectorId === "github" ? "GitHub personal access token" : option.name}
            </OctantButton>
          ))}
        </section>
      )}
      <StepLadder steps={item.steps} />
      {localSetup ? (
        <section aria-label="Paper Desktop setup" className="library-detail__review">
          <h4 className="library-detail__label">On this computer</h4>
          <p className="library__note">
            Open Paper Desktop and a file before using its tools. Adding the server does not check
            that a document is available.
          </p>
          <p className="library__note">
            This setup connects to Paper Desktop&apos;s local address on this computer.
          </p>
          <p className="library__note">
            The Paper CLI is optional for this local-address setup. If Desktop is closed or no file
            is open, open both and retry in your thread. Restart the agent session if it needs to
            reload its tools.
          </p>
          <a href={PAPER_LOCAL_SETUP.documentationUrl} target="_blank" rel="noreferrer">
            Paper setup instructions
          </a>
        </section>
      ) : null}
      {item.stateNote === undefined ? null : (
        <p className="library__note" role="status">
          {item.stateNote}
        </p>
      )}
      {item.connection !== undefined && connectionNeedsAttention(item.connection.state) ? (
        <div className="library__note">
          <ConnectionStatus connection={item.connection} />
          {item.connectorId === undefined && !localSetup ? (
            <OctantButton onClick={() => props.onOpen("installed")} size="sm" variant="link">
              Server connections
            </OctantButton>
          ) : item.connection.state === "failed" &&
            props.localHost &&
            props.connectClient?.reconnectMcpServer !== undefined ? (
            <OctantButton
              disabled={locked || reconnecting}
              onClick={() => void reconnect()}
              size="sm"
              variant="outline"
            >
              {reconnecting ? "Reconnecting…" : "Reconnect"}
            </OctantButton>
          ) : null}
        </div>
      ) : null}
      {reconnectProblem === undefined ? null : (
        <OctantAlert tone="warning">{display.text(reconnectProblem, "host")}</OctantAlert>
      )}
      <div className="library-detail__cols">
        <section aria-label="What it can do">
          <h4 className="library-detail__label">What it can do</h4>
          <ul className="library-detail__list">
            {abilities.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
        <section aria-label="What it costs in authority">
          <h4 className="library-detail__label">What it costs in authority</h4>
          <p className="library-detail__level">
            <AuthorityDots level={authority.level} />
          </p>
          <ul className="library-detail__list">
            {authority.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      </div>
      {item.address === undefined ? null : (
        <p className="library-detail__address">
          <span className="oct-meta">Address</span> <code>{item.address}</code>
        </p>
      )}
      {item.docsUrl === undefined ? null : (
        <a
          aria-label={`${item.name} setup guide`}
          className="library-detail__guide"
          href={item.docsUrl}
          rel="noreferrer"
          target="_blank"
        >
          Vendor setup guide
        </a>
      )}
      {props.inspection?.status === "loading" ? (
        <p className="library__note" role="status">
          Reading what it holds…
        </p>
      ) : null}
      {homeWidgets.length === 0 ? null : (
        <section aria-label="Home widgets" className="library-detail__review">
          <h4 className="library-detail__label">Home widgets</h4>
          <HomeWidgetTrustList widgets={homeWidgets} />
        </section>
      )}
      {preview === undefined ? null : (
        <section aria-label="What it holds" className="library-detail__review">
          <h4 className="library-detail__label">What it holds</h4>
          <ul className="library-detail__list">
            {preview.review.components.map((component) => (
              <li key={component.id}>
                {component.displayName} <span className="oct-meta">{component.kind}</span>
                {component.homeWidget === undefined ? null : (
                  <span className="oct-meta">
                    {` · reads ${HOME_WIDGET_READ_DESCRIPTIONS[component.homeWidget.read].label}`}
                  </span>
                )}
              </li>
            ))}
          </ul>
          <p className="library-detail__meta">
            {preview.review.provenance.publisher === undefined
              ? ""
              : `Publisher ${preview.review.provenance.publisher} · `}
            {preview.review.provenance.reviewed ? "Source reviewed" : "Source not reviewed"}
          </p>
          {preview.diagnostics.length === 0 ? null : (
            <ul className="library-detail__list">
              {preview.diagnostics.map((diagnostic) => (
                <li key={diagnostic.code}>{diagnostic.message}</li>
              ))}
            </ul>
          )}
        </section>
      )}
      {props.inspection?.status === "failed" ? (
        <OctantAlert tone="warning">
          {props.inspection.message ?? "It could not be read."}
        </OctantAlert>
      ) : null}
      {props.connectFailure === undefined ? null : (
        <OctantAlert tone="warning">
          {display.text(props.connectFailure.message, "host")}
        </OctantAlert>
      )}
      {composio && item.connectorAuth?.kind === "sign-in" ? (
        <section aria-label="Composio access" className="library-detail__review">
          <p className="oct-meta">{item.connectorAuth.permissionNotice}</p>
          <p className="library-detail__summary">
            The Document pane cannot open or save files through Composio. Octant cannot verify the
            Google account, available tools or file permissions.
          </p>
          {signInExtension === undefined ? null : (
            <p className="oct-meta">
              Signing out here removes this connection from Octant. Disconnect linked accounts in
              Composio to revoke its access to those apps.
            </p>
          )}
        </section>
      ) : null}
      {item.connectorAuth?.kind === "sign-in" &&
      item.connection?.catalogSetupChanged !== true &&
      props.connectClient !== undefined &&
      signInComponent !== undefined &&
      signInExtension !== undefined ? (
        <div className="library-detail__signin">
          <McpServerSignInControl
            autoBegin={props.fresh !== undefined && item.connectorAuth.clientSetup !== "registered"}
            autoSetup={props.fresh !== undefined && item.connectorAuth.clientSetup === "registered"}
            {...(item.connectorAuth.clientSetup === "registered" &&
            item.connectorAuth.setupGuide !== undefined
              ? {
                  registration: {
                    guideUrl: item.connectorAuth.setupGuide,
                    requestedScopes: item.connectorAuth.requestedScopes ?? [],
                    ...(item.connectorAuth.writeRequestedScopes === undefined
                      ? {}
                      : { writeRequestedScopes: item.connectorAuth.writeRequestedScopes }),
                    ...(item.connectorAuth.setupSteps === undefined
                      ? {}
                      : { setupSteps: item.connectorAuth.setupSteps }),
                    ...(item.connectorAuth.permissionNotice === undefined
                      ? {}
                      : { permissionNotice: item.connectorAuth.permissionNotice }),
                  },
                }
              : {})}
            client={props.connectClient}
            componentId={signInComponent}
            {...(google === undefined ? {} : { googleWriteLabel: google.writeLabel })}
            disabled={props.disabled}
            extensionId={signInExtension}
            onChanged={connectionChanged}
          />
        </div>
      ) : null}
      {(item.connectorId !== undefined || localSetup) &&
      props.connectClient?.connectorAccess !== undefined &&
      signInExtension !== undefined &&
      signInComponent !== undefined &&
      item.connection?.catalogSetupChanged !== true ? (
        <ConnectorAccessControl
          key={`${signInExtension}/${signInComponent}/${accessReload}`}
          access={props.connectClient.connectorAccess}
          componentId={signInComponent}
          disabled={locked}
          extensionId={signInExtension}
        />
      ) : null}
      {(item.connectorId !== undefined || localSetup) &&
      props.connectClient?.connectorAccess === undefined &&
      props.newThreadOffers !== undefined &&
      signInExtension !== undefined ? (
        <NewThreadOfferSwitch
          agentAccessOff={false}
          checked={props.newThreadOffers.includes(signInExtension)}
          disabled
          disabledReason="Only the computer's own window or a device you paired can change this."
          onCheckedChange={() => undefined}
        />
      ) : null}
      {connector &&
      (item.connectorAuth?.kind === "key" || item.connectorAuth?.kind === "command") &&
      props.canConnect ? (
        <form
          aria-label={`${item.name} key`}
          className="library-detail__key"
          noValidate
          onSubmit={submitKey}
        >
          <OctantInput
            aria-describedby={keyMissing ? keyErrorId : undefined}
            aria-invalid={keyMissing || undefined}
            aria-label={keyLabel}
            autoComplete="off"
            {...display.field(
              key,
              (value) => {
                setKey(value);
                setKeyMissing(false);
              },
              "secret",
            )}
            placeholder="Paste the key"
            required
            spellCheck={false}
            type="password"
          />
          <OctantButton disabled={props.connecting} type="submit">
            {props.connecting ? "Connecting…" : "Connect"}
          </OctantButton>
          {keyMissing ? (
            <OctantFieldError id={keyErrorId}>
              {item.connectorAuth.kind === "command"
                ? `Enter ${keyLabel} to connect.`
                : "Enter a key to connect."}
            </OctantFieldError>
          ) : null}
          <span className="oct-meta">
            {item.connectorAuth.kind === "command"
              ? `Runs ${item.connectorAuth.package.name}@${item.connectorAuth.package.version} (checked against ${item.connectorAuth.package.integrity.slice(0, 19)}…) on this computer. Create the token at `
              : "Create one at "}
            <a
              href={
                item.connectorAuth.kind === "command"
                  ? item.connectorAuth.secret.keyPage
                  : item.connectorAuth.keyPage
              }
              rel="noreferrer"
              target="_blank"
            >
              {
                new URL(
                  item.connectorAuth.kind === "command"
                    ? item.connectorAuth.secret.keyPage
                    : item.connectorAuth.keyPage,
                ).host
              }
            </a>
            . Kept in {thisComputerName(hostPlatform)}&apos;s credential store.
          </span>
        </form>
      ) : null}
      {connector &&
      !composio &&
      item.connectorAuth?.kind === "sign-in" &&
      item.connectorAuth.clientSetup !== "registered" &&
      item.connectorAuth.permissionNotice !== undefined ? (
        <p className="oct-meta">{item.connectorAuth.permissionNotice}</p>
      ) : null}
      {catalogEntry === undefined ||
      !props.localHost ||
      props.otherComputers === undefined ? null : (
        <Suspense fallback={null}>
          <ConnectorOnOtherComputers
            disabled={locked}
            entry={catalogEntry}
            transports={props.otherComputers}
          />
        </Suspense>
      )}
      <footer className="library-detail__actions">
        {item.connection?.catalogSetupChanged === true && props.canConnect ? (
          <OctantButton
            disabled={locked}
            onClick={() => void props.onRemoveOldConnection()}
            type="button"
            variant="outline"
          >
            Remove old connection
          </OctantButton>
        ) : null}
        {localSetup && available ? (
          <OctantButton
            disabled={!props.canConnect || props.connecting}
            onClick={() => void props.onConnect()}
            type="button"
          >
            {props.connecting ? "Adding…" : "Add local server"}
          </OctantButton>
        ) : null}
        {connector &&
        item.connectorAuth?.kind !== "key" &&
        item.connectorAuth?.kind !== "command" ? (
          <OctantButton
            disabled={!props.canConnect || props.connecting}
            onClick={() => void props.onConnect()}
            type="button"
          >
            {props.connecting ? "Connecting…" : "Connect"}
          </OctantButton>
        ) : null}
        {reviewable && preview === undefined ? (
          <OctantButton
            disabled={
              !props.marketplaceFetchesEnabled ||
              props.disabled ||
              props.inspection?.status === "loading"
            }
            onClick={props.onInspect}
            type="button"
          >
            Review before installing
          </OctantButton>
        ) : null}
        {reviewable && preview !== undefined ? (
          <>
            <OctantButton
              disabled={props.installing || props.disabled}
              onClick={() => props.onInstall("turn-on")}
              type="button"
            >
              {props.installing ? "Installing…" : "Install, trust and turn on"}
            </OctantButton>
            <OctantButton
              disabled={props.installing || props.disabled}
              onClick={() => props.onInstall("install")}
              type="button"
              variant="outline"
            >
              Install only
            </OctantButton>
          </>
        ) : null}
        {ref !== undefined && next === "trust" ? (
          <OctantButton disabled={locked} onClick={() => props.onTrust(true)} type="button">
            Trust this source
          </OctantButton>
        ) : null}
        {ref !== undefined && next === "enable" ? (
          <OctantButton disabled={locked} onClick={() => props.onPluginDesired(true)} type="button">
            Turn on
          </OctantButton>
        ) : null}
        {ref !== undefined && item.state === "on" && item.kind !== "connector" ? (
          <OctantButton
            disabled={locked}
            onClick={() => props.onPluginDesired(false)}
            type="button"
            variant="outline"
          >
            Turn off
          </OctantButton>
        ) : null}
        {available && !connector && !reviewable && !localSetup ? (
          <OctantButton onClick={() => props.onOpen(item.handoff)} type="button">
            {HANDOFF_ACTION[item.handoff]}
          </OctantButton>
        ) : null}
        {ref !== undefined ? (
          <OctantButton
            onClick={() => props.onOpen("installed")}
            type="button"
            variant={item.state === "blocked" ? "outline" : "ghost"}
          >
            Open in Installed
          </OctantButton>
        ) : null}
      </footer>
      <p className="library-detail__foot oct-meta">
        {localSetup
          ? props.localHost
            ? "Adds this local server, trusts it and turns it on after this confirmation. Tool calls still follow the thread's approval policy."
            : "Add the local server from the Octant window on that computer."
          : connector
            ? props.localHost
              ? "Connect adds this server to this computer, trusts it and turns it on after this confirmation. Tool calls still follow the thread's approval policy."
              : "Connect from the Octant window on that computer; Settings in a browser cannot keep a key or run a sign-in."
            : reviewable
              ? "Install, trust and turn on does all three after this one confirmation. Install only adds it, and you trust it and turn it on as separate steps afterwards."
              : ref === undefined
                ? "Installing never trusts or turns anything on by itself. You confirm each step, except a server you add directly, whose confirmation covers those steps."
                : "Tool calls follow the thread's approval policy, including approvals you chose to remember."}
      </p>
    </OctantDialog>
  );
}
