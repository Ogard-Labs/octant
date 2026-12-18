import type { SidebarDestinationCustomization } from "@octant/contracts/shell";
import { useState } from "react";
import { ChevronDown, ChevronUp, GripVertical } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField, type OctantSelectOption } from "../ui/base/OctantSelect";
import { IconButton } from "./IconButton";
import {
  moveSidebarDestination,
  setSidebarDestinationVisibility,
  sidebarDestinationAlwaysShown,
  sidebarDestinationArrangeable,
  sidebarDestinationOrder,
  sidebarDestinationVisibility,
  type SidebarDestinationPlacement,
} from "./navigationModel";

const visibilityOptions: Record<SidebarDestinationPlacement, ReadonlyArray<OctantSelectOption>> = {
  primary: [
    { id: "shown", label: "Always show" },
    { id: "hidden", label: "Don't show" },
  ],
  menu: [
    { id: "shown", label: "Always show" },
    { id: "menu", label: "Menu only" },
    { id: "hidden", label: "Don't show" },
  ],
};

const ALWAYS_SHOWN_OPTION: ReadonlyArray<OctantSelectOption> = [
  { id: "shown", label: "Always show" },
];

export interface SidebarDestinationSettingsProps {
  readonly customization: SidebarDestinationCustomization;
  readonly onChange: (next: SidebarDestinationCustomization) => void;
}

/**
 * Editor for where each destination lives: a sidebar row, the account menu,
 * or nowhere — and in what order. The rows mirror the live sidebar, so moving
 * a destination here moves it there. Inbox can move but not be hidden.
 */
export function SidebarDestinationSettings(props: SidebarDestinationSettingsProps) {
  // The stored order still holds a destination the sidebar no longer draws;
  // it is not listed, and a move counts its steps in the stored order so
  // passing its place never leaves a row one short.
  const stored = sidebarDestinationOrder(props.customization);
  const destinations = stored.filter((destination) =>
    sidebarDestinationArrangeable(destination.id),
  );
  const [dragging, setDragging] = useState<string>();
  const [dropTarget, setDropTarget] = useState<string>();
  const [announcement, setAnnouncement] = useState("");

  /**
   * Moves one destination to another's place, one swap at a time so a drag
   * and the arrows store exactly the same order, then says where it landed:
   * a drag shows the new place, but a screen reader hears nothing otherwise.
   */
  const moveTo = (id: string, targetIndex: number) => {
    const from = destinations.findIndex((destination) => destination.id === id);
    const moving = destinations[from];
    if (moving === undefined || targetIndex === from) return;
    const direction = targetIndex < from ? "up" : "down";
    const target = destinations[targetIndex];
    if (target === undefined) return;
    const steps = Math.abs(stored.indexOf(target) - stored.indexOf(moving));
    let next = props.customization;
    for (let step = 0; step < steps; step += 1) {
      next = moveSidebarDestination(next, moving.id, direction);
    }
    props.onChange(next);
    setAnnouncement(
      `${moving.label} moved to position ${targetIndex + 1} of ${destinations.length}.`,
    );
  };

  return (
    <div className="flex w-full flex-col gap-2">
      <ul className="sidebar-destinations flex flex-col">
        {destinations.map((destination, index) => (
          <li
            className="flex items-center justify-between gap-2 py-1"
            data-drop-target={dropTarget === destination.id ? "true" : undefined}
            data-dragging={dragging === destination.id ? "true" : undefined}
            key={destination.id}
            onDragLeave={() => setDropTarget(undefined)}
            onDragOver={(event) => {
              if (dragging === undefined) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setDropTarget(destination.id);
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragging !== undefined) moveTo(dragging, index);
              setDragging(undefined);
              setDropTarget(undefined);
            }}
          >
            <span className="sidebar-destinations__name min-w-0 flex-1 truncate text-sm">
              {/* The handle is for the pointer; the arrows are the keyboard way. */}
              <span
                aria-hidden="true"
                className="sidebar-destinations__grip"
                draggable
                onDragEnd={() => {
                  setDragging(undefined);
                  setDropTarget(undefined);
                }}
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", destination.label);
                  setDragging(destination.id);
                }}
                title="Drag to move"
              >
                <GripVertical size={16} />
              </span>
              {destination.label}
            </span>
            <span className="sidebar-destinations__move flex shrink-0 items-center gap-1">
              <IconButton
                disabled={index === 0}
                icon={ChevronUp}
                label={`Move ${destination.label} up`}
                onClick={() => moveTo(destination.id, index - 1)}
              />
              <IconButton
                disabled={index === destinations.length - 1}
                icon={ChevronDown}
                label={`Move ${destination.label} down`}
                onClick={() => moveTo(destination.id, index + 1)}
              />
            </span>
            {/* The arrows stand before the select, which ends at the card's
                edge like the width slider and Reset: after it, the arrows'
                hidden room held every select 68px short of that edge. */}
            {sidebarDestinationAlwaysShown(destination.id) ? (
              // Inbox cannot be hidden: the same select, held, so its row
              // reads like the others.
              <OctantSelectField
                aria-label={`${destination.label} visibility`}
                disabled
                options={ALWAYS_SHOWN_OPTION}
                triggerClassName="w-(--oct-settings-control) shrink-0"
                value="shown"
              />
            ) : (
              <OctantSelectField
                aria-label={`${destination.label} visibility`}
                onValueChange={(value) => {
                  if (value === "shown" || value === "menu" || value === "hidden") {
                    props.onChange(
                      setSidebarDestinationVisibility(props.customization, destination.id, value),
                    );
                  }
                }}
                options={visibilityOptions[destination.placement]}
                triggerClassName="w-(--oct-settings-control) shrink-0"
                value={sidebarDestinationVisibility(props.customization, destination.id)}
              />
            )}
          </li>
        ))}
      </ul>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <div className="flex justify-end">
        <OctantButton
          onClick={() => props.onChange({ order: [], visibility: [] })}
          size="sm"
          type="button"
          variant="secondary"
        >
          Reset sidebar destinations
        </OctantButton>
      </div>
    </div>
  );
}
