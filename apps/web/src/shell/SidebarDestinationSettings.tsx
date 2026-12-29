import type {
  SidebarDestinationCustomization,
  SidebarDestinationId,
} from "@octant/contracts/shell";
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Ellipsis, GripVertical } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import { IconButton } from "./IconButton";
import {
  sidebarDestinationAlwaysShown,
  sidebarDestinationOrder,
  sidebarDestinationVisibility,
  type SidebarDestination,
  type SidebarDestinationPlacementVisibility as Zone,
} from "./navigationModel";
import {
  moveSidebarDestination,
  setSidebarDestinationVisibility,
  sidebarDestinationArrangeable,
  sidebarDestinationZones,
} from "./sidebarDestinationArranging";

const ZONES = ["shown", "menu", "hidden"] as const satisfies ReadonlyArray<Zone>;

export interface SidebarDestinationSettingsProps {
  readonly customization: SidebarDestinationCustomization;
  /** Whether the sidebar has a More row; without one, its rows wait in the account menu. */
  readonly moreEnabled: boolean;
  /** Why the sidebar does not draw a destination yet, said on its row. */
  readonly waitOf?: (id: SidebarDestinationId) => string | undefined;
  readonly onChange: (next: SidebarDestinationCustomization) => void;
}

/**
 * Editor for where each destination lives, drawn as the places themselves: a
 * sidebar row, under More, or hidden, each in its order. The rows mirror the
 * live sidebar, so moving a destination here moves it there. Inbox can move
 * but not leave the shown rows.
 */
