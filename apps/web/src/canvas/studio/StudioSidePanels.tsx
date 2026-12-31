import { useId, useState, type MouseEvent, type ReactNode } from "react";
import type { CanvasDesignBlock, CanvasFlowTransition } from "@octant/contracts/canvas";
import {
  canvasFlowTransitionName,
  readDesignFrameLinks,
  type DesignLayerSummary,
} from "@octant/domain";
import {
  Bell,
  Calendar,
  Camera,
  Check,
  Clock,
  Compass,
  Globe,
  Image,
  Info,
  Link,
  Lock,
  Mail,
  Menu,
  MessageSquare,
  Search,
  Settings,
  Sparkles,
  Star,
  User,
  Users,
} from "../../ui/icons";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantInput } from "../../ui/base/OctantInput";
import { OctantSelectField } from "../../ui/base/OctantSelect";
import {
  OctantTabs,
  OctantTabsList,
  OctantTabsPanel,
  OctantTabsTab,
} from "../../ui/base/OctantTabs";
import { OctantTextarea } from "../../ui/base/OctantTextarea";
import { SectionMiniature } from "../CanvasMiniature";
import { designFrameTheme } from "../blocks/designDocument";
import type { DesignStudioAgentOutcome } from "./designStudioHost";
import { STUDIO_SECTION_PATTERNS, studioIconMarkup } from "./studioAssets";
import { studioLayerCalled } from "./studioLayerRole";

const STUDIO_SIDE_TABS = [
  { id: "inspect", label: "Inspect" },
  { id: "assets", label: "Assets" },
  { id: "prototype", label: "Prototype" },
] as const;

export type StudioSideTab = (typeof STUDIO_SIDE_TABS)[number]["id"];

/** The Studio's one right-hand panel, with what it can show named at its top. */
export function StudioSidePanel(props: {
  readonly tab: StudioSideTab;
  readonly onTabChange: (tab: StudioSideTab) => void;
  /** What the open tab shows. */
  readonly children: ReactNode;
}) {
  return (
    <aside
      aria-label="Design panel"
      className="design-studio__panel design-studio__panel--right"
      data-testid="design-studio-panel"
    >
      <OctantTabs
        className="design-studio__side"
        onValueChange={(value) => {
          const tab = STUDIO_SIDE_TABS.find((candidate) => candidate.id === value);
          if (tab !== undefined) props.onTabChange(tab.id);
        }}
        value={props.tab}
      >
        <OctantTabsList aria-label="Design panel" className="design-studio__side-tabs">
          {STUDIO_SIDE_TABS.map((tab) => (
            <OctantTabsTab data-testid={`design-studio-tab-${tab.id}`} key={tab.id} value={tab.id}>
              {tab.label}
            </OctantTabsTab>
          ))}
        </OctantTabsList>
        <OctantTabsPanel className="design-studio__side-body mt-0" value={props.tab}>
          {props.children}
        </OctantTabsPanel>
      </OctantTabs>
    </aside>
  );
}

const STUDIO_ICONS = [
  { label: "Search", icon: Search },
  { label: "Settings", icon: Settings },
  { label: "Menu", icon: Menu },
  { label: "User", icon: User },
  { label: "People", icon: Users },
  { label: "Mail", icon: Mail },
  { label: "Message", icon: MessageSquare },
  { label: "Notifications", icon: Bell },
  { label: "Calendar", icon: Calendar },
  { label: "Time", icon: Clock },
  { label: "Done", icon: Check },
  { label: "Favorite", icon: Star },
  { label: "Locked", icon: Lock },
  { label: "World", icon: Globe },
  { label: "Explore", icon: Compass },
  { label: "Photo", icon: Camera },
  { label: "Picture", icon: Image },
  { label: "Link", icon: Link },
  { label: "Information", icon: Info },
  { label: "New", icon: Sparkles },
] as const;

/** The instance the selected layer is or sits in. */
export interface StudioSelectedInstance {
  readonly instanceId: string;
  readonly componentId: string;
}

/**
 * The Assets panel: the design's own components, placed as instances and
 * made from the selected layer; the app's own icons and the kit's page
 * sections, placed into the frame as layers; and Generate image for a
 * selected layer through the thread's image generator.
 */
