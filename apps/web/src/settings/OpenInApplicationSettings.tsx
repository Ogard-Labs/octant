import { knownOpenInApplications, type OpenInApplicationId } from "@octant/contracts/shell";
import { ChevronDown, ChevronUp, GripVertical } from "../ui/icons";
import { useEffect, useMemo, useState } from "react";
import type { OctantHostBridge, OpenInApplicationDescriptor } from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { SettingRow, SettingsEmptyRow, SettingsSection, SettingsState } from "./primitives";

export interface OpenInApplicationSettingsProps {
  /** The saved order, including ids this build does not know: they are written back untouched. */
  readonly applications: ReadonlyArray<string>;
  readonly hostBridge?: OctantHostBridge;
  readonly onChange: (applications: ReadonlyArray<string>) => void;
}

export function OpenInApplicationSettings(props: OpenInApplicationSettingsProps) {
  const [catalogue, setCatalogue] = useState<ReadonlyArray<OpenInApplicationDescriptor>>([]);
  const [error, setError] = useState<string>();
  const [dragging, setDragging] = useState<OpenInApplicationId>();
  const [dropTarget, setDropTarget] = useState<OpenInApplicationId>();
  const [announcement, setAnnouncement] = useState("");
  const listApplications = props.hostBridge?.listOpenInApplications;

  useEffect(() => {
    if (listApplications === undefined) return;
    let cancelled = false;
    void listApplications().then(
      (next) => {
        if (!cancelled) setCatalogue(next);
      },
      () => {
        if (!cancelled) setError("Installed applications could not be inspected.");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [listApplications]);

  const shown = useMemo(() => knownOpenInApplications(props.applications), [props.applications]);
  // Ids a later release added keep their place after the ones shown.
  const unknown = useMemo(
    () => props.applications.filter((id) => !shown.some((known) => known === id)),
    [props.applications, shown],
  );

  const rows = useMemo(() => {
    const byId = new Map(catalogue.map((entry) => [entry.id, entry]));
    const enabled = shown.flatMap((id) => {
      const entry = byId.get(id);
      return entry === undefined ? [] : [entry];
    });
    const disabled = catalogue.filter((entry) => !shown.includes(entry.id));
    // Apps not detected here cannot be turned on or moved, so they close the
    // list, after every app that can.
    const listed = [...enabled, ...disabled];
    return [
      ...listed.filter((entry) => entry.available),
      ...listed.filter((entry) => !entry.available),
    ];
  }, [catalogue, shown]);

  // The enabled apps a person sees, in order. A saved app that is not
  // detected here keeps its place in the saved order but has no row among
  // them, so the arrows step over it: moving past it changes nothing a
  // person can see.
  const movable = useMemo(() => {
    const installed = new Set(
      catalogue.filter((entry) => entry.available).map((entry) => entry.id),
    );
    return shown.filter((id) => installed.has(id));
  }, [catalogue, shown]);

  /**
   * Puts one enabled app at another's place, by drag or by its arrows, and
   * says where it landed: a drag shows the new place, a screen reader hears
   * nothing otherwise. The rows lead to the same order the arrows wrote.
   */
  const moveTo = (id: OpenInApplicationId, target: number) => {
    const from = shown.indexOf(id);
    if (from < 0 || target < 0 || target >= shown.length || target === from) return;
    const next = shown.filter((value) => value !== id);
    next.splice(target, 0, id);
    props.onChange([...next, ...unknown]);
    const label = rows.find((entry) => entry.id === id)?.label ?? id;
    const place = next.filter((value) => movable.includes(value)).indexOf(id) + 1;
    setAnnouncement(`${label} moved to position ${place} of ${movable.length}.`);
  };
  /** Moves an app one place among the rows a person sees, up or down. */
  const step = (id: OpenInApplicationId, by: -1 | 1) => {
    const neighbor = movable[movable.indexOf(id) + by];
    if (neighbor !== undefined) moveTo(id, shown.indexOf(neighbor));
  };
  /** The enabled app whose row the pointer is over during a drag. */
  const rowUnder = (target: EventTarget): OpenInApplicationId | undefined => {
    if (!(target instanceof Element)) return undefined;
    const settingId = target.closest("[data-setting-id]")?.getAttribute("data-setting-id");
    return shown.find((id) => settingId === `open-in-${id}`);
  };

  if (listApplications === undefined) {
    return (
      <SettingsSection
        description="The apps the Open in menu offers, in this order."
        title="Open in applications"
      >
        <SettingsEmptyRow>
          You choose these apps in the Octant app on a Mac. This window cannot list them.
        </SettingsEmptyRow>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection
      className="open-in-settings"
      description="The apps the Open in menu offers, in this order."
      title="Open in applications"
    >
      {error !== undefined ? (
        <SettingsState kind="error">{error}</SettingsState>
      ) : rows.length === 0 ? (
        <SettingsState kind="loading">Looking for installed applications…</SettingsState>
      ) : (
        <div
          className="setgroup"
          onDragLeave={() => setDropTarget(undefined)}
          onDragOver={(event) => {
            if (dragging === undefined) return;
            const over = rowUnder(event.target);
            if (over === undefined) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            setDropTarget(over);
          }}
          onDrop={(event) => {
            event.preventDefault();
            const over = rowUnder(event.target);
            if (dragging !== undefined && over !== undefined) {
              moveTo(dragging, shown.indexOf(over));
            }
            setDragging(undefined);
            setDropTarget(undefined);
          }}
        >
          {rows.map((entry) => {
            const movableIndex = movable.indexOf(entry.id);
            // An app that is not installed reads off, whatever the saved
            // order holds, so it offers no way to move it either.
            const enabled = movableIndex >= 0;
            return (
              <SettingRow
                accessibleLabel={entry.label}
                description={entry.available ? undefined : "Not installed"}
                key={entry.id}
                label={
                  <span
                    className="open-in-settings__name"
                    data-dragging={dragging === entry.id ? "true" : undefined}
                    data-drop-target={dropTarget === entry.id ? "true" : undefined}
                  >
                    {/* The handle is for the pointer; the arrows are the keyboard
                        way. An app that is off or not installed cannot move, so
                        its handle's column stays empty: every name in the list
                        starts on one edge, where names without the column
                        started 24px further left. */}
                    {enabled ? (
                      <span
                        aria-hidden="true"
                        className="open-in-settings__grip"
                        draggable
                        onDragEnd={() => {
                          setDragging(undefined);
                          setDropTarget(undefined);
                        }}
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData("text/plain", entry.label);
                          setDragging(entry.id);
                        }}
                        title="Drag to move"
                      >
                        <GripVertical size={16} />
                      </span>
                    ) : (
                      <span aria-hidden="true" className="open-in-settings__grip" />
                    )}
                    {entry.label}
                  </span>
                }
                scope="app"
                settingId={`open-in-${entry.id}`}
              >
                <div className="open-in-settings__controls">
                  <span className="open-in-settings__move">
                    <OctantButton
                      aria-label={`Move ${entry.label} up`}
                      disabled={!enabled || movableIndex === 0}
                      onClick={() => step(entry.id, -1)}
                      size="icon"
                      type="button"
                      variant="ghost"
                    >
                      <ChevronUp aria-hidden="true" size={16} />
                    </OctantButton>
                    <OctantButton
                      aria-label={`Move ${entry.label} down`}
                      disabled={!enabled || movableIndex === movable.length - 1}
                      onClick={() => step(entry.id, 1)}
                      size="icon"
                      type="button"
                      variant="ghost"
                    >
                      <ChevronDown aria-hidden="true" size={16} />
                    </OctantButton>
                  </span>
                  <OctantSwitch
                    checked={enabled}
                    disabled={!entry.available}
                    label={entry.label}
                    onCheckedChange={(checked) => {
                      props.onChange([
                        ...(checked ? [...shown, entry.id] : shown.filter((id) => id !== entry.id)),
                        ...unknown,
                      ]);
                    }}
                  />
                </div>
              </SettingRow>
            );
          })}
        </div>
      )}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </SettingsSection>
  );
}
