import { useState } from "react";
import type { HostExportClientResult } from "@octant/client-runtime/host-control-client";
import { OctantButton } from "../ui/base/OctantButton";
import { SettingRow, SettingsState } from "../settings/primitives";

type ExportState =
  | { readonly kind: "idle" }
  | { readonly kind: "pending" }
  | { readonly kind: "saved" }
  | { readonly kind: "refused"; readonly text: string }
  | { readonly kind: "error"; readonly text: string };

const REFUSAL: Record<Extract<HostExportClientResult, { kind: "refused" }>["reason"], string> = {
  "local-owner-only": "Only the person at this computer can export its data.",
  unrepresentable:
    "The export was refused because it would have included something that cannot be represented.",
  incomplete: "The export stopped before every page was written. Nothing was saved.",
};

export interface HostPrivacyExportState {
  readonly state: ExportState;
  readonly run: () => void;
}

/**
 * Saves the host-export bundle the server already assembles. The web app
 * downloads the file. A native save dialog is not wired yet.
 */
export function useHostPrivacyExport(
  exportHost: () => Promise<HostExportClientResult>,
): HostPrivacyExportState {
  const [state, setState] = useState<ExportState>({ kind: "idle" });

  const run = () => {
    setState({ kind: "pending" });
    void exportHost()
      .then((result) => {
        if (result.kind === "refused") {
          setState({ kind: "refused", text: REFUSAL[result.reason] });
          return;
        }
        if (typeof URL.createObjectURL !== "function") {
          setState({
            kind: "error",
            text: "The export could not be completed. Nothing was saved.",
          });
          return;
        }
        const blob = new Blob([result.payload], { type: "application/x-ndjson" });
        const url = URL.createObjectURL(blob);
        try {
          const link = document.createElement("a");
          link.href = url;
          link.download = "octant-host-export.ndjson";
          document.body.appendChild(link);
          link.click();
          link.remove();
        } finally {
          URL.revokeObjectURL(url);
        }
        setState({ kind: "saved" });
      })
      .catch(() => {
        setState({
          kind: "error",
          text: "The export could not be completed. Nothing was saved.",
        });
      });
  };

  return { state, run };
}

/**
 * The export as a row of Your data: one name for the action, on the row, with
 * a button that says only Export. A section "Export my data" over a row "Data
 * export" over a button "Export my data" named it three ways.
 */
export function HostPrivacyExportRow({ exporter }: { readonly exporter: HostPrivacyExportState }) {
  const pending = exporter.state.kind === "pending";
  return (
    <SettingRow
      description="Save everything this computer holds about you as a readable file."
      label="Export my data"
      scope="host"
      settingId="host-export"
    >
      <OctantButton
        {...(pending ? {} : { "aria-label": "Export my data" })}
        disabled={pending}
        onClick={exporter.run}
        size="sm"
        type="button"
        variant="secondary"
      >
        {pending ? "Exporting…" : "Export"}
      </OctantButton>
    </SettingRow>
  );
}

/** What the last export did, under the group that holds its row. */
export function HostPrivacyExportOutcome({
  exporter,
}: {
  readonly exporter: HostPrivacyExportState;
}) {
  const { state } = exporter;
  if (state.kind === "saved") {
    return <SettingsState kind="success">Saved octant-host-export.ndjson.</SettingsState>;
  }
  if (state.kind === "refused" || state.kind === "error") {
    return <SettingsState kind="error">{state.text}</SettingsState>;
  }
  return null;
}
