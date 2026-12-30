import type { ExtensionProjectOfferMode } from "@octant/contracts/extension-events";
import type { ExtensionProjectPinListing } from "@octant/contracts/extension-rpc";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";

export const PROJECT_OFFER_MODE_LABEL: Readonly<Record<ExtensionProjectOfferMode, string>> = {
  inherit: "Default",
  pin: "Always offer",
  suppress: "Only with @",
};

/**
 * Resolves the effective Project override mode for an extension from a listing.
 * Older hosts omit `overrides` and only populate pin-only `pins`.
 */
export function projectOfferModeFor(
  listing: ExtensionProjectPinListing,
  projectId: string,
  extensionId: string,
): ExtensionProjectOfferMode {
  if (listing.overrides !== undefined) {
    const match = listing.overrides.find(
      (entry) => String(entry.projectId) === projectId && String(entry.extensionId) === extensionId,
    );
    return match?.mode ?? "inherit";
  }
  const pinned = listing.pins.some(
    (entry) => String(entry.projectId) === projectId && String(entry.extensionId) === extensionId,
  );
  return pinned ? "pin" : "inherit";
}

export interface ProjectConnectorOverrideControlProps {
  readonly projectName: string;
  readonly mode: ExtensionProjectOfferMode;
  readonly disabled: boolean;
  /** False on older hosts whose listing omits `overrides`. */
  readonly supportsSuppress: boolean;
  readonly compact?: boolean;
  readonly onChange: (next: ExtensionProjectOfferMode) => void;
}

/**
 * One shared 3-way control for how a Project handles a connector:
 * Default (use each thread's original offer), Always offer, or Only with @.
 */
export function ProjectConnectorOverrideControl(props: ProjectConnectorOverrideControlProps) {
  return (
    <OctantToggleGroup<ExtensionProjectOfferMode>
      aria-label={`Use in ${props.projectName}`}
      className={
        props.compact
          ? "project-offer-toggle project-offer-toggle--compact"
          : "project-offer-toggle"
      }
      disabled={props.disabled}
      onValueChange={(value) => {
        const selected = value[0];
        if (selected === undefined || selected === props.mode) return;
        if (selected === "suppress" && !props.supportsSuppress) return;
        props.onChange(selected);
      }}
      value={[props.mode]}
    >
      <OctantToggleGroupItem title="Use each thread's original offer" value="inherit">
        Default
      </OctantToggleGroupItem>
      <OctantToggleGroupItem
        title="Offer in every turn in this Project without typing @"
        value="pin"
      >
        Always offer
      </OctantToggleGroupItem>
      <OctantToggleGroupItem
        disabled={props.disabled || !props.supportsSuppress}
        title={
          props.supportsSuppress
            ? "Hide inherited thread offers in this Project unless you type @"
            : "Requires a newer version of Octant"
        }
        value="suppress"
      >
        Only with @
      </OctantToggleGroupItem>
    </OctantToggleGroup>
  );
}

export interface ProjectConnectorOverridesListProps {
  readonly extensionId: string;
  readonly projectPins: ExtensionProjectPinListing;
  readonly disabled: boolean;
  readonly canEdit: boolean;
  readonly onSetMode: (projectId: string, mode: ExtensionProjectOfferMode) => void;
}

/**
 * Shared Project override list rendered under "Use in a Project" on both
 * MCP server details (Settings › MCP servers) and installed Connector detail
 * (Settings › Connectors, directly below "Offer in every new thread").
 */
export function ProjectConnectorOverridesList(props: ProjectConnectorOverridesListProps) {
  const supportsSuppress = props.projectPins.overrides !== undefined;
  return (
    <div className="extensions-settings__project-overrides">
      <p className="mcp-servers__note">
        Default uses each thread&apos;s original offer. Always offer includes this connector in
        every turn without @. Only with @ hides inherited offers unless you type @. Each tool call
        still asks for approval.
      </p>
      {!supportsSuppress ? (
        <p className="oct-meta">
          Only with @ requires a newer version of Octant. You can still choose Default or Always
          offer.
        </p>
      ) : null}
      <ul aria-label="Projects" className="extensions-settings__pins">
        {props.projectPins.projects.map((project) => {
          const projectId = String(project.projectId);
          const mode = projectOfferModeFor(props.projectPins, projectId, props.extensionId);
          return (
            <li className="extensions-settings__pin" key={projectId}>
              <span className="extensions-settings__pin-name">{project.name}</span>
              <ProjectConnectorOverrideControl
                disabled={props.disabled || !props.canEdit}
                mode={mode}
                onChange={(next) => props.onSetMode(projectId, next)}
                projectName={project.name}
                supportsSuppress={supportsSuppress}
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