export function StudioAssetsPanel({
  block,
  selectedLayerId,
  selectedInstance,
  onInsert,
  onPlaceComponent,
  onMakeComponent,
  onDetachInstance,
  systemComponents,
  onAddSystemComponent,
  onGenerateImage,
}: {
  readonly block: CanvasDesignBlock;
  readonly selectedLayerId?: string;
  readonly selectedInstance?: StudioSelectedInstance;
  readonly onInsert: (html: string, label: string) => void;
  readonly onPlaceComponent: (componentId: string) => void;
  readonly onMakeComponent: (layerId: string, name: string) => void;
  readonly onDetachInstance: (instanceId: string) => void;
  /** The Project design system's components, which the agent builds on request. */
  readonly systemComponents?: {
    readonly systemName: string;
    readonly components: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  };
  readonly onAddSystemComponent?: (componentId: string) => Promise<DesignStudioAgentOutcome>;
  readonly onGenerateImage?: (layerId: string, prompt: string) => Promise<DesignStudioAgentOutcome>;
}) {
  const promptId = useId();
  const [componentName, setComponentName] = useState("");
  const [systemBusy, setSystemBusy] = useState(false);
  const [systemStatus, setSystemStatus] = useState<string | undefined>(undefined);
  const askForSystemComponent = (id: string, name: string) => {
    if (onAddSystemComponent === undefined) return;
    setSystemBusy(true);
    setSystemStatus(undefined);
    void onAddSystemComponent(id)
      .catch((): DesignStudioAgentOutcome => ({
        status: "refused",
        message: "The thread did not take the request. Try again.",
      }))
      .then((outcome) => {
        setSystemBusy(false);
        setSystemStatus(
          outcome.status === "sent"
            ? `Asked the agent for ${name}. It appears in Components when it is made.`
            : outcome.message,
        );
      });
  };
  const components = block.components ?? [];
  const instanceOf =
    selectedInstance === undefined
      ? undefined
      : (components.find(
          (component) => String(component.componentId) === selectedInstance.componentId,
        )?.name ?? selectedInstance.componentId);
  const [imagePrompt, setImagePrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | undefined>(undefined);
  const unthemed = designFrameTheme(block) === "none" && block.brand === undefined;
  const insertIcon = (event: MouseEvent<HTMLButtonElement>, label: string) => {
    const svg = event.currentTarget.querySelector("svg");
    const markup = svg === null ? undefined : studioIconMarkup(svg, label);
    if (markup !== undefined) onInsert(markup, label);
  };
  return (
    <div className="design-studio__side-content" data-testid="design-studio-assets">
      <section className="design-studio__section" data-testid="design-studio-components">
        <div className="design-studio__section-header">
          <span className="oct-section-label">Components</span>
          {components.length === 0 ? null : (
            <span className="design-studio__section-count">{components.length}</span>
          )}
        </div>
        {components.length === 0 ? (
          <p className="design-studio__panel-note">
            Make a layer a component to place copies of it that change together.
          </p>
        ) : (
          <div className="design-studio__rows">
            {components.map((component) => (
              <OctantButton
                aria-label={`Place ${component.name}`}
                data-testid={`design-studio-component-${String(component.componentId)}`}
                key={String(component.componentId)}
                className="design-studio__link-row"
                onClick={() => onPlaceComponent(String(component.componentId))}
                size="sm"
                type="button"
                variant="ghost"
              >
                {component.name}
              </OctantButton>
            ))}
          </div>
        )}
        {systemComponents === undefined || onAddSystemComponent === undefined ? null : (
          <>
            <p className="design-studio__panel-note">
              {`From ${systemComponents.systemName}, built by the agent in this design's look:`}
            </p>
            <div className="design-studio__rows" data-testid="design-studio-system-components">
              {systemComponents.components.map((component) => (
                <OctantButton
                  aria-label={`Ask the agent to add ${component.name}`}
                  data-testid={`design-studio-system-component-${component.id}`}
                  disabled={systemBusy}
                  key={component.id}
                  className="design-studio__link-row"
                  onClick={() => askForSystemComponent(component.id, component.name)}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {component.name}
                </OctantButton>
              ))}
            </div>
            {systemStatus === undefined ? null : (
              <p className="design-studio__panel-note" role="status">
                {systemStatus}
              </p>
            )}
          </>
        )}
        {selectedInstance !== undefined && instanceOf !== undefined ? (
          <>
            <p className="design-studio__panel-note" data-testid="design-studio-instance-note">
              {`${selectedInstance.instanceId === selectedLayerId ? "This layer is" : "This layer sits in"} an instance of ${instanceOf}. Its slots' text and the styles ${instanceOf} lets it set are its own; any other change reaches every instance.`}
            </p>
            <OctantButton
              data-testid="design-studio-detach-instance"
              onClick={() => onDetachInstance(selectedInstance.instanceId)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Detach instance
            </OctantButton>
          </>
        ) : selectedLayerId === undefined ? null : (
          <div className="design-studio__component-make">
            <OctantInput
              aria-label="Component name"
              data-testid="design-studio-component-name"
              maxLength={80}
              onChange={(event) => setComponentName(event.target.value)}
              placeholder="Name the component"
              value={componentName}
            />
            <OctantButton
              data-testid="design-studio-make-component"
              disabled={componentName.trim() === ""}
              onClick={() => {
                onMakeComponent(selectedLayerId, componentName.trim());
                setComponentName("");
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              Make component
            </OctantButton>
          </div>
        )}
      </section>
      <section className="design-studio__section">
        <div className="design-studio__section-header">
          <span className="oct-section-label">Page sections</span>
        </div>
        {unthemed ? (
          <p className="design-studio__panel-note">
            Sections take the design's look. Give the design a look to style them.
          </p>
        ) : null}
        <ul className="picture-tiles design-studio__section-tiles">
          {STUDIO_SECTION_PATTERNS.map((pattern) => (
            <li key={pattern.id}>
              <OctantButton
                className="picture-tile"
                data-testid={`design-studio-section-${pattern.id}`}
                onClick={() => onInsert(pattern.html, pattern.label)}
                type="button"
                variant="bare"
              >
                <span className="picture-tile__picture">
                  <SectionMiniature section={pattern.id} />
                </span>
                <span className="picture-tile__words">
                  <span className="picture-tile__name">{pattern.label}</span>
                </span>
              </OctantButton>
            </li>
          ))}
        </ul>
      </section>
      <section className="design-studio__section">
        <div className="design-studio__section-header">
          <span className="oct-section-label">Icons</span>
        </div>
        <div className="design-studio__icon-grid">
          {STUDIO_ICONS.map((entry) => {
            const Icon = entry.icon;
            return (
              <OctantButton
                aria-label={`Insert ${entry.label} icon`}
                data-testid={`design-studio-icon-${entry.label.toLowerCase()}`}
                key={entry.label}
                onClick={(event) => insertIcon(event, entry.label)}
                size="icon-sm"
                type="button"
                variant="ghost"
              >
                <Icon aria-hidden="true" size={16} />
              </OctantButton>
            );
          })}
        </div>
      </section>
      {onGenerateImage === undefined ? null : (
        <section className="design-studio__section">
          <div className="design-studio__section-header">
            <label className="oct-section-label" htmlFor={promptId}>
              Generate image
            </label>
          </div>
          <OctantTextarea
            disabled={selectedLayerId === undefined || busy}
            id={promptId}
            maxLength={600}
            onChange={(event) => setImagePrompt(event.target.value)}
            placeholder={
              selectedLayerId === undefined
                ? "Select the layer the image goes in"
                : "What the image shows"
            }
            rows={2}
            value={imagePrompt}
          />
          <OctantButton
            data-testid="design-studio-generate-image"
            disabled={selectedLayerId === undefined || busy || imagePrompt.trim() === ""}
            onClick={() => {
              if (selectedLayerId === undefined) return;
              setBusy(true);
              setStatus(undefined);
              void onGenerateImage(selectedLayerId, imagePrompt.trim())
                .catch((): DesignStudioAgentOutcome => ({
                  status: "refused",
                  message: "The thread did not take the request. Try again.",
                }))
                .then((outcome) => {
                  setBusy(false);
                  if (outcome.status === "sent") {
                    setImagePrompt("");
                    setStatus("Asked the thread for the image. It is placed when it is made.");
                  } else {
                    setStatus(outcome.message);
                  }
                });
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            {busy ? "Asking…" : "Generate image…"}
          </OctantButton>
          {status === undefined ? null : (
            <p className="design-studio__panel-note" role="status">
              {status}
            </p>
          )}
        </section>
      )}
    </div>
  );
}

const NO_LINK = "";
const CUT = "cut";
const MOTION_OPTIONS: ReadonlyArray<{ readonly id: string; readonly label: string }> = [
  { id: CUT, label: "Cut" },
  { id: "fade", label: canvasFlowTransitionName("fade") },
  { id: "push", label: canvasFlowTransitionName("push") },
];

/**
 * The Prototype panel: connect the selected layer to a frame, so a click on
 * it in Play goes there, written as a fragment link the static tier already
 * follows, with the motion Play moves there with; and the design's links,
 * listed by frame. The artboard draws the same link from the layer's handle.
 */
export function StudioPrototypePanel({
  block,
  activeFrameId,
  layers,
  selectedLayerId,
  onLink,
  onSelectLayer,
}: {
  readonly block: CanvasDesignBlock;
  readonly activeFrameId: string;
  /** The open frame's layers, which a link is named by. */
  readonly layers: ReadonlyArray<DesignLayerSummary>;
  readonly selectedLayerId?: string;
  readonly onLink: (
    layerId: string,
    frameId: string | null,
    transition?: CanvasFlowTransition | null,
  ) => void;
  readonly onSelectLayer: (frameId: string, layerId: string) => void;
}) {
  const activeFrame = block.frames.find((frame) => String(frame.frameId) === activeFrameId);
  const links = activeFrame === undefined ? [] : readDesignFrameLinks(activeFrame.html);
  const current =
    selectedLayerId === undefined
      ? undefined
      : links.find(
          (link) => link.layerId === selectedLayerId || link.layerId === `${selectedLayerId}-link`,
        );
  const title = (frameId: string) =>
    block.frames.find((frame) => String(frame.frameId) === frameId)?.title ?? frameId;
  const called = (layerId: string) =>
    studioLayerCalled(
      layers.find((layer) => layer.id === layerId),
      layerId,
    );
  const options = [
    { id: NO_LINK, label: "No link" },
    ...block.frames
      .filter((frame) => String(frame.frameId) !== activeFrameId)
      .map((frame) => ({ id: String(frame.frameId), label: frame.title })),
  ];
  return (
    <div className="design-studio__side-content" data-testid="design-studio-prototype">
      <section className="design-studio__section">
        {selectedLayerId === undefined ? (
          <p className="design-studio__panel-note">
            Select a layer, then choose the frame a click on it opens in Play.
          </p>
        ) : block.runsScript === true ? (
          <p className="design-studio__panel-note">
            A running design links frames in its own script; ask the agent to wire it.
          </p>
        ) : (
          <>
            <label className="design-studio__field">
              <span>On click</span>
              <OctantSelectField
                aria-label={`Frame a click on ${called(selectedLayerId)} opens`}
                data-testid="design-studio-link-target"
                onValueChange={(value) => onLink(selectedLayerId, value === NO_LINK ? null : value)}
                options={options}
                value={current?.frameId ?? NO_LINK}
              />
            </label>
            {current === undefined ? (
              <p className="design-studio__panel-note">
                Or drag the link handle on the layer to a frame.
              </p>
            ) : (
              <label className="design-studio__field">
                <span>Moves in with</span>
                <OctantSelectField
                  aria-label={`How Play moves to ${title(current.frameId)}`}
                  data-testid="design-studio-link-motion"
                  onValueChange={(value) =>
                    onLink(
                      selectedLayerId,
                      current.frameId,
                      value === "fade" || value === "push" ? value : null,
                    )
                  }
                  options={MOTION_OPTIONS}
                  value={current.transition ?? CUT}
                />
              </label>
            )}
          </>
        )}
      </section>
      <section className="design-studio__section design-studio__section--grow">
        <div className="design-studio__section-header">
          <span className="oct-section-label">Links in this frame</span>
          {links.length === 0 ? null : (
            <span className="design-studio__section-count">{links.length}</span>
          )}
        </div>
        {links.length === 0 ? (
          <p className="design-studio__panel-note">No layer in this frame links to another yet.</p>
        ) : (
          <ul className="design-studio__layer-list">
            {links.map((link) => (
              <li key={link.layerId}>
                <OctantButton
                  className="design-studio__link-row"
                  onClick={() => onSelectLayer(activeFrameId, link.layerId)}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  <span className="design-studio__row-label">{called(link.layerId)}</span>{" "}
                  <span className="design-studio__row-meta">
                    {`→ ${title(link.frameId)}${link.transition === undefined ? "" : ` · ${canvasFlowTransitionName(link.transition)}`}`}
                  </span>
                </OctantButton>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
