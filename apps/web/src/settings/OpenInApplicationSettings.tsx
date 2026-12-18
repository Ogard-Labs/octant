import { knownOpenInApplications, type OpenInApplicationId } from "@octant/contracts/shell";
import { ArrowDown, ArrowUp } from "../ui/icons";
import { useEffect, useMemo, useState } from "react";
import type { OctantHostBridge, OpenInApplicationDescriptor } from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { SettingRow, SettingsSection, SettingsState } from "./primitives";

export interface OpenInApplicationSettingsProps {
  /** The saved order, including ids this build does not know: they are written back untouched. */
  readonly applications: ReadonlyArray<string>;
  readonly hostBridge?: OctantHostBridge;
  readonly onChange: (applications: ReadonlyArray<string>) => void;
}

export function OpenInApplicationSettings(props: OpenInApplicationSettingsProps) {
  const [catalogue, setCatalogue] = useState<ReadonlyArray<OpenInApplicationDescriptor>>([]);
  const [error, setError] = useState<string>();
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
    return [...enabled, ...disabled];
  }, [catalogue, shown]);

  if (listApplications === undefined) {
    return (
      <SettingsSection
        description="Available in the macOS desktop app."
        title="Open in applications"
      />
    );
  }

  return (
    <SettingsSection
      className="open-in-settings"
      description="Enabled apps show in this order. Apps that are not installed stay hidden."
      title="Open in applications"
    >
      {error !== undefined ? (
        <SettingsState kind="error">{error}</SettingsState>
      ) : rows.length === 0 ? (
        <SettingsState kind="loading">Looking for installed applications…</SettingsState>
      ) : (
        <div className="setgroup">
          {rows.map((entry) => {
            const enabledIndex = shown.indexOf(entry.id);
            const enabled = enabledIndex >= 0;
            return (
              <SettingRow
                description={entry.available ? "Installed" : "Not detected"}
                key={entry.id}
                label={entry.label}
                scope="app"
                settingId={`open-in-${entry.id}`}
              >
                <div className="open-in-settings__controls">
                  <OctantButton
                    aria-label={`Move ${entry.label} up`}
                    disabled={!enabled || enabledIndex === 0}
                    onClick={() => props.onChange([...move(shown, enabledIndex, -1), ...unknown])}
                    size="icon"
                    type="button"
                    variant="ghost"
                  >
                    <ArrowUp aria-hidden="true" size={16} />
                  </OctantButton>
                  <OctantButton
                    aria-label={`Move ${entry.label} down`}
                    disabled={!enabled || enabledIndex === shown.length - 1}
                    onClick={() => props.onChange([...move(shown, enabledIndex, 1), ...unknown])}
                    size="icon"
                    type="button"
                    variant="ghost"
                  >
                    <ArrowDown aria-hidden="true" size={16} />
                  </OctantButton>
                  {/* An app that is not installed reads off, whatever the
                      saved order holds: drawn on, it claimed to be in the list. */}
                  <OctantSwitch
                    checked={enabled && entry.available}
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
    </SettingsSection>
  );
}

function move(
  values: ReadonlyArray<OpenInApplicationId>,
  index: number,
  offset: -1 | 1,
): ReadonlyArray<OpenInApplicationId> {
  const target = index + offset;
  if (index < 0 || target < 0 || target >= values.length) return values;
  const next = [...values];
  const current = next[index];
  const replacement = next[target];
  if (current === undefined || replacement === undefined) return values;
  next[index] = replacement;
  next[target] = current;
  return next;
}
