import { useState } from "react";
import type { HostExportClientResult } from "@octant/client-runtime/host-control-client";
import { OctantButton } from "../ui/base/OctantButton";
import { SettingRow, SettingsSection, SettingsState } from "../settings/primitives";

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

/**
 * Saves the host-export bundle the server already assembles. The web app
 * downloads the file. A native save dialog is not wired yet.
 */
export function HostPrivacyExport({
  exportHost,
}: {
  readonly exportHost: () => Promise<HostExportClientResult>;
}) {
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

  return (
    <SettingsSection id="settings-host-export" title="Export my data">
      <div className="setgroup">
        <SettingRow
          description="Save everything this computer holds about you as a readable file."
          label="Data export"
          scope="host"
          settingId="host-export"
        >
          <OctantButton
            disabled={state.kind === "pending"}
            onClick={run}
            size="sm"
            type="button"
            variant="secondary"
          >
            {state.kind === "pending" ? "Exporting…" : "Export my data"}
          </OctantButton>
        </SettingRow>
      </div>
      {state.kind === "saved" ? (
        <SettingsState kind="success">Saved octant-host-export.ndjson.</SettingsState>
      ) : null}
      {state.kind === "refused" || state.kind === "error" ? (
        <SettingsState kind="error">{state.text}</SettingsState>
      ) : null}
    </SettingsSection>
  );
}