export function SidebarDestinationSettings(props: SidebarDestinationSettingsProps) {
  const { customization } = props;
  const destinations = sidebarDestinationOrder(customization).filter((destination) =>
    sidebarDestinationArrangeable(destination.id),
  );
  const headingId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<SidebarDestinationId>();
  /** The row, or the zone's own ground, the dragged row would land on. */
  const [dropTarget, setDropTarget] = useState<SidebarDestinationId | Zone>();
  const [announcement, setAnnouncement] = useState("");
  // A row put in another place is a new row there; focus goes with it.
  const moved = useRef<SidebarDestinationId>(undefined);
  useEffect(() => {
    if (moved.current === undefined) return;
    root.current
      ?.querySelector<HTMLElement>(
        `[data-destination="${moved.current}"] .sidebar-destinations__menu`,
      )
      ?.focus();
    moved.current = undefined;
  }, [customization]);

  const titles: Record<Zone, string> = {
    shown: "Shown",
    menu: props.moreEnabled ? "Under More" : "In the account menu",
    hidden: "Hidden",
  };
  const zoneOf = (id: SidebarDestinationId) => sidebarDestinationVisibility(customization, id);
  const inZone = (zone: Zone) => destinations.filter(({ id }) => zoneOf(id) === zone);

  /**
   * Puts a destination in a zone, in the place of the row it was dropped on,
   * then says where it landed: a drag shows the new place, but a screen
   * reader hears nothing otherwise.
   */
  const place = (destination: SidebarDestination, zone: Zone, target?: SidebarDestinationId) => {
    const { id, label } = destination;
    const from = zoneOf(id);
    if (target === id || (target === undefined && from === zone)) return;
    let next =
      from === zone ? customization : setSidebarDestinationVisibility(customization, id, zone);
    if (target !== undefined) next = moveSidebarDestination(next, id, target);
    props.onChange(next);
    const rows = sidebarDestinationOrder(next).filter(
      (each) =>
        sidebarDestinationArrangeable(each.id) &&
        sidebarDestinationVisibility(next, each.id) === zone,
    );
    const position = rows.findIndex((each) => each.id === id) + 1;
    setAnnouncement(
      from === zone
        ? `${label} moved to position ${String(position)} of ${String(rows.length)}.`
        : `${label} moved to ${titles[zone]}, position ${String(position)} of ${String(rows.length)}.`,
    );
  };

  const stopDragging = () => {
    setDragging(undefined);
    setDropTarget(undefined);
  };
  /** A zone the dragged row cannot be put in takes no drop and shows no line. */
  const dropHandlers = (zone: Zone, target?: SidebarDestinationId) => ({
    onDragOver: (event: React.DragEvent) => {
      if (dragging === undefined || !sidebarDestinationZones(dragging).includes(zone)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      setDropTarget(target ?? zone);
    },
    onDrop: (event: React.DragEvent) => {
      const destination = destinations.find(({ id }) => id === dragging);
      if (destination === undefined || !sidebarDestinationZones(destination.id).includes(zone)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      place(destination, zone, target);
      stopDragging();
    },
  });

  return (
    <div className="sidebar-destinations" ref={root}>
      {ZONES.map((zone) => {
        const rows = inZone(zone);
        return (
          <section
            aria-labelledby={`${headingId}-${zone}`}
            className="sidebar-destinations__zone"
            data-drop-target={dropTarget === zone ? "true" : undefined}
            key={zone}
            onDragLeave={() => setDropTarget(undefined)}
            {...dropHandlers(zone)}
          >
            <h4 id={`${headingId}-${zone}`}>{titles[zone]}</h4>
            {rows.length === 0 ? (
              <p className="sidebar-destinations__empty">
                {zone === "hidden" ? "Nothing is hidden." : "Nothing here."}
              </p>
            ) : (
              <ul>
                {rows.map((destination, index) => {
                  const { id, label } = destination;
                  const before = rows[index - 1];
                  const after = rows[index + 1];
                  // Hidden, it is not drawn whatever it waits for.
                  const wait = zone === "hidden" ? undefined : props.waitOf?.(id);
                  return (
                    <li
                      data-destination={id}
                      data-dragging={dragging === id ? "true" : undefined}
                      data-drop-target={dropTarget === id ? "true" : undefined}
                      key={id}
                      {...dropHandlers(zone, id)}
                    >
                      {/* The handle is for the pointer; the arrows and the menu
                          are the keyboard way. */}
                      <span
                        aria-hidden="true"
                        className="sidebar-destinations__grip"
                        draggable
                        onDragEnd={stopDragging}
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData("text/plain", label);
                          setDragging(id);
                        }}
                        title="Drag to move"
                      >
                        <GripVertical size={16} />
                      </span>
                      <span className="sidebar-destinations__name">{label}</span>
                      {wait === undefined ? null : (
                        <span className="sidebar-destinations__wait">{wait}</span>
                      )}
                      <span className="sidebar-destinations__move">
                        <IconButton
                          disabled={before === undefined}
                          icon={ChevronUp}
                          label={`Move ${label} up`}
                          onClick={() => place(destination, zone, before?.id)}
                        />
                        <IconButton
                          disabled={after === undefined}
                          icon={ChevronDown}
                          label={`Move ${label} down`}
                          onClick={() => place(destination, zone, after?.id)}
                        />
                      </span>
                      {sidebarDestinationAlwaysShown(id) ? (
                        // Inbox cannot be hidden, so its row says so in the
                        // menu's place rather than offer a choice that is off.
                        <span className="sidebar-destinations__fixed">Always shown</span>
                      ) : (
                        <OctantMenu
                          align="end"
                          items={sidebarDestinationZones(id)
                            .filter((each) => each !== zone)
                            .map((each) => ({ label: moveLabel(each, titles[each]), value: each }))}
                          onValueChange={(value) => {
                            const target = ZONES.find((each) => each === value);
                            if (target === undefined) return;
                            moved.current = id;
                            place(destination, target);
                          }}
                          selectionMode="action"
                          trigger={<Ellipsis aria-hidden="true" size={16} />}
                          triggerClassName="shell-icon-button sidebar-destinations__menu"
                          triggerLabel={`Where ${label} goes`}
                          value={zone}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <OctantButton
        onClick={() => props.onChange({ order: [], visibility: [] })}
        size="sm"
        type="button"
        variant="secondary"
      >
        Reset sidebar destinations
      </OctantButton>
    </div>
  );
}

function moveLabel(zone: Zone, title: string): string {
  switch (zone) {
    case "shown":
      return "Show in the sidebar";
    case "menu":
      return title === "Under More" ? "Put under More" : "Put in the account menu";
    case "hidden":
      return "Hide";
  }
}
